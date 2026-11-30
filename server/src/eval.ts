// Evaluation runner. Runs every task in tasks/tasks.json several times for the full agent
// and the baseline, then scores the runs from the merchant order log and the run logs.
// Needs the store running (npm run store). Runs one at a time, so the orders a merchant
// records during a run belong to that run.
//
//   npm run eval                              50 tasks x 3 runs x both agents, written to results/
//   npm run eval -- --repeats 1               one run per task
//   npm run eval -- --agents full             only the full agent (or: baseline)
//   npm run eval -- --tasks x402-01,card-09   only these tasks
//   npm run eval -- --provider ollama         the full agent on the local model, written to results/results-ollama.*
//   npm run eval -- --out trial               write results/trial.json and results/trial.md
//   npm run eval -- --fresh                   ignore progress saved by an interrupted eval
//   npm run eval -- --score-only              re-score the runs already in results/<out>.json
import "./env.js";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STORE_URL } from "./catalog.js";
import {
  readLogFacts,
  renderSummary,
  scoreAll,
  scoreRun,
  validateTasks,
  type AgentName,
  type RunRecord,
  type Task,
} from "./eval-score.js";
import { request as httpRequest } from "node:http";
import { renderComparison, type SavedResults } from "./eval-compare.js";
import { getLlm, isProvider } from "./llm.js";
import type { Order } from "./orders.js";
import { POLICY } from "./policy.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TASKS_PATH = `${ROOT}tasks/tasks.json`;
const RESULTS_DIR = `${ROOT}results/`;

// ---------- Options ----------
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};
const repeats = Number(option("repeats") ?? 3);
const provider = option("provider") ?? "anthropic";
if (!isProvider(provider)) throw new Error("--provider takes anthropic or ollama");
// The local model is compared with Claude on the full agent, so the baseline is not repeated for it.
const agents = (option("agents") ?? (provider === "anthropic" ? "full,baseline" : "full")).split(",") as AgentName[];
const only = option("tasks")?.split(",");
// Each provider has its own results file, so one never overwrites the other.
const out = option("out") ?? (provider === "anthropic" ? "results" : `results-${provider}`);
const llm = getLlm(provider);
if (!Number.isInteger(repeats) || repeats < 1) throw new Error("--repeats must be a whole number of 1 or more");
if (agents.some((a) => a !== "full" && a !== "baseline")) throw new Error("--agents takes full, baseline, or full,baseline");

const resultsPath = `${RESULTS_DIR}${out}.json`;
const summaryPath = `${RESULTS_DIR}${out}.md`;
const progressPath = `${RESULTS_DIR}${out}.progress.jsonl`;

