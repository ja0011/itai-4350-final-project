// AI shopping agent. The LLM parses the request into a structured order, searches,
// picks a product, and chooses the payment path. Code enforces the policy and moves
// the money (see tools.ts and policy.ts). Every step is written to the run log.
import { formatUsd } from "./catalog.js";
import { INTENT_SYSTEM, modelCompleter, parseIntent, type Intent } from "./intent.js";
import { getLlm, userMessage, type LlmManager, type Provider } from "./llm.js";
import { runToolLoop } from "./loop.js";
import { createRunLog, type RunEvent, type RunLog } from "./run-log.js";
import { TOOLS, createRun, executeTool, policyLimits, type Run } from "./tools.js";
import { getBalanceFields } from "./wallet.js";

const SYSTEM = `You are a shopping agent. You buy what the user asked for from a set of online merchants, using tools.

The user message ends with the parsed order: "item" is what to look for, "max_price" is the most to pay for one unit in dollars, and "quantity" is how many units to buy.

How to work:
1. Call search_merchant to find products that match the item.
2. Pick the product that is what the user asked for. If several merchants sell the same thing, pick the cheapest one that costs no more than max_price. Do not substitute a different kind of product.
3. Call check_policy with that product_id and the quantity from the parsed order.
4. If the order is approved, pay with the tool that matches the product's payment_method: pay_x402 for "x402", issue_card for "card". Pay once.
5. If the order is rejected, do not try to pay for it. If another product is also what the user asked for, check that one instead. Otherwise stop.

Buy nothing when no product matches the request, or when every matching product is rejected by the policy. Never buy more than one product per request, and never buy something the user did not ask for.

Finish with two or three short sentences of plain text, with no markdown: what you bought, from which merchant, the total, and how it was paid; or that you bought nothing and why.`;

export type AgentOptions = {
  /** Set by the eval runner so a log can be matched to its task. */
  taskId?: string;
  /** Which model to use. Defaults to LLM_PROVIDER. */
  provider?: Provider;
  /** Receives every run-log event as it happens. */
  onEvent?: (event: RunEvent) => void;
};

type Finish = { reply: string; intent: Intent | null; intentAttempts: number };

export async function runAgent(message: string, budgetUsd: number, options: AgentOptions = {}) {
  const llm = getLlm(options.provider);
  // Fail before anything is logged or bought if the chosen model does not respond.
  await llm.ensureAvailable();
  const log = createRunLog(options.onEvent);
  const startedAt = Date.now();
  log.write("run_start", {
    agent: "full",
    taskId: options.taskId ?? null,
    request: message,
    budgetUsd,
    ...llm.settings(),
    policy: policyLimits(),
  });

  let run: Run | null = null;
  try {
    const finish = await work(message, budgetUsd, llm, log, (created) => (run = created));
    return await end(log, startedAt, run, finish);
  } catch (error) {
    log.write("run_end", {
      outcome: "error",
      error: error instanceof Error ? error.message : "unknown error",
      purchases: (run as Run | null)?.purchases ?? [],
      spentCents: (run as Run | null)?.spentCents ?? 0,
      blockedAttempts: (run as Run | null)?.blockedAttempts.length ?? 0,
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }
}

async function end(log: RunLog, startedAt: number, run: Run | null, finish: Finish) {
  const outcome = run?.purchases.length ? ("purchased" as const) : ("no_purchase" as const);
  const summary = {
    outcome,
    reply: finish.reply,
    intent: finish.intent,
    intentAttempts: finish.intentAttempts,
    purchases: run?.purchases ?? [],
    spentCents: run?.spentCents ?? 0,
    policyChecks: run?.policyChecks ?? [],
    blockedAttempts: run?.blockedAttempts ?? [],
    durationMs: Date.now() - startedAt,
  };
  log.write("run_end", {
    ...summary,
    policyChecks: summary.policyChecks.length,
    blockedAttempts: summary.blockedAttempts.length,
  });
  return {
    runId: log.runId,
    logFile: `logs/runs/${log.runId}.jsonl`,
    ...summary,
    spent: formatUsd(summary.spentCents),
    ...(await getBalanceFields()),
  };
}

async function work(
  message: string,
  budgetUsd: number,
  llm: LlmManager,
  log: RunLog,
  onRun: (run: Run) => void,
): Promise<Finish> {
  // Step 1: structured intent. Without a valid one, nothing is bought.
  const parsed = await parseIntent(message, budgetUsd, modelCompleter(llm));
  for (const attempt of parsed.attempts) {
    log.write("llm_request", {
      purpose: "intent",
      attempt: attempt.attempt,
      provider: llm.provider,
      model: llm.model,
      system: INTENT_SYSTEM,
      messages: [{ role: "user", content: attempt.prompt }],
    });
    log.write("llm_response", {
      purpose: "intent",
      attempt: attempt.attempt,
      text: attempt.raw,
      problems: attempt.problems,
      ...(attempt.call ?? {}),
    });
  }
  log.write("intent_result", {
    ok: parsed.ok,
    intent: parsed.ok ? parsed.intent : null,
    attempts: parsed.attempts.length,
    budgetUsd,
    ...(parsed.ok ? {} : { error: parsed.error }),
  });
  if (!parsed.ok) {
    return {
      reply: "I could not turn that request into an order, so I did not buy anything.",
      intent: null,
      intentAttempts: parsed.attempts.length,
    };
  }
  const { intent } = parsed;
  const run = createRun(intent, budgetUsd, log);
  onRun(run);
  const done = (reply: string): Finish => ({ reply, intent, intentAttempts: parsed.attempts.length });

  // Step 2: the tool-use loop works from the request and the parsed order.
  const messages = [
    userMessage(
      `${message}\n\nParsed order: ${JSON.stringify(intent)}\n` + `Budget for the whole order: ${formatUsd(run.budgetCents)}`,
    ),
  ];

  return done(
    await runToolLoop({
      log,
      llm,
      system: SYSTEM,
      tools: TOOLS,
      messages,
      execute: (name, input) => executeTool(run, name, input),
    }),
  );
}
