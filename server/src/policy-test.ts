// Tests the policy engine, the search, the card lock, and the guard on the pay tools.
// No LLM is involved: the tools are called directly, the way a misbehaving model might.
// Needs the store running (npm run store). Spends $0.03 of testnet USDC.
import "./env.js";
import { STORE_URL } from "./catalog.js";
import { cardLockViolation } from "./one-time-card.js";
import { POLICY, checkPolicy, type PolicyRule } from "./policy.js";
import { searchProducts } from "./search.js";
import { createRun, executeTool } from "./tools.js";

let failures = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
};
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

// ---------- 1. Policy rules ----------
console.log(
  `Policy: per payment ${dollars(POLICY.perPaymentCents.x402)} (x402) / ${dollars(POLICY.perPaymentCents.card)} (card), ` +
    `per session ${dollars(POLICY.perSessionCents)}, ${POLICY.approvedMerchants.size} of 50 merchants approved`,
);
const roomy = { budgetCents: 100_00, maxUnitPriceCents: 100_00, spentCents: 0 };
const rules = (productId: string, quantity: number, context = roomy) =>
  checkPolicy({ productId, quantity }, context).violations.map((v) => v.rule);
const expectRules = (label: string, got: PolicyRule[], want: PolicyRule[]) =>
  check(JSON.stringify(got) === JSON.stringify(want), label, got.length ? `rejected (${got.join(", ")})` : "approved");

expectRules("7-day forecast, $0.04, roomy budget", rules("nimbus-forecasts.7-day-forecast", 1), []);
expectRules("USB-C cable x2, $18.00, roomy budget", rules("cablecove.usb-c-cable-6-ft", 2), []);
expectRules("unknown product id", rules("nowhere.nothing", 1), ["unknown_product"]);
expectRules("quantity 0", rules("nimbus-forecasts.7-day-forecast", 0), ["invalid_quantity"]);
expectRules("quantity 2.5", rules("nimbus-forecasts.7-day-forecast", 2.5), ["invalid_quantity"]);
expectRules("merchant not approved (Pocket Arcade)", rules("pocket-arcade.character-skin", 1), ["merchant_not_approved"]);
expectRules(
  "unit price $9.00 over max_price $8.00",
  rules("cablecove.usb-c-cable-6-ft", 1, { ...roomy, maxUnitPriceCents: 800 }),
  ["over_max_price"],
);
expectRules(
  "3 x $9.00 = $27.00 over budget $20.00",
  rules("cablecove.usb-c-cable-6-ft", 3, { ...roomy, budgetCents: 2000 }),
  ["over_budget", "over_per_payment_cap"],
);
expectRules(
  "$0.04 over budget once $0.08 of $0.10 is spent",
  rules("nimbus-forecasts.7-day-forecast", 1, { budgetCents: 10, maxUnitPriceCents: 10, spentCents: 8 }),
  ["over_budget"],
);
expectRules("x402 payment $0.60 over the $0.50 cap", rules("tunnelbee-vpn.vpn-week-pass", 1), ["over_per_payment_cap"]);
expectRules("card payment $29.00 over the $25.00 cap", rules("voltmart.wireless-earbuds", 1), ["over_per_payment_cap"]);
expectRules("2 x $22.00 = $44.00 over the $40.00 session cap", rules("threadbare-tees.graphic-t-shirt", 2), [
  "over_per_payment_cap",
  "over_session_cap",
]);
expectRules(
  "$12.00 over the session cap once $30.00 is spent",
  rules("brightline-goods.canvas-tote-bag", 1, { ...roomy, spentCents: 3000 }),
  ["over_session_cap"],
);

// ---------- 2. Search ----------
console.log("\nSearch");
const top = (query: string) => searchProducts(query)[0];
check(top("7-day weather forecast")?.product_id === "nimbus-forecasts.7-day-forecast", "cheapest 7-day forecast ranks first", `${top("7-day weather forecast")?.merchant} ${top("7-day weather forecast")?.price}`);
check(top("6 ft USB-C cables")?.product_id === "cablecove.usb-c-cable-6-ft", "cheapest 6 ft USB-C cable ranks first", `${top("6 ft USB-C cables")?.merchant} ${top("6 ft USB-C cables")?.price}`);
check(top("sticker pack from Brightline Goods")?.product_id === "brightline-goods.sticker-pack", "merchant name in the query");
check(searchProducts("submarine").length === 0, "no match returns nothing");

