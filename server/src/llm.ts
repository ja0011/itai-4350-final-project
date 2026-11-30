// The LLM manager. Every model call in the project goes through here, and nothing else
// talks to a model. It hides which provider is in use behind one interface:
//
//   - anthropic: Claude, through LangChain's ChatAnthropic
//   - ollama:    a local model, through LangChain's ChatOllama
//
// Pick the provider with LLM_PROVIDER (default anthropic) and the local model with
// OLLAMA_MODEL. A caller can also ask for a provider by name, which is how the eval runs
// the same tasks on both.
import { readFileSync } from "node:fs";
import { ChatAnthropic } from "@langchain/anthropic";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { ChatOllama } from "@langchain/ollama";

export type Provider = "anthropic" | "ollama";
export const PROVIDERS: Provider[] = ["anthropic", "ollama"];

export const isProvider = (value: unknown): value is Provider => PROVIDERS.includes(value as Provider);

// why  this is the llm manager part from class. one setting picks which ai runs the agent
// so i can switch between claude and a local model and not touch the rest of the code
/** The provider used when a caller does not name one. */
export const DEFAULT_PROVIDER: Provider = (() => {
  const raw = (process.env.LLM_PROVIDER ?? "anthropic").trim().toLowerCase(); 
  if (!isProvider(raw)) throw new Error(`LLM_PROVIDER must be "anthropic" or "ollama", not "${raw}".`);
  return raw;
})();

// ---------- Pinned settings ----------

// why  claude is the cloud model. its the smartest one but every call costs money and needs
// internet. i put the exact version so i get the same results if i run it again
/** An exact Claude model ID, not an alias that could move to a newer model. */
export const ANTHROPIC_MODEL = "claude-sonnet-5-5";
// How much Claude thinks before answering. Fixed, so every run uses the same setting.
/** The tool-use loop. "high" is this model's default, written out so it cannot drift. */
export const AGENT_EFFORT = "high" as const;
/** Intent parsing is a short extraction task. */
export const INTENT_EFFORT = "low" as const;
// No temperature is sent to Claude. The API rejects the parameter for this model with
// HTTP 400 (npm run pin-test shows it). Run-to-run variation is measured instead: the
// eval runs every task 3 times.

// why  this is the ollama part. a local model runs on my own laptop so its free and private
// but its smaller and makes more mistakes. i picked a small one that fits 8gb and can still call tools
/** The local model. Must support tool calling. */
export const OLLAMA_MODEL = (process.env.OLLAMA_MODEL ?? "qwen2.5:3b").trim();
export const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(/\/$/, "");
/** The local model does accept a temperature, so it is pinned to 0. */
const OLLAMA_TEMPERATURE = 0;
/**
 * Context window, in tokens. Ollama's default of 4096 is too small for the tool
 * definitions, search results, and a few turns; a prompt that does not fit is cut off
 * without an error. Set OLLAMA_NUM_CTX to change it. A larger window uses more memory.
 */
const OLLAMA_CONTEXT_TOKENS = Number(process.env.OLLAMA_NUM_CTX ?? 8192);
/** Set OLLAMA_THINK=0 to turn off a thinking model's reasoning step (faster, less accurate). */
const OLLAMA_THINK = process.env.OLLAMA_THINK === "0" ? false : undefined;

const MAX_TOKENS = 8000;

const packageVersion = (name: string) =>
  (JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), "utf8")) as { version: string }).version;

// ---------- The standard request and response ----------

/** A tool the model may call. `input_schema` is JSON Schema. */
export type ToolDef = { name: string; description: string; input_schema: Record<string, unknown> };

export type ToolCall = { id: string; name: string; args: Record<string, unknown> };

export type LlmRequest = {
  /** What the call is for. Chooses the effort setting and labels the log. */
  purpose: "intent" | "agent" | "check";
  system: string;
  /** The conversation so far. Build it with userMessage() and toolResultMessage(). */
  messages: BaseMessage[];
  tools?: ToolDef[];
  /** When set, the answer must be JSON matching this JSON Schema. */
  jsonSchema?: Record<string, unknown>;
};

// why  every model sends its answer back in a different format. so i made one standard
// response and now the agent reads claude and the local model the exact same way
/** What every call returns, whichever provider answered. */
export type LlmResponse = {
  /** The model's visible text. */
  text: string;
  /** The tools the model asked for, in order. Empty when it asked for none. */
  toolCalls: ToolCall[];
  /** The model that answered, as the provider reported it. */
  model: string;
  provider: Provider;
  /** Wall-clock time of the call. */
  latencyMs: number;
  /** "end" = finished, "tool_use" = waiting for tool results. */
  stopReason: "end" | "tool_use" | "max_tokens" | "refusal" | "other";
  usage: { inputTokens: number; outputTokens: number };
  /** The model's reasoning, when the provider returns it as text (local thinking models do). */
  reasoning: string | null;
  /** The reply as a message, to append to the conversation for the next call. */
  message: AIMessage;
};

