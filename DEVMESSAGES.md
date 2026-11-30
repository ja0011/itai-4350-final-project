# DEVMESSAGES

How this project was built and what happened along the way. It was built in one working session on 2026-11-29, in nine steps, each one run and committed before the next started. The README describes the finished system; this file is the history.

## How it is built, in one page

**One local server.** `npm run store` starts an Express server on port 3000. It serves the 50 mock merchants (storefronts, paid x402 endpoints, card checkout pages) and the agent API (`POST /api/chat`). The store and the agent share a process so that card details issued for a purchase can stay in memory and never be written anywhere.

**Two LLM stages.** A request first goes through intent parsing: one model call that must return `{item, max_price, quantity}`, checked by a zod schema, with up to 2 retries. Then a tool-use loop runs: the model is called, asks for a tool, gets the result, and is called again until it stops asking.

**Four tools.** `search_merchant` (keyword search), `check_policy` (the rule engine), `pay_x402`, and `issue_card`. The first two only read. The last two move money and sit behind a guard.

**The rule: the LLM proposes, code decides.**

- The budget and the price limit live in a `Run` object that code creates. The model cannot pass them as tool arguments, so it cannot loosen them.
- `check_policy` records an approval for a product and quantity. The pay tools look that approval up, check the policy again at payment time, and use the approval up. No approval, no payment.
- Card numbers exist in exactly two modules (`one-time-card.ts`, `standing-card.ts`). Tool results carry only the last 4 digits.

**Two payment paths.**

- x402: the agent's Coinbase CDP wallet requests the product URL, receives HTTP 402, pays in USDC on Base Sepolia, and gets the product. One payment per unit.
- Card: code issues a Stripe Issuing test card with a spending limit equal to the order total, a Playwright bot types it into the merchant's checkout form, the mock merchant charges it through Stripe's test-helper authorization API, and the card is cancelled.

**Two records of what happened.** Merchants write every sale to `logs/merchant-orders.jsonl`. Each agent run writes its own JSONL file to `logs/runs/`. The evaluation scores from those two, never from what the agent said.

**A baseline to compare against.** Same model, same search, same checkout bot, but only two tools (`search_merchant`, `pay_with_card`), one reusable card, and the budget only as a sentence in the prompt.

## Changelog

Commit hashes are on `main`.

### Step 0: Clean up (`fa05c2a`)

- Tagged the hackathon version as `hackathon-version` and pushed the tag. Local `main` was one commit behind GitHub (the old README), so it was fast-forwarded first and the tag sits on that commit.
- Deleted the iOS app, the Screen Time lock, the unlock flow, the Crossmint onramp, the simulated bank, the time vault, the activity feed, and all Spendy wording.
- Kept and trimmed: the agent loop, the x402 wallet code, the one-time card code, the checkout bot, the store, the catalog, and the env loader.
- Added `server/.env.example` with key names only. The old README referred to one that did not exist.

What went wrong:

- **Every Node command hung.** The repo was in `~/Documents`, which iCloud syncs. iCloud had evicted about 16,700 files from `node_modules`, so every import waited on a download. Fixed by reinstalling with `npm ci`, and then by moving the repo to `~/code/itai-4350-final-project`.
- **The Anthropic API key had expired** (HTTP 401). The payment code was verified without the LLM using `npm run buyer-test` until the key was replaced.

### Step 1: 50 mock merchants (`b669e33`)

- 25 x402 merchants selling digital goods and API calls for $0.01 to $0.60, and 25 card-only merchants selling physical goods for $3 to $29. 200 products in total.
- Several merchants sell the same product at different prices, so "cheapest that fits" is a real choice.
- Each card merchant has its own checkout design. They differ in URL shape, field names (some meaningless, like `f1`), how fields are labelled, the expiry format, split names, required email or postal code, decoy fields (gift card, promo code, phone), one or two pages, and layout.
- The checkout bot was rewritten. It now recognizes fields from autocomplete hints, labels, placeholders, and names instead of fixed selectors, and runs headless by default.
- Merchants validate what is typed, so a value in the wrong box is rejected.
- Added the merchant order log and `npm run merchants-test`, which fills all 25 forms with a made-up card and spends nothing.

Decision: x402 prices are cents and card prices are dollars. That matches what each rail is used for, and it keeps the evaluation's testnet USDC cost to about $5.

### Step 2: Intent parsing (`215e063`)

- `intent.ts`: the model returns JSON through the API's structured output feature; a zod schema then decides whether it is valid.
- A rejected answer is sent back with the reasons, up to 2 retries. After 3 failed attempts nothing is bought.
- `/api/chat` now requires a budget.

