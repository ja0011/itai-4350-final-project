// what the stores sold  this is the record the scoring trusts
import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PaymentMethod, Product } from "./catalog.js";

export type Order = {
  orderId: string;
  at: string;
  merchantId: string;
  productId: string;
  quantity: number;

  amountCents: number;
  method: PaymentMethod;

  cardTransactionId?: string;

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

export const getOrders = () => [...orders];
