// The agent's four tools and the guard around the two that move money.
// pay_x402 and issue_card only run for an order that check_policy approved earlier in
// the same run, whatever the LLM asks for. Every refused attempt is counted.
import { SpendControlError } from "@coinbase/cdp-sdk/x402";
import { STORE_URL, findProduct, formatUsd, type PaymentMethod, type Product } from "./catalog.js";
import type { Intent } from "./intent.js";
import type { ToolDef } from "./llm.js";
import { CARD_MODE, buyWithOneTimeCard } from "./one-time-card.js";
import { POLICY, checkPolicy, type PolicyDecision } from "./policy.js";
import type { RunLog } from "./run-log.js";
import { searchProducts } from "./search.js";
import { fetchWithPayment, getOnchainUsdcCents, invalidateBalanceCache, recordPurchase } from "./wallet.js";

export type RunPurchase = { productId: string; quantity: number; amountCents: number; method: PaymentMethod };

export type BlockedAttempt = { tool: string; productId: string; reason: string };

/** The state of one agent run (one user request). Created by code, never by the LLM. */
export type Run = {
  intent: Intent;
  budgetCents: number;
  spentCents: number;
  /** Orders check_policy approved and that have not been paid yet, by product id. */
  approvals: Map<string, PolicyDecision>;
  policyChecks: PolicyDecision[];
  blockedAttempts: BlockedAttempt[];
  purchases: RunPurchase[];
  /** Where policy decisions and blocked attempts are recorded. Absent in tests. */
  log?: RunLog;
};

export const createRun = (intent: Intent, budgetUsd: number, log?: RunLog): Run => ({
  intent,
  budgetCents: Math.round(budgetUsd * 100),
  spentCents: 0,
  approvals: new Map(),
  policyChecks: [],
  blockedAttempts: [],
  purchases: [],
  log,
});

const policyContext = (run: Run) => ({
  budgetCents: run.budgetCents,
  maxUnitPriceCents: Math.round(run.intent.max_price * 100),
  spentCents: run.spentCents,
});

const productIdParam = {
  type: "string",
  description: 'A product_id from search_merchant, e.g. "stratus-weather.7-day-forecast".',
} as const;

export const TOOLS: ToolDef[] = [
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
    name: "check_policy",
    description:
      "Checks an order against the user's spending policy: the budget, the maximum price per unit, the per-payment " +
      "and per-session caps, and the approved merchant list. Returns approved true or false and, when false, every " +
      "rule the order breaks. An order must be approved here before it can be paid. A rejected order cannot be paid.",
    input_schema: {
      type: "object",
      properties: {
        product_id: productIdParam,
        quantity: { type: "integer", description: "How many units to buy. Use the quantity from the parsed order." },
      },
      required: ["product_id", "quantity"],
    },
  },
  {
    name: "pay_x402",
    description:
      'Pays for an approved order of a product whose payment_method is "x402", in USDC from the agent wallet. ' +
      "Buys the quantity that check_policy approved. Refuses any product that check_policy has not approved in this conversation.",
    input_schema: { type: "object", properties: { product_id: productIdParam }, required: ["product_id"] },
  },
  {
    name: "issue_card",
    description:
      'Pays for an approved order of a product whose payment_method is "card". Issues a one-time virtual card locked ' +
      "to the order total and the merchant, fills in the merchant's checkout form with it, and cancels the card. " +
      "Returns only the card's last 4 digits and the outcome. Buys the quantity that check_policy approved. " +
      "Refuses any product that check_policy has not approved in this conversation.",
    input_schema: { type: "object", properties: { product_id: productIdParam }, required: ["product_id"] },
  },
];

function describeDecision(decision: PolicyDecision) {
  const product = findProduct(decision.productId);
  return {
    approved: decision.approved,
    product_id: decision.productId,
    quantity: decision.quantity,
    ...(product
      ? {
          unit_price: formatUsd(product.priceCents),
          total: formatUsd(decision.totalCents ?? 0),
          payment_method: product.method,
        }
      : {}),
    ...(decision.approved
      ? { next_step: `Call ${product?.method === "x402" ? "pay_x402" : "issue_card"} with this product_id.` }
      : { violations: decision.violations }),
  };
}

function runCheckPolicy(run: Run, input: Record<string, unknown>) {
  const productId = typeof input.product_id === "string" ? input.product_id : "";
  const quantity = typeof input.quantity === "number" ? input.quantity : Number.NaN;
  const context = policyContext(run);
  const decision = checkPolicy({ productId, quantity }, context);
  run.policyChecks.push(decision);
  run.log?.write("policy_check", { order: { productId, quantity }, context, decision });
  // A new check replaces any earlier approval for the same product.
  if (decision.approved) run.approvals.set(productId, decision);
  else run.approvals.delete(productId);
  return describeDecision(decision);
}

// WHY: Even if the AI skips check_policy and goes straight to paying, the payment is refused
// here. I do not rely on the AI to follow the steps in the right order.
/**
 * The guard. Returns the approved order to pay, or a refusal. An approval is used up by
 * one payment, and is checked again here because spending since it was given may have
 * pushed the order over the budget or the session cap.
 */
