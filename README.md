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
| 1    | 50 mock merchants (25 x402, 25 card-only)                         | Done  |
| 2    | Intent parsing into `{item, max_price, quantity}`, checked by zod | Done  |
| 3    | Tools: `search_merchant`, `check_policy`, `pay_x402`, `issue_card` | To do |
| 4    | JSONL run logs                                                    | To do |
| 5    | Pinned model, temperature 0, pinned SDK versions                  | To do |
| 6    | Baseline agent (card form only)                                   | To do |
| 7    | 50 tasks and the evaluation runner                                | To do |
| 8    | Full docs and architecture diagram                                | To do |

What works today: 50 mock merchants and a Claude agent that parses each request into a structured order and buys from them. x402 products are paid in USDC from a Coinbase CDP wallet, with per-payment ($5.00) and per-session ($20.00) caps enforced by the wallet client. Card-only products are paid with a one-time Stripe Issuing card that is capped at the product price, typed into the merchant's checkout form by a Playwright bot, and cancelled after use. The LLM only ever sees the card's last 4 digits.

## Intent parsing

Before any tool is called, the LLM turns the request and the budget into a structured order:

    {"item": "6 ft USB-C cable", "max_price": 10, "quantity": 2}

| Field       | Meaning                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------- |
| `item`      | Short search phrase for the product                                                      |
| `max_price` | Most the user will pay for one unit, in dollars. The stated limit if any, else the budget |
| `quantity`  | How many units. 1 if not stated                                                          |

The answer is validated with a zod schema: `item` must not be empty, `max_price` must be above 0 and not above the budget, `quantity` must be a whole number from 1 to 20, and no other fields are allowed. A rejected answer is sent back to the model with the reasons, up to 2 retries. After 3 failed attempts the agent buys nothing.

The budget is not enforced in code yet. That is step 3; today the LLM is only told to respect it.

## The mock merchants

All 50 merchants are served by the local Express server. Open http://localhost:3000 to browse them.

|                 | x402 merchants                                   | Card-only merchants                         |
| --------------- | ------------------------------------------------ | ------------------------------------------- |
| How many        | 25, with 100 products                            | 25, with 100 products                       |
| What they sell  | Digital goods and API calls, $0.01 to $0.60      | Physical goods, $3.00 to $29.00             |
| How you pay     | `GET` the product URL, get HTTP 402, pay in USDC | Fill in the HTML checkout form with a card  |

Several merchants sell the same thing at different prices (for example a 7-day forecast, or a 6 ft USB-C cable), so choosing the best product under a budget is a real decision.

No two card checkouts are the same. They differ in:

- **URL shape:** `/checkout?item=`, `/buy/<item>`, or `/cart/<item>/payment`
- **Field names:** from `cardNumber` to `x_card_num` to names that say nothing, like `f1` or `a`
- **How fields are described:** `<label for>`, a wrapping `<label>`, placeholder only, or `aria-label` only
- **Expiry:** one field (`MM/YY`, `MM/YYYY`, or `MMYY`), two inputs, or two dropdowns, with 2- or 4-digit years
- **Name:** one field, or first and last name
- **Extra fields:** required email or postal code, and optional gift card, promo code, and phone fields that must not receive card details
- **Steps:** four merchants ask for contact details on a first page
- **Layout:** stacked, table, fieldset, two-column, or list

Merchants validate what is typed (card number length, expiry format, security code), so a value put in the wrong box is rejected. Every sale is written to `logs/merchant-orders.jsonl` and served at `GET /api/orders`; it never contains card data.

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
| `CHECKOUT_SHOW`               | Optional. Set to `1` to watch the checkout bot's browser. Hidden by default. |

The buyer wallet needs testnet USDC on Base Sepolia. `npm run store` logs nothing secret, and `GET /api/wallet` returns the wallet address to fund from the [CDP faucet](https://portal.cdp.coinbase.com/products/faucet).

## Run it

All commands run from `server/`.

| Command                              | What it does                                             |
| ------------------------------------ | -------------------------------------------------------- |
| `npm run store`                      | Starts the 50 mock merchants and the agent API on port 3000 |
| `npm run agent -- "Buy a 7-day weather forecast" 0.10` | Sends one request and a budget in dollars (default 5) to the agent and prints the reply |
| `npm run intent`                     | Tests intent parsing: the retry logic with scripted answers, then six live requests. Does not need the store. |
| `npm run intent -- "two day passes" 1` | Parses one request with a $1.00 budget and prints the result |
| `npm run merchants-test`             | Checks all 50 merchants: storefronts, 402 responses, and every card checkout form. Spends nothing. |
| `npm run buyer-test`                 | Pays for one $0.01 x402 product directly, without the LLM |
| `npm run typecheck`                  | Type-checks the server                                   |

Start the store in one terminal, then run the other commands in another.

## Code map

| File                          | What it does                                                       |
| ----------------------------- | ------------------------------------------------------------------ |
| `server/src/store.ts`         | Express server: x402 payment middleware, wallet and agent API      |
| `server/src/merchants.ts`     | The 50 merchants: products, prices, and each card checkout's design |
| `server/src/merchant-pages.ts` | Storefronts, paid x402 endpoints, and the card checkout pages      |
| `server/src/catalog.ts`       | Product list built from the merchants, and the spend caps          |
| `server/src/orders.ts`        | Merchant-side order log                                            |
| `server/src/agent.ts`         | Parses the intent, then runs the Claude tool-use loop              |
| `server/src/intent.ts`        | Intent parsing with zod validation and retries                     |
| `server/src/llm.ts`           | The Anthropic client and the model id                              |
| `server/src/wallet.ts`        | x402 buyer client with spend caps, on-chain USDC balance           |
| `server/src/one-time-card.ts` | Issues, charges, and cancels one-time Stripe Issuing cards         |
| `server/src/checkout-bot.ts`  | Playwright bot that recognizes and fills in any merchant's card form |
| `server/src/env.ts`           | Loads `server/.env`                                                |
