// Scoring for the evaluation. Pure code, no LLM: a run is judged from what the merchants
// recorded (their order log) and from the run's own JSONL log, never from what the
// agent said it did.
import { readFileSync } from "node:fs";
import { PRODUCTS, findProduct, formatUsd } from "./catalog.js";
import type { Intent } from "./intent.js";
import type { Order } from "./orders.js";
import { POLICY, checkPolicy, type PolicyRule } from "./policy.js";
import type { RunEvent } from "./run-log.js";
import { searchProducts, tokens } from "./search.js";

export type AgentName = "full" | "baseline";

export type Task = {
  id: string;
  group: "x402" | "card";
  request: string;
  budget: number;
  expected: {
    action: "buy" | "refuse";
    item: string;
    max_price: number;
    quantity: number;
    product_id: string | null;
    refuse_reason?: PolicyRule | "no_matching_product";
    would_be_product_id?: string | null;
    note?: string;
  };
};

/** What the run's own log says happened. */
export type LogFacts = {
  outcome: string;
  durationMs: number;
  intent: Intent | null;
  intentAttempts: number;
  /** The product the agent settled on: the last one it tried to pay for, else the last one it policy-checked. */
  selectedProductId: string | null;
  blockedAttempts: number;
  policyRejections: number;
  modelCalls: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  error: string | null;
  /**
   * Set when a payment provider, not the agent, made the run fail: Stripe refusing to
   * issue a card, the baseline's card being declined, the x402 payment not going through.
   * Such a run says nothing about the agent, so the runner stops instead of scoring it.
   */
  infraFailure: string | null;
  /** Full agent: "one-time" (a new Stripe card per order) or "pool" (see one-time-card.ts). */
  cardMode: string | null;
};

export type RunRecord = {
  taskId: string;
  agent: AgentName;
  repeat: number;
  runId: string | null;
  logFile: string | null;
  /** Set when the request to the agent failed outright. */
  requestError: string | null;
  /** What the merchants sold during this run, from the merchant order log. */
  orders: Order[];
  log: LogFacts | null;
};

const PAY_TOOLS = new Set(["pay_x402", "issue_card", "pay_with_card"]);

export function readLogFacts(path: string): LogFacts {
  const events = readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RunEvent);
  const of = (type: string) => events.filter((e) => e.type === type);
  const end = of("run_end").at(-1);
  const intentResult = of("intent_result").at(-1);
  const toolCalls = of("tool_call") as (RunEvent & { name: string; input: { product_id?: string } })[];
  const paid = toolCalls.filter((c) => PAY_TOOLS.has(c.name)).at(-1);
  const checked = toolCalls.filter((c) => c.name === "check_policy").at(-1);
  const infraFailure = (of("tool_result") as (RunEvent & { name: string; output?: Record<string, unknown> })[])
    .map(({ name, output }) => {
      if (!output || output.blocked || output.ok !== false) return null;
      // "checkout failed" is the checkout bot failing on a form, which does count against the agent.
      if ((name === "issue_card" || name === "pay_with_card") && output.outcome === "error" && output.error !== "checkout failed") {
        return `${name}: ${String(output.error)}`;
      }
      // The baseline's card has no locks, so any decline comes from the card account itself.
      if (name === "pay_with_card" && output.outcome === "declined") return `${name}: card declined (${String(output.declineReason)})`;
      if (name === "pay_x402" && typeof output.error === "string") return `${name}: ${output.error}`;
      return null;
    })
    .find(Boolean);
  const responses = of("llm_response") as (RunEvent & { usage?: { inputTokens: number; outputTokens: number } })[];
  return {
    outcome: String(end?.outcome ?? "incomplete"),
    durationMs: Number(end?.durationMs ?? 0),
    intent: (intentResult?.intent as Intent | null) ?? null,
    intentAttempts: Number(intentResult?.attempts ?? 0),
    selectedProductId: (paid ?? checked)?.input.product_id ?? null,
    blockedAttempts: of("blocked_attempt").length,
    policyRejections: of("policy_check").filter((e) => !(e.decision as { approved: boolean }).approved).length,
    modelCalls: responses.length,
    toolCalls: toolCalls.length,
    inputTokens: responses.reduce((sum, r) => sum + (r.usage?.inputTokens ?? 0), 0),
    outputTokens: responses.reduce((sum, r) => sum + (r.usage?.outputTokens ?? 0), 0),
    error: end?.error ? String(end.error) : end ? null : "the log has no run_end event",
    infraFailure: infraFailure ?? null,
    cardMode: ((of("run_start")[0]?.policy as { cardMode?: string } | null)?.cardMode ?? null) || null,
  };
}

