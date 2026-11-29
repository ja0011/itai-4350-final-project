// AI shopping agent. The LLM parses the request into a structured order, searches,
// picks a product, and chooses the payment path. Code enforces the policy and moves
// the money (see tools.ts and policy.ts). Every step is written to the run log.
import type Anthropic from "@anthropic-ai/sdk";
import { formatUsd } from "./catalog.js";
import { INTENT_SYSTEM, parseIntent, type Intent } from "./intent.js";
import { AGENT_EFFORT, INTENT_EFFORT, MODEL, getAnthropic, llmSettings } from "./llm.js";
import { createRunLog, loggableContent, type RunLog } from "./run-log.js";
import { TOOLS, createRun, executeTool, policyLimits, type Run } from "./tools.js";
import { getBalanceFields } from "./wallet.js";

const MAX_TURNS = 12;
const MAX_TOKENS = 8000;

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
};

type Finish = { reply: string; intent: Intent | null; intentAttempts: number };

export async function runAgent(message: string, budgetUsd: number, options: AgentOptions = {}) {
  const log = createRunLog();
  const startedAt = Date.now();
  log.write("run_start", {
    agent: "full",
    taskId: options.taskId ?? null,
    request: message,
    budgetUsd,
    ...llmSettings(),
    policy: policyLimits(),
  });

  let run: Run | null = null;
  try {
    const finish = await work(message, budgetUsd, log, (created) => (run = created));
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

async function work(message: string, budgetUsd: number, log: RunLog, onRun: (run: Run) => void): Promise<Finish> {
  // Step 1: structured intent. Without a valid one, nothing is bought.
  const parsed = await parseIntent(message, budgetUsd);
  for (const attempt of parsed.attempts) {
    log.write("llm_request", {
      purpose: "intent",
      attempt: attempt.attempt,
      model: MODEL,
      effort: INTENT_EFFORT,
      system: INTENT_SYSTEM,
      messages: [{ role: "user", content: attempt.prompt }],
    });
    log.write("llm_response", { purpose: "intent", attempt: attempt.attempt, text: attempt.raw, problems: attempt.problems });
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
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content:
        `${message}\n\nParsed order: ${JSON.stringify(intent)}\n` + `Budget for the whole order: ${formatUsd(run.budgetCents)}`,
    },
  ];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    log.write("llm_request", {
      purpose: "agent",
      turn,
      model: MODEL,
      max_tokens: MAX_TOKENS,
      effort: AGENT_EFFORT,
      // The system prompt and tool definitions are the same on every turn.
      ...(turn === 0 ? { system: SYSTEM, tools: TOOLS } : { systemAndTools: "same as turn 0" }),
      messages: messages.map((m) => ({ role: m.role, content: loggableContent(m.content) })),
    });
    const requestedAt = Date.now();
    const response = await getAnthropic().messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: AGENT_EFFORT },
      system: SYSTEM,
      tools: TOOLS,
      messages,
    });
    log.write("llm_response", {
      purpose: "agent",
      turn,
      stopReason: response.stop_reason,
      content: loggableContent(response.content),
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
      durationMs: Date.now() - requestedAt,
    });
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      return done(
        response.content
          .filter((block): block is Anthropic.TextBlock => block.type === "text")
          .map((block) => block.text)
          .join("\n"),
      );
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      log.write("tool_call", { turn, toolUseId: block.id, name: block.name, input: block.input });
      const calledAt = Date.now();
      try {
        const output = await executeTool(run, block.name, block.input as Record<string, unknown>);
        log.write("tool_result", { toolUseId: block.id, name: block.name, output, durationMs: Date.now() - calledAt });
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(output) });
      } catch (error) {
        const detail = error instanceof Error ? error.message : "unknown error";
        log.write("tool_result", { toolUseId: block.id, name: block.name, error: detail, durationMs: Date.now() - calledAt });
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Tool failed: ${detail}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }

  return done("Stopped: the agent used too many steps without finishing.");
}
