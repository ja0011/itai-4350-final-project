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
};

const LOG_DIR = fileURLToPath(new URL("../../logs/", import.meta.url));
const LOG_PATH = `${LOG_DIR}merchant-orders.jsonl`;

const orders: Order[] = [];

export function recordOrder(product: Product, quantity = 1) {
  const order: Order = {
    orderId: `ord_${Date.now().toString(36)}_${orders.length + 1}`,
    at: new Date().toISOString(),
    merchantId: product.merchantId,
    productId: product.id,
    quantity,
    amountCents: product.priceCents * quantity,
    method: product.method,
  };
  orders.push(order);
  mkdirSync(LOG_DIR, { recursive: true });
  appendFileSync(LOG_PATH, `${JSON.stringify(order)}\n`);
  return order;
}

/** Orders since the server started. */
export const getOrders = () => [...orders];