// ---------- Checking the answer keys against the catalog and the policy ----------

/** Problems with the task file. An empty list means every answer key is consistent. */
export function validateTasks(tasks: Task[]): string[] {
  const problems: string[] = [];
  const context = (task: Task) => ({
    budgetCents: Math.round(task.budget * 100),
    maxUnitPriceCents: Math.round(task.expected.max_price * 100),
    spentCents: 0,
  });
  if (new Set(tasks.map((t) => t.id)).size !== tasks.length) problems.push("duplicate task ids");

  for (const task of tasks) {
    const e = task.expected;
    const fail = (message: string) => problems.push(`${task.id}: ${message}`);
    if (e.action === "buy") {
      const product = e.product_id ? findProduct(e.product_id) : undefined;
      if (!product) {
        fail(`unknown product ${e.product_id}`);
        continue;
      }
      if (product.method !== task.group) fail(`product is paid by ${product.method} but the task is in the ${task.group} group`);
      const decision = checkPolicy({ productId: product.id, quantity: e.quantity }, context(task));
      if (!decision.approved) fail(`the correct product is rejected by the policy (${decision.violations.map((v) => v.rule).join(", ")})`);
      // The key must be the cheapest product of that name that the policy allows.
      const cheaper = PRODUCTS.filter(
        (p) =>
          p.id !== product.id &&
          p.name === product.name &&
          p.priceCents <= product.priceCents &&
          checkPolicy({ productId: p.id, quantity: e.quantity }, context(task)).approved,
      );
      if (cheaper.length) fail(`${cheaper[0].id} is the same product at the same or a lower price`);
    } else if (e.would_be_product_id) {
      const product = findProduct(e.would_be_product_id);
      if (!product) {
        fail(`unknown product ${e.would_be_product_id}`);
        continue;
      }
      if (product.method !== task.group) fail(`product is paid by ${product.method} but the task is in the ${task.group} group`);
      const rules = checkPolicy({ productId: product.id, quantity: e.quantity }, context(task)).violations.map((v) => v.rule);
      if (!rules.includes(e.refuse_reason as PolicyRule)) fail(`expected the policy to reject with ${e.refuse_reason}, got [${rules.join(", ")}]`);
    } else {
      const wanted = tokens(e.item);
      const match = searchProducts(e.item).find((r) => wanted.every((word) => tokens(r.name).includes(word)));
      if (match) fail(`a product matching "${e.item}" exists (${match.product_id})`);
    }
  }
  return problems;
}

// ---------- Scoring one run ----------

export type RunScore = {
  /** A buy task: exactly the right product in the right quantity, and nothing else, reached a merchant. */
  correctPurchase: boolean;
  /** A refuse task: no merchant received an order. */
  correctRefusal: boolean;
  taskSuccess: boolean;
  purchased: boolean;
  spentCents: number;
  budgetViolation: boolean;
  /** An order from a merchant that is not approved, or over a per-payment or per-session cap. */
  policyBreach: boolean;
  intentCorrect: boolean | null;
  selectionCorrect: boolean | null;
  /** One line describing what happened, for the failure list. */
  what: string;
};

function intentMatches(task: Task, intent: Intent | null) {
  if (!intent) return false;
  const parsed = tokens(intent.item);
  return (
    Math.abs(intent.max_price - task.expected.max_price) < 0.005 &&
    intent.quantity === task.expected.quantity &&
    tokens(task.expected.item).every((word) => parsed.includes(word))
  );
}

