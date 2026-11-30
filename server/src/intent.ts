// Intent parsing: the LLM turns a shopping request and a budget into a structured
// order, {item, max_price, quantity}. The output is validated with zod, and a
// rejected answer is sent back with the reasons for up to MAX_RETRIES retries.
import { z } from "zod";
import { getLlm, userMessage, type LlmManager, type LlmResponse } from "./llm.js";

export const MAX_RETRIES = 2;
export const MAX_QUANTITY = 20;

export const IntentSchema = z.strictObject({
  /** Short search phrase for the product, without price or quantity words. */
  item: z.string().trim().min(1, "item must not be empty").max(120),
  /** Most the user will pay for ONE unit, in USD. Never above the budget. */
  max_price: z.number().positive("max_price must be greater than 0"),
  /** How many units to buy. */
  quantity: z.number().int("quantity must be a whole number").min(1).max(MAX_QUANTITY),
});

export type Intent = z.infer<typeof IntentSchema>;

// What the model is asked to produce, as JSON Schema. Both providers constrain the answer
// to this shape, but it cannot express the range checks above, so IntentSchema still
// decides what is valid.
const INTENT_JSON_SCHEMA = {
  type: "object",
  properties: { item: { type: "string" }, max_price: { type: "number" }, quantity: { type: "integer" } },
  required: ["item", "max_price", "quantity"],
  additionalProperties: false,
};

export const INTENT_SYSTEM = `You turn a shopping request into a structured order. Reply with JSON only.

Fields:
- item: a short search phrase for the product the user wants, in their words. Keep details that identify the product (size, type, merchant name). Leave out prices, quantities, and words like "buy" or "cheapest".
- max_price: the most the user will pay for ONE unit, in US dollars as a number. If the request states a price limit ("under $5", "no more than 10 dollars", "for 25 cents or less"), use that limit. Otherwise use the budget. Never use a number above the budget.
- quantity: how many units the user wants, as a whole number. Use 1 if the request does not say.

Do not decide whether the order is affordable or possible. Only describe what was asked for.`;

/** What the run log keeps about the model call behind an attempt. */
export type CallInfo = Pick<LlmResponse, "model" | "provider" | "latencyMs" | "usage" | "reasoning">;

/** One model call. Returns the raw text of the answer, with details of the call if there was one. */
export type Complete = (prompt: string) => Promise<string | { text: string; call: CallInfo }>;

/** Thrown by a Complete when the model gave no usable answer. Counts as a failed attempt. */
export class NoAnswerError extends Error {}

/** A Complete that asks the given model through the LLM manager. */
export const modelCompleter =
  (llm: LlmManager): Complete =>
  async (prompt) => {
    const response = await llm.complete({
      purpose: "intent",
      system: INTENT_SYSTEM,
      messages: [userMessage(prompt)],
      jsonSchema: INTENT_JSON_SCHEMA,
    });
    if (response.stopReason !== "end") throw new NoAnswerError(`model stopped with ${response.stopReason}`);
    const { model, provider, latencyMs, usage, reasoning } = response;
    return { text: response.text, call: { model, provider, latencyMs, usage, reasoning } };
  };

/** Validates one raw answer. Returns the intent, or the reasons it was rejected. */
export function validateIntent(raw: string, budgetUsd: number): { intent: Intent } | { problems: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { problems: ["the answer was not valid JSON"] };
  }
  const parsed = IntentSchema.safeParse(json);
  if (!parsed.success) {
    return { problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "answer"}: ${issue.message}`) };
  }
  if (parsed.data.max_price > budgetUsd) {
    return { problems: [`max_price: ${parsed.data.max_price} is above the budget of ${budgetUsd}`] };
  }
  return { intent: parsed.data };
}

export type IntentAttempt = { attempt: number; prompt: string; raw: string | null; problems: string[]; call?: CallInfo };

export type IntentResult =
  | { ok: true; intent: Intent; attempts: IntentAttempt[] }
  | { ok: false; error: string; attempts: IntentAttempt[] };

/**
 * Parses a request into an intent. Makes at most 1 + MAX_RETRIES model calls.
 * API errors (bad key, network) are thrown, not retried here: the provider client already retries those.
 */
export async function parseIntent(
  request: string,
  budgetUsd: number,
  complete: Complete = modelCompleter(getLlm()),
): Promise<IntentResult> {
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) throw new Error("budget must be a positive number of dollars");

  const base = `Budget: $${budgetUsd.toFixed(2)}\nRequest: ${request}`;
  const attempts: IntentAttempt[] = [];
  let prompt = base;

  // WHY: I stop after 3 tries. Each retry costs time and money, and an AI that is still wrong
  // after 3 tries is unlikely to fix itself. Buying nothing is the safe way to fail.
  for (let attempt = 1; attempt <= 1 + MAX_RETRIES; attempt++) {
    let raw: string | null = null;
    let call: CallInfo | undefined;
    let problems: string[];
    try {
      const answer = await complete(prompt);
      raw = typeof answer === "string" ? answer : answer.text;
      call = typeof answer === "string" ? undefined : answer.call;
      const checked = validateIntent(raw, budgetUsd);
      if ("intent" in checked) {
        attempts.push({ attempt, prompt, raw, problems: [], call });
        return { ok: true, intent: checked.intent, attempts };
      }
      problems = checked.problems;
    } catch (error) {
      if (!(error instanceof NoAnswerError)) throw error;
      problems = [error.message];
    }
    attempts.push({ attempt, prompt, raw, problems, call });
    // The retry is a fresh request that shows the rejected answer and why it was rejected.
    prompt =
      `${base}\n\nYour previous answer was rejected.\n` +
      `Previous answer: ${raw ?? "(none)"}\nProblems:\n${problems.map((p) => `- ${p}`).join("\n")}\n` +
      "Reply again with corrected JSON.";
  }

  return {
    ok: false,
    error: `No valid intent after ${attempts.length} attempts: ${attempts.at(-1)?.problems.join("; ")}`,
    attempts,
  };
}
