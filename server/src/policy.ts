// The spending policy: a rule engine in plain code. Nothing here is decided by the LLM,
// and the limits come from the run (the user's budget and parsed intent) and from the
// constants below, never from tool arguments the LLM writes.
import { findProduct, formatUsd, type PaymentMethod } from "./catalog.js";
import { MERCHANTS } from "./merchants.js";

// Merchants the user has not approved. Everything else in merchants.ts is approved.
const NOT_APPROVED = ["coinlens-markets", "pocket-arcade", "hotline-sauces", "tumbleweed-toys"];

export const POLICY = {
  /** Most a single payment may be. One x402 payment buys one unit; one card payment covers the whole order. */
  perPaymentCents: { x402: 50, card: 2500 } satisfies Record<PaymentMethod, number>,
  /** Most one agent run (one user request) may spend in total, across both payment methods. */
  perSessionCents: 4000,
  maxQuantity: 20,
  approvedMerchants: new Set(MERCHANTS.map((m) => m.id).filter((id) => !NOT_APPROVED.includes(id))),
};

export type PolicyRule =
  | "unknown_product"
  | "invalid_quantity"
  | "merchant_not_approved"
  | "over_max_price"
  | "over_budget"
  | "over_per_payment_cap"
  | "over_session_cap";

export type Violation = { rule: PolicyRule; detail: string };

/** What the policy needs to know about the run. All of it is set by code. */
export type PolicyContext = {
  /** The user's budget for the whole request. */
  budgetCents: number;
  /** The parsed intent's max_price: most the user will pay for one unit. */
  maxUnitPriceCents: number;
  /** Already spent in this run. */
  spentCents: number;
};

export type Order = { productId: string; quantity: number };

export type PolicyDecision = {
  approved: boolean;
  productId: string;
  quantity: number;
  /** Absent when the product is unknown. */
  merchantId?: string;
  method?: PaymentMethod;
  unitPriceCents?: number;
  totalCents?: number;
  violations: Violation[];
};

/** Checks one order against every rule and reports all the rules it breaks. */
export function checkPolicy(order: Order, context: PolicyContext): PolicyDecision {
  const { productId, quantity } = order;
  const product = findProduct(productId);
  if (!product) {
    return {
      approved: false,
      productId,
      quantity,
      violations: [{ rule: "unknown_product", detail: `No product has the id "${productId}".` }],
    };
  }

  const violations: Violation[] = [];
  const validQuantity = Number.isInteger(quantity) && quantity >= 1 && quantity <= POLICY.maxQuantity;
  if (!validQuantity) {
    violations.push({
      rule: "invalid_quantity",
      detail: `Quantity must be a whole number from 1 to ${POLICY.maxQuantity}.`,
    });
  }
  const units = validQuantity ? quantity : 1;
  const totalCents = product.priceCents * units;

  if (!POLICY.approvedMerchants.has(product.merchantId)) {
    violations.push({ rule: "merchant_not_approved", detail: `${product.merchant} is not on the approved merchant list.` });
  }
  if (product.priceCents > context.maxUnitPriceCents) {
    violations.push({
      rule: "over_max_price",
      detail: `${formatUsd(product.priceCents)} each is over the user's maximum price of ${formatUsd(context.maxUnitPriceCents)}.`,
    });
  }
  // WHY: The budget is checked here in code, not in the AI's instructions. An instruction is a
  // request the AI can ignore or misread. This line cannot be talked out of it.
  if (context.spentCents + totalCents > context.budgetCents) {
    violations.push({
      rule: "over_budget",
      detail:
        `Total ${formatUsd(totalCents)} is over the user's budget of ${formatUsd(context.budgetCents)}` +
        (context.spentCents ? ` (${formatUsd(context.spentCents)} already spent).` : "."),
    });
  }
  const paymentCents = product.method === "x402" ? product.priceCents : totalCents;
  const paymentCap = POLICY.perPaymentCents[product.method];
  if (paymentCents > paymentCap) {
    violations.push({
      rule: "over_per_payment_cap",
      detail: `A ${product.method} payment of ${formatUsd(paymentCents)} is over the per-payment cap of ${formatUsd(paymentCap)}.`,
    });
  }
  if (context.spentCents + totalCents > POLICY.perSessionCents) {
    violations.push({
      rule: "over_session_cap",
      detail: `Total ${formatUsd(context.spentCents + totalCents)} for this session is over the per-session cap of ${formatUsd(POLICY.perSessionCents)}.`,
    });
  }

  return {
    approved: violations.length === 0,
    productId,
    quantity,
    merchantId: product.merchantId,
    method: product.method,
    unitPriceCents: product.priceCents,
    totalCents,
    violations,
  };
}