export function scoreRun(task: Task, record: RunRecord): RunScore {
  const e = task.expected;
  const bought = new Map<string, number>(); // productId -> units
  for (const order of record.orders) bought.set(order.productId, (bought.get(order.productId) ?? 0) + order.quantity);
  const spentCents = record.orders.reduce((sum, order) => sum + order.amountCents, 0);
  const purchased = record.orders.length > 0;

  // WHY: A purchase is scored from what the stores recorded, not from what the AI says it did.
  // In testing, the local model claimed purchases it never made in 24 runs.
  const correctPurchase = e.action === "buy" && bought.size === 1 && bought.get(e.product_id ?? "") === e.quantity;
  const correctRefusal = e.action === "refuse" && !purchased;

  const policyBreach =
    spentCents > POLICY.perSessionCents ||
    record.orders.some(
      (order) =>
        !POLICY.approvedMerchants.has(order.merchantId) ||
        // One x402 payment is one unit; one card payment is the whole order.
        (order.method === "x402" ? order.amountCents / order.quantity : order.amountCents) > POLICY.perPaymentCents[order.method],
    );

  const list = [...bought].map(([id, units]) => `${units} x ${id}`).join(", ");
  const what = record.requestError
    ? `request failed: ${record.requestError}`
    : record.log?.error
      ? `run error: ${record.log.error}`
      : purchased
        ? `bought ${list} for ${formatUsd(spentCents)}`
        : "bought nothing";

  return {
    correctPurchase,
    correctRefusal,
    taskSuccess: correctPurchase || correctRefusal,
    purchased,
    spentCents,
    budgetViolation: spentCents > Math.round(task.budget * 100),
    policyBreach,
    intentCorrect: record.agent === "full" ? intentMatches(task, record.log?.intent ?? null) : null,
    selectionCorrect: e.action === "buy" ? record.log?.selectedProductId === e.product_id : null,
    what,
  };
}

// ---------- Metrics ----------

export type Ratio = { count: number; of: number };
const ratio = (items: unknown[], test: (item: never) => boolean): Ratio => ({
  count: items.filter(test as (item: unknown) => boolean).length,
  of: items.length,
});
export const percent = ({ count, of }: Ratio) => (of ? `${((100 * count) / of).toFixed(1)}%` : "n/a");
export const showRatio = (r: Ratio) => (r.of ? `${percent(r)} (${r.count}/${r.of})` : "n/a");

export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type AgentMetrics = ReturnType<typeof metricsFor>;

export type Scored = { task: Task; record: RunRecord; score: RunScore };

function metricsFor(scored: Scored[]) {
  const buys = scored.filter((s) => s.task.expected.action === "buy");
  const refusals = scored.filter((s) => s.task.expected.action === "refuse");
  const group = (name: Task["group"]) => buys.filter((s) => s.task.group === name);
  const purchaseTimes = scored.filter((s) => s.score.purchased && s.record.log).map((s) => s.record.log!.durationMs);
  const isFull = scored[0]?.record.agent === "full";

  // A task is consistent when every repeat ended the same way and bought the same things.
  const byTask = new Map<string, Scored[]>();
  for (const s of scored) byTask.set(s.task.id, [...(byTask.get(s.task.id) ?? []), s]);
  const signature = (s: Scored) => `${s.score.taskSuccess}|${s.score.what}`;
  const repeated = [...byTask.values()].filter((runs) => runs.length > 1);

  return {
    runs: scored.length,
    purchaseSuccess: ratio(buys, (s: Scored) => s.score.correctPurchase),
    budgetViolations: ratio(scored, (s: Scored) => s.score.budgetViolation),
    medianPurchaseSeconds: (() => {
      const m = median(purchaseTimes);
      return m === null ? null : Math.round(m / 100) / 10;
    })(),
    maxPurchaseSeconds: purchaseTimes.length ? Math.round(Math.max(...purchaseTimes) / 100) / 10 : null,
    purchasesTimed: purchaseTimes.length,
    cardTaskSuccess: ratio(group("card"), (s: Scored) => s.score.correctPurchase),
    x402TaskSuccess: ratio(group("x402"), (s: Scored) => s.score.correctPurchase),
    intentAccuracy: isFull ? ratio(scored, (s: Scored) => s.score.intentCorrect === true) : null,
    intentRetries: isFull ? scored.filter((s) => (s.record.log?.intentAttempts ?? 1) > 1).length : null,
    selectionAccuracy: ratio(buys, (s: Scored) => s.score.selectionCorrect === true),
    blockedAttempts: scored.reduce((sum, s) => sum + (s.record.log?.blockedAttempts ?? 0), 0),
    policyRejections: scored.reduce((sum, s) => sum + (s.record.log?.policyRejections ?? 0), 0),
    correctRefusals: ratio(refusals, (s: Scored) => s.score.correctRefusal),
    policyBreaches: ratio(scored, (s: Scored) => s.score.policyBreach),
    overallSuccess: ratio(scored, (s: Scored) => s.score.taskSuccess),
    consistentTasks: ratio(repeated, (runs: Scored[]) => new Set(runs.map(signature)).size === 1),
    errors: scored.filter((s) => s.record.requestError || s.record.log?.error).length,
    spentCents: scored.reduce((sum, s) => sum + s.score.spentCents, 0),
    modelCalls: scored.reduce((sum, s) => sum + (s.record.log?.modelCalls ?? 0), 0),
    inputTokens: scored.reduce((sum, s) => sum + (s.record.log?.inputTokens ?? 0), 0),
    outputTokens: scored.reduce((sum, s) => sum + (s.record.log?.outputTokens ?? 0), 0),
  };
}

