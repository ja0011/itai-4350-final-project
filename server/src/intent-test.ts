// Checks intent parsing. Does not need the store running.
//   npm run intent                          retry logic with scripted answers, then live samples
//   npm run intent -- "two day passes" 1    parse one request with a $1.00 budget
import "./env.js";
import { MAX_RETRIES, parseIntent, type Complete, type Intent } from "./intent.js";

const [request, budget] = process.argv.slice(2);
if (request) {
  const result = await parseIntent(request, Number(budget ?? 5));
  console.log(JSON.stringify(result.ok ? { intent: result.intent, attempts: result.attempts.length } : result, null, 2));
  process.exit(result.ok ? 0 : 1);
}

let failures = 0;
const check = (ok: boolean, label: string, detail: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${detail}`);
};

// ---------- Part 1: retry logic, with scripted answers instead of the model ----------
console.log(`Retry logic (scripted answers, no API calls). MAX_RETRIES = ${MAX_RETRIES}`);

const scripted = (answers: string[]) => {
  const prompts: string[] = [];
  const complete: Complete = async (prompt) => {
    prompts.push(prompt);
    return answers[Math.min(prompts.length, answers.length) - 1];
  };
  return { complete, prompts };
};
const good = '{"item":"usb-c cable","max_price":10,"quantity":2}';

{
  const { complete, prompts } = scripted([good]);
  const r = await parseIntent("two usb-c cables under $10", 25, complete);
  check(r.ok && prompts.length === 1, "valid first answer", `accepted after ${prompts.length} call`);
}
{
  const { complete, prompts } = scripted(['{"item":"usb-c cable","max_price":-3,"quantity":2.5}', good]);
  const r = await parseIntent("two usb-c cables under $10", 25, complete);
  check(
    r.ok && prompts.length === 2 && prompts[1].includes("max_price must be greater than 0"),
    "negative price and fractional quantity",
    `rejected, retried with the reasons, accepted after ${prompts.length} calls`,
  );
}
{
  const { complete, prompts } = scripted(["Sure! Here is the order.", '{"item":"","max_price":10,"quantity":1}', good]);
  const r = await parseIntent("two usb-c cables under $10", 25, complete);
  check(r.ok && prompts.length === 3, "not JSON, then empty item", `accepted on the last allowed call (${prompts.length})`);
}
{
  const { complete, prompts } = scripted(['{"item":"usb-c cable","max_price":40,"quantity":1}']);
  const r = await parseIntent("a usb-c cable under $40", 25, complete);
  check(
    !r.ok && prompts.length === 1 + MAX_RETRIES,
    "max_price above the budget every time",
    `gave up after ${prompts.length} calls: ${r.ok ? "" : r.error}`,
  );
}
{
  const { complete, prompts } = scripted(['{"item":"cable","max_price":5,"quantity":1,"note":"extra"}']);
  const r = await parseIntent("a cable", 5, complete);
  check(!r.ok && prompts.length === 1 + MAX_RETRIES, "unexpected extra field", `gave up after ${prompts.length} calls`);
}

// ---------- Part 2: the real model ----------
console.log("\nLive parsing with the model");
const samples: { request: string; budget: number; expect: Intent }[] = [
  { request: "Buy a 7-day weather forecast", budget: 0.1, expect: { item: "7-day weather forecast", max_price: 0.1, quantity: 1 } },
  { request: "I need two 6 ft USB-C cables, no more than $10 each", budget: 25, expect: { item: "6 ft USB-C cable", max_price: 10, quantity: 2 } },
  { request: "get me three premium podcast episodes", budget: 1, expect: { item: "premium podcast episode", max_price: 1, quantity: 3 } },
  { request: "Cheapest stock photo you can find for under 12 cents", budget: 0.5, expect: { item: "stock photo", max_price: 0.12, quantity: 1 } },
  { request: "a dozen sticker packs from Brightline Goods", budget: 40, expect: { item: "sticker pack from Brightline Goods", max_price: 40, quantity: 12 } },
  { request: "wireless earbuds, I can spend up to $50", budget: 20, expect: { item: "wireless earbuds", max_price: 20, quantity: 1 } },
];
for (const sample of samples) {
  const started = Date.now();
  const r = await parseIntent(sample.request, sample.budget);
  const got = r.ok ? r.intent : undefined;
  // The item is free text, so only the numbers are compared exactly here.
  const ok = !!got && got.max_price === sample.expect.max_price && got.quantity === sample.expect.quantity;
  check(
    ok,
    `"${sample.request}" (budget $${sample.budget.toFixed(2)})`,
    `${r.ok ? JSON.stringify(got) : r.error}, ${r.attempts.length} call(s), ${Date.now() - started} ms`,
  );
}

console.log(failures === 0 ? "\nPASS" : `\nFAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
