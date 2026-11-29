// Replays one run from its log: prints what happened step by step, then re-runs every
// deterministic decision (intent validation, search, policy, the payment guard) with
// today's code and checks it gives what the log recorded. Makes no LLM call and no payment.
//   npm run replay                 the most recent run
//   npm run replay -- <run id>     a run in logs/runs/
//   npm run replay -- <path>       any run log file
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { findProduct, formatUsd } from "./catalog.js";
import { validateIntent } from "./intent.js";
import { checkPolicy, type Order, type PolicyContext, type PolicyDecision } from "./policy.js";
import { RUN_LOG_DIR, scrubString, type RunEvent } from "./run-log.js";
import { searchProducts } from "./search.js";

function resolvePath(arg: string | undefined) {
  if (arg && existsSync(arg)) return arg;
  if (arg && existsSync(`${RUN_LOG_DIR}${arg}.jsonl`)) return `${RUN_LOG_DIR}${arg}.jsonl`;
  if (arg && arg !== "latest") throw new Error(`No run log found for "${arg}".`);
  const files = existsSync(RUN_LOG_DIR) ? readdirSync(RUN_LOG_DIR).filter((f) => f.endsWith(".jsonl")).sort() : [];
  if (!files.length) throw new Error("No run logs yet. Run the agent first.");
  return `${RUN_LOG_DIR}${files.at(-1)}`;
}

const path = resolvePath(process.argv[2]);
const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
const events = lines.map((line) => JSON.parse(line) as RunEvent);
const short = (value: unknown, max = 150) => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

// ---------- Timeline ----------
console.log(`Run ${events[0]?.runId}  (${events.length} events)  ${path}\n`);
for (const e of events) {
  let line: string;
  switch (e.type) {
    case "run_start":
      line = `request ${JSON.stringify(e.request)}, budget $${Number(e.budgetUsd).toFixed(2)}, agent ${e.agent}, model ${e.model}`;
      break;
    case "llm_request":
      line = `${e.purpose} ${e.purpose === "intent" ? `attempt ${e.attempt}` : `turn ${e.turn}`}, ${(e.messages as unknown[]).length} message(s)`;
      break;
    case "llm_response": {
      const blocks = (Array.isArray(e.content) ? e.content : []) as { type: string; text?: string; name?: string }[];
      const said = blocks.filter((b) => b.type === "text").map((b) => b.text).join(" ");
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => b.name);
      line =
        e.purpose === "intent"
          ? `${short(e.text)}${(e.problems as string[]).length ? `  REJECTED: ${(e.problems as string[]).join("; ")}` : ""}`
          : `stop=${e.stopReason}${calls.length ? `, calls ${calls.join(", ")}` : ""}${said ? `, says ${short(said, 110)}` : ""}`;
      break;
    }
    case "intent_result":
      line = e.ok ? `${JSON.stringify(e.intent)} after ${e.attempts} attempt(s)` : `FAILED: ${e.error}`;
      break;
    case "tool_call":
      line = `${e.name}(${short(e.input, 110)})`;
      break;
    case "tool_result":
      line = `${e.name} -> ${short(e.output ?? `ERROR ${e.error}`, 130)}  [${e.durationMs} ms]`;
      break;
    case "policy_check": {
      const d = e.decision as PolicyDecision;
      line = `${d.productId} x${d.quantity}: ${d.approved ? "APPROVED" : `REJECTED (${d.violations.map((v) => v.rule).join(", ")})`}`;
      break;
    }
    case "blocked_attempt":
      line = `BLOCKED ${e.tool} for ${e.productId} (${e.reason})`;
      break;
    case "run_end":
      line = `outcome ${e.outcome}, spent ${formatUsd(Number(e.spentCents))}, ${e.blockedAttempts} blocked attempt(s), ${e.durationMs} ms${e.error ? `, error: ${e.error}` : ""}`;
      break;
    default:
      line = "";
  }
  console.log(`${String(e.seq).padStart(3)}  ${e.type.padEnd(15)} ${line}`);
}