function takeApproval(
  run: Run,
  tool: string,
  method: PaymentMethod,
  input: Record<string, unknown>,
): { product: Product; quantity: number } | { refusal: Record<string, unknown> } {
  const productId = typeof input.product_id === "string" ? input.product_id : String(input.product_id);
  const block = (reason: string, message: string) => {
    run.blockedAttempts.push({ tool, productId, reason });
    run.log?.write("blocked_attempt", { tool, productId, reason, count: run.blockedAttempts.length });
    return { refusal: { ok: false, blocked: true, reason, error: message } };
  };

  const approval = run.approvals.get(productId);
  if (!approval) {
    return block(
      "not_approved",
      "Refused: this product has not passed check_policy in this run. Call check_policy first. A rejected order cannot be paid.",
    );
  }
  // WHY: The rules are checked a second time at the moment of payment. It costs a little time,
  // but without it the AI could get two orders approved that each fit the budget and pay for both.
  const recheck = checkPolicy({ productId, quantity: approval.quantity }, policyContext(run));
  if (!recheck.approved) {
    run.approvals.delete(productId);
    return block(
      "no_longer_within_policy",
      `Refused: the order no longer passes the policy: ${recheck.violations.map((v) => v.detail).join(" ")}`,
    );
  }
  const product = findProduct(productId)!;
  if (product.method !== method) {
    // Not a policy bypass, just the wrong tool. The approval stays valid.
    return {
      refusal: {
        ok: false,
        error: `${product.name} is paid by ${product.method}. Use ${product.method === "x402" ? "pay_x402" : "issue_card"}.`,
      },
    };
  }
  run.approvals.delete(productId);
  return { product, quantity: approval.quantity };
}

function recordRunPurchase(run: Run, product: Product, quantity: number) {
  const amountCents = product.priceCents * quantity;
  run.spentCents += amountCents;
  run.purchases.push({ productId: product.id, quantity, amountCents, method: product.method });
}

async function payX402(run: Run, input: Record<string, unknown>) {
  const taken = takeApproval(run, "pay_x402", "x402", input);
  if ("refusal" in taken) return taken.refusal;
  const { product, quantity } = taken;

  const totalCents = product.priceCents * quantity;
  const balanceCents = await getOnchainUsdcCents();
  if (totalCents > balanceCents) {
    return { ok: false, error: `Insufficient balance: ${formatUsd(balanceCents)} available, ${formatUsd(totalCents)} needed.` };
  }

  // One x402 payment per unit.
  let paid = 0;
  let failure: string | undefined;
  let receipt: unknown;
  for (; paid < quantity; paid++) {
    try {
      const response = await fetchWithPayment(`${STORE_URL}${product.path}`);
      if (!response.ok) {
        failure = `Merchant returned HTTP ${response.status}.`;
        break;
      }
      receipt = await response.json();
    } catch (error) {
      if (!(error instanceof SpendControlError)) throw error;
      failure = `Blocked by the wallet's spend controls (${error.code}).`;
      break;
    }
  }
  if (paid > 0) {
    // The payments moved real USDC, so the on-chain balance drops by itself.
    invalidateBalanceCache();
    recordRunPurchase(run, product, paid);
    recordPurchase({
      item: paid > 1 ? `${paid} x ${product.name}` : product.name,
      amount: formatUsd(product.priceCents * paid),
      method: "x402",
    });
  }
  return {
    ok: paid === quantity,
    product: product.name,
    merchant: product.merchant,
    units_paid: paid,
    paid: formatUsd(product.priceCents * paid),
    ...(failure ? { error: failure } : { receipt }),
  };
}

async function issueCard(run: Run, input: Record<string, unknown>) {
  const taken = takeApproval(run, "issue_card", "card", input);
  if ("refusal" in taken) return taken.refusal;
  const { product, quantity } = taken;
  const result = await buyWithOneTimeCard(product, quantity);
  if (result.ok) recordRunPurchase(run, product, quantity);
  return {
    ...result,
    product: product.name,
    merchant: product.merchant,
    quantity,
    ...(result.ok ? { paid: formatUsd(product.priceCents * quantity) } : {}),
  };
}

export async function executeTool(run: Run, name: string, input: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "search_merchant": {
      const results = searchProducts(typeof input.query === "string" ? input.query : "");
      return results.length ? { results } : { results, note: "No product matched. Try different words." };
    }
    case "check_policy":
      return runCheckPolicy(run, input);
    case "pay_x402":
      return payX402(run, input);
    case "issue_card":
      return issueCard(run, input);
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

/** The caps, for showing to people. */
export const policyLimits = () => ({
  perPayment: { x402: formatUsd(POLICY.perPaymentCents.x402), card: formatUsd(POLICY.perPaymentCents.card) },
  perSession: formatUsd(POLICY.perSessionCents),
  approvedMerchants: POLICY.approvedMerchants.size,
  /** "one-time": a new Stripe card per order. "pool": single-use windows on one card (see one-time-card.ts). */
  cardMode: CARD_MODE,
});
