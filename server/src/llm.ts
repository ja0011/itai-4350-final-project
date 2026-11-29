// The one Anthropic client and the pinned model settings used by every LLM call.
// Change a setting here and it changes for the agent, the baseline, and the eval.
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";

/** An exact model ID, not an alias that could move to a newer model. */
export const MODEL = "claude-sonnet-5-5";

// How much the model thinks before answering. Fixed, so every run uses the same setting.
/** The tool-use loop. "high" is this model's default, written out so it cannot drift. */
export const AGENT_EFFORT = "high" as const;
/** Intent parsing is a short extraction task. */
export const INTENT_EFFORT = "low" as const;

// No temperature is sent. The API rejects the parameter for this model with HTTP 400
// ("temperature: Extra inputs are not permitted"; npm run pin-test shows it), and the
// installed SDK no longer has it. Run-to-run variation is measured instead: the eval
// runs every task 3 times.

/** Version of the Anthropic SDK that is installed, for the run log. */
export const SDK_VERSION = (
  JSON.parse(readFileSync(new URL("../node_modules/@anthropic-ai/sdk/package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

/** The pinned settings, as recorded at the start of every run log. */
export const llmSettings = () => ({
  model: MODEL,
  agentEffort: AGENT_EFFORT,
  intentEffort: INTENT_EFFORT,
  temperature: "not sent (rejected by the API for this model)",
  anthropicSdk: SDK_VERSION,
});

let anthropic: Anthropic | undefined;
/** Reads ANTHROPIC_API_KEY from the environment on first use. */
export const getAnthropic = () => (anthropic ??= new Anthropic());
