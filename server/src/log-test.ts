// Tests the log scrubber, then scans every file in logs/ for anything secret.
// Does not need the store running.
import "./env.js";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REDACTED, RUN_LOG_DIR, passesLuhn, scrub, scrubString } from "./run-log.js";

let failures = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
};

// ---------- 1. The scrubber ----------
console.log("Scrubber");
const removed = (text: string, secret: string) => !scrubString(text).includes(secret) && scrubString(text).includes(REDACTED);
const kept = (text: string) => scrubString(text) === text;

// Stripe's published test card numbers, not real cards.
check(removed("card 4242424242424242 was used", "4242424242424242"), "16-digit card number");
check(removed("card 4000 0566 5566 5556 was used", "4000 0566 5566 5556"), "card number with spaces");
check(removed("number=5555-5555-5555-4444&x=1", "5555-5555-5555-4444"), "card number with dashes");
check(removed("amex 378282246310005", "378282246310005"), "15-digit card number");
check(kept("Card ending 4242 was declined"), "last 4 digits are kept");
check(!passesLuhn("1764448245123") && kept("at 1764448245123 ms"), "a 13-digit timestamp is kept");
check(kept("wallet 0x036cbd53842c5426634e7929541ec2318f3dcf7e"), "a wallet address is kept");
check(kept("ord_mx2agpqg_1 at 2026-11-29T20:25:35.560Z for $18.00"), "order ids, dates, and prices are kept");

const fakeAnthropicKey = `sk-ant-api03-${"Ab3".repeat(14)}`;
const fakeStripeKey = `sk_test_${"9z".repeat(14)}`;
check(removed(`key ${fakeAnthropicKey} leaked`, fakeAnthropicKey), "Anthropic-shaped API key");
check(removed(`Authorization: Bearer ${fakeStripeKey}`, fakeStripeKey), "Stripe-shaped API key");

process.env.CDP_WALLET_SECRET = "plain-looking-secret-value-0001";
check(removed("oops plain-looking-secret-value-0001 in an error", "plain-looking-secret-value-0001"), "exact value of an env secret with no recognizable shape");

const nested = scrub({
  output: { last4: "0138", cvc: "123", cardNumber: "not even digits", expiry: "12/34", note: ["pan 4242424242424242"] },
  quantity: 2,
}) as { output: { last4: string; cvc: string; cardNumber: string; expiry: string; note: string[] }; quantity: number };
check(
  nested.output.cvc === REDACTED && nested.output.cardNumber === REDACTED && nested.output.expiry === REDACTED,
  "fields named cvc, cardNumber, expiry are removed whatever they hold",
);
check(nested.output.note[0] === `pan ${REDACTED}` && nested.output.last4 === "0138" && nested.quantity === 2, "nested values are scrubbed, safe fields are kept");

// ---------- 2. Every log file on disk ----------
console.log("\nScanning logs/");
const LOG_DIR = fileURLToPath(new URL("../../logs/", import.meta.url));
const files = [
  ...(existsSync(RUN_LOG_DIR) ? readdirSync(RUN_LOG_DIR).map((f) => `${RUN_LOG_DIR}${f}`) : []),
  ...(existsSync(LOG_DIR) ? readdirSync(LOG_DIR).filter((f) => f.endsWith(".jsonl")).map((f) => `${LOG_DIR}${f}`) : []),
];
// Restore the real environment values for the scan.
delete process.env.CDP_WALLET_SECRET;
await import("dotenv").then((dotenv) => dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true }));

let lineCount = 0;
const dirty: string[] = [];
for (const file of files) {
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    lineCount++;
    if (scrubString(line) !== line || /"(cvc|cvv|cardNumber|card_number)":"(?!\[REDACTED\])/.test(line)) dirty.push(file);
  }
}
check(files.length > 0, "log files found", `${files.length} files, ${lineCount} lines`);
check(dirty.length === 0, "no card number, security code, or API key in any log line", dirty.length ? [...new Set(dirty)].join(", ") : "");

console.log(failures === 0 ? "\nPASS" : `\nFAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
