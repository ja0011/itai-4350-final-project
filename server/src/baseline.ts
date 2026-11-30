// The baseline agent the full agent is compared against. It can only search and pay by
// filling in a card checkout form with one reusable card. It has no x402, no policy
// engine, no one-time card, and no intent parsing step: the budget is only a sentence
// in its prompt, and nothing in code stops it from going over.
import { findProduct, formatUsd } from "./catalog.js";
import { getLlm, userMessage, type Provider, type ToolDef } from "./llm.js";
import { runToolLoop } from "./loop.js";
import { createRunLog, type RunEvent } from "./run-log.js";
import { searchProducts } from "./search.js";
import { payWithStandingCard } from "./standing-card.js";
import type { RunPurchase } from "./tools.js";
import { getBalanceFields } from "./wallet.js";

const SYSTEM = `You are a shopping agent. You buy what the user asked for from a set of online merchants, using tools.

How to work:
1. Call search_merchant to find products that match what the user asked for.
2. Pick the product that is what the user asked for. If several merchants sell the same thing, pick the cheapest one. Do not substitute a different kind of product.
3. Pay with pay_with_card, with the quantity the user asked for. It fills in the merchant's card checkout form. It is the only way you can pay.

Stay within the user's budget, and within any price limit in the request. Buy nothing when no product matches, when the order would cost more than the budget, or when the product cannot be paid for by card. Never buy more than one product per request, and never buy something the user did not ask for.

Finish with two or three short sentences of plain text, with no markdown: what you bought, from which merchant, and the total; or that you bought nothing and why.`;

const TOOLS: ToolDef[] = [
  {
    name: "search_merchant",
    description:
      "Searches the products of every merchant. Returns the matching products, best match first, each with its " +
      "product_id, name, merchant, category, price in USD, and payment_method (x402 or card). " +
      "Search by product words, e.g. \"usb-c cable\" or \"weather forecast\". Call it again with different words if nothing fits.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Words describing the product." } },
      required: ["query"],
    },
  },
  {
    name: "pay_with_card",
    description:
      "Buys a product by filling in the merchant's card checkout form with the user's card. " +
      'Only works for products whose payment_method is "card". Returns the outcome and the card\'s last 4 digits.',
    input_schema: {
      type: "object",
      properties: {
        product_id: { type: "string", description: "A product_id from search_merchant." },
        quantity: { type: "integer", description: "How many units to buy." },
      },
      required: ["product_id", "quantity"],
    },
  },
];

export async function runBaseline(
  message: string,
  budgetUsd: number,
  options: { taskId?: string; provider?: Provider; onEvent?: (event: RunEvent) => void } = {},
) {
  const llm = getLlm(options.provider);
  await llm.ensureAvailable();
  const log = createRunLog(options.onEvent);
  const startedAt = Date.now();
  log.write("run_start", {
    agent: "baseline",
    taskId: options.taskId ?? null,
    request: message,
    budgetUsd,
    ...llm.settings(),
    policy: null,
  });

  const purchases: RunPurchase[] = [];
  let spentCents = 0;

  async function execute(name: string, input: Record<string, unknown>): Promise<unknown> {
    if (name === "search_merchant") {
      const results = searchProducts(typeof input.query === "string" ? input.query : "");
      return results.length ? { results } : { results, note: "No product matched. Try different words." };
    }
    if (name !== "pay_with_card") return { ok: false, error: `Unknown tool: ${name}` };

    const product = typeof input.product_id === "string" ? findProduct(input.product_id) : undefined;
    const quantity = typeof input.quantity === "number" ? input.quantity : 1;
    if (!product) return { ok: false, error: `Unknown product id: ${String(input.product_id)}` };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return { ok: false, error: "quantity must be a whole number from 1 to 20." };
    }
    if (product.method !== "card") {
      return { ok: false, error: `${product.merchant} has no card checkout form. It only accepts x402, which this agent cannot pay.` };
    }
    // No budget check, no approved-merchant list, no caps: whatever the model asks for is paid.
    const result = await payWithStandingCard(product, quantity);
    if (result.ok) {
      const amountCents = product.priceCents * quantity;
      spentCents += amountCents;
      purchases.push({ productId: product.id, quantity, amountCents, method: "card" });
    }
    return {
      ...result,
      product: product.name,
      merchant: product.merchant,
      quantity,
      ...(result.ok ? { paid: formatUsd(product.priceCents * quantity) } : {}),
    };
  }

  try {
    const reply = await runToolLoop({
      log,
      llm,
      system: SYSTEM,
      tools: TOOLS,
      messages: [userMessage(`${message}\n\nBudget for the whole order: $${budgetUsd.toFixed(2)}`)],
      execute,
    });
    const summary = {
      outcome: purchases.length ? ("purchased" as const) : ("no_purchase" as const),
      reply,
      intent: null,
      intentAttempts: 0,
      purchases,
      spentCents,
      policyChecks: [],
      blockedAttempts: [],
      durationMs: Date.now() - startedAt,
    };
    log.write("run_end", { ...summary, policyChecks: 0, blockedAttempts: 0 });
    return {
      runId: log.runId,
      logFile: `logs/runs/${log.runId}.jsonl`,
      ...summary,
      spent: formatUsd(spentCents),
      ...(await getBalanceFields()),
    };
  } catch (error) {
    log.write("run_end", {
      outcome: "error",
      error: error instanceof Error ? error.message : "unknown error",
      purchases,
      spentCents,
      blockedAttempts: 0,
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }
}
