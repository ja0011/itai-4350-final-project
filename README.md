# x402 Shopping Agent

Final project for ITAI-4350.

An LLM shopping agent that pays with [x402](https://www.x402.org/) (testnet USDC on Base Sepolia) when a merchant supports it, and falls back to a one-time Stripe Issuing test card when it doesn't. The budget is enforced in code, not in the prompt. The agent is evaluated on 50 fixed tasks against a baseline agent that can only fill in a card form.

Everything runs on testnet and in Stripe test mode. No real money moves.

> This repo started as a hackathon project. That version is saved at the `hackathon-version` tag.

## What the LLM does and what code does

| The LLM (Claude)                                   | Code                                     |
| -------------------------------------------------- | ---------------------------------------- |
| Parses the request into a structured order         | Enforces the budget and spend caps       |
| Chooses which tools to call                        | Moves the money (x402, one-time card)    |
| Picks the best product under budget                | Logs everything                          |
| Chooses the payment path                           | Keeps card numbers and keys from the LLM |

## Status

The project is being built in steps. This table is updated as each one lands.

| Step | What                                                              | State |
| ---- | ----------------------------------------------------------------- | ----- |
| 0    | Clean up the hackathon code                                       | Done  |
| 1    | 50 mock merchants (25 x402, 25 card-only)                         | To do |
| 2    | Intent parsing into `{item, max_price, quantity}`, checked by zod | To do |
| 3    | Tools: `search_merchant`, `check_policy`, `pay_x402`, `issue_card` | To do |
| 4    | JSONL run logs                                                    | To do |
| 5    | Pinned model, temperature 0, pinned SDK versions                  | To do |
| 6    | Baseline agent (card form only)                                   | To do |
| 7    | 50 tasks and the evaluation runner                                | To do |
| 8    | Full docs and architecture diagram                                | To do |

What works today: a mock store with two x402 items and two card-only items, and a Claude tool-use agent that buys from it. x402 items are paid in USDC from a Coinbase CDP wallet, with per-payment ($5.00) and per-session ($20.00) caps enforced by the wallet client. Card-only items are paid with a one-time Stripe Issuing card that is capped at the item price, typed into the checkout form by a Playwright bot, and cancelled after use. The LLM only ever sees the card's last 4 digits.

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
| `ANTHROPIC_API_KEY`           | Anthropic API key for the agent                                            |
| `STRIPE_SECRET_KEY`           | Stripe **test-mode** secret key (`sk_test_...`). Live keys are refused.    |
| `STRIPE_FINANCIAL_ACCOUNT_ID` | Stripe test financial account (`fa_test_...`) that funds the one-time cards |
| `STRIPE_CARDHOLDER_ID`        | Optional. Issuing cardholder to use. Defaults to the first active one.     |

The buyer wallet needs testnet USDC on Base Sepolia. `npm run store` logs nothing secret, and `GET /api/wallet` returns the wallet address to fund from the [CDP faucet](https://portal.cdp.coinbase.com/products/faucet).

## Run it

All commands run from `server/`.

| Command                              | What it does                                             |
| ------------------------------------ | -------------------------------------------------------- |
| `npm run store`                      | Starts the mock store and the agent API on port 3000     |
| `npm run agent -- "Buy the day pass"` | Sends one request to the agent and prints the reply      |
| `npm run buyer-test`                 | Pays for one x402 item directly, without the LLM         |
| `npm run typecheck`                  | Type-checks the server                                   |

Start the store in one terminal, then run the agent in another.

## Code map

| File                         | What it does                                                      |
| ---------------------------- | ----------------------------------------------------------------- |
| `server/src/store.ts`        | Express server: x402-protected item routes, card checkout, agent API |
| `server/src/agent.ts`        | Claude tool-use loop                                              |
| `server/src/wallet.ts`       | x402 buyer client with spend caps, on-chain USDC balance          |
| `server/src/one-time-card.ts` | Issues, charges, and cancels one-time Stripe Issuing cards        |
| `server/src/checkout-bot.ts` | Playwright bot that fills in the card checkout form               |
| `server/src/catalog.ts`      | Items, prices, and spend caps                                     |
| `server/src/env.ts`          | Loads `server/.env`                                               |
