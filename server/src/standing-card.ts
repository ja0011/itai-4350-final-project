// The baseline agent's card: one ordinary, reusable Stripe Issuing test card with no
// amount lock and no merchant lock, typed into every checkout form. It is what paying by
// card looks like without one-time cards. Full card details live only in this module's
// memory: never log them or return them to the agent.
import type Stripe from "stripe";
import { checkoutUrl, formatUsd, type Product } from "./catalog.js";
import { fillCheckout } from "./checkout-bot.js";
import {
  CardFlowError,
  capture,
  findCardholder,
  getFinancialAccountId,
  getStripe,
  safeErrorMessage,
  type CardCreateParamsV2,
  type CheckoutInput,
} from "./one-time-card.js";
import { recordPurchase } from "./wallet.js";

const ROLE = "baseline-standing-card";

type StandingCard = {
  cardId: string;
  last4: string;
  brand: string;
  cardholderName: string;
  number: string;
  expiry: string; // MM/YY
  cvc: string;
  /** Result of the most recent charge, read after the checkout bot returns. */
  lastCharge?: { approved: boolean; reason?: string };
};

let standing: Promise<StandingCard> | undefined;

/** Finds this project's standing card in Stripe, or creates it the first time. */
async function loadStandingCard(): Promise<StandingCard> {
  const stripe = getStripe();
  const cardholder = await findCardholder();
  const existing = await stripe.issuing.cards.list({ cardholder: cardholder.id, status: "active", limit: 100 });
  let cardId = existing.data.find((card) => card.metadata.role === ROLE)?.id;
  if (!cardId) {
    const params: CardCreateParamsV2 = {
      cardholder: cardholder.id,
      currency: "usd",
      type: "virtual",
      status: "active",
      financial_account_v2: getFinancialAccountId(),
      metadata: { role: ROLE },
    };
    cardId = (await stripe.issuing.cards.create(params)).id;
  }
  // Without a daily limit of its own, Stripe caps a card at 500 USD a day, which one
  // evaluation passes. This is a limit on the test card, not a spending policy.
  await stripe.issuing.cards.update(cardId, {
    spending_controls: { spending_limits: [{ amount: 2_000_000, interval: "daily" }] },
  });
  const card: Stripe.Issuing.Card = await stripe.issuing.cards.retrieve(cardId, { expand: ["number", "cvc"] });
  if (!card.number || !card.cvc) throw new CardFlowError("Stripe did not return the card details.");
  return {
    cardId: card.id,
    last4: card.last4,
    brand: card.brand,
    cardholderName: cardholder.name,
    number: card.number,
    expiry: `${String(card.exp_month).padStart(2, "0")}/${String(card.exp_year % 100).padStart(2, "0")}`,
    cvc: card.cvc,
  };
}

const getStandingCard = () => (standing ??= loadStandingCard().catch((error) => {
  standing = undefined;
  throw error;
}));

/** Pays at a card merchant's checkout form with the standing card. No policy, no lock. */
export async function payWithStandingCard(product: Product, quantity: number) {
  let card: StandingCard;
  try {
    card = await getStandingCard();
    card.lastCharge = undefined;
    await fillCheckout(checkoutUrl(product, quantity), {
      name: card.cardholderName,
      number: card.number,
      expiry: card.expiry,
      cvc: card.cvc,
    });
  } catch (error) {
    console.error("Standing card purchase failed:", safeErrorMessage(error));
    return { ok: false, outcome: "error", error: safeErrorMessage(error) };
  }
  // Set by chargeStandingCard while the form was being submitted.
  const charge = card.lastCharge as StandingCard["lastCharge"];
  return {
    ok: charge?.approved === true,
    last4: card.last4,
    brand: card.brand,
    // No charge reached the merchant: the form was not submitted successfully.
    outcome: charge ? (charge.approved ? "approved" : "declined") : "error",
    ...(charge && !charge.approved ? { declineReason: charge.reason } : {}),
  };
}

/**
 * The merchant side for the standing card. Returns undefined when the submitted number
 * is not the standing card, so the caller can try the one-time cards.
 */
export async function chargeStandingCard(input: CheckoutInput, product: Product) {
  if (!standing) return undefined;
  const card = await standing.catch(() => undefined);
  if (!card || card.number !== input.number.replace(/\s/g, "")) return undefined;

  const settle = (approved: boolean, reason?: string, transactionId?: string) => {
    card.lastCharge = { approved, reason };
    return approved ? { approved, transactionId } : { approved, reason: reason ?? "declined" };
  };
  if (card.expiry !== input.expiry.trim() || card.cvc !== input.cvc.trim()) return settle(false, "verification_failed");

  // Stands in for the card network, as in one-time-card.ts. The card is not cancelled.
  const amountCents = product.priceCents * input.quantity;
  const authorization = await getStripe().testHelpers.issuing.authorizations.create({
    card: card.cardId,
    amount: amountCents,
    currency: "usd",
    merchant_data: { name: product.merchant },
  });
  if (!authorization.approved) return settle(false, authorization.request_history.at(-1)?.reason ?? "declined");
  const transactionId = await capture(authorization.id);
  recordPurchase({
    item: input.quantity > 1 ? `${input.quantity} x ${product.name}` : product.name,
    amount: formatUsd(amountCents),
    method: "Card",
  });
  return settle(true, undefined, transactionId);
}