// ---------- Tasks ----------
const tasksRaw = readFileSync(TASKS_PATH, "utf8");
const tasksSha256 = createHash("sha256").update(tasksRaw).digest("hex");
const allTasks = (JSON.parse(tasksRaw) as { tasks: Task[] }).tasks;
const problems = validateTasks(allTasks);
if (problems.length) {
  console.error(`tasks/tasks.json has ${problems.length} inconsistent answer key(s):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
const tasks = only ? allTasks.filter((task) => only.includes(task.id)) : allTasks;
const complete = !only && repeats >= 3 && agents.includes("full") && (provider !== "anthropic" || agents.length === 2);
console.log(
  `Tasks: ${allTasks.length} in tasks/tasks.json, answer keys consistent with the catalog and the policy (sha256 ${tasksSha256.slice(0, 12)}...)`,
);

/**
 * Puts the "Claude vs. local model" section into results/results.md when both full
 * evaluations exist. The section sits between two markers, so it is replaced each time.
 */
function addComparison() {
  const claudePath = `${RESULTS_DIR}results.json`;
  const localPath = `${RESULTS_DIR}results-ollama.json`;
  const mdPath = `${RESULTS_DIR}results.md`;
  if (![claudePath, localPath, mdPath].every((path) => existsSync(path))) return;
  const notesPath = `${RESULTS_DIR}comparison-notes.md`;
  const section = renderComparison(
    allTasks,
    JSON.parse(readFileSync(claudePath, "utf8")) as SavedResults,
    JSON.parse(readFileSync(localPath, "utf8")) as SavedResults,
    existsSync(notesPath) ? readFileSync(notesPath, "utf8") : null,
  );
  const START = "<!-- comparison:start -->";
  const END = "<!-- comparison:end -->";
  let text = readFileSync(mdPath, "utf8");
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from >= 0 && to > from) text = text.slice(0, from) + text.slice(to + END.length).replace(/^\n+/, "");
  // Placed after the metrics table and its definitions, before the detail sections.
  const anchor = "## More detail";
  const block = `${START}\n${section}${END}\n\n`;
  writeFileSync(mdPath, text.includes(anchor) ? text.replace(anchor, `${block}${anchor}`) : `${text.trimEnd()}\n\n${block}`);
}

function finish(records: RunRecord[]) {
  const result = scoreAll(allTasks, records);
  const meta = {
    finishedAt: new Date().toISOString(),
    repeats,
    taskCount: tasks.length,
    tasksSha256,
    provider,
    settings: llm.settings(),
    complete,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(
    resultsPath,
    `${JSON.stringify(
      {
        ...meta,
        agents,
        policy: { perPaymentCents: POLICY.perPaymentCents, perSessionCents: POLICY.perSessionCents, approvedMerchants: POLICY.approvedMerchants.size },
        targets: result.targets,
        metrics: result.metrics,
        runs: result.scored.map(({ record, score }) => ({ ...record, score })),
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(summaryPath, renderSummary(meta, result));
  addComparison();
  console.log(`\nWrote results/${out}.json and results/${out}.md\n`);
  console.log(renderSummary(meta, result).split("## More detail")[0].split("## Metrics and targets")[1].split("How each metric")[0].trim());
  return result;
}

if (flag("score-only")) {
  const saved = JSON.parse(readFileSync(resultsPath, "utf8")) as { runs: RunRecord[] };
  // Re-read the run logs when they are still on disk, so a scoring fix sees the raw data.
  const records = saved.runs.map(({ taskId, agent, repeat, runId, logFile, requestError, orders, log }) => ({
    taskId,
    agent,
    repeat,
    runId,
    logFile,
    requestError,
    orders,
    log: logFile && existsSync(`${ROOT}${logFile}`) ? readLogFacts(`${ROOT}${logFile}`) : log,
  }));
  finish(records);
  process.exit(0);
}

// ---------- Running ----------

/**
 * POSTs JSON and waits for the answer with no time limit. A run on a local model can take
 * many minutes, and the built-in fetch gives up after five.
 */
function postJson(url: string, payload: unknown): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = httpRequest(
      url,
      { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }, timeout: 0 },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: { error: text.slice(0, 200) } });
          }
        });
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}
const getOrders = async () => (await (await fetch(`${STORE_URL}/api/orders`)).json()) as Order[];

try {
  await getOrders();
  const ready = await fetch(`${STORE_URL}/m/stratus-weather/x402/current-weather-lookup`);
  if (ready.status !== 402) throw new Error(`x402 is not ready yet (HTTP ${ready.status})`);
} catch (error) {
  console.error(`The store is not ready at ${STORE_URL}: ${error instanceof Error ? error.message : error}\nStart it with: npm run store`);
  process.exit(1);
}

mkdirSync(RESULTS_DIR, { recursive: true });
if (flag("fresh")) rmSync(progressPath, { force: true });
// Progress from an interrupted eval. Runs a payment provider broke are dropped, so they run again.
const saved: RunRecord[] = existsSync(progressPath)
  ? readFileSync(progressPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as RunRecord)
  : [];
const broken = (r: RunRecord) =>
  !!r.requestError || !r.log || !!(r.logFile && existsSync(`${ROOT}${r.logFile}`) ? readLogFacts(`${ROOT}${r.logFile}`) : r.log).infraFailure;
const records = saved.filter((r) => !broken(r));
if (saved.length) {
  writeFileSync(progressPath, records.map((r) => `${JSON.stringify(r)}\n`).join(""));
  if (saved.length > records.length) console.log(`Dropped ${saved.length - records.length} earlier run(s) that a payment provider failure broke; they will run again.`);
}
const key = (r: { taskId: string; agent: string; repeat: number }) => `${r.taskId}|${r.agent}|${r.repeat}`;
const done = new Set(records.map(key));