export const userMessage = (text: string): BaseMessage => new HumanMessage(text);

/** The result of one tool call, to send back to the model. */
export const toolResultMessage = (call: ToolCall, content: string, isError = false): BaseMessage =>
  new ToolMessage({ content, tool_call_id: call.id, name: call.name, status: isError ? "error" : "success" });

/** Thrown when the chosen model cannot be reached or does not answer. The message says what to do. */
export class LlmUnavailableError extends Error {}

// ---------- The manager ----------

const AVAILABILITY_TTL_MS = 10 * 60 * 1000;

export class LlmManager {
  private chat: ChatAnthropic | ChatOllama | undefined;
  private availableUntil = 0;
  private checking: Promise<void> | undefined;

  constructor(readonly provider: Provider) {}

  get model() {
    return this.provider === "anthropic" ? ANTHROPIC_MODEL : OLLAMA_MODEL;
  }

  /** The pinned settings, as recorded at the start of every run log. */
  settings() {
    return this.provider === "anthropic"
      ? {
          provider: this.provider,
          model: ANTHROPIC_MODEL,
          agentEffort: AGENT_EFFORT,
          intentEffort: INTENT_EFFORT,
          temperature: "not sent (rejected by the API for this model)",
          langchain: `@langchain/anthropic ${packageVersion("@langchain/anthropic")}, @langchain/core ${packageVersion("@langchain/core")}`,
        }
      : {
          provider: this.provider,
          model: OLLAMA_MODEL,
          temperature: OLLAMA_TEMPERATURE,
          contextTokens: OLLAMA_CONTEXT_TOKENS,
          thinking: OLLAMA_THINK === false ? "off" : "model default",
          baseUrl: OLLAMA_BASE_URL,
          langchain: `@langchain/ollama ${packageVersion("@langchain/ollama")}, @langchain/core ${packageVersion("@langchain/core")}`,
        };
  }

  /** The LangChain chat model, created on first use. */
  private getChat() {
    if (this.chat) return this.chat;
    if (this.provider === "anthropic") {
      if (!process.env.ANTHROPIC_API_KEY) throw new LlmUnavailableError("ANTHROPIC_API_KEY is not set in server/.env.");
      // why  this is langchain. ChatAnthropic is how langchain connects to claude. i used langchain
      // and not claudes own library because thats what lets me swap the model
      this.chat = new ChatAnthropic({ model: ANTHROPIC_MODEL, maxTokens: MAX_TOKENS, maxRetries: 2 });
    } else {
      // why  same idea but for ollama. ChatOllama connects to the model running on my laptop
      // temperature 0 means it gives the same answer every time
      this.chat = new ChatOllama({
        model: OLLAMA_MODEL,
        baseUrl: OLLAMA_BASE_URL,
        temperature: OLLAMA_TEMPERATURE,
        numCtx: OLLAMA_CONTEXT_TOKENS,
        numPredict: MAX_TOKENS,
        keepAlive: "30m",
        ...(OLLAMA_THINK === false ? { think: false } : {}),
      });
    }
    return this.chat;
  }

