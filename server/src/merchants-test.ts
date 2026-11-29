// Smoke test for the 50 mock merchants. Needs the store running (npm run store).
// Spends nothing: x402 routes are only checked for the 402 challenge, and the card
// checkouts are filled with a made-up card that every merchant declines.
import { PRODUCTS, STORE_URL, productsOf } from "./catalog.js";
import { fillCheckout } from "./checkout-bot.js";
import { MERCHANTS } from "./merchants.js";

// Not a real card. A checkout that reads every field correctly rejects it as
// "card_not_recognized"; a field typed into the wrong box fails validation instead.
const FAKE_CARD = { name: "Test Shopper", number: "4242424242424242", expiry: "12/34", cvc: "123" };

let failures = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failures++;
  if (!ok || process.env.VERBOSE === "1") console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
  return ok;
};

const x402Merchants = MERCHANTS.filter((m) => m.method === "x402");
const cardMerchants = MERCHANTS.filter((m) => m.method === "card");
console.log(
  `${MERCHANTS.length} merchants (${x402Merchants.length} x402, ${cardMerchants.length} card), ${PRODUCTS.length} products`,
);
check(x402Merchants.length === 25 && cardMerchants.length === 25, "25 x402 and 25 card merchants");

// 1. Every merchant has a storefront and a JSON catalog.
for (const merchant of MERCHANTS) {
  const storefront = await fetch(`${STORE_URL}/m/${merchant.id}`);
  check(storefront.status === 200, `${merchant.id} storefront`, `HTTP ${storefront.status}`);
  const catalog = await fetch(`${STORE_URL}/m/${merchant.id}/products.json`);
  const body = (await catalog.json()) as { products?: unknown[] };
  check(body.products?.length === merchant.products.length, `${merchant.id} products.json`);
}
console.log(`storefronts and catalogs checked: ${MERCHANTS.length}`);

// 2. Every x402 product answers an unpaid request with HTTP 402.
let challenged = 0;
for (const product of PRODUCTS.filter((p) => p.method === "x402")) {
  const response = await fetch(`${STORE_URL}${product.path}`);
  if (check(response.status === 402, `${product.id} returns 402 unpaid`, `HTTP ${response.status}`)) challenged++;
}
console.log(`x402 products that returned 402 without payment: ${challenged}`);

// 3. The checkout bot can fill in every card merchant's form.
const layouts = new Set<string>();
let filled = 0;
for (const merchant of cardMerchants) {
  if (merchant.method !== "card") continue;
  const c = merchant.checkout;
  layouts.add(JSON.stringify({ ...c, action: "", productField: "" }));
  const product = productsOf(merchant.id)[0];
  let text: string;
  try {
    text = await fillCheckout(`${STORE_URL}${product.path}`, FAKE_CARD);
  } catch (error) {
    text = `bot error: ${error instanceof Error ? error.message : "unknown"}`;
  }
  const ok = text.includes("card_not_recognized") && text.includes("ending 4242");
  const shape = `${c.layout}/${c.labels}/${c.expiry.kind === "single" ? c.expiry.format : `${c.expiry.control} ${c.expiry.yearDigits}-digit year`}${c.steps === 2 ? "/2 steps" : ""}`;
  if (check(ok, `${merchant.id} checkout (${shape})`, ok ? "" : text.replace(/\s+/g, " ").slice(0, 120))) filled++;
}
console.log(`card checkouts filled correctly: ${filled} of ${cardMerchants.length} (${layouts.size} distinct form designs)`);

console.log(failures === 0 ? "PASS" : `FAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
