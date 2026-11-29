// The one Anthropic client and model id used by every LLM call in the project.
import Anthropic from "@anthropic-ai/sdk";

export const MODEL = "claude-sonnet-5-5";

let anthropic: Anthropic | undefined;
/** Reads ANTHROPIC_API_KEY from the environment on first use. */
export const getAnthropic = () => (anthropic ??= new Anthropic());
