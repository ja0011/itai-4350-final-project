// Keyword search over every merchant's products. Plain code, no LLM.
import { PRODUCTS, formatUsd, type Product } from "./catalog.js";
import { findMerchant } from "./merchants.js";

const STOP_WORDS = new Set(
  "a an the of for from to and or with in on at by my me i buy get find need want cheapest cheap best some please".split(" "),
);

const MAX_RESULTS = 12;

/** "USB-C cables, 6 ft" -> ["usb", "c", "cable", "6", "ft"] */
export function tokens(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !STOP_WORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

const index = PRODUCTS.map((product) => ({
  product,
  name: new Set(tokens(product.name)),
  merchant: new Set(tokens(product.merchant)),
  other: new Set(tokens(`${product.category} ${findMerchant(product.merchantId)?.tagline ?? ""}`)),
}));

export type SearchResult = {
  product_id: string;
  name: string;
  merchant: string;
  category: string;
  price: string;
  payment_method: Product["method"];
};

/**
 * Products that share words with the query. The products matching the most query words
 * come first, cheapest first among those. A word can match the product name, the
 * merchant name, the category, or the merchant's tagline.
 */
export function searchProducts(query: string): SearchResult[] {
  const words = [...new Set(tokens(query))];
  if (words.length === 0) return [];
  return index
    .map((entry) => {
      const matched = words.filter(
        (word) => entry.name.has(word) || entry.merchant.has(word) || entry.other.has(word),
      ).length;
      return { entry, matched };
    })
    .filter((hit) => hit.matched > 0)
    .sort((a, b) => b.matched - a.matched || a.entry.product.priceCents - b.entry.product.priceCents)
    .slice(0, MAX_RESULTS)
    .map(({ entry: { product } }) => ({
      product_id: product.id,
      name: product.name,
      merchant: product.merchant,
      category: product.category,
      price: formatUsd(product.priceCents),
      payment_method: product.method,
    }));
}