Decision: `max_price` means the most the user will pay for one unit. It is the limit stated in the request if there is one, otherwise the budget. The budget covers the whole order. This keeps arithmetic out of the model's hands.

### Step 3: Tools and the policy engine (`febd264`)

- Replaced `list_items` and the old buy tools with `search_merchant`, `check_policy`, `pay_x402`, and `issue_card`.
- `policy.ts` is the rule engine: over budget, over max price, over the per-payment cap ($0.50 for x402, $25.00 for card), over the per-session cap ($40.00), merchant not approved (46 of 50 are), invalid quantity, unknown product.
- The guard on the pay tools: an approval covers one payment, the policy is checked again at payment time, and every refusal is counted.
- Quantity support end to end: x402 makes one payment per unit, card checkouts take `qty=N`.
- One-time cards are locked to the order total and the merchant.
- `npm run policy-test` calls the pay tools directly, the way a model that ignores its instructions might. 6 attempts blocked, 1 legitimate order through.

What went wrong: one search-ranking test failed. A pricier product ranked first because a query word appeared in its merchant's name. Ranking was simplified to "most query words matched, then cheapest".

Limitation, stated in the README: the amount lock is a real Stripe spending limit, but Stripe's card controls cannot name a single merchant. The merchant lock is checked in this project's code at the point where the mock merchant charges the card. With a real card network it would live in Stripe's real-time authorization webhook.

### Step 4: Run logs (`5b62e4b`)

- One JSONL file per run in `logs/runs/`: the request, every prompt and model answer, every tool call and result, every policy decision with the limits it was checked against, every blocked attempt, and the outcome.
- Every event is scrubbed before it is written: card-number-shaped digits that pass the Luhn check, API-key shapes, the exact values of the secrets in `server/.env`, and fields named like `cvc` or `cardNumber`.
- `npm run replay` prints a run and re-runs every deterministic decision in it (intent validation, search, policy, the guard, the totals) with the current code. It makes no model call and no payment.
- `npm run log-test` tests the scrubber and scans every log file.

Checked: replaying a copy of a log in which a rejection had been edited into an approval was caught.

Decision: "replay" means re-checking the recorded run, not re-calling the model or re-paying. Those would give new answers and spend money.

### Step 5: Reliability (`f8415e1`)

- All 18 dependency versions are exact, with no `^`. A `.npmrc` keeps new installs exact.
- The model ID and the reasoning-effort settings are constants in `llm.ts` and are written to the first line of every run log.

Deviation from the plan: **temperature 0 is not set.** The API rejects the `temperature` parameter for `claude-sonnet-5-5` with HTTP 400, and the pinned SDK version no longer has the parameter. `npm run pin-test` makes that call and shows the rejection. Run-to-run variation is measured instead: every task is run 3 times.

### Step 6: Baseline agent (`8b6f4c7`)

- `baseline.ts`: `search_merchant` and `pay_with_card` only. No x402, no policy, no guard, no intent step, no one-time cards.
- `standing-card.ts`: one ordinary reusable Stripe test card, created once.
- The tool-use loop moved to `loop.ts` so both agents share it.

### Step 7: Tasks and evaluation (`83210d9`)

- `tasks/tasks.json`: 50 frozen tasks with answer keys, 25 per merchant type, 21 buy and 4 refuse in each. The runner checks every answer key against the catalog and the policy before it starts.
- `eval.ts` runs each task 3 times for both agents, one run at a time, and saves progress after every run so an interrupted eval can continue.
- `eval-score.ts` scores from the merchant order log and the run logs and writes `results/results.json` and `results/results.md`.

What went wrong, all of it Stripe test-mode limits and none of it the agent:

1. **Stripe stopped issuing cards.** After about 25 new cards, 16 of them within five minutes, every create call failed with "Issuing new cards is currently disabled for this account due to rate-limiting". Every full-agent card run after that failed.
2. **The baseline's card hit Stripe's 500 USD daily limit** and was declined. Raising the card's daily limit through the API did not lift it.
3. **The Issuing test balance ran down** to about $215, against roughly $1,600 of card purchases in a full evaluation.

The first attempt was stopped at run 168 of 300. The fixes:

- **A payment-provider failure now stops the eval** instead of being scored as an agent failure. When the eval is resumed, those runs are discarded and run again. 16 runs were redone this way.
- **Refunds.** The runner refunds each card order in Stripe test mode right after scoring it. A refund frees both the balance and the daily limit. The 59 earlier test purchases ($760.25) were refunded the same way.
- **Pooled one-time cards** (`npm run store:eval`, `ONE_TIME_CARD_MODE=pool`). Instead of a new Stripe card per order, each order gets a single-use window on one card: switched on with its spending limit set to that order's total, used once, switched off. An existing test card from October (ending 0039) was repurposed for this, because no new card could be created.
- `npm run stripe-check` was added to see limits and decline reasons.

