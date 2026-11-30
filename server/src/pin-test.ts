// Checks that everything that can be pinned is pinned: dependency versions, the model,
// and the model settings. Also shows, with one live call, why temperature 0 is not set.
// Does not need the store running.
import "./env.js";
import { readFileSync } from "node:fs";
import { ChatAnthropic } from "@langchain/anthropic";
import { ANTHROPIC_MODEL, getLlm, userMessage } from "./llm.js";

let failures = 0;
const check = (ok: boolean, label: string, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
};
const readJson = (relative: string) => JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8"));

// ---------- 1. Dependencies ----------
console.log("Dependencies");
const pkg = readJson("../package.json") as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
const pinned = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies });
const loose = pinned.filter(([, spec]) => !/^\d+\.\d+\.\d+$/.test(spec));
check(loose.length === 0, `all ${pinned.length} versions in package.json are exact (no ^ or ~)`, loose.map(([n, s]) => `${n}@${s}`).join(", "));

const drifted = pinned.filter(([name, spec]) => readJson(`../node_modules/${name}/package.json`).version !== spec);
check(drifted.length === 0, "every installed version is the pinned one", drifted.map(([n]) => n).join(", "));

const lock = readJson("../package-lock.json") as { packages: Record<string, { version?: string }> };
const unlocked = pinned.filter(([name, spec]) => lock.packages[`node_modules/${name}`]?.version !== spec);
check(unlocked.length === 0, "package-lock.json agrees", unlocked.map(([n]) => n).join(", "));
for (const name of ["@langchain/core", "@langchain/anthropic", "@langchain/ollama", "@coinbase/cdp-sdk", "@x402/fetch", "@x402/express", "stripe", "playwright", "zod"]) {
  console.log(`      ${name} ${pkg.dependencies[name]}`);
}

// ---------- 2. Model settings ----------
console.log("\nModel settings");
const llm = getLlm("anthropic");
console.log(`      ${JSON.stringify(llm.settings())}`);
check(!/latest|^claude-[a-z]+$/.test(ANTHROPIC_MODEL), "the Claude model ID names an exact version", ANTHROPIC_MODEL);

const plain = await llm.complete({ purpose: "check", system: "You are a connection test.", messages: [userMessage("Reply with the single word: ok")] });
check(plain.model.startsWith(ANTHROPIC_MODEL), "a call with the pinned settings succeeds", `answered by ${plain.model}`);

try {
  // Outside the manager on purpose: the manager never sends a temperature to Claude.
  await new ChatAnthropic({ model: ANTHROPIC_MODEL, maxTokens: 200, temperature: 0, maxRetries: 0 }).invoke("Reply with the single word: ok");
  check(false, "temperature 0 is rejected by this model", "the call unexpectedly succeeded, so temperature 0 could be set after all");
} catch (error) {
  const status = (error as { status?: number }).status;
  const message = error instanceof Error ? error.message : String(error);
  // The API answers HTTP 400. Newer LangChain versions know this and refuse before sending.
  check(
    /temperature/i.test(message),
    "temperature 0 is rejected by this model",
    `${status ? `HTTP ${status}` : "refused by LangChain before sending"}: ${message.slice(0, 140)}`,
  );
}

console.log(failures === 0 ? "\nPASS" : `\nFAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
