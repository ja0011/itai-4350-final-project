// the loop where the ai asks for a tool and code runs it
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

  messages: BaseMessage[];
  execute: (name: string, input: Record<string, unknown>) => Promise<unknown>;
};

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

export async function runToolLoop({ log, llm, system, tools, messages, execute }: LoopOptions): Promise<string> {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    log.write("llm_request", {
      purpose: "agent",
      turn,
      provider: llm.provider,
      model: llm.model,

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