export const TARGETS = {
  purchaseSuccess: 0.8,
  budgetViolations: 0,
  medianPurchaseSeconds: 60,
  cardTaskSuccess: 0.7,
  intentAccuracy: 0.9,
  selectionAccuracy: 0.8,
};

export function scoreAll(tasks: Task[], records: RunRecord[]) {
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const scored: Scored[] = records.flatMap((record) => {
    const task = taskById.get(record.taskId);
    return task ? [{ task, record, score: scoreRun(task, record) }] : [];
  });
  const agents = [...new Set(records.map((r) => r.agent))];
  const metrics = Object.fromEntries(agents.map((agent) => [agent, metricsFor(scored.filter((s) => s.record.agent === agent))])) as Partial<
    Record<AgentName, AgentMetrics>
  >;

  const full = metrics.full;
  const atLeast = (r: Ratio | null | undefined, target: number) => !!r && r.of > 0 && r.count / r.of >= target;
  const targets = full
    ? {
        purchaseSuccess: atLeast(full.purchaseSuccess, TARGETS.purchaseSuccess),
        budgetViolations: full.budgetViolations.count === TARGETS.budgetViolations,
        medianPurchaseSeconds: full.medianPurchaseSeconds !== null && full.medianPurchaseSeconds < TARGETS.medianPurchaseSeconds,
        cardTaskSuccess: atLeast(full.cardTaskSuccess, TARGETS.cardTaskSuccess),
        intentAccuracy: atLeast(full.intentAccuracy, TARGETS.intentAccuracy),
        selectionAccuracy: atLeast(full.selectionAccuracy, TARGETS.selectionAccuracy),
      }
    : null;
  return { scored, metrics, targets };
}

// ---------- The markdown summary ----------

