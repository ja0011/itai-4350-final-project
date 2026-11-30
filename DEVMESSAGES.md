# DEVMESSAGES

What was built, in order, and the problems that came up. The README is the short overview; `docs/DETAILS.md` has the technical details.

## Changelog

### 1. Clean start
- Saved the earlier hackathon version of the repo under the `hackathon-version` tag.
- Removed the old phone app and everything not needed for this project.
- Kept the parts worth building on: the agent loop, the x402 wallet code, the one-time card code, and the checkout robot.

### 2. 50 practice stores
- Added 25 stores that take x402 and 25 that only take cards, with 200 products in total.
- Several stores sell the same product at different prices, so finding the cheapest one is a real choice.
- Every card store has a different checkout form.
- Rewrote the checkout robot so it recognizes form fields by their labels and can fill in all 25 forms.

### 3. Intent parser
- The AI turns a request into an order: item, top price, quantity.
- Code checks the answer against a schema and asks again, up to 2 times, if it is wrong.

### 4. Tools and spending rules
- Added the four tools: `search_merchant`, `check_policy`, `pay_x402`, `issue_card`.
- Added the policy engine: budget, price limit, spending caps, and approved stores.
- Added the guard: the pay tools refuse any order the policy has not approved. Every refusal is counted.

### 5. Run logs
- Every run writes a log of each prompt, tool call, result, and decision.
- Card numbers and keys are removed before anything is written.
- Added a replay command that re-checks a run from its log.

### 6. Pinned versions
- Pinned the AI model and every package version, so results can be repeated.

### 7. Basic agent to compare against
- Added a second agent that can only search and fill in a card form. It has no rules and no x402.

### 8. 50 tasks and the evaluation
- Wrote 50 test tasks with correct answers: 25 for x402 stores and 25 for card stores.
- Added a runner that runs every task 3 times for each agent and scores the results from the stores' own sales records.

### 9. LLM manager with LangChain and Ollama
- Rewrote `llm.ts` as an LLM manager built on LangChain. It works with Claude (ChatAnthropic) or a local model (ChatOllama).
- Every call returns the same response shape: text, tool calls, model, provider, and time taken.
- It checks that the model is available before a run starts.
- Ran the same 50 tasks on a small local model to compare it with Claude.

### 10. Website
- Added a site with a home page, a page to try the agent, the proposal, the final report with charts, and the stores.

## Results

| | My agent with Claude | Basic agent with Claude | My agent with a small local AI |
| --- | --- | --- | --- |
| Purchases done correctly | 126 of 126 | 63 of 126 | 87 of 126 |
| Times it went over budget | 0 | 0 | 0 |
| Purchases that broke the rules | 0 | 6 | 0 |
| Intent parsed correctly | 150 of 150 | not applicable | 129 of 150 |
| Orders the policy rejected | 15 | not applicable | 84 |

## Problems that came up

- **Stripe's test limits.** Stripe stopped creating new test cards after about 25, and limits each card to $500 a day. The evaluation now reuses one card with a fresh lock for each order, and refunds each test purchase after scoring it.
- **Temperature 0 was not possible.** The Claude model rejects that setting. Instead, every task runs 3 times to measure how much results vary. The local model does run at temperature 0.
- **The first local model was too slow.** `qwen3:4b` took 30 to 60 seconds per call on an 8 GB laptop, so I switched to the smaller `qwen2.5:3b`, which takes about 3 seconds.
- **One search-ranking bug.** A pricier product ranked first because a search word matched its store's name. Fixed by ranking cheapest first among equal matches.

## What is different from the proposal

| Planned | What was built | Why |
| --- | --- | --- |
| Temperature 0 | Not sent to Claude. The local model runs at 0 | The Claude model rejects it |
| A new one-time card for every order | True in normal use. In the evaluation, 16 of 63 card purchases used a new card and 47 reused one card with a new lock per order | Stripe limits how many test cards can be created |
| Card locked to the amount and the store | The amount lock is Stripe's. The store lock is checked in this project's code | Stripe's card controls cannot name one store |
| Card purchases stay charged | Refunded in test mode after scoring | Stripe's test balance and daily limit |

## What the results do and do not show

- The basic agent's weakness is reach and rules, not budget. It cannot pay x402 stores, and it bought 6 times where the rules say no.
- The local model made many more mistakes, but none of them cost money. The policy rejected 84 of its orders.
- In 24 runs the local model said it bought something when it had not. The scoring was not fooled, because it reads the stores' records.
- The guard was never triggered by either model. It is tested separately by calling the pay tools directly.
- Claude's perfect score means these tasks were not hard enough to find its limits.
- The stores are practice stores, so results may not carry over to real ones.
