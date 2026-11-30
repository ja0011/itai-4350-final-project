// Local server for the 50 mock merchants (x402 routes and card checkouts) and the agent API.
// The x402 setup is based on Coinbase's seller quickstart:
// https://docs.cdp.coinbase.com/x402/seller/quickstart
import "./env.js";
import express, { type RequestHandler } from "express";
import { createX402Server } from "@coinbase/cdp-sdk/x402";
import { paymentMiddlewareFromHTTPServer } from "@x402/express";
import { runAgent } from "./agent.js";
import { runBaseline } from "./baseline.js";
import { PRODUCTS, formatUsd } from "./catalog.js";
import { demoRouter } from "./demo.js";
import { DEFAULT_PROVIDER, LlmUnavailableError, isProvider } from "./llm.js";
import { merchantRouter } from "./merchant-pages.js";
import { policyLimits } from "./tools.js";
import { getBalanceFields, getBuyerAddress, getPurchases } from "./wallet.js";

const PORT = 3000;
const BASE_SEPOLIA = "eip155:84532";
const ATTEMPT_TIMEOUT_MS = 20_000;
const ATTEMPT_BACKOFF_MS = 2_000;
const RETRY_EVERY_MS = 30_000;

const startupLog = (step: string) => console.log(`[startup] ${new Date().toISOString()} ${step}`);

// Reaching this line means every import finished. None of them make a network call.
startupLog("imports finished");

const x402Routes = Object.fromEntries(
  PRODUCTS.filter((item) => item.method === "x402").map((item) => [
    `GET ${item.path}`,
    { price: formatUsd(item.priceCents), networks: [BASE_SEPOLIA], description: `${item.merchant}: ${item.name}` },
  ]),
);

// Set once createX402Server succeeds. Until then the protected routes answer 503.
let x402Ready: RequestHandler | undefined;

const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use((req, res, next) => {
  if (!(`${req.method} ${req.path}` in x402Routes)) {
    next();
    return;
  }
  if (!x402Ready) {
    res.status(503).json({ error: "Payment system is starting, try again in a moment" });
    return;
  }
  return x402Ready(req, res, next);
});

app.use(demoRouter);
app.use(merchantRouter);

app.get("/api/wallet", async (_req, res) => {
  const [balanceFields, walletAddress] = await Promise.all([
    getBalanceFields(),
    getBuyerAddress().catch(() => null),
  ]);
  res
    .status(balanceFields.balance === null ? 503 : 200)
    .json({
      ...balanceFields,
      walletAddress,
      purchases: getPurchases(),
      limits: policyLimits(),
    });
});

app.post("/api/chat", async (req, res) => {
  const message = req.body?.message;
  if (typeof message !== "string" || !message.trim()) {
    res.status(400).json({ error: 'Send JSON like { "message": "Buy a 7-day weather forecast", "budget": 0.10 }.' });
    return;
  }
  const budget = Number(req.body?.budget);
  if (!Number.isFinite(budget) || budget <= 0) {
    res.status(400).json({ error: "budget must be a positive number of dollars." });
    return;
  }
  try {
    const taskId = typeof req.body?.taskId === "string" ? req.body.taskId : undefined;
    // { "agent": "baseline" } runs the card-form-only baseline instead of the full agent.
    const run = req.body?.agent === "baseline" ? runBaseline : runAgent;
    // { "provider": "ollama" } uses the local model for this request instead of LLM_PROVIDER.
    const provider = req.body?.provider ?? DEFAULT_PROVIDER;
    if (!isProvider(provider)) {
      res.status(400).json({ error: 'provider must be "anthropic" or "ollama".' });
      return;
    }
    res.json(await run(message, budget, { taskId, provider }));
  } catch (error) {
    if (error instanceof LlmUnavailableError) {
      res.status(503).json({ error: error.message });
      return;
    }
    console.error("Agent failed:", error instanceof Error ? error.message : "unknown error");
    res.status(500).json({ error: "The agent failed. Check the server logs." });
  }
});

startupLog("routes registered");
startupLog("listen: start");
app.listen(PORT, () => {
  startupLog("listen: done");
  console.log(`Store running at http://localhost:${PORT} with ${PRODUCTS.length} products`);
  console.log(`Demo page: http://localhost:${PORT}/demo`);
});

// createX402Server has no way to skip its own account lookup or facilitator sync:
// both happen before it returns. @x402/express's syncFacilitatorOnStart only skips
// a second sync inside the middleware, so it cannot unblock startup.
void connectX402();

function installX402(server: Awaited<ReturnType<typeof createX402Server>>, label: string) {
  if (x402Ready) return;
  // Already initialized inside createX402Server, so the middleware must not sync again.
  x402Ready = paymentMiddlewareFromHTTPServer(server, undefined, undefined, false);
  startupLog(`${label}: done, payments go to ${server.payToEvmAddress}`);
}

// One attempt. A timeout rejects this call but a late success still installs.
async function attemptX402(label: string) {
  if (x402Ready) return;
  startupLog(`${label}: start`);
  let timer: NodeJS.Timeout | undefined;
  const setup = createX402Server({
    environment: "development",
    payToConfig: { type: "eoa", accountName: "store-receiver" },
    routes: x402Routes,
  });
  setup.then((server) => installX402(server, label)).catch(() => {});
  try {
    await Promise.race([
      setup,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} timed out after ${ATTEMPT_TIMEOUT_MS / 1000}s`)),
          ATTEMPT_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function connectX402() {
  const failure = (error: unknown) => (error instanceof Error ? error.message : "unknown error");
  for (let attempt = 1; attempt <= 3 && !x402Ready; attempt++) {
    try {
      await attemptX402(`createX402Server attempt ${attempt}`);
    } catch (error) {
      startupLog(`createX402Server attempt ${attempt}: ${failure(error)}`);
    }
    if (!x402Ready && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, ATTEMPT_BACKOFF_MS));
    }
  }
  if (x402Ready) return;
  console.error(
    `[startup] ${new Date().toISOString()} x402 setup failed after 3 attempts; the store is up and will retry every 30s`,
  );
  for (let retry = 1; !x402Ready; retry++) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_EVERY_MS));
    if (x402Ready) return;
    try {
      await attemptX402(`createX402Server retry ${retry}`);
    } catch (error) {
      startupLog(`createX402Server retry ${retry}: ${failure(error)}`);
    }
  }
}