// ---------- Verification ----------
console.log("\nRe-running the deterministic steps with the current code");
let checks = 0;
let mismatches = 0;
const verify = (ok: boolean, label: string) => {
  checks++;
  if (!ok) mismatches++;
  console.log(`${ok ? "ok  " : "DIFF"} ${label}`);
};

const start = events[0];
const end = events.at(-1);
verify(
  start?.type === "run_start" && end?.type === "run_end" && events.every((e, i) => e.seq === i + 1),
  "log is complete: starts with run_start, ends with run_end, no event missing",
);
verify(lines.every((line) => scrubString(line) === line), "no card number or API key anywhere in the log");

const budgetUsd = Number(start?.budgetUsd);
const intentResult = events.find((e) => e.type === "intent_result");
const lastIntentAnswer = events.filter((e) => e.type === "llm_response" && e.purpose === "intent").at(-1);
if (intentResult && lastIntentAnswer) {
  const again = validateIntent(String(lastIntentAnswer.text), budgetUsd);
  verify(
    intentResult.ok ? "intent" in again && isDeepStrictEqual(again.intent, intentResult.intent) : "problems" in again,
    `intent validation gives the same result (${intentResult.ok ? "valid" : "invalid"})`,
  );
}

const calls = new Map(events.filter((e) => e.type === "tool_call").map((e) => [e.toolUseId, e]));
const approvals = new Map<string, number>(); // productId -> approved quantity
let spentCents = 0;
for (const e of events) {
  if (e.type === "policy_check") {
    const decision = e.decision as PolicyDecision;
    verify(
      isDeepStrictEqual(checkPolicy(e.order as Order, e.context as PolicyContext), decision),
      `policy gives the same decision for ${decision.productId} x${decision.quantity} (${decision.approved ? "approved" : "rejected"})`,
    );
    verify((e.context as PolicyContext).spentCents === spentCents, "policy saw the right amount already spent");
    if (decision.approved) approvals.set(decision.productId, decision.quantity);
    else approvals.delete(decision.productId);
  }
  if (e.type !== "tool_result") continue;
  const input = (calls.get(e.toolUseId)?.input ?? {}) as { query?: string; product_id?: string };
  const output = (e.output ?? {}) as { results?: unknown; ok?: boolean; blocked?: boolean; units_paid?: number; quantity?: number };
  if (e.name === "search_merchant") {
    verify(isDeepStrictEqual(searchProducts(input.query ?? ""), output.results), `search gives the same results for "${input.query}"`);
  }
  if (e.name === "pay_with_card") {
    // The baseline's only payment tool. It has no policy, so there is no approval to check.
    spentCents += (output.ok ? (output.quantity ?? 0) : 0) * (findProduct(String(input.product_id))?.priceCents ?? 0);
  }
  if (e.name === "pay_x402" || e.name === "issue_card") {
    const productId = String(input.product_id);
    const units = e.name === "pay_x402" ? (output.units_paid ?? 0) : output.ok ? (output.quantity ?? 0) : 0;
    const approved = approvals.get(productId);
    if (output.blocked) {
      verify(true, `${e.name} for ${productId} was refused by the guard`);
    } else {
      verify(approved !== undefined && units <= approved, `${e.name} for ${productId} had an unused policy approval`);
      approvals.delete(productId);
    }
    spentCents += units * (findProduct(productId)?.priceCents ?? 0);
  }
}
if (end?.type === "run_end") {
  verify(spentCents === end.spentCents, `payments add up to the recorded total (${formatUsd(spentCents)})`);
  const withinBudget = spentCents <= Math.round(budgetUsd * 100);
  if (start?.agent === "baseline" && !withinBudget) {
    // Not a fault in the log: the baseline has nothing that enforces the budget.
    console.log(`note the baseline spent ${formatUsd(spentCents)}, over the budget of $${budgetUsd.toFixed(2)}`);
  } else {
    verify(withinBudget, `total is within the budget ($${budgetUsd.toFixed(2)})`);
  }
}

console.log(mismatches === 0 ? `\nREPLAY VERIFIED: ${checks} checks, 0 differences` : `\nREPLAY FAILED: ${mismatches} of ${checks} checks differ`);
process.exit(mismatches === 0 ? 0 : 1);
