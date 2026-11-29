// One-time virtual cards from Stripe Issuing (test mode). Full card details live only
// in this module's memory: never log them, return them to the agent, or send them to
// any client other than the merchant checkout form filled by checkout-bot.ts.
import Stripe from "stripe";
import { checkoutUrl, findProduct, formatUsd, type Product } from "./catalog.js";
import { fillCheckout } from "./checkout-bot.js";
import { getOnchainUsdcCents, recordPurchase } from "./wallet.js";

type Outcome = "pending" | "approved" | "declined";

/** What a card is locked to. */
export type CardLock = { merchantId: string; amountCents: number };

type CardRecord = CardLock & {
  cardId: string;
  productId: string;
  quantity: number;
  merchant: string;
  last4: string;
  brand: string;
  cardholderName: string;
  // Secret fields, cleared after the checkout attempt.
  number: string;
  expiry: string; // MM/YY, as typed into the checkout form
  cvc: string;
  outcome: Outcome;
  declineReason?: string;
};

export class CardFlowError extends Error {}

const cardsById = new Map<string, CardRecord>();
const cardIdsByNumber = new Map<string, string>();

// The API version the Dashboard used when it accepted financial_account_v2 on card creation.
// The SDK types only allow its own pinned version, so this is typed as a plain string and cast.
const STRIPE_API_VERSION: string = "2025-06-30.basil";
type StripeConfig = NonNullable<ConstructorParameters<typeof Stripe>[1]>;

let stripe: Stripe | undefined;
export function getStripe() {
  if (!stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new CardFlowError("STRIPE_SECRET_KEY is not set in server/.env.");
    if (!/^(sk|rk)_test_/.test(key)) throw new CardFlowError("STRIPE_SECRET_KEY must be a test-mode key.");
    stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION as StripeConfig["apiVersion"] });
  }
  return stripe;
}

export async function findCardholder() {
  const id = process.env.STRIPE_CARDHOLDER_ID;
  if (id) return getStripe().issuing.cardholders.retrieve(id);
  const { data } = await getStripe().issuing.cardholders.list({ status: "active", limit: 1 });
  if (!data[0]) {
    throw new CardFlowError("No active Issuing cardholder found. Create one in the Stripe dashboard or set STRIPE_CARDHOLDER_ID.");
  }
  return data[0];
}

// The v2 financial account (fa_test_...) that funds the cards.
export function getFinancialAccountId() {
  const id = process.env.STRIPE_FINANCIAL_ACCOUNT_ID;
  if (!id) throw new CardFlowError("STRIPE_FINANCIAL_ACCOUNT_ID is not set in server/.env.");
  return id;
}

// financial_account_v2 isn't in the SDK's CardCreateParams type, but the API accepts it
// at STRIPE_API_VERSION (it's what the Dashboard sends), so it's added through this type.
export type CardCreateParamsV2 = Stripe.Issuing.CardCreateParams & { financial_account_v2: string };

// Stripe rate-limits how many cards an account may create (about 30 in a day in test mode,
// after which it refuses all new cards). A real one-time card per order is the default and
// is fine for normal use, but an evaluation makes more card purchases than that allows.
//
// ONE_TIME_CARD_MODE=pool (npm run store:eval) keeps ONE Stripe card and gives each order
// a single-use window on it instead: the card is switched on and its Stripe spending limit
// is set to exactly this order's total, the order is paid, and the card is switched off
// again. Between orders it is inactive and Stripe declines everything. The amount lock and
// the merchant lock are the same as for a freshly issued card; what differs is that the
// card number is reused from order to order.
export const CARD_MODE: "one-time" | "pool" = process.env.ONE_TIME_CARD_MODE === "pool" ? "pool" : "one-time";
const POOL_ROLE = "one-time-pool";
// Stripe applies a default 500 USD daily limit to a card with no daily limit of its own.
// The pooled card serves many orders a day, each still capped by its per-order limit.
const POOL_DAILY_LIMIT_CENTS = 2_000_000;
let poolCardId: string | undefined;

