# x402 Shopping Agent

Final project for ITAI-4350.

An AI agent that shops for you and pays for what it finds. You give it a request and a budget. It finds the product, checks that it is allowed to buy it, and pays.

The main idea: **the AI chooses, but code decides.** The AI picks what to buy. Code checks the budget and moves the money, so the AI cannot overspend even if it makes a mistake.

Everything uses test money. No real money moves.

## What it does

1. **Understands the request.** The AI turns "two USB-C cables, max $10 each" into an order: item, top price, quantity.
2. **Searches.** It looks through 50 practice stores and picks the cheapest match.
3. **Checks the rules.** Code checks the budget, the spending limits, and the list of approved stores.
4. **Pays.** Only if the rules say yes. It pays one of two ways:
   - **x402**: the store asks for payment over the web and the agent pays in digital dollars (USDC).
   - **A one-time card**: for stores that only take cards. The card works for that one order only.
5. **Keeps a record.** Every step is saved to a log.

```mermaid
flowchart LR
    you["Your request<br/>and budget"] --> ai["AI<br/>understands, searches, picks"]
    ai --> rules{"Code checks<br/>the rules"}
    rules -->|"no"| stop["Nothing is bought"]
    rules -->|"yes"| pay["Code pays<br/>x402 or one-time card"]
    pay --> store["Store"]
```

## Results

I tested it on 50 shopping tasks, 3 times each, and compared three setups.

| | My agent with Claude | Basic agent with Claude | My agent with a small local AI |
| --- | --- | --- | --- |
| Purchases done correctly | 126 of 126 | 63 of 126 | 87 of 126 |
| Times it went over budget | 0 | 0 | 0 |
| Purchases that broke the rules | 0 | 6 | 0 |
| Typical time per purchase | 7.7 seconds | 5.4 seconds | 22 seconds |

What this shows:

- **My agent met every target** I set in the proposal.
- **The basic agent** can only fill in a card form and has no rules. It could not pay half the stores, and it bought things the rules forbid.
- **The small local AI made a lot more mistakes, but it never overspent.** The code stopped 84 of its bad orders. A weaker AI gets less done, but it does not become less safe.

The full results are in [results/results.md](results/results.md).

## See it run

You need Node 24 and the keys listed under Setup.

```
cd server
npm install
npx playwright install chromium
CHECKOUT_SHOW=1 npm run store:eval
```

Then open http://localhost:3000 in your browser.

| Page | What it is |
| --- | --- |
| Home | What the project is |
| Try it | The working agent. Click an example and watch each step |
| Proposal | The project proposal |
| Final report | Results, charts, and what they mean |
| Stores | The 50 practice stores |

## Setup

Copy `server/.env.example` to `server/.env` and fill in:

| Key | Where it comes from |
| --- | --- |
| `ANTHROPIC_API_KEY` | Anthropic, for the Claude AI |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`, `CDP_WALLET_SECRET` | Coinbase Developer Platform, for the x402 wallet |
| `STRIPE_SECRET_KEY`, `STRIPE_FINANCIAL_ACCOUNT_ID` | Stripe, in test mode, for the one-time cards |

To use a local AI instead of Claude, install [Ollama](https://ollama.com/download), run `ollama pull qwen2.5:3b`, and pick "Local model" on the Try it page.

## What is in this repo

| Folder or file | What it is |
| --- | --- |
| `server/src/` | All the code |
| `server/site/` | The website |
| `tasks/tasks.json` | The 50 test tasks and their correct answers |
| `results/` | The test results |
| `DEVMESSAGES.md` | What I built, step by step |
| `docs/DETAILS.md` | The full technical details |

The AI part of the project is in these files in `server/src/`:

| File | What it does |
| --- | --- |
| `llm.ts` | The LLM manager. Connects to Claude or a local model through LangChain |
| `intent.ts` | Turns a request into an order, and checks the AI's answer |
| `loop.ts` | Lets the AI call tools one step at a time |
| `tools.ts` | The four tools the AI can use: search, check the rules, pay with x402, pay with a card |
| `agent.ts` | Puts it all together |
| `policy.ts` | The spending rules. This is code, not AI |

## Limits

- The stores are practice stores I built, so they are easier than real ones.
- 50 tasks is a small test.
- Everything runs in test mode.

More detail is in [docs/DETAILS.md](docs/DETAILS.md).