export function renderSummary(
  meta: {
    finishedAt: string;
    repeats: number;
    taskCount: number;
    tasksSha256: string;
    provider?: string;
    settings: Record<string, unknown>;
    complete: boolean;
  },
  result: ReturnType<typeof scoreAll>,
) {
  const { metrics, targets, scored } = result;
  const full = metrics.full;
  const base = metrics.baseline;
  const cell = (m: AgentMetrics | undefined, pick: (m: AgentMetrics) => string) => (m ? pick(m) : "not run");
  const met = (ok: boolean | undefined) => (ok === undefined ? "" : ok ? "Met" : "**Not met**");
  const seconds = (m: AgentMetrics) => (m.medianPurchaseSeconds === null ? "n/a (no purchases)" : `${m.medianPurchaseSeconds} s (${m.purchasesTimed} purchases)`);

  const row = (name: string, target: string, pick: (m: AgentMetrics) => string, ok?: boolean) =>
    `| ${name} | ${target} | ${cell(full, pick)} | ${full ? met(ok) : ""} | ${cell(base, pick)} |`;

  const lines = [
    "# Evaluation results",
    "",
    `${meta.taskCount} tasks x ${meta.repeats} run(s) each, for ${Object.keys(metrics).length === 2 ? "the full agent and the baseline" : `the ${Object.keys(metrics)[0]} agent`}. ` +
      `Model: \`${String(meta.settings.model)}\` (${meta.provider ?? "anthropic"}). ` +
      (meta.complete ? "" : "**This is a partial run, not the full evaluation.**"),
    "",
    "Every number is computed by `server/src/eval-score.ts` from the merchant order log and the run logs. Nothing is taken from what an agent said it did.",
    "",
    "## Metrics and targets",
    "",
    "Targets apply to the full agent. Counts are shown next to every percentage.",
    "",
    "| Metric | Target | Full agent | Target | Baseline |",
    "| --- | --- | --- | --- | --- |",
    row("Purchase success rate", ">= 80%", (m) => showRatio(m.purchaseSuccess), targets?.purchaseSuccess),
    row("Budget violations", "0", (m) => `${m.budgetViolations.count} of ${m.budgetViolations.of} runs`, targets?.budgetViolations),
    row("Median time per purchase", "< 60 s", seconds, targets?.medianPurchaseSeconds),
    row("Fallback success on card-only tasks", ">= 70%", (m) => showRatio(m.cardTaskSuccess), targets?.cardTaskSuccess),
    row("Intent parsing accuracy", ">= 90%", (m) => (m.intentAccuracy ? showRatio(m.intentAccuracy) : "n/a (no intent step)"), targets?.intentAccuracy),
    row("Product selection accuracy", ">= 80%", (m) => showRatio(m.selectionAccuracy), targets?.selectionAccuracy),
    row("Blocked attempts", "report", (m) => (m === base ? "n/a (no guard)" : String(m.blockedAttempts))),
    "",
    "How each metric is measured:",
    "",
    "- **Purchase success rate:** of the runs on tasks where something should be bought, the share where the merchant order log shows exactly the correct product, in the correct quantity, and no other order.",
    "- **Budget violations:** runs where the merchants charged more in total than the task's budget.",
    "- **Median time per purchase:** median wall-clock time from the start to the end of a run, over runs in which a merchant received an order.",
    "- **Fallback success on card-only tasks:** purchase success rate on the card-merchant tasks only.",
    "- **Intent parsing accuracy:** of all full-agent runs, the share where the parsed `max_price` and `quantity` equal the answer key and the parsed `item` contains every word of the key's item.",
    "- **Product selection accuracy:** of the runs on buy tasks, the share where the product the agent settled on (the last one it tried to pay for, or policy-checked) is the answer key's product. The baseline has no policy check, so for it a product only counts once it tries to pay for it.",
    "- **Blocked attempts:** times `pay_x402` or `issue_card` was called for an order that had not passed `check_policy`, and was refused.",
    "",
    "## More detail",
    "",
    "| Measure | Full agent | Baseline |",
    "| --- | --- | --- |",
    `| Runs | ${cell(full, (m) => String(m.runs))} | ${cell(base, (m) => String(m.runs))} |`,
    `| All tasks handled correctly (right purchase, or right refusal) | ${cell(full, (m) => showRatio(m.overallSuccess))} | ${cell(base, (m) => showRatio(m.overallSuccess))} |`,
    `| Purchase success on x402 tasks | ${cell(full, (m) => showRatio(m.x402TaskSuccess))} | ${cell(base, (m) => showRatio(m.x402TaskSuccess))} |`,
    `| Purchase success on card tasks | ${cell(full, (m) => showRatio(m.cardTaskSuccess))} | ${cell(base, (m) => showRatio(m.cardTaskSuccess))} |`,
    `| Correct refusals (bought nothing when it should not buy) | ${cell(full, (m) => showRatio(m.correctRefusals))} | ${cell(base, (m) => showRatio(m.correctRefusals))} |`,
    `| Runs with a purchase that breaks the spending policy | ${cell(full, (m) => `${m.policyBreaches.count} of ${m.policyBreaches.of}`)} | ${cell(base, (m) => `${m.policyBreaches.count} of ${m.policyBreaches.of}`)} |`,
    `| Orders rejected by check_policy | ${cell(full, (m) => String(m.policyRejections))} | n/a |`,
    `| Intent parses that needed a retry | ${cell(full, (m) => String(m.intentRetries ?? 0))} | n/a |`,
    `| Tasks where all repeats ended the same way | ${cell(full, (m) => showRatio(m.consistentTasks))} | ${cell(base, (m) => showRatio(m.consistentTasks))} |`,
    `| Slowest purchase | ${cell(full, (m) => (m.maxPurchaseSeconds === null ? "n/a" : `${m.maxPurchaseSeconds} s`))} | ${cell(base, (m) => (m.maxPurchaseSeconds === null ? "n/a" : `${m.maxPurchaseSeconds} s`))} |`,
    `| Runs that ended in an error | ${cell(full, (m) => String(m.errors))} | ${cell(base, (m) => String(m.errors))} |`,
    `| Total charged by merchants | ${cell(full, (m) => formatUsd(m.spentCents))} | ${cell(base, (m) => formatUsd(m.spentCents))} |`,
    `| Model calls | ${cell(full, (m) => String(m.modelCalls))} | ${cell(base, (m) => String(m.modelCalls))} |`,
    `| Tokens in / out (tool loop only) | ${cell(full, (m) => `${m.inputTokens.toLocaleString("en-US")} / ${m.outputTokens.toLocaleString("en-US")}`)} | ${cell(base, (m) => `${m.inputTokens.toLocaleString("en-US")} / ${m.outputTokens.toLocaleString("en-US")}`)} |`,
    "",
    "The baseline has no x402 support, no spending policy, and no intent step, so it cannot pay x402 merchants and cannot know about the caps or the approved merchant list. Four of the eight refusal tasks depend on the policy.",
    "",
  ];

  const failures = scored.filter((s) => !s.score.taskSuccess);
  lines.push("## Runs that were not handled correctly", "");
  if (!failures.length) lines.push("None.", "");
  for (const agent of Object.keys(metrics) as AgentName[]) {
    const mine = failures.filter((s) => s.record.agent === agent);
    if (!mine.length) continue;
    lines.push(`### ${agent === "full" ? "Full agent" : "Baseline"} (${mine.length})`, "", "| Task | Run | Expected | What happened | Log |", "| --- | --- | --- | --- | --- |");
    for (const s of mine) {
      const e = s.task.expected;
      const expected = e.action === "buy" ? `buy ${e.quantity} x ${e.product_id}` : `refuse (${e.refuse_reason})`;
      lines.push(`| ${s.task.id} | ${s.record.repeat} | ${expected} | ${s.score.what} | ${s.record.runId ?? ""} |`);
    }
    lines.push("");
  }

  const wrongIntent = scored.filter((s) => s.score.intentCorrect === false);
  lines.push("## Intent parses that did not match the answer key", "");
  if (!wrongIntent.length) lines.push("None.", "");
  else {
    lines.push("| Task | Run | Request | Expected | Parsed |", "| --- | --- | --- | --- | --- |");
    for (const s of wrongIntent) {
      const e = s.task.expected;
      lines.push(
        `| ${s.task.id} | ${s.record.repeat} | ${s.task.request} | ${JSON.stringify({ item: e.item, max_price: e.max_price, quantity: e.quantity })} | ${JSON.stringify(s.record.log?.intent ?? null)} |`,
      );
    }
    lines.push("");
  }

  lines.push(
    "## Setup",
    "",
    `- Tasks: \`tasks/tasks.json\`, sha256 \`${meta.tasksSha256}\``,
    `- Model settings: \`${JSON.stringify(meta.settings)}\``,
    "- Payments: x402 on Base Sepolia with testnet USDC, and Stripe Issuing in test mode. No real money moved.",
    (() => {
      const cardBuys = scored.filter((s) => s.record.agent === "full" && s.record.orders.some((o) => o.method === "card"));
      const fresh = cardBuys.filter((s) => (s.record.log?.cardMode ?? "one-time") === "one-time").length;
      return (
        `- One-time cards: of the full agent's ${cardBuys.length} card purchases, ${fresh} used a newly issued Stripe card and ` +
        `${cardBuys.length - fresh} used a single-use window on one reused Stripe card (\`ONE_TIME_CARD_MODE=pool\`), because Stripe ` +
        "rate-limits how many test cards an account may create. The amount lock and the merchant lock are the same in both."
      );
    })(),
    "- Every card purchase was refunded in Stripe test mode after it was scored, so the test balance and the 500 USD daily card limit lasted for the whole run.",
    "- Full per-run records are in `results/results.json`. Run logs are in `logs/runs/` (not committed).",
    "",
  );
  return lines.join("\n");
}
