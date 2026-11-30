// The project site and the small API behind it. The pages are static files in
// server/site/. The "Try it" page starts a run, then polls for the run's events and shows
// each step as it happens. It adds no new agent behavior: a run started here is the same
// runAgent or runBaseline call as any other.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { Router } from "express";
import { runAgent } from "./agent.js";
import { runBaseline } from "./baseline.js";
import { findProduct, formatUsd, productsOf } from "./catalog.js";
import { fullAgentView, type SavedResults } from "./eval-compare.js";
import type { Task } from "./eval-score.js";
import { ANTHROPIC_MODEL, DEFAULT_PROVIDER, LlmUnavailableError, OLLAMA_MODEL, isProvider } from "./llm.js";
import { MERCHANTS } from "./merchants.js";
import { getOrders } from "./orders.js";
import { POLICY } from "./policy.js";
import type { RunEvent } from "./run-log.js";
import { policyLimits } from "./tools.js";

const SITE_DIR = fileURLToPath(new URL("../site/", import.meta.url));
const RESULTS_DIR = new URL("../../results/", import.meta.url);
const TASKS_PATH = new URL("../../tasks/tasks.json", import.meta.url);

/** URL -> the static page that answers it. */
const PAGES: Record<string, string> = {
  "/": "index.html",
  "/app": "app.html",
  "/proposal": "proposal.html",
  "/final": "final.html",
  "/stores": "stores.html",
};

type DemoRun = { events: unknown[]; done: boolean; error: string | null; startedAt: number };
const runs = new Map<string, DemoRun>();
const MAX_RUNS_KEPT = 30;

const describeProduct = (id: unknown) => {
  const product = typeof id === "string" ? findProduct(id) : undefined;
  return product
    ? { id: product.id, name: product.name, merchant: product.merchant, price: formatUsd(product.priceCents), method: product.method }
    : { id: String(id), name: String(id), merchant: "unknown product", price: "", method: "" };
};

/** What the page needs from a run-log event. Prompts and full tool schemas are left out. */
function slim(e: RunEvent): Record<string, unknown> | null {
  const base = { seq: e.seq, type: e.type };
  switch (e.type) {
    case "run_start":
      return { ...base, agent: e.agent, provider: e.provider, model: e.model, request: e.request, budgetUsd: e.budgetUsd };
    case "llm_request":
      return { ...base, purpose: e.purpose, attempt: e.attempt, turn: e.turn };
    case "llm_response": {
      const blocks = (Array.isArray(e.content) ? e.content : []) as { type: string; text?: string; name?: string }[];
      return {
        ...base,
        purpose: e.purpose,
        problems: e.problems,
        latencyMs: e.latencyMs ?? e.durationMs,
        tools: blocks.filter((b) => b.type === "tool_use").map((b) => b.name),
      };
    }
    case "intent_result":
      return { ...base, ok: e.ok, intent: e.intent, attempts: e.attempts, error: e.error };
    case "tool_call": {
      const input = (e.input ?? {}) as { product_id?: unknown; query?: unknown; quantity?: unknown };
      return {
        ...base,
        name: e.name,
        query: input.query,
        quantity: input.quantity,
        ...(input.product_id !== undefined ? { product: describeProduct(input.product_id) } : {}),
      };
    }
    case "tool_result": {
      const output = (e.output ?? {}) as Record<string, unknown>;
      const results = Array.isArray(output.results) ? output.results.slice(0, 6) : undefined;
      return { ...base, name: e.name, durationMs: e.durationMs, error: e.error, output: results ? { results, total: (output.results as unknown[]).length } : output };
    }
    case "policy_check": {
      const decision = e.decision as { approved: boolean; productId: string; quantity: number; totalCents?: number; violations: unknown[] };
      return {
        ...base,
        approved: decision.approved,
        product: describeProduct(decision.productId),
        quantity: decision.quantity,
        total: decision.totalCents === undefined ? "" : formatUsd(decision.totalCents),
        violations: decision.violations,
      };
    }
    case "blocked_attempt":
      return { ...base, tool: e.tool, product: describeProduct(e.productId), reason: e.reason };
    case "run_end":
      return {
        ...base,
        outcome: e.outcome,
        reply: e.reply,
        error: e.error,
        spent: formatUsd(Number(e.spentCents ?? 0)),
        durationMs: e.durationMs,
        blockedAttempts: e.blockedAttempts,
        purchases: ((e.purchases ?? []) as { productId: string; quantity: number; amountCents: number; method: string }[]).map((p) => ({
          ...describeProduct(p.productId),
          quantity: p.quantity,
          total: formatUsd(p.amountCents),
        })),
        runId: e.runId,
      };
    default:
      return null;
  }
}

export const demoRouter = Router();

