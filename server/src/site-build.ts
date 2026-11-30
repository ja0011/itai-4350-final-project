// builds a copy of the website that works with no server
// the examples on the try it page play back real recorded runs
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STORE_URL } from "./catalog.js";

const SITE = fileURLToPath(new URL("../site/", import.meta.url));
const OUT = fileURLToPath(new URL("../../public-site/", import.meta.url));

type Example = { request: string; budget: number; agent: string; provider: string };
type Event = Record<string, unknown> & { type: string };

const get = async (path: string) => (await fetch(`${STORE_URL}${path}`)).json();

async function record(example: Example) {
  const started = (await (
    await fetch(`${STORE_URL}/api/demo/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: example.request, budget: example.budget, agent: example.agent, provider: example.provider }),
    })
  ).json()) as { id?: string; error?: string };
  if (!started.id) throw new Error(started.error ?? "the run did not start");
  const events: Event[] = [];
  for (;;) {
    const state = (await get(`/api/demo/runs/${started.id}?after=${events.length}`)) as { events: Event[]; done: boolean; error: string | null };
    events.push(...state.events);
    if (state.done) {
      if (state.error) throw new Error(state.error);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return events.map((event) => {
    const { runId: _runId, ...rest } = event;
    const output = rest.output as Record<string, unknown> | undefined;
    if (output && "receipt" in output) delete output.receipt;
    return rest;
  });
}

const runsPath = `${OUT}data/runs.json`;
const keepRuns = process.argv.includes("--keep-runs") && existsSync(runsPath);
const savedRuns = keepRuns ? readFileSync(runsPath, "utf8") : null;

mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) {
  if (!old.startsWith(".")) rmSync(`${OUT}${old}`, { recursive: true, force: true });
}
mkdirSync(`${OUT}site`, { recursive: true });
mkdirSync(`${OUT}data`, { recursive: true });

for (const file of readdirSync(SITE)) {
  if (file.endsWith(".html")) {
    const html = readFileSync(`${SITE}${file}`, "utf8")
      .replaceAll('"/site/', '"site/')
      .replace(/href="\/(app|proposal|final|stores)"/g, 'href="$1.html"')
      .replaceAll('href="/"', 'href="index.html"');
    writeFileSync(`${OUT}${file}`, html);
  } else {
    cpSync(`${SITE}${file}`, `${OUT}site/${file}`, { recursive: true });
  }
}
const script = readFileSync(`${SITE}site.js`, "utf8");
if (!script.includes("const STATIC_SITE = false;")) throw new Error("site.js has no STATIC_SITE switch");
writeFileSync(`${OUT}site/site.js`, script.replace("const STATIC_SITE = false;", "const STATIC_SITE = true;"));

const examples = JSON.parse(readFileSync(`${SITE}examples.json`, "utf8")) as Example[];
const runs = [];
for (const example of keepRuns ? [] : examples) {
  const events = await record(example);
  const end = events.at(-1) as { outcome?: string } | undefined;
  console.log(`recorded  ${example.request}  ${example.agent} ${example.provider}  ${events.length} steps  ${end?.outcome}`);
  runs.push({ ...example, events });
}
writeFileSync(runsPath, savedRuns ?? JSON.stringify(runs));

for (const name of ["results", "merchants", "config"]) {
  writeFileSync(`${OUT}data/${name}.json`, JSON.stringify(await get(`/api/demo/${name}`)));
}
const orders = ((await get("/api/demo/orders")) as Record<string, unknown>[]).map(({ at: _at, ...order }) => order);
writeFileSync(`${OUT}data/orders.json`, JSON.stringify(orders));

await fetch(`${STORE_URL}/api/orders/refund-card-orders`, { method: "POST" });
console.log(`done  ${OUT}`);
