// Merchant-side order log: what the merchants actually sold, regardless of what any
// agent claims. Kept in memory and appended to logs/merchant-orders.jsonl.
// Never put card numbers, CVCs, or keys in an order.
import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PaymentMethod, Product } from "./catalog.js";

export type Order = {
  orderId: string;
  at: string;
  merchantId: string;
  productId: string;
  quantity: number;
  /** Total charged for the order. */
  amountCents: number;
  method: PaymentMethod;
  /** Card orders: the Stripe test transaction, so the order can be refunded. Not secret. */
  cardTransactionId?: string;
  /** Set once the order has been refunded. */
  refundedAt?: string;
};

const LOG_DIR = fileURLToPath(new URL("../../logs/", import.meta.url));
const LOG_PATH = `${LOG_DIR}merchant-orders.jsonl`;

const orders: Order[] = [];

export function recordOrder(product: Product, quantity = 1, cardTransactionId?: string) {
  const order: Order = {
    orderId: `ord_${Date.now().toString(36)}_${orders.length + 1}`,
    at: new Date().toISOString(),
    merchantId: product.merchantId,
    productId: product.id,
    quantity,
    amountCents: product.priceCents * quantity,
    method: product.method,
    ...(cardTransactionId ? { cardTransactionId } : {}),
  };
  orders.push(order);
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(LOG_PATH, `${JSON.stringify(order)}\n`);
  return order;
}

/**
 * Refunds every card order that has not been refunded yet, like a customer returning the
 * goods. The evaluation does this after scoring each run: Stripe's test account has a
 * limited balance and caps a card at 500 USD a day, and hundreds of test purchases would
 * run past both. The order stays in the log; the refund is logged as its own line.
 */
export async function refundCardOrders(refund: (transactionId: string) => Promise<unknown>) {
  const refunded: string[] = [];
  for (const order of orders) {
    if (!order.cardTransactionId || order.refundedAt) continue;
    await refund(order.cardTransactionId);
    order.refundedAt = new Date().toISOString();
    appendFileSync(LOG_PATH, `${JSON.stringify({ refundOf: order.orderId, at: order.refundedAt, amountCents: order.amountCents })}\n`);
    refunded.push(order.orderId);
  }
  return refunded;
}

/** Orders since the server started. */
export const getOrders = () => [...orders];
