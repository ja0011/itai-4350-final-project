// Tests the LLM manager: the availability check and the standard response, for one or
// both providers. Does not need the store running.
//   npm run llm-test                 both providers
//   npm run llm-test -- ollama       only the local model (or: anthropic)
import "./env.js";
import { LlmUnavailableError, PROVIDERS, getLlm, isProvider, userMessage, type LlmResponse, type ToolDef } from "./llm.js";

const wanted = process.argv.slice(2).filter(isProvider);
const providers = wanted.length ? wanted : PROVIDERS;

let failures = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
};

const SEARCH_TOOL: ToolDef = {
  name: "search_merchant",
  description: "Searches the products of every merchant by product words.",
  input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};

const show = (r: LlmResponse) =>
  JSON.stringify({
    text: r.text.length > 60 ? `${r.text.slice(0, 60)}...` : r.text,
    toolCalls: r.toolCalls.map(({ name, args }) => ({ name, args })),
    model: r.model,
    provider: r.provider,
    latencyMs: r.latencyMs,
    stopReason: r.stopReason,
    usage: r.usage,
  });

for (const provider of providers) {
  const llm = getLlm(provider);
  console.log(`\n${provider}: ${JSON.stringify(llm.settings())}`);

  try {
    const startedAt = Date.now();
    await llm.ensureAvailable();
    check(true, "availability check", `the model responded in ${Date.now() - startedAt} ms`);
  } catch (error) {
    check(false, "availability check", error instanceof LlmUnavailableError ? error.message : String(error));
    continue;
  }

  // Plain text.
  const plain = await llm.complete({ purpose: "check", system: "Answer in one short sentence.", messages: [userMessage("What is 2 + 2?")] });
  console.log(`      ${show(plain)}`);
  check(
    plain.provider === provider && plain.text.includes("4") && plain.toolCalls.length === 0 && plain.stopReason === "end" && plain.latencyMs > 0,
    "plain answer comes back in the standard structure",
  );

  // A tool call.
  const tool = await llm.complete({
    purpose: "agent",
    system: "You are a shopping agent. Use the search_merchant tool to look for products.",
    messages: [userMessage("Find me a 6 ft USB-C cable.")],
    tools: [SEARCH_TOOL],
  });
  console.log(`      ${show(tool)}`);
  const call = tool.toolCalls[0];
  check(
    tool.stopReason === "tool_use" && call?.name === "search_merchant" && typeof call.args.query === "string" && !!call.id,
    "tool call comes back in the standard structure",
    call ? `${call.name}(${JSON.stringify(call.args)})` : "the model did not call the tool",
  );

  // JSON constrained to a schema.
  const json = await llm.complete({
    purpose: "intent",
    system: "Reply with JSON only.",
    messages: [userMessage('A product is called "Sticker pack" and costs 3 dollars. Return its name and its price as a number.')],
    jsonSchema: {
      type: "object",
      properties: { name: { type: "string" }, price: { type: "number" } },
      required: ["name", "price"],
      additionalProperties: false,
    },
  });
  console.log(`      ${show(json)}`);
  let parsed: { name?: unknown; price?: unknown } = {};
  try {
    parsed = JSON.parse(json.text);
  } catch {
    // Reported by the check below.
  }
  check(
    typeof parsed.name === "string" && typeof parsed.price === "number",
    "schema-constrained JSON parses and has the right fields",
    JSON.stringify(parsed),
  );
}

console.log(failures === 0 ? "\nPASS" : `\nFAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