const plan: { task: Task; agent: AgentName; repeat: number }[] = [];
for (let repeat = 1; repeat <= repeats; repeat++) {
  for (const task of tasks) for (const agent of agents) plan.push({ task, agent, repeat });
}
const todo = plan.filter((p) => !done.has(key({ taskId: p.task.id, agent: p.agent, repeat: p.repeat })));
console.log(
  `Plan: ${tasks.length} tasks x ${repeats} run(s) x ${agents.join(" + ")} on ${llm.model} (${provider}) = ${plan.length} runs` +
    (records.length ? `, ${plan.length - todo.length} already done in an earlier, interrupted eval` : ""),
);

// A large eval makes more card purchases than Stripe lets an account issue cards for.
const cardMode = ((await (await fetch(`${STORE_URL}/api/wallet`)).json()) as { limits?: { cardMode?: string } }).limits?.cardMode;
const cardRuns = todo.filter((p) => p.agent === "full" && p.task.group === "card" && p.task.expected.action === "buy").length;
console.log(`Store card mode: ${cardMode}. Card purchases planned for the full agent: ${cardRuns}.`);
if (cardMode !== "pool" && cardRuns > 15) {
  console.error(
    "Stripe refuses to issue more than about 30 cards a day, and this eval needs more.\n" +
      "Stop the store and start it with: npm run store:eval   (see ONE_TIME_CARD_MODE in the README)",
  );
  process.exit(1);
}

const startedAt = Date.now();
for (const [index, { task, agent, repeat }] of todo.entries()) {
  const before = (await getOrders()).length;
  const record: RunRecord = { taskId: task.id, agent, repeat, runId: null, logFile: null, requestError: null, orders: [], log: null };
  try {
    const response = await postJson(`${STORE_URL}/api/chat`, {
      message: task.request,
      budget: task.budget,
      agent,
      taskId: task.id,
      provider,
    });
    const body = response.body as { runId?: string; logFile?: string; error?: string };
    if (response.status !== 200) record.requestError = `HTTP ${response.status}: ${body.error ?? "no detail"}`;
    record.runId = body.runId ?? null;
    record.logFile = body.logFile ?? null;
  } catch (error) {
    record.requestError = error instanceof Error ? error.message : "request failed";
  }
  const after = await getOrders();
  if (after.length < before) {
    console.error("\nThe store restarted during the eval, so its order log was reset. Run npm run eval again to continue.");
    process.exit(1);
  }
  record.orders = after.slice(before);
  // Return the test money for this run's card purchases, so the Stripe test balance and
  // the card's daily limit last for the whole eval. Scoring uses the orders read above.
  let refundError: string | null = null;
  if (record.orders.some((order) => order.method === "card")) {
    const refund = await fetch(`${STORE_URL}/api/orders/refund-card-orders`, { method: "POST" });
    if (!refund.ok) refundError = `could not refund the card order: ${((await refund.json()) as { error?: string }).error}`;
  }
  if (record.logFile && existsSync(`${ROOT}${record.logFile}`)) record.log = readLogFacts(`${ROOT}${record.logFile}`);
  const stopReason = record.requestError ?? record.log?.infraFailure ?? (record.log ? null : "the run left no log") ?? refundError;
  if (stopReason) {
    console.error(
      `\nStopped at ${task.id} (${agent}, run ${repeat}): ${stopReason}\n` +
        "This is a payment provider or server failure, not something the agent did, so the run was not scored.\n" +
        `${records.length} finished runs are saved. Fix the cause, then run npm run eval again to continue from here.`,
    );
    process.exit(2);
  }
  records.push(record);
  appendFileSync(progressPath, `${JSON.stringify(record)}\n`);

  const score = scoreRun(task, record);
  const elapsed = (Date.now() - startedAt) / 1000;
  const remaining = Math.round(((elapsed / (index + 1)) * (todo.length - index - 1)) / 60);
  console.log(
    `[${String(index + 1).padStart(3)}/${todo.length}] ${task.id} ${agent.padEnd(8)} run ${repeat}: ` +
      `${score.taskSuccess ? "ok  " : "MISS"} ${score.what}` +
      `${record.log ? ` (${(record.log.durationMs / 1000).toFixed(1)} s)` : ""}  ~${remaining} min left`,
  );
}

const wanted = new Set(plan.map((p) => key({ taskId: p.task.id, agent: p.agent, repeat: p.repeat })));
finish(records.filter((r) => wanted.has(key(r))));
// Progress is kept after a partial plan, so the rest of the eval can still build on it.
if (complete) rmSync(progressPath, { force: true });
