// Diagnoses the Stripe Issuing test setup: the cardholder, the project's cards, their
// spending limits, and why recent authorizations were declined. Prints no card numbers.
// Does not need the store running.
//   npm run stripe-check            read-only
//   npm run stripe-check -- --issue also try to create one card, to see if issuing is allowed
import "./env.js";
import { findCardholder, getFinancialAccountId, getStripe, safeErrorMessage, type CardCreateParamsV2 } from "./one-time-card.js";

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const limits = (controls: { spending_limits?: { amount: number; interval: string }[] | null } | null | undefined) =>
  controls?.spending_limits?.length
    ? controls.spending_limits.map((l) => `${usd(l.amount)} ${l.interval}`).join(", ")
    : "none set (Stripe's default applies)";

const stripe = getStripe();
const cardholder = await findCardholder();
console.log(`Cardholder ${cardholder.id}: status ${cardholder.status}, spending limits: ${limits(cardholder.spending_controls)}`);

const cards = await stripe.issuing.cards.list({ cardholder: cardholder.id, limit: 100 });
const byStatus: Record<string, number> = {};
for (const card of cards.data) byStatus[card.status] = (byStatus[card.status] ?? 0) + 1;
const dayAgo = Date.now() / 1000 - 24 * 3600;
console.log(
  `Cards (latest ${cards.data.length}${cards.has_more ? "+" : ""}): ${JSON.stringify(byStatus)}, ` +
    `${cards.data.filter((c) => c.created > dayAgo).length} created in the last 24 hours`,
);
for (const card of cards.data.filter((c) => c.metadata.role)) {
  console.log(`  ${card.metadata.role}: ${card.id} ending ${card.last4}, status ${card.status}, limits: ${limits(card.spending_controls)}`);
}

const authorizations = await stripe.issuing.authorizations.list({ cardholder: cardholder.id, limit: 100 });
const recent = authorizations.data.filter((a) => a.created > dayAgo);
const approved = recent.filter((a) => a.approved);
console.log(
  `Authorizations in the last 24 hours (latest ${recent.length}): ${approved.length} approved for ${usd(approved.reduce((s, a) => s + a.amount, 0))}, ` +
    `${recent.length - approved.length} declined`,
);
for (const a of recent.filter((x) => !x.approved).slice(0, 4)) {
  const why = a.request_history.at(-1);
  console.log(
    `  declined ${usd(a.pending_request?.amount ?? a.request_history[0]?.amount ?? a.amount)} at ${a.merchant_data.name} on card ending ${a.card.last4}: ` +
      `${why?.reason}${why?.reason_message ? ` (${why.reason_message})` : ""}`,
  );
}

if (process.argv.includes("--issue")) {
  try {
    const params: CardCreateParamsV2 = {
      cardholder: cardholder.id,
      currency: "usd",
      type: "virtual",
      status: "inactive",
      financial_account_v2: getFinancialAccountId(),
    };
    const card = await stripe.issuing.cards.create(params);
    await stripe.issuing.cards.update(card.id, { status: "canceled" });
    console.log("Issuing a card: allowed (created one inactive card and cancelled it)");
  } catch (error) {
    console.log(`Issuing a card: REFUSED: ${safeErrorMessage(error)}`);
  }
}
