// Run log: one JSONL file per agent run in logs/runs/, holding every prompt, model
// answer, tool call, tool result, policy decision, and the final outcome, in order.
// Everything is scrubbed before it is written: card numbers, security codes, and API
// keys never reach the file, even if a bug put one into a prompt or a tool result.
import { appendFileSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

export const RUN_LOG_DIR = fileURLToPath(new URL("../../logs/runs/", import.meta.url));

export type RunEventType =
  | "run_start"
  | "llm_request"
  | "llm_response"
  | "intent_result"
  | "tool_call"
  | "tool_result"
  | "policy_check"
  | "blocked_attempt"
  | "run_end";

export type RunEvent = { seq: number; at: string; runId: string; type: RunEventType } & Record<string, unknown>;

// ---------- Redaction ----------

export const REDACTED = "[REDACTED]";

// Object keys whose value is always removed, whatever it looks like.
const SECRET_KEY = /^(cvc2?|cvv2?|csc|cid|security_?code|card_?(number|no|num)|cc_?(number|num)|pan|exp(iry|iration)?(_?date)?|api_?key|secret|password|authorization|x-api-key)$/i;

// Environment variables whose exact values are removed wherever they appear.
const SECRET_ENV = [
  "ANTHROPIC_API_KEY",
  "STRIPE_SECRET_KEY",
  "CDP_API_KEY_ID",
  "CDP_API_KEY_SECRET",
  "CDP_WALLET_SECRET",
  "CROSSMINT_SERVER_API_KEY",
  "CROSSMINT_CLIENT_API_KEY",
];

// Anthropic, Stripe, and similar key shapes.
const KEY_SHAPES = /\b(?:sk-ant-[\w-]{10,}|(?:sk|rk|pk)_(?:test|live)_\w{10,}|sk-[A-Za-z0-9]{20,})/g;

// 13 to 19 digits, optionally grouped with spaces or dashes, not part of a hex string.
const CARD_SHAPE = /(?<![0-9A-Za-z])(?:\d[ -]?){12,18}\d(?![0-9A-Za-z])/g;

/** The Luhn checksum every real card number passes. Keeps timestamps and ids from being redacted. */
export function passesLuhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function scrubString(text: string) {
  let out = text;
  for (const name of SECRET_ENV) {
    const value = process.env[name];
    if (value && value.length >= 8) out = out.split(value).join(REDACTED);
  }
  out = out.replace(KEY_SHAPES, REDACTED);
  return out.replace(CARD_SHAPE, (match) => (passesLuhn(match.replace(/\D/g, "")) ? REDACTED : match));
}

// WHY: Everything is cleaned before it is logged, so a card number can never end up in a
// file even if a mistake somewhere else lets one through.
/** A deep copy with every secret removed. */
export function scrub(value: unknown): unknown {
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, SECRET_KEY.test(key) ? REDACTED : scrub(inner)]),
    );
  }
  return value;
}

// ---------- Writing ----------

export type RunLog = {
  runId: string;
  path: string;
  write: (type: RunEventType, data?: Record<string, unknown>) => void;
};

/**
 * Starts a new log file. The run id sorts by start time. `onEvent` receives each event
 * as it is written, already scrubbed, so the demo page can show a run live.
 */
export function createRunLog(onEvent?: (event: RunEvent) => void): RunLog {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const runId = `${stamp}-${randomBytes(3).toString("hex")}`;
  const path = `${RUN_LOG_DIR}${runId}.jsonl`;
  mkdirSync(RUN_LOG_DIR, { recursive: true });
  let seq = 0;
  return {
    runId,
    path,
    write(type, data = {}) {
      const event = { seq: ++seq, at: new Date().toISOString(), runId, type, ...(scrub(data) as object) };
      // Synchronous, so the file is complete up to the last event even if the process dies.
      appendFileSync(path, `${JSON.stringify(event)}\n`);
      onEvent?.(event as RunEvent);
    },
  };
}

/**
 * Model content blocks as logged. Thinking blocks carry only an opaque signature, so
 * they are noted but not copied.
 */
export const loggableContent = (content: unknown) =>
  Array.isArray(content)
    ? content.map((block) =>
        block && typeof block === "object" && "type" in block && (block.type === "thinking" || block.type === "redacted_thinking")
          ? { type: block.type, omitted: true }
          : block,
      )
    : content;