  /** One model call. Returns the standard response. */
  async complete(request: LlmRequest): Promise<LlmResponse> {
    const messages = [new SystemMessage(request.system), ...request.messages];
    // Both providers accept tools in the OpenAI function format.
    const tools = (request.tools ?? []).map((tool) => ({
      type: "function" as const,
      function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
    }));

    const startedAt = Date.now();
    let message: AIMessage;
    if (this.provider === "anthropic") {
      const chat = this.getChat() as ChatAnthropic;
      const outputConfig = {
        effort: request.purpose === "agent" ? AGENT_EFFORT : INTENT_EFFORT,
        ...(request.jsonSchema ? { format: { type: "json_schema" as const, schema: request.jsonSchema } } : {}),
      };
      message = await (tools.length ? chat.bindTools(tools) : chat).invoke(messages, { outputConfig });
    } else {
      const chat = this.getChat() as ChatOllama;
      const options = request.jsonSchema ? { format: request.jsonSchema } : {};
      message = await (tools.length ? chat.bindTools(tools) : chat).invoke(messages, options);
    }
    const latencyMs = Date.now() - startedAt;

    const toolCalls: ToolCall[] = (message.tool_calls ?? []).map((call, index) => ({
      id: call.id ?? `call_${startedAt}_${index}`,
      name: call.name,
      args: (call.args ?? {}) as Record<string, unknown>,
    }));
    // A provider that gave a tool call no id still needs one that matches on the way back.
    (message.tool_calls ?? []).forEach((call, index) => (call.id ??= toolCalls[index].id));

    const meta = message.response_metadata as Record<string, unknown>;
    const rawStop = String(meta.stop_reason ?? meta.done_reason ?? "");
    const stopReason: LlmResponse["stopReason"] = toolCalls.length
      ? "tool_use"
      : rawStop === "end_turn" || rawStop === "stop" || rawStop === "stop_sequence"
        ? "end"
        : rawStop === "max_tokens" || rawStop === "length"
          ? "max_tokens"
          : rawStop === "refusal"
            ? "refusal"
            : "other";
    const reasoning = message.additional_kwargs?.reasoning_content;

    return {
      text: message.text,
      toolCalls,
      model: String(meta.model ?? meta.model_name ?? this.model),
      provider: this.provider,
      latencyMs,
      stopReason,
      usage: {
        inputTokens: message.usage_metadata?.input_tokens ?? 0,
        outputTokens: message.usage_metadata?.output_tokens ?? 0,
      },
      reasoning: typeof reasoning === "string" && reasoning ? reasoning : null,
      message,
    };
  }

  // why  check the model actually answers before a run starts. a local model can be turned off
  // or not downloaded and i want a clear message and not a crash halfway
  /**
   * Confirms the model responds, and throws LlmUnavailableError with what to do if it
   * does not. A success is remembered for 10 minutes, so a run does not pay for a check
   * each time.
   */
  async ensureAvailable() {
    if (Date.now() < this.availableUntil) return;
    this.checking ??= this.check().finally(() => (this.checking = undefined));
    await this.checking;
    this.availableUntil = Date.now() + AVAILABILITY_TTL_MS;
  }

  private async check() {
    if (this.provider === "ollama") {
      let tags: { models?: { name: string }[] };
      try {
        const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: AbortSignal.timeout(5000) });
        tags = (await response.json()) as typeof tags;
      } catch {
        throw new LlmUnavailableError(
          `Ollama is not running at ${OLLAMA_BASE_URL}. Open the Ollama app, or run "ollama serve" in a terminal, then try again.`,
        );
      }
      const names = (tags.models ?? []).map((m) => m.name);
      if (!names.includes(OLLAMA_MODEL) && !names.includes(`${OLLAMA_MODEL}:latest`)) {
        throw new LlmUnavailableError(`The local model "${OLLAMA_MODEL}" is not downloaded. Run: ollama pull ${OLLAMA_MODEL}`);
      }
    }
    let answer: LlmResponse;
    try {
      answer = await this.complete({ purpose: "check", system: "You are a connection test.", messages: [userMessage("Reply with the single word: ok")] });
    } catch (error) {
      if (error instanceof LlmUnavailableError) throw error;
      const detail = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
      const status = (error as { status?: number }).status;
      throw new LlmUnavailableError(
        this.provider === "anthropic"
          ? status === 401
            ? "The Anthropic API rejected ANTHROPIC_API_KEY (HTTP 401). It may have expired. Create a new key at https://console.anthropic.com/settings/keys and put it in server/.env."
            : `Claude (${ANTHROPIC_MODEL}) did not respond: ${detail}`
          : `The local model "${OLLAMA_MODEL}" did not respond: ${detail}`,
      );
    }
    if (!answer.text.trim() && !answer.reasoning) {
      throw new LlmUnavailableError(`${this.provider === "anthropic" ? "Claude" : `The local model "${OLLAMA_MODEL}"`} answered with nothing.`);
    }
  }
}

const managers = new Map<Provider, LlmManager>();

/** The manager for a provider. One per provider for the life of the process. */
export function getLlm(provider: Provider = DEFAULT_PROVIDER): LlmManager {
  let manager = managers.get(provider);
  if (!manager) managers.set(provider, (manager = new LlmManager(provider)));
  return manager;
}

/** How a message is written to the run log: role, content, and any tool calls. */
export function describeMessage(message: BaseMessage) {
  const role = message instanceof AIMessage ? "assistant" : message instanceof ToolMessage ? "tool" : message instanceof SystemMessage ? "system" : "user";
  return {
    role,
    content: message.content as unknown,
    ...(message instanceof AIMessage && message.tool_calls?.length
      ? { toolCalls: message.tool_calls.map(({ id, name, args }) => ({ id, name, args })) }
      : {}),
    ...(message instanceof ToolMessage ? { toolCallId: message.tool_call_id, name: message.name } : {}),
  };
}