async function issueCard(product: Product, quantity: number): Promise<CardRecord> {
  const financialAccountId = getFinancialAccountId();
  const cardholder = await findCardholder();
  const amountCents = product.priceCents * quantity;
  const metadata = { product: product.id, merchant: product.merchantId, quantity: String(quantity) };
  // Amount lock: Stripe itself declines any authorization above the order total.
  const perOrder = { amount: amountCents, interval: "per_authorization" as const };

  let cardId: string;
  if (CARD_MODE === "pool") {
    if (!poolCardId) {
      const cards = await getStripe().issuing.cards.list({ cardholder: cardholder.id, limit: 100 });
      poolCardId = cards.data.find((c) => c.metadata.role === POOL_ROLE && c.status !== "canceled")?.id;
    }
    if (!poolCardId) {
      const params: CardCreateParamsV2 = {
        cardholder: cardholder.id,
        currency: "usd",
        type: "virtual",
        status: "inactive",
        financial_account_v2: financialAccountId,
        metadata: { role: POOL_ROLE },
      };
      poolCardId = (await getStripe().issuing.cards.create(params)).id;
    }
    // Open the single-use window: lock to this order, then switch the card on.
    await getStripe().issuing.cards.update(poolCardId, {
      status: "active",
      spending_controls: { spending_limits: [perOrder, { amount: POOL_DAILY_LIMIT_CENTS, interval: "daily" }] },
      metadata: { role: POOL_ROLE, ...metadata },
    });
    cardId = poolCardId;
  } else {
    const params: CardCreateParamsV2 = {
      cardholder: cardholder.id,
      currency: "usd",
      type: "virtual",
      status: "active",
      financial_account_v2: financialAccountId,
      spending_controls: { spending_limits: [perOrder] },
      metadata,
    };
    cardId = (await getStripe().issuing.cards.create(params)).id;
  }

  // number and cvc are only returned by "Retrieve a card" with expand.
  const card = await getStripe().issuing.cards.retrieve(cardId, { expand: ["number", "cvc"] });
  if (!card.number || !card.cvc) throw new CardFlowError("Stripe did not return the card details.");

  const record: CardRecord = {
    cardId: card.id,
    productId: product.id,
    quantity,
    merchantId: product.merchantId,
    merchant: product.merchant,
    amountCents,
    last4: card.last4,
    brand: card.brand,
    cardholderName: cardholder.name,
    number: card.number,
    expiry: `${String(card.exp_month).padStart(2, "0")}/${String(card.exp_year % 100).padStart(2, "0")}`,
    cvc: card.cvc,
    outcome: "pending",
  };
  cardsById.set(record.cardId, record);
  cardIdsByNumber.set(record.number, record.cardId);
  return record;
}

function clearSecrets(record: CardRecord) {
  cardIdsByNumber.delete(record.number);
  record.number = "";
  record.cvc = "";
  record.expiry = "";
}

// Ends a card's use: a one-time card is cancelled for good, the pooled card is switched off.
const cancelCard = (cardId: string) =>
  getStripe().issuing.cards.update(cardId, { status: CARD_MODE === "pool" ? "inactive" : "canceled" });

// The pooled card serves one order at a time.
let poolQueue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  if (CARD_MODE !== "pool") return work();
  const next = poolQueue.then(work, work);
  poolQueue = next.catch(() => {});
  return next;
}

// Only Stripe's and this module's error messages are passed on; anything else (e.g. a
// Playwright error) could echo what was typed into the form, so it gets a generic message.
export const safeErrorMessage = (error: unknown) =>
  error instanceof Stripe.errors.StripeError || error instanceof CardFlowError ? error.message : "checkout failed";

/**
 * Issues a one-time card locked to this order's total and merchant, pays at the
 * merchant's checkout with it, and cancels it. Returns only last4, brand, and the outcome.
 * The caller (tools.ts) is responsible for the policy check.
 */
export const buyWithOneTimeCard = (product: Product, quantity: number) => oneAtATime(() => buyOnce(product, quantity));

