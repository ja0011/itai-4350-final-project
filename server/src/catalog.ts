// builds the list of all 200 products from the stores
import { MERCHANTS, type Merchant, type PaymentMethod } from "./merchants.js";

export type { PaymentMethod };

export type Product = {
  id: string;
  slug: string;
  name: string;
  category: string;
  priceCents: number;
  merchantId: string;

  merchant: string;
  method: PaymentMethod;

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

export const checkoutUrl = (product: Product, quantity = 1) =>
  `${STORE_URL}${product.path}${quantity > 1 ? `${product.path.includes("?") ? "&" : "?"}qty=${quantity}` : ""}`;

export const findProduct = (id: string) => productsById.get(id);

export const productsOf = (merchantId: string) =>
  PRODUCTS.filter((product) => product.merchantId === merchantId);

export const formatUsd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export const listCatalog = () =>
  PRODUCTS.map(({ id, name, merchant, category, priceCents, method }) => ({
    id,
    name,
    merchant,
    category,
    price: formatUsd(priceCents),
    method,
  }));
