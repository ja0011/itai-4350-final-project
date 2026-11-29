// Checks that everything that can be pinned is pinned: dependency versions, the model,
// and the model settings. Also shows, with one live call, why temperature 0 is not set.
// Does not need the store running.
import "./env.js";
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { MODEL, getAnthropic, llmSettings } from "./llm.js";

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
for (const name of ["@anthropic-ai/sdk", "@coinbase/cdp-sdk", "@x402/fetch", "@x402/express", "stripe", "playwright", "zod"]) {
  console.log(`      ${name} ${pkg.dependencies[name]}`);
}

// ---------- 2. Model settings ----------
console.log("\nModel settings");
const settings = llmSettings();
console.log(`      ${JSON.stringify(settings)}`);
check(!/latest|^claude-[a-z]+$/.test(MODEL), "the model ID names an exact version", MODEL);

const ask = (extra: Partial<Anthropic.MessageCreateParamsNonStreaming>) =>
  getAnthropic().messages.create({
    model: MODEL,
    max_tokens: 200,
    output_config: { effort: "low" },
    messages: [{ role: "user", content: "Reply with the single word: ok" }],
    ...extra,
  });

const plain = await ask({});
check(plain.model.startsWith(MODEL), "a call with the pinned settings succeeds", `answered by ${plain.model}`);

try {
  // The installed SDK has no temperature parameter in its types, so it is added untyped.
  await ask({ temperature: 0 } as object);
  check(false, "temperature 0 is rejected by this model", "the call unexpectedly succeeded, so temperature 0 could be set after all");
} catch (error) {
  const rejected = error instanceof Anthropic.BadRequestError;
  check(rejected, "temperature 0 is rejected by this model", rejected ? `HTTP ${error.status}: ${error.message.slice(0, 140)}` : String(error));
}

console.log(failures === 0 ? "\nPASS" : `\nFAILED: ${failures} check(s)`);
process.exit(failures === 0 ? 0 : 1);
