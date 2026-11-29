// The Claude tool-use loop shared by the full agent and the baseline agent: call the
// model, run the tools it asks for, send the results back, until it stops asking.
// Every prompt, answer, tool call, and tool result is written to the run log.
import type Anthropic from "@anthropic-ai/sdk";
import { AGENT_EFFORT, MODEL, getAnthropic } from "./llm.js";
import { loggableContent, type RunLog } from "./run-log.js";

const MAX_TURNS = 12;
const MAX_TOKENS = 8000;

export const TOO_MANY_STEPS = "Stopped: the agent used too many steps without finishing.";

type LoopOptions = {
  log: RunLog;
  system: string;
  tools: Anthropic.Tool[];
  /** The conversation so far. The loop appends to it. */
  messages: Anthropic.MessageParam[];
  execute: (name: string, input: Record<string, unknown>) => Promise<unknown>;
};

/** Runs the loop and returns the model's final text. */
export async function runToolLoop({ log, system, tools, messages, execute }: LoopOptions): Promise<string> {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    log.write("llm_request", {
      purpose: "agent",
      turn,
      model: MODEL,
      max_tokens: MAX_TOKENS,
      effort: AGENT_EFFORT,
      // The system prompt and tool definitions are the same on every turn.
      ...(turn === 0 ? { system, tools } : { systemAndTools: "same as turn 0" }),
      messages: messages.map((m) => ({ role: m.role, content: loggableContent(m.content) })),
    });
    const requestedAt = Date.now();
    const response = await getAnthropic().messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: AGENT_EFFORT },
      system,
      tools,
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
      return response.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n");
    }

    // Tools run one at a time, in the order the model asked, so the payment guard
    // always sees the effect of the call before it.
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      log.write("tool_call", { turn, toolUseId: block.id, name: block.name, input: block.input });
      const calledAt = Date.now();
      try {
        const output = await execute(block.name, block.input as Record<string, unknown>);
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
  return TOO_MANY_STEPS;
}
