// The tool-use loop shared by the full agent and the baseline agent: call the model,
// run the tools it asks for, send the results back, until it stops asking. It talks to
// the model only through the LLM manager, so it is the same for Claude and a local model.
// Every prompt, answer, tool call, and tool result is written to the run log.
import type { BaseMessage } from "@langchain/core/messages";
import { describeMessage, toolResultMessage, type LlmManager, type LlmResponse, type ToolDef } from "./llm.js";
import { loggableContent, type RunLog } from "./run-log.js";

const MAX_TURNS = 12;

export const TOO_MANY_STEPS = "Stopped: the agent used too many steps without finishing.";

type LoopOptions = {
  log: RunLog;
  llm: LlmManager;
  system: string;
  tools: ToolDef[];
  /** The conversation so far. The loop appends to it. */
  messages: BaseMessage[];
  execute: (name: string, input: Record<string, unknown>) => Promise<unknown>;
};

/** A model answer as logged: text and tool calls as content blocks, plus the standard response fields. */
export const describeResponse = (response: LlmResponse) => ({
  provider: response.provider,
  model: response.model,
  stopReason: response.stopReason,
  content: [
    ...(response.text ? [{ type: "text", text: response.text }] : []),
    ...response.toolCalls.map((call) => ({ type: "tool_use", id: call.id, name: call.name, input: call.args })),
  ],
  ...(response.reasoning ? { reasoning: response.reasoning } : {}),
  usage: response.usage,
  latencyMs: response.latencyMs,
  durationMs: response.latencyMs,
});

/** Runs the loop and returns the model's final text. */
export async function runToolLoop({ log, llm, system, tools, messages, execute }: LoopOptions): Promise<string> {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    log.write("llm_request", {
      purpose: "agent",
      turn,
      provider: llm.provider,
      model: llm.model,
      // The system prompt and tool definitions are the same on every turn.
      ...(turn === 0 ? { system, tools } : { systemAndTools: "same as turn 0" }),
      messages: messages.map((m) => {
        const described = describeMessage(m);
        return { ...described, content: loggableContent(described.content) };
      }),
    });
    const response = await llm.complete({ purpose: "agent", system, messages, tools });
    log.write("llm_response", { purpose: "agent", turn, ...describeResponse(response) });
    messages.push(response.message);

    if (response.toolCalls.length === 0) return response.text;

    // WHY: Tools run one at a time and in order, so the guard always sees the result of the
    // step before it.
    // Tools run one at a time, in the order the model asked, so the payment guard
    // always sees the effect of the call before it.
    for (const call of response.toolCalls) {
      log.write("tool_call", { turn, toolUseId: call.id, name: call.name, input: call.args });
      const calledAt = Date.now();
      try {
        const output = await execute(call.name, call.args);
        log.write("tool_result", { toolUseId: call.id, name: call.name, output, durationMs: Date.now() - calledAt });
        messages.push(toolResultMessage(call, JSON.stringify(output)));
      } catch (error) {
        const detail = error instanceof Error ? error.message : "unknown error";
        log.write("tool_result", { toolUseId: call.id, name: call.name, error: detail, durationMs: Date.now() - calledAt });
        messages.push(toolResultMessage(call, `Tool failed: ${detail}`, true));
      }
    }
  }
  return TOO_MANY_STEPS;
}
