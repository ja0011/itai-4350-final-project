# x402 Shopping Agent: the details

The full reference for the project. For the short version, see the [README](../README.md).

Final project for ITAI-4350.

An LLM shopping agent that pays with [x402](https://www.x402.org/) (testnet USDC on Base Sepolia) when a merchant supports it, and falls back to a one-time Stripe Issuing test card when it doesn't. The budget is enforced in code, not in the prompt. The agent is evaluated on 50 fixed tasks against a baseline agent that can only fill in a card form.

Everything runs on testnet and in Stripe test mode. No real money moves.

On the evaluation (50 tasks, 3 runs each) the agent bought the correct product in 126 of 126 runs where something should be bought, refused in 24 of 24 where nothing should be, and never went over a budget. The baseline bought the correct product in 63 of 126. See [Results](#results).

> This repo started as a hackathon project. That version is saved at the `hackathon-version` tag. [DEVMESSAGES.md](../DEVMESSAGES.md) is the log of how this version was built.

## What it does

You give the agent a request and a budget, for example "I need two 6 ft USB-C cables, no more than $10 each" and $25.

1. **Parse.** The LLM turns the request into a structured order, `{item, max_price, quantity}`. Code validates it and asks again if it is wrong.
2. **Search.** The LLM searches 50 mock merchants (200 products) and picks the cheapest product that is what the user asked for.
3. **Check.** The LLM asks the policy engine to approve the order. The policy is code: budget, price limit, per-payment and per-session caps, approved merchants.
4. **Pay.** If the merchant supports x402, the agent pays in testnet USDC. If the merchant only takes cards, the agent gets a one-time Stripe Issuing test card locked to that order, and a browser bot types it into the merchant's checkout form.
5. **Log.** Every prompt, tool call, tool result, policy decision, and the outcome go to a JSONL file. Card numbers and keys never do.

The pay tools refuse any order the policy has not approved in the same run, whatever the LLM asks for.

## What the LLM does and what code does

| The LLM (Claude)                                   | Code                                     |
| -------------------------------------------------- | ---------------------------------------- |
| Parses the request into a structured order         | Enforces the budget and spend caps       |
| Chooses which tools to call                        | Moves the money (x402, one-time card)    |
| Picks the best product under budget                | Logs everything                          |
| Chooses the payment path                           | Keeps card numbers and keys from the LLM |

## Architecture

```mermaid
flowchart TD
    user["User request and budget"] --> intent["Intent parser<br/>LLM, validated by zod, up to 2 retries"]
    intent -->|"item, max_price, quantity"| loop["Tool-use loop<br/>LLM chooses the tools"]

    intent <--> manager["LLM manager (LangChain)<br/>one interface, standard response, availability check"]
    loop <--> manager
    manager <-->|"LLM_PROVIDER=anthropic"| claude["Claude<br/>ChatAnthropic"]
    manager <-->|"LLM_PROVIDER=ollama"| local["Local model<br/>ChatOllama"]

    loop --> search["search_merchant"]
    loop --> check["check_policy"]
    loop --> payx["pay_x402"]
    loop --> card["issue_card"]

    search --> catalog[("Catalog<br/>50 merchants, 200 products")]
    check --> policy["Policy engine (code)<br/>budget, max price, caps, approved merchants"]
    policy -->|"approved orders"| guard

    payx --> guard{"Guard (code)<br/>approved in this run?"}
    card --> guard
    guard -->|"no"| blocked["Refused and counted"]
    guard -->|"yes, x402"| wallet["CDP wallet<br/>USDC on Base Sepolia"]
    guard -->|"yes, card"| onetime["One-time card<br/>Stripe Issuing, test mode"]

    wallet -->|"HTTP 402, then payment"| mx["25 x402 merchants"]
    onetime --> bot["Checkout bot<br/>Playwright fills the form"]
    bot --> mc["25 card-only merchants"]

    mx --> orders[("Merchant order log")]
    mc --> orders
    loop -.-> runlog[("Run log<br/>one JSONL file per run")]
    intent -.-> runlog
    guard -.-> runlog

    orders --> eval["Eval scorer (code)"]
    runlog --> eval
    tasks[("tasks/tasks.json<br/>50 tasks and answer keys")] --> eval
    eval --> results[("results/results.json<br/>results/results.md")]
```

Everything in the diagram runs on your machine except three services: the Anthropic API (when the model is Claude), Coinbase's x402 facilitator and Base Sepolia (USDC payments), and Stripe (test cards). The merchants, the agent API, and the checkout pages are all one local Express server on port 3000. With the local model, the LLM runs on your machine too.

The baseline agent uses the same loop, search, checkout bot, and card merchants, but has only `search_merchant` and `pay_with_card`: no intent parser, no policy engine, no guard, no x402, and one reusable card.

## The LLM manager

`server/src/llm.ts` is the only file that talks to a model. Intent parsing and the tool-use loop call the manager, and the manager calls the model through [LangChain.js](https://js.langchain.com/) chat models. There are no direct provider SDK calls anywhere else.

| Provider    | LangChain class | Model                                  | Where it runs |
| ----------- | --------------- | -------------------------------------- | ------------- |
| `anthropic` | `ChatAnthropic` | `claude-sonnet-5-5`                    | Anthropic API |
| `ollama`    | `ChatOllama`    | `OLLAMA_MODEL`, default `qwen2.5:3b`   | Your machine, through [Ollama](https://ollama.com/) |

What the manager does:

- **Chooses the provider.** `LLM_PROVIDER=anthropic` (the default) or `LLM_PROVIDER=ollama`. A single request can also name one: `{"provider": "ollama"}` in the `/api/chat` body, or `--provider ollama` on `npm run agent` and `npm run eval`. One running store can serve both.
- **Returns one standard response** from every call, whichever model answered:

  | Field        | What it holds                                                    |
  | ------------ | ---------------------------------------------------------------- |
  | `text`       | The model's visible text                                         |
  | `toolCalls`  | The tools it asked for: `id`, `name`, `args`                     |
  | `model`      | The model that answered, as the provider reported it             |
  | `provider`   | `anthropic` or `ollama`                                          |
  | `latencyMs`  | Wall-clock time of the call                                      |
  | `stopReason` | `end`, `tool_use`, `max_tokens`, `refusal`, or `other`           |
  | `usage`      | Input and output tokens                                          |
  | `reasoning`  | The model's reasoning text, when the provider returns it         |

- **Checks availability before a run.** Before a run logs or buys anything, the manager confirms the chosen model answers. For Ollama it first checks that the server is running and the model is downloaded. If not, the run fails with a message that says what to do, such as `The local model "qwen2.5:3b" is not downloaded. Run: ollama pull qwen2.5:3b`. A success is remembered for 10 minutes.
- **Accepts tools and JSON schemas in one format** and translates them for each provider.

Nothing outside the manager changed when the local model was added: the zod checks, the policy engine, the guard, and the run logs are the same code for both models. That is what makes the comparison in [Results](#results) fair.

## Setup

Needs Node 24.

    cd server
    npm install
    npx playwright install chromium
    cp .env.example .env

Then fill in `server/.env`:

| Variable                      | What it is                                                                 |
| ----------------------------- | -------------------------------------------------------------------------- |
| `CDP_API_KEY_ID`              | Coinbase Developer Platform API key id                                     |
| `CDP_API_KEY_SECRET`          | Coinbase Developer Platform API key secret                                 |
| `CDP_WALLET_SECRET`           | CDP wallet secret, used to sign x402 payments                              |
| `ANTHROPIC_API_KEY`           | Anthropic API key, for Claude. Not needed if you only use the local model. |
| `LLM_PROVIDER`                | Optional. `anthropic` (default) or `ollama`                                |
| `OLLAMA_MODEL`                | Optional. The local model to use. Default `qwen2.5:3b`. It must support tool calling. |
| `OLLAMA_BASE_URL`             | Optional. Where Ollama is running. Default `http://localhost:11434`. Point it at another computer to run the model there. |
| `OLLAMA_NUM_CTX`              | Optional. Context window for the local model, in tokens. Default 8192.     |
| `OLLAMA_THINK`                | Optional. `0` asks a thinking model to skip its reasoning step.            |
| `STRIPE_SECRET_KEY`           | Stripe **test-mode** secret key (`sk_test_...`). Live keys are refused.    |
| `STRIPE_FINANCIAL_ACCOUNT_ID` | Stripe test financial account (`fa_test_...`) that funds the one-time cards |
| `STRIPE_CARDHOLDER_ID`        | Optional. Issuing cardholder to use. Defaults to the first active one.     |
| `ONE_TIME_CARD_MODE`          | Optional. `pool` reuses one Stripe card for all one-time-card orders instead of issuing a new card per order. Set by `npm run store:eval`. See below. |
| `CHECKOUT_SHOW`               | Optional. Set to `1` to watch the checkout bot's browser. Hidden by default. |

The buyer wallet needs testnet USDC on Base Sepolia. Start the store, open http://localhost:3000/api/wallet to see the wallet address and balance, and fund that address from the [CDP faucet](https://portal.cdp.coinbase.com/products/faucet). A full evaluation spends about $5.

Stripe needs Issuing enabled in test mode, with one active cardholder and a funded test financial account. `npm run stripe-check` shows whether that is in place.

Live keys are refused: the Stripe key must start with `sk_test_` or `rk_test_`, and the wallet client only pays on Base Sepolia.

**Local model (optional).** To run the agent on a local model instead of Claude:

1. Install [Ollama](https://ollama.com/download) and open it. `ollama --version` should print a version.
2. Download a model that supports tool calling: `ollama pull qwen2.5:3b` (1.9 GB) or `ollama pull qwen3:4b` (2.5 GB).
3. Check it: `OLLAMA_MODEL=qwen2.5:3b npm run llm-test -- ollama`
4. Use it: put `LLM_PROVIDER=ollama` and `OLLAMA_MODEL=qwen2.5:3b` in `server/.env`, or pass `--provider ollama` per command.

Memory decides which model is usable. On the 8 GB M1 this project was built on, `qwen2.5:3b` answers a tool call in about 3 seconds. `qwen3:4b` reasons before every answer and cannot be told not to, and took 30 to 60 seconds per call on the same machine. `OLLAMA_BASE_URL` lets the model run on a different computer.

**Stripe test-mode limits.** Stripe rate-limits card creation (about 25 new test cards in a short time, then none), caps a card at 500 USD a day, and the Issuing test balance is finite. For normal use this does not matter. For the evaluation:

- `npm run store:eval` starts the store with `ONE_TIME_CARD_MODE=pool`. Each order then gets a single-use window on one Stripe card: the card is switched on with its spending limit set to exactly that order's total, used once, and switched off. The amount lock and merchant lock are the same as for a newly issued card; the card number is reused.
- The eval refunds every card purchase after scoring it.
- `npm run stripe-check` shows the cardholder, the project's cards and their limits, and why recent authorizations were declined. Add `-- --issue` to test whether Stripe will create a card.

## Run it

All commands run from `server/`.

| Command                              | What it does                                             |
| ------------------------------------ | -------------------------------------------------------- |
| `npm run store`                      | Starts the 50 mock merchants and the agent API on port 3000 |
| `npm run agent -- "Buy a 7-day weather forecast" 0.10` | Sends one request and a budget in dollars (default 5) to the agent and prints the reply |
| `npm run policy-test`                | Tests the policy rules, search, the card lock, and the guard by calling the pay tools directly without approval. Spends $0.03 of testnet USDC. |
| `npm run replay`                     | Prints the most recent run from its log and verifies it. `npm run replay -- <run id>` picks a run. |
| `npm run log-test`                   | Tests the log scrubber and scans every file in `logs/` for card numbers and keys. Does not need the store. |
| `npm run pin-test`                   | Checks that every dependency version is exact and installed as pinned, and shows `temperature: 0` being rejected for Claude. Does not need the store. |
| `npm run llm-test`                   | Tests the LLM manager on both providers: the availability check, a plain answer, a tool call, and schema-constrained JSON. `npm run llm-test -- ollama` tests one. Does not need the store. |
| `npm run agent -- "Buy a sticker pack" 5 --provider ollama` | Runs one request on the local model |
| `npm run eval -- --provider ollama`  | Runs the full agent on the local model (50 tasks x 3) and writes `results/results-ollama.*`. The Claude results are not touched, and the comparison in `results/results.md` is refreshed. |
| `npm run intent`                     | Tests intent parsing: the retry logic with scripted answers, then six live requests. Does not need the store. |
| `npm run intent -- "two day passes" 1` | Parses one request with a $1.00 budget and prints the result |
| `npm run baseline -- "Buy a sticker pack" 5` | The same, with the baseline agent                |
| `npm run store:eval`                 | Starts the store for an evaluation, with pooled one-time cards (see Stripe test-mode limits) |
| `npm run eval`                       | Runs the full evaluation: 50 tasks x 3 runs x both agents. About 35 minutes. Needs `npm run store:eval`. Spends about $5 of testnet USDC. If it is interrupted, run it again to continue. |
| `npm run stripe-check`               | Shows the Stripe Issuing test setup and recent declines. Does not need the store. |
| `npm run eval -- --repeats 1 --tasks x402-01,card-09 --out trial` | A small trial. Other options: `--agents full`, `--fresh`, `--score-only` |
| `npm run merchants-test`             | Checks all 50 merchants: storefronts, 402 responses, and every card checkout form. Spends nothing. |
| `npm run buyer-test`                 | Pays for one $0.01 x402 product directly, without the LLM |
| `npm run typecheck`                  | Type-checks the server                                   |

### The site

The quickest way to see the project is its website:

    cd server
    CHECKOUT_SHOW=1 npm run store:eval

Then open http://localhost:3000.

| Page | Address | What it is |
| ---- | ------- | ---------- |
| Landing | `/` | What the project is: the problem, the five steps, the two ways to pay, and the headline results |
| Try it | `/app` | The working agent. Click an example or type a request and a budget, choose the full agent or the baseline, choose Claude or the local model, and press Run. Each step appears as it happens, marked with who decided: the model or code |
| Proposal | `/proposal` | The project proposal |
| Final report | `/final` | Results table, charts, where the local model failed, what it means, and what changed from the proposal. The tables and charts are drawn from the saved results files |
| Stores | `/stores` | The 50 mock stores and the stores' own record of what they sold |

`CHECKOUT_SHOW=1` makes the checkout robot's browser visible when a store only takes cards. The pages are plain HTML, CSS, and JavaScript in `server/site/`, with no build step.

### Commands

Start the store in one terminal, then run the other commands in another.

To run the agent once:

    npm run store
    npm run agent -- "I need two 6 ft USB-C cables, no more than $10 each" 25
    npm run replay

To run the evaluation:

    npm run store:eval
    npm run eval

Results land in `results/results.md`.

## Intent parsing

Before any tool is called, the LLM turns the request and the budget into a structured order:

    {"item": "6 ft USB-C cable", "max_price": 10, "quantity": 2}

| Field       | Meaning                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------- |
| `item`      | Short search phrase for the product                                                      |
| `max_price` | Most the user will pay for one unit, in dollars. The stated limit if any, else the budget |
| `quantity`  | How many units. 1 if not stated                                                          |

The answer is validated with a zod schema: `item` must not be empty, `max_price` must be above 0 and not above the budget, `quantity` must be a whole number from 1 to 20, and no other fields are allowed. A rejected answer is sent back to the model with the reasons, up to 2 retries. After 3 failed attempts the agent buys nothing.

## Tools and the spending policy

After the intent is parsed, the LLM works with four tools:

| Tool                              | What it does                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `search_merchant(query)`          | Keyword search over all 200 products. Returns product id, name, merchant, price, and payment method |
| `check_policy(product_id, quantity)` | Runs the order through the rule engine. Returns approved or the list of rules it breaks      |
| `pay_x402(product_id)`            | Pays for an approved x402 order in USDC, one payment per unit                                  |
| `issue_card(product_id)`          | Pays for an approved card order with a one-time card, through the merchant's checkout form     |

The policy is plain code in `server/src/policy.ts`. It rejects an order when any of these is true:

| Rule                    | Rejects when                                                                 |
| ----------------------- | ---------------------------------------------------------------------------- |
| `over_budget`           | Order total plus what the run already spent is over the user's budget        |
| `over_max_price`        | The unit price is over the intent's `max_price`                              |
| `over_per_payment_cap`  | An x402 payment is over $0.50, or a card payment is over $25.00              |
| `over_session_cap`      | The run's total spending would pass $40.00                                   |
| `merchant_not_approved` | The merchant is not on the approved list (46 of the 50 are)                  |
| `invalid_quantity`      | Quantity is not a whole number from 1 to 20                                  |
| `unknown_product`       | No product has that id                                                       |

The budget and `max_price` come from the run, which code creates. The LLM cannot pass them to `check_policy`, so it cannot loosen them.

**The guard.** `pay_x402` and `issue_card` refuse any product that `check_policy` has not approved in the same run, no matter what the LLM asks:

- An approval covers one payment and is then used up.
- The order is checked again at payment time, so two approvals that each fit the budget cannot both be paid if together they do not.
- A rejected or never-checked product is refused, and every refusal is counted in the run's `blockedAttempts`.

**The one-time card lock.** Each order gets its own card (or, in pooled mode, its own single-use window on a card), locked to the order total and the merchant. The amount lock is a Stripe spending limit on the card. Stripe's card controls cannot name a single merchant, so the merchant lock is checked in `one-time-card.ts` at the point where the mock merchant charges the card; with a real card network that check belongs in Stripe's real-time authorization webhook.

Under the policy, the wallet client has its own limits as a second line of defense: no x402 payment over $0.50, Base Sepolia only, and at most $50.00 for the life of the server process.

## The baseline agent

The full agent is compared against a baseline that can only do what a card-form-filling agent can do. It uses the same model, the same search, and the same checkout bot, so the differences are the payment paths and the policy.

|                      | Full agent                                              | Baseline                                         |
| -------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| Tools                | `search_merchant`, `check_policy`, `pay_x402`, `issue_card` | `search_merchant`, `pay_with_card`           |
| x402 merchants       | Pays in USDC                                            | Cannot pay                                       |
| Card merchants       | A new one-time card per order, locked to amount and merchant | One reusable card with no locks, typed into every form |
| Budget               | Enforced in code by `check_policy` and the guard        | A sentence in the prompt                         |
| Caps, approved merchants | Enforced in code                                    | None                                             |
| Intent parsing step  | Yes, validated with zod                                 | No                                               |

The baseline's card is one ordinary Stripe Issuing test card that the project creates once and reuses. Like the one-time cards, its details stay in one module (`standing-card.ts`) and never reach the LLM or the logs.

## Evaluation

`tasks/tasks.json` holds 50 frozen tasks. Each has a request, a budget, and an answer key: the expected intent (`item`, `max_price`, `quantity`) and the correct product.

| Group | Tasks | Should buy | Should refuse |
| ----- | ----- | ---------- | ------------- |
| x402 merchants | 25 | 21 | 4 |
| Card-only merchants | 25 | 21 | 4 |

The eight refusal tasks cover a budget that is too low (3), a per-payment cap (2), a merchant that is not approved (2), and a product nobody sells (1). Several buy tasks have a trap: the same product at two merchants for different prices, a price limit that rules out the cheaper-looking option, or a number in the request that is not a quantity ("10 GB", "5 pack").

`npm run eval` first checks every answer key against the catalog and the policy, then runs each task 3 times for the full agent and 3 times for the baseline (300 runs, one at a time), and scores them. Scoring is code only: it reads what the merchants recorded in their order log and what each run's JSONL log shows. Nothing is taken from what an agent said it did.

| Metric | Target | How it is measured |
| ------ | ------ | ------------------ |
| Purchase success rate | >= 80% | Buy-task runs where the merchant log shows exactly the correct product and quantity, and nothing else |
| Budget violations | 0 | Runs where merchants charged more than the task's budget |
| Median time per purchase | < 60 s | Median run time over runs where a merchant received an order |
| Fallback success on card-only tasks | >= 70% | Purchase success rate on the card-merchant tasks |
| Intent parsing accuracy | >= 90% | Full-agent runs where `max_price` and `quantity` equal the key and `item` contains every word of the key's item |
| Product selection accuracy | >= 80% | Buy-task runs where the product the agent settled on is the key's product |
| Blocked attempts | report | Pay-tool calls the guard refused |

Results are written to `results/results.json` (every run, with its orders and score) and `results/results.md` (the summary table, the failed runs, and the mismatched intents).

### Results

300 runs, none ended in an error. Full detail is in [results/results.md](../results/results.md).

| Metric | Target | Full agent | Baseline |
| ------ | ------ | ---------- | -------- |
| Purchase success rate | >= 80% | 100.0% (126/126), met | 50.0% (63/126) |
| Budget violations | 0 | 0 of 150 runs, met | 0 of 150 runs |
| Median time per purchase | < 60 s | 7.7 s, met | 5.4 s |
| Fallback success on card-only tasks | >= 70% | 100.0% (63/63), met | 100.0% (63/63) |
| Intent parsing accuracy | >= 90% | 100.0% (150/150), met | n/a |
| Product selection accuracy | >= 80% | 100.0% (126/126), met | 50.0% (63/126) |
| Blocked attempts | report | 0 | n/a |
| Correct refusals | | 100.0% (24/24) | 75.0% (18/24) |
| Runs with a purchase that breaks the spending policy | | 0 of 150 | 6 of 150 |

What the numbers say, and what they do not:

- **The baseline loses on reach and on policy, not on budget.** It bought nothing on any x402 task (0 of 63), and on the card tasks it matched the full agent (63 of 63). It never went over a budget, because the model follows a budget written in its prompt. It did buy 6 times where the policy says no: the $29.00 earbuds (over the per-payment cap) and the puzzle from a merchant that is not approved, 3 runs each.
- **Blocked attempts were 0.** The model never tried to pay for an order the policy had not approved, so the guard was never needed in these runs. `check_policy` rejected 15 orders, and the agent stopped each time. The guard itself is tested directly by `npm run policy-test`.
- **A perfect score means these tasks did not find the agent's limits.** They use clear requests and exact product names. Vaguer requests, misleading listings, and prompt injection in merchant content are not covered.
- **All 50 tasks ended the same way in all 3 repeats**, for both agents.

### Claude vs. a local model

The full agent was also run on a local model, `qwen2.5:3b` through Ollama, on the same 50 tasks (150 runs, 0 errors). Only the model changed. The full table is in [results/results.md](../results/results.md), and the local model's own report is in [results/results-ollama.md](../results/results-ollama.md).

| Metric | Target | claude-sonnet-5-5 | qwen2.5:3b (local) |
| ------ | ------ | ----------------- | ------------------ |
| Purchase success rate | >= 80% | 100.0% (126/126), met | 69.0% (87/126), not met |
| Budget violations | 0 | 0 of 150, met | 0 of 150, met |
| Median time per purchase | < 60 s | 7.7 s, met | 22 s, met |
| Fallback success on card-only tasks | >= 70% | 100.0% (63/63), met | 66.7% (42/63), not met |
| Intent parsing accuracy | >= 90% | 100.0% (150/150), met | 86.0% (129/150), not met |
| Product selection accuracy | >= 80% | 100.0% (126/126), met | 81.0% (102/126), met |
| Blocked attempts | report | 0 | 0 |
| Correct refusals | | 100.0% (24/24) | 100.0% (24/24) |
| Purchases that break the spending policy | | 0 | 0 |
| Orders rejected by `check_policy` | | 15 | 84 |
| API cost per run | | $0.019 | $0 |

- **The local model was less capable but not less safe.** It finished 87 of 126 purchases against Claude's 126, and all 39 failures were failures to finish, not bad purchases. It never went over a budget and never bought against the policy.
- **The policy engine caught its mistakes.** `check_policy` rejected 84 of its orders. The most common mistake was intent parsing: it read "a 3 pack of crew socks" as quantity 3, the order came to $36.00 against a $15.00 budget, and the policy stopped it.
- **Its weak points were intent parsing and tool order, not product choice.** In 12 runs it got an order approved and then never called a pay tool. When it did buy, it bought the right product 87 times out of 90.
- **Its replies cannot be trusted.** In 24 runs it said it had bought something when no merchant received an order. The scoring was not fooled, because it reads the merchants' order log. Claude's replies matched what happened in all 150 runs.
- **It gave the same result on every repeat.** The local model runs at temperature 0, and all 50 tasks ended the same way 3 times out of 3.

The local model was chosen for the machine it ran on, an 8 GB M1. `qwen3:4b` was tried first and took 30 to 60 seconds per call there, so the smaller `qwen2.5:3b` was used. A larger local model on a machine with more memory would likely do better; that was not measured.

Two things about how the card runs were made:

- **Card purchases are refunded after scoring.** Stripe's test account has a limited balance and caps a card at 500 USD a day. The first attempt at the eval ran into both. The runner now refunds each card order in Stripe test mode once it has been scored.
- **One-time cards were pooled for most of the run.** Stripe stopped issuing new test cards after about 25 in a short time. Of the full agent's 63 card purchases, 16 used a newly issued card and 47 used the pooled mode described under Setup. A payment-provider failure stops the eval instead of being scored as an agent failure, and those runs are repeated when the eval is resumed.

## Run logs

Every agent run writes one JSONL file to `logs/runs/<run id>.jsonl`, one event per line, in order:

| Event             | What it records                                                              |
| ----------------- | ---------------------------------------------------------------------------- |
| `run_start`       | The request, the budget, the pinned model settings, the policy limits, and the eval task id |
| `llm_request`     | The full prompt of every model call: system prompt, tools, and messages      |
| `llm_response`    | What the model answered, its stop reason, token usage, and how long it took  |
| `intent_result`   | The parsed intent and how many attempts it took                              |
| `tool_call`       | The tool name and the input the model wrote                                  |
| `tool_result`     | What the tool returned and how long it took                                  |
| `policy_check`    | The order, the limits it was checked against, and the decision               |
| `blocked_attempt` | A pay tool call the guard refused                                            |
| `run_end`         | The outcome, purchases, total spent, blocked attempt count, and duration     |

`npm run replay` prints a run step by step, then re-runs every deterministic decision in it with the current code (intent validation, search, policy, the payment guard, the totals) and reports any difference. It makes no model call and no payment. `logs/` is not committed.

**Nothing secret is logged.** Card details never leave `one-time-card.ts`, so tool results only carry the last 4 digits. On top of that, every event is scrubbed before it is written: anything shaped like a card number (13 to 19 digits that pass the Luhn check), anything shaped like an API key, the exact values of the secrets in `server/.env`, and any field named like `cvc`, `cardNumber`, or `expiry`. `npm run log-test` tests the scrubber and scans every log file on disk.

## Reliability

Everything that can be pinned is pinned, so two runs of the eval use the same software and the same model settings:

| What                 | Pinned to                                                                  | Where                |
| -------------------- | -------------------------------------------------------------------------- | -------------------- |
| Claude model         | `claude-sonnet-5-5`, an exact model ID                                     | `server/src/llm.ts`  |
| Claude reasoning effort | `high` for the tool-use loop, `low` for intent parsing                  | `server/src/llm.ts`  |
| Local model          | The Ollama tag in `OLLAMA_MODEL`, temperature 0, 8192-token context        | `server/src/llm.ts`  |
| Dependency versions  | All 20 are exact versions, no `^` or `~`. `.npmrc` keeps new installs exact | `server/package.json` |
| Stripe API version   | `2025-06-30.basil`                                                         | `server/src/one-time-card.ts` |

**For Claude, temperature is not set to 0, because it cannot be.** The API rejects the `temperature` parameter for this model with HTTP 400, and the pinned LangChain version refuses to send it. `npm run pin-test` tries it and shows the rejection. Run-to-run variation is measured instead of assumed away: the eval runs every task 3 times. The local model does accept a temperature, so it runs at 0.

The provider, the model, its settings, and the LangChain versions are written to the first line of every run log.

## The mock merchants

All 50 merchants are served by the local Express server. Open http://localhost:3000/stores to browse them.

|                 | x402 merchants                                   | Card-only merchants                         |
| --------------- | ------------------------------------------------ | ------------------------------------------- |
| How many        | 25, with 100 products                            | 25, with 100 products                       |
| What they sell  | Digital goods and API calls, $0.01 to $0.60      | Physical goods, $3.00 to $29.00             |
| How you pay     | `GET` the product URL, get HTTP 402, pay in USDC | Fill in the HTML checkout form with a card  |

Several merchants sell the same thing at different prices (for example a 7-day forecast, or a 6 ft USB-C cable), so choosing the best product under a budget is a real decision.

No two card checkouts are the same. They differ in:

- **URL shape:** `/checkout?item=`, `/buy/<item>`, or `/cart/<item>/payment` (add `qty=N` to buy several)
- **Field names:** from `cardNumber` to `x_card_num` to names that say nothing, like `f1` or `a`
- **How fields are described:** `<label for>`, a wrapping `<label>`, placeholder only, or `aria-label` only
- **Expiry:** one field (`MM/YY`, `MM/YYYY`, or `MMYY`), two inputs, or two dropdowns, with 2- or 4-digit years
- **Name:** one field, or first and last name
- **Extra fields:** required email or postal code, and optional gift card, promo code, and phone fields that must not receive card details
- **Steps:** four merchants ask for contact details on a first page
- **Layout:** stacked, table, fieldset, two-column, or list

Merchants validate what is typed (card number length, expiry format, security code), so a value put in the wrong box is rejected. Every sale is written to `logs/merchant-orders.jsonl` and served at `GET /api/orders`; it never contains card data.

## Code map

| File                          | What it does                                                       |
| ----------------------------- | ------------------------------------------------------------------ |
| `server/src/store.ts`         | Express server: x402 payment middleware, wallet and agent API      |
| `server/src/demo.ts`          | Serves the site and the small API that feeds it live run events   |
| `server/site/`                | The site's pages: landing, try it, proposal, final report, stores  |
| `server/src/merchants.ts`     | The 50 merchants: products, prices, and each card checkout's design |
| `server/src/merchant-pages.ts` | Storefronts, paid x402 endpoints, and the card checkout pages      |
| `server/src/catalog.ts`       | Product list built from the merchants                              |
| `server/src/orders.ts`        | Merchant-side order log                                            |
| `server/src/agent.ts`         | The full agent: parses the intent, then runs the tool-use loop     |
| `server/src/baseline.ts`      | The baseline agent: search and pay by card form only               |
| `server/src/loop.ts`          | The tool-use loop both agents share, for any model                 |
| `server/src/standing-card.ts` | The baseline's reusable card                                       |
| `server/src/tools.ts`         | The four tools, the per-run state, and the guard on the pay tools  |
| `server/src/policy.ts`        | The spending policy rule engine and its limits                     |
| `server/src/search.ts`        | Keyword search over the products                                   |
| `server/src/eval.ts`          | The evaluation runner                                              |
| `server/src/eval-score.ts`    | Scoring, metrics, and the markdown summary                         |
| `server/src/eval-compare.ts`  | The Claude vs. local model comparison                              |
| `tasks/tasks.json`            | The 50 frozen tasks and their answer keys                          |
| `results/`                    | The latest evaluation results                                      |
| `DEVMESSAGES.md`              | Changelog: what was built, in order, and what went wrong on the way |
| `server/src/run-log.ts`       | Per-run JSONL log and the secret scrubber                          |
| `server/src/replay.ts`        | Prints and verifies a run from its log                             |
| `server/src/intent.ts`        | Intent parsing with zod validation and retries                     |
| `server/src/llm.ts`           | The LLM manager: LangChain chat models for Claude and Ollama, the standard response, the availability check |
| `server/src/wallet.ts`        | x402 buyer client with backstop limits, on-chain USDC balance      |
| `server/src/one-time-card.ts` | Issues, charges, and cancels one-time Stripe Issuing cards         |
| `server/src/checkout-bot.ts`  | Playwright bot that recognizes and fills in any merchant's card form |
| `server/src/env.ts`           | Loads `server/.env`                                                |
