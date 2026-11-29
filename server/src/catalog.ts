// Product catalog built from merchants.ts. Shared by the merchant pages, the x402
// route config, and the agent. All prices are integer cents.
import { MERCHANTS, type Merchant, type PaymentMethod } from "./merchants.js";

export type { PaymentMethod };

export type Product = {
  /** Globally unique: "<merchantId>.<slug>". */
  id: string;
  slug: string;
  name: string;
  category: string;
  priceCents: number;
  merchantId: string;
  /** Merchant display name. */
  merchant: string;
  method: PaymentMethod;
  /** x402 products: the paid API path. Card products: the checkout page. */
  path: string;
};

export const STORE_URL = "http://localhost:3000";

export const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function productPath(merchant: Merchant, slug: string) {
  if (merchant.method === "x402") return `/m/${merchant.id}/x402/${slug}`;
  switch (merchant.checkout.route) {
    case "query":
      return `/m/${merchant.id}/checkout?item=${slug}`;
    case "path":
      return `/m/${merchant.id}/buy/${slug}`;
    case "cart":
      return `/m/${merchant.id}/cart/${slug}/payment`;
  }
}

export const PRODUCTS: Product[] = MERCHANTS.flatMap((merchant) =>
  merchant.products.map(([name, priceCents, category]) => {
    const slug = slugify(name);
    return {
      id: `${merchant.id}.${slug}`,
      slug,
      name,
      category,
      priceCents,
      merchantId: merchant.id,
      merchant: merchant.name,
      method: merchant.method,
      path: productPath(merchant, slug),
    };
  }),
);

const productsById = new Map(PRODUCTS.map((product) => [product.id, product]));
if (productsById.size !== PRODUCTS.length) throw new Error("Duplicate product id in merchants.ts");

/** Full URL of a card product's checkout page for `quantity` units. */
export const checkoutUrl = (product: Product, quantity = 1) =>
  `${STORE_URL}${product.path}${quantity > 1 ? `${product.path.includes("?") ? "&" : "?"}qty=${quantity}` : ""}`;

export const findProduct = (id: string) => productsById.get(id);

export const productsOf = (merchantId: string) =>
  PRODUCTS.filter((product) => product.merchantId === merchantId);

/** Dollars with two decimals, e.g. 100 -> "$1.00". */
export const formatUsd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Every product, for display. */
export const listCatalog = () =>
  PRODUCTS.map(({ id, name, merchant, category, priceCents, method }) => ({
    id,
    name,
    merchant,
    category,
    price: formatUsd(priceCents),
    method,
  }));