async function buyOnce(product: Product, quantity: number) {
  if (product.method !== "card") return { ok: false, error: `${product.name} cannot be bought with a card.` };
  const totalCents = product.priceCents * quantity;
  const balanceCents = await getOnchainUsdcCents();
  if (totalCents > balanceCents) {
    return { ok: false, error: `Insufficient balance: ${formatUsd(balanceCents)} available, ${formatUsd(totalCents)} needed.` };
  }

  let record: CardRecord | undefined;
  try {
    record = await issueCard(product, quantity);
    await fillCheckout(checkoutUrl(product, quantity), {
      name: record.cardholderName,
      number: record.number,
      expiry: record.expiry,
      cvc: record.cvc,
    });
  } catch (error) {
    console.error("One-time card purchase failed:", safeErrorMessage(error));
    return { ok: false, last4: record?.last4, brand: record?.brand, outcome: "error", error: safeErrorMessage(error) };
  } finally {
    if (record) {
      clearSecrets(record);
      if (record.outcome !== "approved") await cancelCard(record.cardId).catch(() => {});
    }
  }

  return {
    ok: record.outcome === "approved",
    last4: record.last4,
    brand: record.brand,
    lockedTo: { merchant: record.merchant, amount: formatUsd(record.amountCents) },
    outcome: record.outcome === "pending" ? "error" : record.outcome,
    ...(record.declineReason ? { declineReason: record.declineReason } : {}),
  };
}

/** Why a charge breaks a card's lock, or undefined if it is allowed. */
export function cardLockViolation(lock: CardLock, charge: { merchantId: string; amountCents: number }) {
  if (charge.merchantId !== lock.merchantId) return "merchant_not_allowed";
  if (charge.amountCents !== lock.amountCents) return "amount_not_allowed";
  return undefined;
}

/** Captures an approved authorization and returns the id of the resulting transaction. */
export async function capture(authorizationId: string) {
  const captured = await getStripe().testHelpers.issuing.authorizations.capture(authorizationId, { expand: ["transactions"] });
  const last = captured.transactions.at(-1);
  return typeof last === "string" ? last : last?.id;
}

/** Refunds a captured test transaction, returning the money to the Issuing test balance. */
export const refundTransaction = (transactionId: string) => getStripe().testHelpers.issuing.transactions.refund(transactionId);

export type CheckoutInput = { number: string; /** MM/YY */ expiry: string; cvc: string; productId: string; quantity: number };

// Called by a merchant's checkout route with the submitted card fields.
export async function chargeAtCheckout({ number, expiry, cvc, productId, quantity }: CheckoutInput) {
  const cardId = cardIdsByNumber.get(number.replace(/\s/g, ""));
  const record = cardId ? cardsById.get(cardId) : undefined;
  const product = findProduct(productId);
  if (!record || !product) {
    return { approved: false, reason: "card_not_recognized" };
  }
  const decline = (reason: string) => {
    record.outcome = "declined";
    record.declineReason = reason;
    return { approved: false, reason };
  };
  if (record.expiry !== expiry.trim() || record.cvc !== cvc.trim()) return decline("verification_failed");

  // Merchant lock. Stripe's card controls can cap the amount but cannot name one merchant,
  // so this check stands in for a real-time authorization webhook, which is where a
  // production issuer would compare the merchant on the authorization with the card's lock.
  const amountCents = product.priceCents * quantity;
  const violation = cardLockViolation(record, { merchantId: product.merchantId, amountCents });
  if (violation) return decline(violation);

  // This stands in for the card network: Stripe test-mode Issuing cards only work inside
  // this Stripe account, so the merchant charges the card with Stripe's test-helper
  // authorization API instead of a real payment processor.
  const authorization = await getStripe().testHelpers.issuing.authorizations.create({
    card: record.cardId,
    amount: amountCents,
    currency: "usd",
    merchant_data: { name: product.merchant },
  });
  if (!authorization.approved) return decline(authorization.request_history.at(-1)?.reason ?? "declined");
  const transactionId = await capture(authorization.id);
  await cancelCard(record.cardId);

  // The USDC funding of this card is simulated: Stripe charges its own test-mode balance,
  // and no USDC moves on-chain, so the on-chain balance doesn't drop for card purchases.
  recordPurchase({
    item: quantity > 1 ? `${quantity} x ${product.name}` : product.name,
    amount: formatUsd(amountCents),
    method: "One-time card",
  });
  record.outcome = "approved";
  return { approved: true, transactionId };
}
