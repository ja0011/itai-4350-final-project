// AI shopping agent. The LLM parses the request into a structured order, searches,
// picks a product, and chooses the payment path. Code enforces the policy and moves
// the money (see tools.ts and policy.ts).
import type Anthropic from "@anthropic-ai/sdk";
import { formatUsd } from "./catalog.js";
import { parseIntent } from "./intent.js";
import { MODEL, getAnthropic } from "./llm.js";
import { TOOLS, createRun, executeTool, type Run } from "./tools.js";
import { getBalanceFields } from "./wallet.js";

const MAX_TURNS = 12;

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

async function result(run: Run | null, reply: string, extra: Record<string, unknown>) {
  return {
    reply,
    outcome: run?.purchases.length ? ("purchased" as const) : ("no_purchase" as const),
    ...extra,
    purchases: run?.purchases ?? [],
    spent: formatUsd(run?.spentCents ?? 0),
    policyChecks: run?.policyChecks ?? [],
    blockedAttempts: run?.blockedAttempts ?? [],
    ...(await getBalanceFields()),
  };
}

export async function runAgent(message: string, budgetUsd: number) {
  // Step 1: structured intent. Without a valid one, nothing is bought.
  const parsed = await parseIntent(message, budgetUsd);
  if (!parsed.ok) {
    return result(null, "I could not turn that request into an order, so I did not buy anything.", {
      intent: null,
      intentAttempts: parsed.attempts.length,
    });
  }
  const { intent } = parsed;
  const order = { intent, intentAttempts: parsed.attempts.length };
  const run = createRun(intent, budgetUsd);

  // Step 2: the tool-use loop works from the request and the parsed order.
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content:
        `${message}\n\nParsed order: ${JSON.stringify(intent)}\n` + `Budget for the whole order: ${formatUsd(run.budgetCents)}`,
    },
  ];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const response = await getAnthropic().messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      tools: TOOLS,
      messages,
    });
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      const reply = response.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n");
      return result(run, reply, order);
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      try {
        const output = await executeTool(run, block.name, block.input as Record<string, unknown>);
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(output) });
      } catch (error) {
        const detail = error instanceof Error ? error.message : "unknown error";
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Tool failed: ${detail}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }

  return result(run, "Stopped: the agent used too many steps without finishing.", order);
}