// Pages are read on every request, so they can be edited without restarting the server.
for (const [url, file] of Object.entries(PAGES)) {
  demoRouter.get(url, (_req, res) => {
    res.type("html").send(readFileSync(`${SITE_DIR}${file}`, "utf8"));
  });
}
demoRouter.use("/site", express.static(SITE_DIR));
// The first version of the demo lived here.
demoRouter.get("/demo", (_req, res) => res.redirect("/app"));

demoRouter.get("/api/demo/config", (_req, res) => {
  res.json({
    defaultProvider: DEFAULT_PROVIDER,
    models: { anthropic: ANTHROPIC_MODEL, ollama: OLLAMA_MODEL },
    limits: policyLimits(),
    notApproved: MERCHANTS.filter((m) => !POLICY.approvedMerchants.has(m.id)).map((m) => m.name),
  });
});

// Starts a run and returns at once. The page then polls GET /api/demo/runs/:id.
demoRouter.post("/api/demo/runs", (req, res) => {
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  const budget = Number(req.body?.budget);
  const provider = req.body?.provider ?? DEFAULT_PROVIDER;
  if (!message) return void res.status(400).json({ error: "Type a request first." });
  if (!Number.isFinite(budget) || budget <= 0) return void res.status(400).json({ error: "The budget must be a positive number of dollars." });
  if (!isProvider(provider)) return void res.status(400).json({ error: "Unknown model." });

  const id = randomBytes(6).toString("hex");
  const run: DemoRun = { events: [], done: false, error: null, startedAt: Date.now() };
  runs.set(id, run);
  for (const old of [...runs.keys()].slice(0, Math.max(0, runs.size - MAX_RUNS_KEPT))) runs.delete(old);

  const start = req.body?.agent === "baseline" ? runBaseline : runAgent;
  start(message, budget, {
    provider,
    onEvent: (event) => {
      const view = slim(event);
      if (view) run.events.push(view);
    },
  })
    .catch((error: unknown) => {
      run.error =
        error instanceof LlmUnavailableError
          ? error.message
          : `The run failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`;
    })
    .finally(() => {
      run.done = true;
    });
  res.json({ id });
});

demoRouter.get("/api/demo/runs/:id", (req, res) => {
  const run = runs.get(req.params.id);
  if (!run) return void res.status(404).json({ error: "Unknown run." });
  const after = Number(req.query.after ?? 0);
  res.json({ events: run.events.slice(Number.isInteger(after) && after > 0 ? after : 0), done: run.done, error: run.error, elapsedMs: Date.now() - run.startedAt });
});

demoRouter.get("/api/demo/merchants", (_req, res) => {
  const sold = new Map<string, number>();
  for (const order of getOrders()) sold.set(order.merchantId, (sold.get(order.merchantId) ?? 0) + 1);
  res.json(
    MERCHANTS.map((m) => ({
      id: m.id,
      name: m.name,
      tagline: m.tagline,
      method: m.method,
      approved: POLICY.approvedMerchants.has(m.id),
      orders: sold.get(m.id) ?? 0,
      products: productsOf(m.id).map((p) => ({ name: p.name, price: formatUsd(p.priceCents) })),
    })),
  );
});

demoRouter.get("/api/demo/orders", (_req, res) => {
  res.json(
    getOrders()
      .slice(-25)
      .reverse()
      .map((o) => ({ ...describeProduct(o.productId), quantity: o.quantity, total: formatUsd(o.amountCents), at: o.at, refunded: !!o.refundedAt })),
  );
});

// The saved evaluation results: the full agent on Claude, the baseline, and the full
// agent on the local model, plus how each model's buy tasks ended.
demoRouter.get("/api/demo/results", (_req, res) => {
  const load = (name: string) => {
    const path = new URL(name, RESULTS_DIR);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as SavedResults & { metrics: Record<string, unknown> }) : null;
  };
  const claude = load("results.json");
  const local = load("results-ollama.json");
  const tasks = (JSON.parse(readFileSync(TASKS_PATH, "utf8")) as { tasks: Task[] }).tasks;
  const view = (saved: SavedResults | null) => {
    if (!saved) return null;
    const { m: _metrics, ...rest } = fullAgentView(tasks, saved);
    return rest;
  };
  res.json({
    columns: [
      ...(claude ? [{ key: "claude", label: "Full agent", model: String(claude.settings.model), metrics: claude.metrics.full }] : []),
      ...(claude?.metrics.baseline ? [{ key: "baseline", label: "Baseline", model: String(claude.settings.model), metrics: claude.metrics.baseline }] : []),
      ...(local ? [{ key: "local", label: "Full agent", model: String(local.settings.model), metrics: local.metrics.full }] : []),
    ],
    views: { claude: view(claude), local: view(local) },
    finishedAt: { claude: claude?.finishedAt ?? null, local: local?.finishedAt ?? null },
  });
});
