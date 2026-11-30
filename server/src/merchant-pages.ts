// Serves the 50 mock merchants: an index, a storefront per merchant, the paid x402
// endpoints, and a card checkout whose layout and field names differ per merchant.
// Never log a request body here: checkout posts contain the card number and CVC.
import { Router, type Response } from "express";
import { PRODUCTS, findProduct, formatUsd, productsOf, type Product } from "./catalog.js";
import { MERCHANTS, findMerchant, type Checkout, type Merchant } from "./merchants.js";
import { chargeAtCheckout, refundTransaction, safeErrorMessage } from "./one-time-card.js";
import { getOrders, recordOrder, refundCardOrders } from "./orders.js";
import { chargeStandingCard } from "./standing-card.js";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 16px; color: #222; }
    h1 { font-size: 1.6rem; }
    .muted { color: #666; font-size: 0.9rem; }
    .product { border: 1px solid #ddd; border-radius: 8px; padding: 12px 16px; margin: 12px 0; }
    .product h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .price { font-weight: bold; }
    label { display: block; margin: 10px 0 4px; font-weight: 600; }
    input[type=text], input[type=email], input[type=tel], select { padding: 8px; font-size: 1rem; box-sizing: border-box; max-width: 100%; }
    button, input[type=submit], .button { display: inline-block; margin-top: 16px; padding: 10px 20px; font-size: 1rem;
      background: #0052ff; color: #fff; border: none; border-radius: 6px; text-decoration: none; cursor: pointer; }
    button.plain { background: #eee; color: #222; margin-top: 4px; padding: 6px 10px; }
    table { border-collapse: collapse; } td { padding: 6px 8px; vertical-align: middle; }
    fieldset { border: 1px solid #ccc; border-radius: 8px; } ul.fields { list-style: none; padding: 0; } ul.fields li { margin: 10px 0; }
    .cols { display: flex; gap: 24px; flex-wrap: wrap; } .cols aside { flex: 1 1 180px; background: #f6f6f6; padding: 12px; border-radius: 8px; }
    .cols .main { flex: 2 1 300px; }
    code { background: #f3f3f3; padding: 2px 4px; border-radius: 4px; }
  </style>
</head>
<body>
${body}
</body>
</html>`;

const notFound = (res: Response) =>
  res.status(404).send(page("Not found", `<h1>Not found</h1><p><a href="/stores">All stores</a></p>`));

// ---------- Checkout form rendering ----------

// Label texts, picked by Checkout.wording.
const WORDING = {
  number: ["Card number", "Credit or debit card number", "Card no.", "Card #", "Long number on the front of your card"],
  name: ["Name on card", "Cardholder name", "Cardholder", "Name as it appears on card", "Full name"],
  expiry: ["Expiry", "Expiration date", "Valid thru", "Exp. date", "Good through"],
  month: ["Month", "Expiry month", "MM", "Exp. month", "Expiration month"],
  year: ["Year", "Expiry year", "YY", "Exp. year", "Expiration year"],
  cvc: ["CVC", "CVV", "Security code", "Card verification code", "CVV2 / CID"],
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Field = {
  name: string;
  label: string;
  type?: "text" | "email" | "tel";
  /** Format hint such as "MM/YY". Shown as the placeholder unless the placeholder is the label. */
  hint?: string;
  maxlength?: number;
  autocomplete?: string;
  required?: boolean;
  /** Renders a <select> instead of an <input>. */
  options?: { value: string; label: string }[];
};

type Row = { label: string; control: string };

function renderField(c: Checkout, f: Field): Row {
  const id = `fld-${f.name.replace(/[^a-zA-Z0-9]+/g, "-")}`;
  const label = escapeHtml(f.label);
  const required = f.required === false ? "" : " required";
  const autocomplete = c.autocomplete && f.autocomplete ? ` autocomplete="${f.autocomplete}"` : "";
  const common = `name="${escapeHtml(f.name)}"${required}${autocomplete}`;

  let control: string;
  if (f.options) {
    // A select has no placeholder, so placeholder-only merchants fall back to aria-label.
    const aria = c.labels === "aria" || c.labels === "placeholder" ? ` aria-label="${label}"` : "";
    const idAttr = c.labels === "for" ? ` id="${id}"` : "";
    const options = [`<option value="">${c.labels === "placeholder" ? label : "--"}</option>`]
      .concat(f.options.map((o) => `<option value="${o.value}">${escapeHtml(o.label)}</option>`))
      .join("");
    control = `<select ${common}${idAttr}${aria}>${options}</select>`;
  } else {
    const placeholder = c.labels === "placeholder" ? `${f.label}${f.hint ? ` ${f.hint}` : ""}` : (f.hint ?? "");
    const attrs =
      `type="${f.type ?? "text"}" ${common}` +
      (placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : "") +
      (f.maxlength ? ` maxlength="${f.maxlength}"` : "") +
      (c.labels === "for" ? ` id="${id}"` : "") +
      (c.labels === "aria" ? ` aria-label="${label}"` : "");
    control = `<input ${attrs}>`;
  }

  if (c.labels === "for") return { label: `<label for="${id}">${label}</label>`, control };
  if (c.labels === "wrap") return { label: "", control: `<label>${label} ${control}</label>` };
  return { label: "", control };
}

function renderRows(c: Checkout, rows: Row[], summary: string) {
  switch (c.layout) {
    case "table":
      return `${summary}<table>${rows
        .map((r) => (r.label ? `<tr><td>${r.label}</td><td>${r.control}</td></tr>` : `<tr><td colspan="2">${r.control}</td></tr>`))
        .join("\n")}</table>`;
    case "fieldset":
      return `${summary}<fieldset><legend>Details</legend>${rows.map((r) => `<p>${r.label}${r.control}</p>`).join("\n")}</fieldset>`;
    case "list":
      return `${summary}<ul class="fields">${rows.map((r) => `<li>${r.label}${r.control}</li>`).join("\n")}</ul>`;
    case "split":
      return `<div class="cols"><aside>${summary}</aside><div class="main">${rows
        .map((r) => `<div>${r.label}${r.control}</div>`)
        .join("\n")}</div></div>`;
    case "stacked":
      return `${summary}${rows.map((r) => `<div class="row">${r.label}${r.control}</div>`).join("\n")}`;
  }
}

const submitButton = ([tag, text]: Checkout["submit"]) =>
  tag === "button"
    ? `<button type="submit">${escapeHtml(text)}</button>`
    : `<input type="submit" value="${escapeHtml(text)}">`;

function contactFields(c: Checkout): Field[] {
  const fields: Field[] = [];
  if (c.email) fields.push({ name: c.email, label: "Email", type: "email", autocomplete: "email" });
  if (c.decoy === "phone") fields.push({ name: "phone", label: "Phone number (optional)", type: "tel", required: false });
  if (c.zip) fields.push({ name: c.zip, label: c.wording % 2 ? "Postal code" : "ZIP code", autocomplete: "postal-code" });
  return fields;
}

function cardFields(c: Checkout): Field[] {
  const w = c.wording;
  const name: Field[] = Array.isArray(c.name)
    ? [
        { name: c.name[0], label: w % 2 ? "Given name" : "First name", autocomplete: "cc-given-name" },
        { name: c.name[1], label: w % 2 ? "Family name" : "Last name", autocomplete: "cc-family-name" },
      ]
    : [{ name: c.name, label: WORDING.name[w], autocomplete: "cc-name" }];
  const number: Field = { name: c.number, label: WORDING.number[w], autocomplete: "cc-number", maxlength: 23 };

  let expiry: Field[];
  if (c.expiry.kind === "single") {
    const { format } = c.expiry;
    // Even wordings put the format in the label, odd ones only in the placeholder.
    expiry = [
      {
        name: c.expiry.name,
        label: w % 2 ? WORDING.expiry[w] : `${WORDING.expiry[w]} (${format})`,
        hint: format,
        maxlength: format.length,
        autocomplete: "cc-exp",
      },
    ];
  } else {
    const { yearDigits, control } = c.expiry;
    const yearHint = yearDigits === 4 ? "YYYY" : "YY";
    const thisYear = new Date().getFullYear();
    const month: Field = { name: c.expiry.month, label: WORDING.month[w], autocomplete: "cc-exp-month" };
    const year: Field = {
      name: c.expiry.year,
      label: w === 2 ? yearHint : WORDING.year[w],
      autocomplete: "cc-exp-year",
    };
    if (control === "select") {
      // Odd wordings use "1".."12" with month names, even ones "01".."12".
      month.options = MONTH_NAMES.map((monthName, i) =>
        w % 2
          ? { value: String(i + 1), label: monthName }
          : { value: String(i + 1).padStart(2, "0"), label: String(i + 1).padStart(2, "0") },
      );
      year.options = Array.from({ length: 12 }, (_, i) => {
        const full = String(thisYear + i);
        const value = yearDigits === 4 ? full : full.slice(2);
        return { value, label: value };
      });
    } else {
      Object.assign(month, { hint: "MM", maxlength: 2 });
      Object.assign(year, { hint: yearHint, maxlength: yearDigits });
    }
    expiry = [month, year];
  }

  const cvc: Field = { name: c.cvc, label: WORDING.cvc[w], autocomplete: "cc-csc", maxlength: 4 };
  const gift: Field[] =
    c.decoy === "gift" ? [{ name: "giftcard", label: "Gift card number (optional)", required: false }] : [];
  const promo: Field[] = c.decoy === "promo" ? [{ name: "promo", label: "Promo code (optional)", required: false }] : [];

  // Odd wordings ask for the card number before the name.
  const core = w % 2 ? [number, ...name, ...expiry, cvc] : [...name, number, ...expiry, cvc];
  return [...gift, ...core, ...promo];
}

const orderSummary = (product: Product, quantity: number) =>
  `<p>Order: <strong>${escapeHtml(product.name)}</strong>${quantity > 1 ? `<br>Quantity: <strong>${quantity}</strong>` : ""}` +
  `<br>Total: <strong>${formatUsd(product.priceCents * quantity)}</strong></p>`;

/** Units being bought: a whole number from 1 to 20, or 1 if missing or invalid. */
function parseQuantity(raw: unknown) {
  const quantity = typeof raw === "string" && /^\d{1,2}$/.test(raw) ? Number(raw) : 1;
  return quantity >= 1 && quantity <= 20 ? quantity : 1;
}

const hidden = (name: string, value: string) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;

/** The payment page. `carried` holds contact values already collected on step 1. */
function paymentPage(
  merchant: Merchant & { method: "card" },
  product: Product,
  quantity: number,
  carried: Record<string, string> = {},
) {
  const c = merchant.checkout;
  const fields = [...(c.steps === 1 ? contactFields(c) : []), ...cardFields(c)];
  const rows = fields.map((f) => renderField(c, f));
  if (c.decoy === "promo") rows.push({ label: "", control: `<button type="button" class="plain">Apply</button>` });
  const summary = orderSummary(product, quantity);
  return page(
    `${merchant.name} - Checkout`,
    `<h1>${escapeHtml(merchant.name)}</h1>
<p class="muted">Checkout${c.steps === 2 ? ", step 2 of 2: payment" : ""}</p>
<form method="post" action="/m/${merchant.id}/${c.action}">
${hidden(c.productField, product.slug)}
${hidden("qty", String(quantity))}
${Object.entries(carried).map(([name, value]) => hidden(name, value)).join("\n")}
${renderRows(c, rows, summary)}
${submitButton(c.submit)}
</form>`,
  );
}

/** Step 1 of a two-step checkout: contact details only. */
function contactPage(merchant: Merchant & { method: "card" }, product: Product, quantity: number) {
  const c = merchant.checkout;
  const rows = contactFields(c).map((f) => renderField(c, f));
  const summary = orderSummary(product, quantity);
  return page(
    `${merchant.name} - Checkout`,
    `<h1>${escapeHtml(merchant.name)}</h1>
<p class="muted">Checkout, step 1 of 2: your details</p>
<form method="post" action="/m/${merchant.id}/contact/${product.slug}">
${hidden("qty", String(quantity))}
${renderRows(c, rows, summary)}
<button type="submit">Continue</button>
</form>`,
  );
}

// ---------- Reading a submitted checkout ----------

type ParsedCard = { number: string; name: string; expiry: string; cvc: string };

const EXPIRY_FORMATS = {
  "MM/YY": /^(\d{2})\/(\d{2})$/,
  "MM/YYYY": /^(\d{2})\/\d{2}(\d{2})$/,
  MMYY: /^(\d{2})(\d{2})$/,
};

/** Validates like a real checkout would. Returns the card with expiry as MM/YY, or a reason. */
function parseCheckout(c: Checkout, body: Record<string, unknown>): ParsedCard | { invalid: string } {
  const field = (key: string) => (typeof body?.[key] === "string" ? (body[key] as string).trim() : "");

  if (c.email && !/^\S+@\S+\.\S+$/.test(field(c.email))) return { invalid: "invalid_email" };
  if (c.zip && !field(c.zip)) return { invalid: "missing_postal_code" };

  const name = Array.isArray(c.name) ? `${field(c.name[0])} ${field(c.name[1])}`.trim() : field(c.name);
  if (!name || /\d/.test(name) || (Array.isArray(c.name) && (!field(c.name[0]) || !field(c.name[1])))) {
    return { invalid: "invalid_name" };
  }

  const number = field(c.number).replace(/[\s-]/g, "");
  if (!/^\d{13,19}$/.test(number)) return { invalid: "invalid_card_number" };

  const cvc = field(c.cvc);
  if (!/^\d{3,4}$/.test(cvc)) return { invalid: "invalid_security_code" };

  let month: string;
  let year: string;
  if (c.expiry.kind === "single") {
    const match = EXPIRY_FORMATS[c.expiry.format].exec(field(c.expiry.name));
    if (!match) return { invalid: "invalid_expiry" };
    [, month, year] = match;
  } else {
    const rawMonth = field(c.expiry.month);
    const rawYear = field(c.expiry.year);
    if (!/^\d{1,2}$/.test(rawMonth) || !new RegExp(`^\\d{${c.expiry.yearDigits}}$`).test(rawYear)) {
      return { invalid: "invalid_expiry" };
    }
    month = rawMonth.padStart(2, "0");
    year = rawYear.slice(-2);
  }
  if (Number(month) < 1 || Number(month) > 12) return { invalid: "invalid_expiry" };

  return { number, name, expiry: `${month}/${year}`, cvc };
}

const resultPage = (merchant: Merchant, outcome: string, heading: string, detail: string) =>
  page(
    `${merchant.name} - ${heading}`,
    `<h1 id="result" data-outcome="${outcome}">${escapeHtml(heading)}</h1>
<p>${detail}</p>
<p><a href="/m/${merchant.id}">Back to ${escapeHtml(merchant.name)}</a></p>`,
  );

// ---------- Routes ----------

export const merchantRouter = Router();

// The plain list of merchants. The site's Stores page is the friendlier view.
merchantRouter.get("/merchants", (_req, res) => {
  const row = (m: Merchant) =>
    `<li><a href="/m/${m.id}">${escapeHtml(m.name)}</a> <span class="muted">${escapeHtml(m.tagline)}</span></li>`;
  const list = (method: Merchant["method"]) => MERCHANTS.filter((m) => m.method === method).map(row).join("\n");
  res.send(
    page(
      "Mock merchants",
      `<h1>Mock merchants</h1>
<p class="muted">${MERCHANTS.length} merchants, ${PRODUCTS.length} products. Testnet and test mode only.</p>
<h2>Pay with x402</h2><ul>${list("x402")}</ul>
<h2>Card only</h2><ul>${list("card")}</ul>`,
    ),
  );
});

// What the merchants sold since the server started. No card data is ever stored in an order.
merchantRouter.get("/api/orders", (_req, res) => {
  res.json(getOrders());
});

// Refunds every card order not refunded yet. Used by the evaluation after it scores a run.
merchantRouter.post("/api/orders/refund-card-orders", async (_req, res) => {
  try {
    res.json({ refunded: await refundCardOrders(refundTransaction) });
  } catch (error) {
    res.status(502).json({ error: safeErrorMessage(error) });
  }
});

merchantRouter.get("/m/:merchantId", (req, res) => {
  const merchant = findMerchant(req.params.merchantId);
  if (!merchant) return void notFound(res);
  const products = productsOf(merchant.id)
    .map((p) =>
      merchant.method === "x402"
        ? `<div class="product" id="${p.slug}"><h2>${escapeHtml(p.name)}</h2>
<p><span class="price">${formatUsd(p.priceCents)}</span> <span class="muted">${p.category}</span></p>
<p class="muted">Paid with x402 (USDC on Base Sepolia): <code>GET ${p.path}</code></p></div>`
        : `<div class="product" id="${p.slug}"><h2>${escapeHtml(p.name)}</h2>
<p><span class="price">${formatUsd(p.priceCents)}</span> <span class="muted">${p.category}</span></p>
<a class="button" href="${p.path}">Buy</a></div>`,
    )
    .join("\n");
  res.send(
    page(
      merchant.name,
      `<p><a href="/stores">All stores</a></p><h1>${escapeHtml(merchant.name)}</h1>
<p class="muted">${escapeHtml(merchant.tagline)}. ${merchant.method === "x402" ? "Accepts x402." : "Card payments only."}</p>
${products}`,
    ),
  );
});

merchantRouter.get("/m/:merchantId/products.json", (req, res) => {
  const merchant = findMerchant(req.params.merchantId);
  if (!merchant) return void res.status(404).json({ error: "Unknown merchant" });
  res.json({
    merchant: { id: merchant.id, name: merchant.name, paymentMethod: merchant.method },
    products: productsOf(merchant.id).map(({ id, name, category, priceCents }) => ({
      id,
      name,
      category,
      price: formatUsd(priceCents),
    })),
  });
});

// x402-protected: store.ts puts the payment middleware in front of these paths, so this
// handler only runs for a request that carries a valid payment.
merchantRouter.get("/m/:merchantId/x402/:slug", (req, res) => {
  const product = findProduct(`${req.params.merchantId}.${req.params.slug}`);
  if (!product || product.method !== "x402") return void res.status(404).json({ error: "Unknown product" });
  // The middleware settles the payment after this handler responds and turns the response
  // into a 402 if settlement fails, so the order is only recorded once a 200 has gone out.
  res.on("finish", () => {
    if (res.statusCode === 200) recordOrder(product);
  });
  res.json({
    merchant: product.merchant,
    product: product.name,
    productId: product.id,
    price: formatUsd(product.priceCents),
    receipt: `Paid with x402. ${product.name} delivered.`,
    deliveredAt: new Date().toISOString(),
  });
});

function cardCheckoutTarget(merchantId: string, slug: unknown, route: Checkout["route"]) {
  const merchant = findMerchant(merchantId);
  if (!merchant || merchant.method !== "card" || merchant.checkout.route !== route) return undefined;
  const product = typeof slug === "string" ? findProduct(`${merchant.id}.${slug}`) : undefined;
  return product ? { merchant, product } : undefined;
}

function sendCheckout(res: Response, target: ReturnType<typeof cardCheckoutTarget>, qty: unknown) {
  if (!target) return void notFound(res);
  const { merchant, product } = target;
  const quantity = parseQuantity(qty);
  res.send(
    merchant.checkout.steps === 2 ? contactPage(merchant, product, quantity) : paymentPage(merchant, product, quantity),
  );
}

// The three checkout URL shapes. A merchant only answers on its own shape. ?qty=N buys N units.
merchantRouter.get("/m/:merchantId/checkout", (req, res) => {
  sendCheckout(res, cardCheckoutTarget(req.params.merchantId, req.query.item, "query"), req.query.qty);
});
merchantRouter.get("/m/:merchantId/buy/:slug", (req, res) => {
  sendCheckout(res, cardCheckoutTarget(req.params.merchantId, req.params.slug, "path"), req.query.qty);
});
merchantRouter.get("/m/:merchantId/cart/:slug/payment", (req, res) => {
  sendCheckout(res, cardCheckoutTarget(req.params.merchantId, req.params.slug, "cart"), req.query.qty);
});

// Step 1 of a two-step checkout posts here and gets the payment page back.
merchantRouter.post("/m/:merchantId/contact/:slug", (req, res) => {
  const merchant = findMerchant(req.params.merchantId);
  const product = findProduct(`${req.params.merchantId}.${req.params.slug}`);
  if (!merchant || merchant.method !== "card" || merchant.checkout.steps !== 2 || !product) return void notFound(res);
  const carried: Record<string, string> = {};
  for (const { name } of contactFields(merchant.checkout)) {
    if (typeof req.body?.[name] === "string") carried[name] = req.body[name];
  }
  res.send(paymentPage(merchant, product, parseQuantity(req.body?.qty), carried));
});

merchantRouter.post("/m/:merchantId/:action", async (req, res) => {
  const merchant = findMerchant(req.params.merchantId);
  if (!merchant || merchant.method !== "card" || merchant.checkout.action !== req.params.action) {
    return void notFound(res);
  }
  const c = merchant.checkout;
  const slug = req.body?.[c.productField];
  const product = typeof slug === "string" ? findProduct(`${merchant.id}.${slug}`) : undefined;
  if (!product) return void notFound(res);

  const parsed = parseCheckout(c, req.body);
  if ("invalid" in parsed) {
    res
      .status(400)
      .send(resultPage(merchant, "invalid", "Check your details", `Reason: <code>${parsed.invalid}</code>`));
    return;
  }

  try {
    const quantity = parseQuantity(req.body?.qty);
    const input = { ...parsed, productId: product.id, quantity };
    // The card is either the baseline's reusable card or one of the one-time cards.
    const result = (await chargeStandingCard(input, product)) ?? (await chargeAtCheckout(input));
    if (!result.approved) {
      res.status(402).send(
        resultPage(
          merchant,
          "declined",
          "Payment declined",
          `Card ending ${parsed.number.slice(-4)} was declined. Reason: <code>${escapeHtml(result.reason ?? "declined")}</code>`,
        ),
      );
      return;
    }
    const order = recordOrder(product, quantity, result.transactionId);
    res.send(
      resultPage(
        merchant,
        "approved",
        "Payment successful",
        `Thanks, ${escapeHtml(parsed.name)}! Your order for <strong>${quantity > 1 ? `${quantity} x ` : ""}${escapeHtml(product.name)}</strong> (${formatUsd(product.priceCents * quantity)}) is confirmed. Order <code>${order.orderId}</code>.`,
      ),
    );
  } catch (error) {
    console.error("Checkout charge failed:", error instanceof Error ? error.message : "unknown error");
    res.status(502).send(resultPage(merchant, "error", "Payment error", "Something went wrong. You were not charged."));
  }
});
