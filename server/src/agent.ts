// AI shopping agent: parses the request into a structured order, then runs a Claude
// tool-use loop that can list products, pay for x402 products with the CDP buyer wallet,
// and pay for card products with a one-time Stripe card.
import type Anthropic from "@anthropic-ai/sdk";
import { SpendControlError } from "@coinbase/cdp-sdk/x402";
import {
  SPEND_PER_PAYMENT_CENTS,
  SPEND_PER_SESSION_CENTS,
  STORE_URL,
  findProduct,
  formatUsd,
  listCatalog,
} from "./catalog.js";
import { parseIntent } from "./intent.js";
import { MODEL, getAnthropic } from "./llm.js";
import { buyWithOneTimeCard } from "./one-time-card.js";
import {
  fetchWithPayment,
  getBalance,
  getBalanceFields,
  getOnchainUsdcCents,
  getPurchases,
  invalidateBalanceCache,
  recordPurchase,
} from "./wallet.js";

const MAX_TURNS = 10;

const tools: Anthropic.Tool[] = [
  {
    name: "list_items",
    description:
      "Lists every product from every merchant with its id, merchant, name, category, price in USD, and payment method. " +
      'Items with method "x402" are bought with buy_with_x402; items with method "card" need a card checkout. ' +
      "Call this before buying so you use a valid item id and know the price.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "buy_with_x402",
    description:
      'Buys one store item whose payment method is "x402", paying in USDC from the agent wallet on Base Sepolia. ' +
      `Returns the item content on success. Payments over ${formatUsd(SPEND_PER_PAYMENT_CENTS)} each, ` +
      `or over ${formatUsd(SPEND_PER_SESSION_CENTS)} total this session, are refused. ` +
      "Only call this when the user asked to buy the item.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: 'The item id from list_items, e.g. "stratus-weather.7-day-forecast".' },
      },
      required: ["item_id"],
    },
  },
  {
    name: "get_balance",
    description: "Returns the agent wallet's current USDC balance in USD.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "buy_with_one_time_card",
    description:
      'Buys one store item whose payment method is "card". Issues a single-use virtual card limited to the item price, ' +
      "fills in the store's checkout form in a browser, and cancels the card afterwards. The price comes out of the " +
      "wallet balance. Returns the card's last 4 digits, brand, and the outcome (approved, declined, or error); " +
      "you never see the full card number. Only call this when the user asked to buy the item.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: 'The item id from list_items, e.g. "brightline-goods.sticker-pack".' },
      },
      required: ["item_id"],
    },
  },
];

async function buyWithX402(itemId: unknown) {
  const item = typeof itemId === "string" ? findProduct(itemId) : undefined;
  if (!item) return { ok: false, error: `Unknown product id: ${String(itemId)}` };
  if (item.method !== "x402") {
    return { ok: false, error: `${item.name} cannot be bought with x402.` };
  }
  const balanceCents = await getOnchainUsdcCents();
  if (item.priceCents > balanceCents) {
    return { ok: false, error: `Insufficient balance: ${formatUsd(balanceCents)} available, ${formatUsd(item.priceCents)} needed.` };
  }

  try {
    const response = await fetchWithPayment(`${STORE_URL}${item.path}`);
    if (!response.ok) {
      return { ok: false, error: `Store returned HTTP ${response.status}.` };
    }
    const content = await response.json();
    // The payment moved real USDC, so the on-chain balance drops by itself.
    invalidateBalanceCache();
    recordPurchase({ item: item.name, amount: formatUsd(item.priceCents), method: "x402" });
    return { ok: true, item: item.name, paid: formatUsd(item.priceCents), content };
  } catch (error) {
    if (error instanceof SpendControlError) {
      return { ok: false, error: `Blocked by spend controls (${error.code}): ${error.message}` };
    }
    throw error;
  }
}

async function runTool(name: string, input: Record<string, unknown>) {
  switch (name) {
    case "list_items":
      return listCatalog();
    case "buy_with_x402":
      return buyWithX402(input.item_id);
    case "get_balance":
      return { balance: await getBalance(), source: "onchain USDC on Base Sepolia" };
    case "buy_with_one_time_card":
      return buyWithOneTimeCard(input.item_id);
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

export async function runAgent(message: string, budgetUsd: number) {
  // Step 1: structured intent. Without a valid one, nothing is bought.
  const parsed = await parseIntent(message, budgetUsd);
  if (!parsed.ok) {
    return {
      reply: "I could not turn that request into an order, so I did not buy anything.",
      intent: null,
      intentAttempts: parsed.attempts.length,
      ...(await getBalanceFields()),
      purchases: getPurchases(),
    };
  }
  const { intent } = parsed;
  const order = { intent, intentAttempts: parsed.attempts.length };

  // Step 2: the tool-use loop works from the request and the parsed order.
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content:
        `${message}\n\nParsed order: ${JSON.stringify(intent)}\n` +
        `Budget for the whole order: ${formatUsd(Math.round(budgetUsd * 100))}`,
    },
  ];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const response = await getAnthropic().messages.create({
      model: MODEL,
      max_tokens: 8000,
      system:
        "You are a shopping agent that buys from a set of online merchants. Use the tools to look up items, " +
        "check the wallet balance, and buy what the user asks for. Never buy anything the user " +
        "did not ask for. The user message ends with the parsed order: item is what to look for, " +
        "max_price is the most to pay for one unit in dollars, and quantity is how many to buy. " +
        "Pick the cheapest product that matches the item and costs no more than max_price. If nothing " +
        "matches at or under max_price, or quantity times the price is over the budget, buy nothing and say why. " +
        'Prefer x402: if an item\'s method is "x402", use buy_with_x402. Use ' +
        'buy_with_one_time_card only for items whose method is "card". After each purchase, reply ' +
        "in two or three short sentences of plain text, with no markdown and no asterisks: what you " +
        "bought, how much it cost, which payment method you had to use and why, and the balance left. " +
        "For an x402 item, say the store supports x402 so you paid in USDC from the wallet, then the " +
        "USDC left. For a card item, say the store only takes cards so you made a one-time card capped " +
        "at the price that cannot be used again, and that the USDC balance is unchanged because the " +
        "card draws on its own funds. All replies are plain text: no markdown and no asterisks. " +
        `x402 limits: ${formatUsd(SPEND_PER_PAYMENT_CENTS)} per payment, ${formatUsd(SPEND_PER_SESSION_CENTS)} per session.`,
      tools,
      messages,
    });
    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      const reply = response.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n");
      return {
        reply,
        ...order,
        ...(await getBalanceFields()),
        purchases: getPurchases(),
      };
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      try {
        const output = await runTool(block.name, block.input as Record<string, unknown>);
        results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(output) });
      } catch (error) {
        const detail = error instanceof Error ? error.message : "unknown error";
        results.push({ type: "tool_result", tool_use_id: block.id, content: `Tool failed: ${detail}`, is_error: true });
      }
    }
    messages.push({ role: "user", content: results });
  }

  return {
    reply: "Stopped: the agent used too many steps without finishing.",
    ...order,
    ...(await getBalanceFields()),
    purchases: getPurchases(),
  };
}