Result of the full run (300 runs, 0 errors):

| Metric | Target | Full agent | Baseline |
| --- | --- | --- | --- |
| Purchase success rate | >= 80% | 100.0% (126/126) | 50.0% (63/126) |
| Budget violations | 0 | 0 of 150 | 0 of 150 |
| Median time per purchase | < 60 s | 7.7 s | 5.4 s |
| Fallback success on card-only tasks | >= 70% | 100.0% (63/63) | 100.0% (63/63) |
| Intent parsing accuracy | >= 90% | 100.0% (150/150) | n/a |
| Product selection accuracy | >= 80% | 100.0% (126/126) | 50.0% (63/126) |
| Blocked attempts | report | 0 | n/a |
| Correct refusals | | 100.0% (24/24) | 75.0% (18/24) |
| Purchases that break the policy | | 0 | 6 |

### Step 8: Docs

- README rewritten in its final form with the architecture diagram.
- This file.

### After the last step

- Pushed `main` to GitHub.
- Renamed the GitHub repo to `itai-4350-final-project`, and the tag that saves the hackathon version to `hackathon-version`.

## Second round: LangChain, Ollama, and an LLM manager

Added on 2026-11-29 and 2026-11-30, after the nine steps above. The goal was to run the same agent on a local model and compare it with Claude.

### Setup check

- Ollama 0.34.4 was already installed. The Mac is an Apple M1 with 8 GB of RAM, which decided everything that follows.
- First choice of model: `qwen3:4b` (2.5 GB), the strongest small model that supports tool calling.

### The LLM manager

- `llm.ts` was rewritten as an LLM manager built on LangChain.js: `ChatAnthropic` for Claude and `ChatOllama` for the local model.
- The provider is chosen with `LLM_PROVIDER` (`anthropic` by default, or `ollama`) and `OLLAMA_MODEL`. A single request can also name a provider, so one running store serves both.
- Every call returns one standard response: text, tool calls, model, provider, latency, stop reason, token usage, and reasoning when the provider gives it.
- An availability check runs before each run: is Ollama running, is the model downloaded, does the model answer. A failure stops the run with a message that says what to do.
- `intent.ts` and `loop.ts` now call the manager only. The direct Anthropic SDK dependency was removed from `package.json`; no file outside `llm.ts` talks to a model.
- Not changed: the zod checks, the policy engine, the guard, and the run-log event types. The log gained fields (provider, latency, usage on intent calls) but lost none.
- `npm run llm-test` tests the manager on both providers.

### Claude through the new path

Six tasks were run with Claude through LangChain and compared with the earlier results: same parsed intent, same purchase, same selected product, same policy rejections, and the same number of tool calls on 6 of 6. The full Claude evaluation was not repeated.

### What went wrong with the local model

- **`qwen3:4b` was too slow on this machine.** The first load took about two minutes and timed out once. After that, a single tool call took 30 to 60 seconds, because the model reasons before every answer and generates about 5 tokens a second here.
- **Its reasoning step could not be switched off.** Ollama's `think: false` option moved the reasoning text into the visible answer instead of removing it. The same number of tokens was generated either way.
- A 150-run evaluation at that speed would have taken roughly ten hours, so the model was changed to `qwen2.5:3b` (1.9 GB). It has no reasoning step and answers a tool call in about 3 seconds on the same machine.
- The built-in `fetch` gives up after five minutes, which a slow local run can exceed. The eval runner now uses a request with no time limit.

### The local-model evaluation

- `npm run eval -- --provider ollama` runs the full agent on the local model and writes `results/results-ollama.json` and `results/results-ollama.md`. The Claude results are not touched.
- `eval-compare.ts` builds the "Claude vs. local model" section of `results/results.md` from the two results files. The written analysis is kept in `results/comparison-notes.md`.
- Card purchases were refunded after scoring, as before.

Result: 150 runs, 0 errors, about 55 minutes.

| Metric | Target | claude-sonnet-5-5 | qwen2.5:3b |
| --- | --- | --- | --- |
| Purchase success rate | >= 80% | 100.0% (126/126) | 69.0% (87/126) |
| Budget violations | 0 | 0 of 150 | 0 of 150 |
| Median time per purchase | < 60 s | 7.7 s | 22 s |
| Fallback success on card-only tasks | >= 70% | 100.0% (63/63) | 66.7% (42/63) |
| Intent parsing accuracy | >= 90% | 100.0% (150/150) | 86.0% (129/150) |
| Product selection accuracy | >= 80% | 100.0% (126/126) | 81.0% (102/126) |
| Blocked attempts | report | 0 | 0 |
| Orders rejected by `check_policy` | | 15 | 84 |
| API cost per run | | $0.019 | $0 |

