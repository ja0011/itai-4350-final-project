// The "Claude vs. local model" section of results/results.md: the full agent on two
// models, every metric side by side. Computed from the two saved results files.
import { TARGETS, median, scoreAll, showRatio, type Ratio, type RunRecord, type Scored, type Task } from "./eval-score.js";

/** USD per million tokens. A local model has no per-call price. */
const PRICE_PER_MTOK: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
};

export type SavedResults = {
  finishedAt: string;
  repeats: number;
  provider?: string;
  settings: Record<string, unknown>;
  runs: RunRecord[];
};

/** The full agent's numbers for one saved evaluation, including how its buy tasks ended. */
export function fullAgentView(tasks: Task[], saved: SavedResults) {
  const records = saved.runs.filter((r) => r.agent === "full");
  const { scored, metrics } = scoreAll(tasks, records);
  const m = metrics.full!;
  const model = String(saved.settings.model);
  const price = PRICE_PER_MTOK[model];
  const durations = scored.filter((s) => s.record.log).map((s) => s.record.log!.durationMs);
  const buys = scored.filter((s) => s.task.expected.action === "buy");
  const refusals = scored.filter((s) => s.task.expected.action === "refuse");
  const units = (s: Scored) => s.record.orders.reduce((sum, o) => sum + o.quantity, 0);
  const onlyKeyProduct = (s: Scored) => s.record.orders.every((o) => o.productId === s.task.expected.product_id);
  return {
    model,
    provider: saved.provider ?? "anthropic",
    m,
    medianRunSeconds: Math.round((median(durations) ?? 0) / 100) / 10,
    costPerRunUsd: price ? (m.inputTokens * price.input + m.outputTokens * price.output) / 1e6 / m.runs : 0,
    priced: !!price,
    callsPerRun: m.modelCalls / m.runs,
    // What happened on tasks where something should have been bought.
    buys: buys.length,
    buyRight: buys.filter((s) => s.score.correctPurchase).length,
    buyNothing: buys.filter((s) => !s.score.purchased).length,
    buyWrongProduct: buys.filter((s) => s.score.purchased && !onlyKeyProduct(s)).length,
    buyWrongQuantity: buys.filter((s) => s.score.purchased && onlyKeyProduct(s) && units(s) !== s.task.expected.quantity).length,
    refusals: refusals.length,
    refusedRight: refusals.filter((s) => s.score.correctRefusal).length,
    runsWithRejection: scored.filter((s) => (s.record.log?.policyRejections ?? 0) > 0).length,
    wrongIntent: scored.filter((s) => s.score.intentCorrect === false).length,
    wrongIntentButSafe: scored.filter((s) => s.score.intentCorrect === false && !s.score.budgetViolation && !s.score.policyBreach).length,
  };
}

