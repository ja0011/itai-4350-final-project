// the robot that fills in the card form on a store checkout page
import { chromium, type Page } from "playwright";

export type CardDetails = { name: string; number: string;  expiry: string; cvc: string };

const CONTACT = { email: "shopper@example.com", zip: "94105" };

const SHOW = process.env.CHECKOUT_SHOW === "1";
const RESULT_VISIBLE_MS = 3000;
const MAX_PAGES = 3;

const FIELDS = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]), select";
const SUBMIT = "form button[type=submit], form input[type=submit], form button:not([type])";

type Role = "number" | "name" | "first" | "last" | "expiry" | "month" | "year" | "cvc" | "email" | "zip";

type FieldInfo = {
  tag: "input" | "select";
  autocomplete: string;

  text: string;
  maxLength: number;
  options: { value: string; label: string }[];
};

const AUTOCOMPLETE_ROLES: Record<string, Role> = {
  "cc-number": "number",
  "cc-name": "name",
  "cc-given-name": "first",
  "cc-family-name": "last",
  "cc-exp": "expiry",
  "cc-exp-month": "month",
  "cc-exp-year": "year",
  "cc-csc": "cvc",
  email: "email",
  "postal-code": "zip",
};

export function classify(field: FieldInfo): Role | undefined {
  const text = field.text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ");
  const has = (pattern: RegExp) => pattern.test(text);

  if (has(/gift|promo|coupon|voucher|discount|phone|mobile/)) return undefined;

  const hinted = AUTOCOMPLETE_ROLES[field.autocomplete];
  if (hinted) return hinted;

  if (has(/e ?mail/)) return "email";
  if (has(/zip|postal|postcode/)) return "zip";
  if (has(/cvc|cvv|\bcsc\b|\bcid\b|secur|verif|\bsec\b|\bcode\b/)) return "cvc";

  const month = has(/month|\bmm\b|\bmo\b/);
  const year = has(/year|\byy(yy)?\b|\byr\b/);
  if (month && !year) return "month";
  if (year && !month) return "year";
  if ((month && year) || has(/exp|valid|good thr/)) return "expiry";

  if (has(/first|given|\bfname\b/)) return "first";
  if (has(/last|family|surname|\blname\b/)) return "last";
  if (has(/name|holder|owner/)) return "name";
  if (has(/card|number|\bpan\b|\bacct\b|account|#/)) return "number";
  return undefined;
}

const describeFields = (page: Page) =>
  page.locator(FIELDS).evaluateAll((elements) =>
    elements.map((element) => {
      const el = element as HTMLInputElement | HTMLSelectElement;
      const labels = Array.from(el.labels ?? []).map((label) => label.textContent ?? "");
      const isSelect = el instanceof HTMLSelectElement;
      return {
        tag: isSelect ? ("select" as const) : ("input" as const),
        autocomplete: (el.getAttribute("autocomplete") ?? "").trim().toLowerCase(),
        text: [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.title, ...labels]
          .filter(Boolean)
          .join(" "),
        maxLength: !isSelect && el.maxLength > 0 ? el.maxLength : 0,
        options: isSelect ? Array.from(el.options).map((o) => ({ value: o.value, label: o.label })) : [],
      };
    }),
  );

function valueFor(role: Role, field: FieldInfo, card: CardDetails) {
  const [month, year] = card.expiry.split("/");
  const names = card.name.trim().split(/\s+/);
  switch (role) {
    case "number":
      return card.number;
    case "cvc":
      return card.cvc;
    case "name":
      return card.name;
    case "first":
      return names.length > 1 ? names.slice(0, -1).join(" ") : card.name;
    case "last":
      return names.at(-1) ?? card.name;
    case "email":
      return CONTACT.email;
    case "zip":
      return CONTACT.zip;
    case "month":
      return month;
    case "year":
      return field.maxLength === 4 || /yyyy/i.test(field.text) ? `20${year}` : year;
    case "expiry":
      if (/yyyy/i.test(field.text) || field.maxLength === 7) return `${month}/20${year}`;
      if (/mmyy/i.test(field.text) || field.maxLength === 4) return `${month}${year}`;
      return card.expiry;
  }
}

function pickOption(field: FieldInfo, role: Role, wanted: string) {
  const target = Number(wanted);
  const matches = (raw: string) => {
    if (!/^\d+$/.test(raw.trim())) return false;
    const n = Number(raw);
    return n === target || (role === "year" && n % 100 === target % 100);
  };
  return field.options.find((o) => matches(o.value)) ?? field.options.find((o) => matches(o.label));
}

export async function fillCheckout(checkoutUrl: string, card: CardDetails) {
  const browser = await chromium.launch(SHOW ? { headless: false, slowMo: 150 } : { headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(checkoutUrl);

    for (let step = 0; step < MAX_PAGES; step++) {
      const fields = await describeFields(page);
      let filled = 0;
      let cardNumberEntered = false;
      for (const [index, field] of fields.entries()) {
        const role = classify(field);
        if (!role) continue;
        const control = page.locator(FIELDS).nth(index);
        const value = valueFor(role, field, card);
        if (field.tag === "select") {
          const option = pickOption(field, role, value);
          if (!option) throw new Error("no matching option");
          await control.selectOption(option.value);
        } else {
          await control.fill(value);
        }
        filled++;
        if (role === "number") cardNumberEntered = true;
      }
      if (filled === 0) throw new Error("no recognizable checkout fields");

      await Promise.all([page.waitForEvent("load"), page.locator(SUBMIT).first().click()]);
      if (cardNumberEntered) {
        if (SHOW) await page.waitForTimeout(RESULT_VISIBLE_MS);
        return (await page.locator("body").innerText()).trim();
      }
    }
    throw new Error("checkout never asked for a card number");
  } finally {
    await browser.close();
  }
}