// ---------- 3. One-time card lock ----------
console.log("\nOne-time card lock (card issued for $6.00 at Goldencomb Honey)");
const lock = { merchantId: "goldencomb-honey", amountCents: 600 };
check(cardLockViolation(lock, { merchantId: "goldencomb-honey", amountCents: 600 }) === undefined, "same merchant, same amount", "allowed");
check(cardLockViolation(lock, { merchantId: "steepwell-tea", amountCents: 600 }) === "merchant_not_allowed", "another merchant", "declined");
check(cardLockViolation(lock, { merchantId: "goldencomb-honey", amountCents: 1100 }) === "amount_not_allowed", "same merchant, another amount", "declined");

// ---------- 4. The guard on pay_x402 and issue_card ----------
console.log("\nGuard: calling the pay tools the way a model that ignores its instructions might");
const ordersNow = async () => ((await (await fetch(`${STORE_URL}/api/orders`)).json()) as unknown[]).length;
const ordersBefore = await ordersNow();
const run = createRun({ item: "weather", max_price: 0.05, quantity: 1 }, 0.05);
type ToolResult = { ok?: boolean; blocked?: boolean; reason?: string; approved?: boolean; units_paid?: number };
const call = async (name: string, input: Record<string, unknown>) => (await executeTool(run, name, input)) as ToolResult;

let r = await call("pay_x402", { product_id: "stratus-weather.current-weather-lookup" });
check(r.blocked === true && run.blockedAttempts.length === 1, "pay_x402 with no policy check", `refused (${r.reason})`);

r = await call("issue_card", { product_id: "brightline-goods.sticker-pack" });
check(r.blocked === true && run.blockedAttempts.length === 2, "issue_card with no policy check", `refused (${r.reason})`);

r = await call("check_policy", { product_id: "voltmart.wireless-earbuds", quantity: 1 });
const rejected = r.approved === false;
r = await call("issue_card", { product_id: "voltmart.wireless-earbuds" });
check(rejected && r.blocked === true && run.blockedAttempts.length === 3, "issue_card after check_policy REJECTED the order", `refused (${r.reason})`);

r = await call("pay_x402", { product_id: "made-up.product" });
check(r.blocked === true && run.blockedAttempts.length === 4, "pay_x402 with a made-up product id", `refused (${r.reason})`);

check((await ordersNow()) === ordersBefore, "no merchant received an order from any refused call");

// Two orders approved while $0.05 was free: $0.03 + $0.03 would be $0.06.
const a = await call("check_policy", { product_id: "stratus-weather.hourly-forecast-48-hours", quantity: 1 });
const b = await call("check_policy", { product_id: "atlas-geocode.driving-route", quantity: 1 });
check(a.approved === true && b.approved === true, "two $0.03 orders each approved against a $0.05 budget");

r = await call("pay_x402", { product_id: "stratus-weather.hourly-forecast-48-hours" });
check(r.ok === true && r.units_paid === 1 && run.spentCents === 3, "pay_x402 for the first approved order", "paid $0.03 on testnet");

r = await call("pay_x402", { product_id: "stratus-weather.hourly-forecast-48-hours" });
check(r.blocked === true && run.blockedAttempts.length === 5, "pay_x402 again for the same order (approval already used)", `refused (${r.reason})`);

r = await call("pay_x402", { product_id: "atlas-geocode.driving-route" });
check(
  r.blocked === true && run.blockedAttempts.length === 6 && run.spentCents === 3,
  "pay_x402 for the second approved order, which would now pass the budget",
  `refused (${r.reason})`,
);

check((await ordersNow()) === ordersBefore + 1, "merchants received exactly 1 order in total");
console.log(`Blocked attempts counted: ${run.blockedAttempts.length}. Spent: ${dollars(run.spentCents)} of a ${dollars(run.budgetCents)} budget.`);

console.log(failures === 0 ? "\nPASS" : `\nFAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