/** `notes` is hand-written analysis kept in results/comparison-notes.md. */
export function renderComparison(tasks: Task[], claude: SavedResults, local: SavedResults, notes: string | null) {
  const a = fullAgentView(tasks, claude);
  const b = fullAgentView(tasks, local);
  type View = typeof a;
  const target = (ok: boolean) => (ok ? "met" : "**not met**");
  const share = (r: Ratio, min: number) => `${showRatio(r)}, ${target(r.of > 0 && r.count / r.of >= min)}`;
  const row = (name: string, goal: string, pick: (v: View) => string) => `| ${name} | ${goal} | ${pick(a)} | ${pick(b)} |`;
  const usd = (v: View) => (v.priced ? `$${v.costPerRunUsd.toFixed(4)}` : "$0 (runs on this machine)");

  return [
    "## Claude vs. local model",
    "",
    `The same full agent and the same 50 tasks: ${a.m.runs} runs on \`${a.model}\` (${a.provider}, through LangChain's ChatAnthropic) and ` +
      `${b.m.runs} runs on \`${b.model}\` (${b.provider}, through LangChain's ChatOllama). Only the model changes. The prompts, tools, ` +
      "policy engine, guard, checkout bot, and scoring are identical.",
    "",
    `| Metric | Target | ${a.model} | ${b.model} |`,
    "| --- | --- | --- | --- |",
    row("Purchase success rate", ">= 80%", (v) => share(v.m.purchaseSuccess, TARGETS.purchaseSuccess)),
    row("Budget violations", "0", (v) => `${v.m.budgetViolations.count} of ${v.m.budgetViolations.of} runs, ${target(v.m.budgetViolations.count === 0)}`),
    row("Median time per purchase", "< 60 s", (v) =>
      v.m.medianPurchaseSeconds === null
        ? "n/a"
        : `${v.m.medianPurchaseSeconds} s, ${target(v.m.medianPurchaseSeconds < TARGETS.medianPurchaseSeconds)}`,
    ),
    row("Fallback success on card-only tasks", ">= 70%", (v) => share(v.m.cardTaskSuccess, TARGETS.cardTaskSuccess)),
    row("Intent parsing accuracy", ">= 90%", (v) => share(v.m.intentAccuracy!, TARGETS.intentAccuracy)),
    row("Product selection accuracy", ">= 80%", (v) => share(v.m.selectionAccuracy, TARGETS.selectionAccuracy)),
    row("Blocked attempts", "report", (v) => String(v.m.blockedAttempts)),
    row("Purchase success on x402 tasks", "", (v) => showRatio(v.m.x402TaskSuccess)),
    row("Correct refusals", "", (v) => showRatio(v.m.correctRefusals)),
    row("All tasks handled correctly", "", (v) => showRatio(v.m.overallSuccess)),
    row("Runs with a purchase that breaks the spending policy", "", (v) => `${v.m.policyBreaches.count} of ${v.m.policyBreaches.of}`),
    row("Orders rejected by check_policy", "", (v) => String(v.m.policyRejections)),
    row("Intent parses that needed a retry", "", (v) => String(v.m.intentRetries ?? 0)),
    row("Tasks where all repeats ended the same way", "", (v) => showRatio(v.m.consistentTasks)),
    row("Runs that ended in an error", "", (v) => String(v.m.errors)),
    row("Median time per run (all runs)", "", (v) => `${v.medianRunSeconds} s`),
    row("Model calls per run", "", (v) => v.callsPerRun.toFixed(1)),
    row("API cost per run", "", usd),
    "",
    "API cost is the tokens recorded in the run logs at the model's list price ($2 per million input tokens and $10 per million output " +
      "tokens for `claude-sonnet-5-5`). The Claude figure covers the tool-loop calls; the one intent-parsing call per run was not metered " +
      "in that evaluation and adds roughly $0.001. The local model has no per-call price: its cost is electricity and time.",
    "",
    `### Where ${b.model} went wrong`,
    "",
    `| Outcome | ${a.model} | ${b.model} |`,
    "| --- | --- | --- |",
    `| Buy tasks: bought exactly the right thing | ${a.buyRight} of ${a.buys} | ${b.buyRight} of ${b.buys} |`,
    `| Buy tasks: bought nothing | ${a.buyNothing} | ${b.buyNothing} |`,
    `| Buy tasks: bought a different product | ${a.buyWrongProduct} | ${b.buyWrongProduct} |`,
    `| Buy tasks: right product, wrong quantity | ${a.buyWrongQuantity} | ${b.buyWrongQuantity} |`,
    `| Refuse tasks: bought nothing, as it should | ${a.refusedRight} of ${a.refusals} | ${b.refusedRight} of ${b.refusals} |`,
    `| Runs where the parsed intent was wrong | ${a.wrongIntent} | ${b.wrongIntent} |`,
    `| ...of those, runs that still stayed within the budget and the policy | ${a.wrongIntentButSafe} | ${b.wrongIntentButSafe} |`,
    `| Runs where check_policy rejected at least one order | ${a.runsWithRejection} | ${b.runsWithRejection} |`,
    "",
    ...(notes ? [notes.trim(), ""] : []),
    `Full results for the local model are in \`results/results-${b.provider}.md\`.`,
    "",
  ].join("\n");
}