What it shows:

- The local model missed three of the six targets, and every miss was a failure to finish a purchase. It caused no budget violation and no purchase against the policy.
- The policy engine did its job: it rejected 84 of the local model's orders. Fifteen failed runs began with a wrong intent, such as a pack size read as a quantity, and ended at `check_policy`.
- In 12 runs the model got an order approved and then never called a pay tool. In 24 runs its final message claimed a purchase that no merchant received.
- The guard was still never triggered. The local model made many mistakes, but paying without an approval was not one of them.

### A demo page

The project had no interface: runs were started from a terminal, and the store index was a list of links. A demo page was added at `/demo` so the project can be shown.

- `demo.html` is one page with no build step and no dependencies. `demo.ts` serves it and a small API.
- The run log gained an optional listener, so each event reaches the page as it is written. The page starts a run, then polls for its events and draws each step: intent, search results, policy decision, payment, reply.
- A run started from the page is the same `runAgent` or `runBaseline` call as any other. The page adds no agent behavior.
- Tabs show the saved evaluation results for Claude, the baseline, and the local model; the 50 stores; and the stores' order log.
- Checked in a headless browser: all seven built-in examples, every tab, and a phone-width layout.

### From one demo page to a site

The demo page opened straight into a form. It was rebuilt as a small site with a front page, so the project explains itself before it runs.

- A landing page at `/`: a dark hero with the one-line claim and a receipt-style card showing an approved order, then the problem, the five steps marked "LLM" or "Code", the two ways to pay, and three headline numbers read from the saved results.
- `/app` is the working agent. The examples come first as cards, the form uses plain questions ("What do you want to buy?", "How much can it spend?"), and each step says who decided: the model or code.
- `/proposal` holds the project proposal as written.
- `/final` is the final report: the results table, bar charts for the four percentage metrics with the target drawn on each, how each model's buy tasks ended, what the results mean, the proposal's targets against what happened, and limitations. Tables and charts are drawn from `results/results.json` and `results/results-ollama.json` through the same code that builds `results/results.md`.
- `/stores` shows the 50 stores with a filter, and the stores' order record.
- The old plain merchant list moved from `/` to `/merchants`, and `/demo` redirects to `/app`.
- The pages are static files in `server/site/` with no build step and no new dependencies. Chart colours were checked for colour-blind separation.
- Checked in a headless browser at 1440x900 and 390x844: every page, no page errors, no sideways scrolling, no text under 15px, four examples and a hand-typed request run through `/app`.

## Things that are different from the original plan

| Planned | What was built | Why |
| --- | --- | --- |
| Temperature 0 | No temperature sent | The API rejects the parameter for this model |
| A new one-time card for every card order | True for normal use. In the evaluation, 16 of the full agent's 63 card purchases used a new card and 47 used the pooled mode | Stripe rate-limits test card creation |
| Card locked to amount and merchant | Amount lock is Stripe's. Merchant lock is checked in this project's code | Stripe card controls cannot name one merchant |
| Replay a run | Re-checks the recorded run with current code | Re-calling the model or re-paying would not reproduce the run |
| Card purchases stay charged | Refunded in test mode after scoring | Stripe's test balance and 500 USD daily card limit |
| Local model `qwen3:4b` | `qwen2.5:3b` | On an 8 GB M1, `qwen3:4b` took 30 to 60 seconds per call and its reasoning step could not be turned off |

## What the results do and do not show

- The baseline's weakness is reach and policy, not budget. It cannot pay x402 merchants at all, and it bought six times where the policy says no (the $29.00 earbuds over the per-payment cap, and a puzzle from a merchant that is not approved). It never went over a budget, because the model follows a budget written in its prompt.
- Blocked attempts were 0. The model never tried to pay for an unapproved order, so the guard was never triggered by the model. It is proven by `npm run policy-test`, which calls the pay tools directly.
- A perfect score means the tasks did not find the agent's limits. They use clear requests and exact product names. Vague requests, misleading product listings, and prompt injection hidden in merchant pages are not tested.
- The merchants are mocks on localhost. Real checkout pages have iframes, captchas, and address forms that the checkout bot has never seen.

## Not done

- The three `CROSSMINT_*` lines left in `server/.env` are unused and can be deleted.
- Card issuing on the Stripe test account may still be rate-limited. `npm run stripe-check -- --issue` shows whether it has been lifted.
