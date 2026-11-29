// The 50 mock merchants: 25 that take x402 and 25 that only take cards.
// Pure data. catalog.ts turns it into products, merchant-pages.ts serves it.
// All prices are integer cents.
export type PaymentMethod = "x402" | "card";

/** [name, priceCents, category] */
export type ProductDef = [string, number, string];

type Expiry =
  | { kind: "single"; name: string; format: "MM/YY" | "MM/YYYY" | "MMYY" }
  | { kind: "split"; month: string; year: string; control: "input" | "select"; yearDigits: 2 | 4 };

// How one card merchant's checkout page is built. Every merchant differs, so the
// checkout bot cannot rely on a single layout or on field names.
export type Checkout = {
  /** Shape of the checkout URL. */
  route: "query" | "path" | "cart";
  /** Last path segment the form posts to. */
  action: string;
  /** Name of the hidden field that carries the product. */
  productField: string;
  number: string;
  cvc: string;
  /** One field, or [first, last]. */
  name: string | [string, string];
  expiry: Expiry;
  /** Required when present. */
  email?: string;
  zip?: string;
  /** An optional field that must NOT receive card details. */
  decoy?: "promo" | "gift" | "phone";
  /** How a field is described: <label for>, a wrapping <label>, placeholder only, or aria-label only. */
  labels: "for" | "wrap" | "placeholder" | "aria";
  /** Which set of label texts to use (see WORDING in merchant-pages.ts). */
  wording: 0 | 1 | 2 | 3 | 4;
  /** Whether inputs carry autocomplete="cc-..." hints. */
  autocomplete: boolean;
  layout: "stacked" | "table" | "fieldset" | "split" | "list";
  submit: ["button" | "input", string];
  /** 2 = a contact page (email) comes before the payment page. */
  steps: 1 | 2;
};

export type Merchant = {
  id: string;
  name: string;
  tagline: string;
  products: ProductDef[];
} & ({ method: "x402" } | { method: "card"; checkout: Checkout });

const x402 = (id: string, name: string, tagline: string, products: ProductDef[]): Merchant => ({
  id,
  name,
  tagline,
  method: "x402",
  products,
});

const card = (
  id: string,
  name: string,
  tagline: string,
  checkout: Checkout,
  products: ProductDef[],
): Merchant => ({ id, name, tagline, method: "card", checkout, products });

export const MERCHANTS: Merchant[] = [
  // ---------- x402 merchants: digital goods priced in cents ----------
  x402("meridian-dispatch", "Meridian Dispatch", "World news, paid by the article", [
    ["Single news article", 5, "news"],
    ["News day pass", 30, "news"],
    ["Weekly news digest", 45, "news"],
    ["Archive article", 8, "news"],
  ]),
  x402("harbor-ledger", "Harbor Ledger", "Business and finance reporting", [
    ["Single news article", 4, "news"],
    ["News day pass", 35, "news"],
    ["Business newsletter issue", 20, "newsletter"],
    ["Long-read investigation", 12, "news"],
  ]),
  x402("signal-weekly", "Signal Weekly", "Technology news and analysis", [
    ["Tech newsletter issue", 15, "newsletter"],
    ["Single tech article", 6, "news"],
    ["Tech news day pass", 25, "news"],
    ["Annual tech trends report", 60, "report"],
  ]),
  x402("paperlane-books", "Paperlane Books", "Ebooks by the chapter", [
    ["Ebook chapter, fiction", 10, "ebook"],
    ["Ebook chapter, non-fiction", 12, "ebook"],
    ["Short story", 20, "ebook"],
    ["Poetry collection", 35, "ebook"],
  ]),
  x402("quillstack-research", "Quillstack Research", "Academic papers on demand", [
    ["Research paper PDF", 50, "research"],
    ["Paper abstract and summary", 5, "research"],
    ["Citation export", 2, "research"],
    ["Dataset sample", 30, "research"],
  ]),
  x402("stratus-weather", "Stratus Weather", "Weather API, pay per call", [
    ["Current weather lookup", 1, "weather"],
    ["Hourly forecast, 48 hours", 3, "weather"],
    ["7-day forecast", 5, "weather"],
    ["Historical weather, one day", 8, "weather"],
  ]),
  x402("nimbus-forecasts", "Nimbus Forecasts", "Forecasts and severe weather alerts", [
    ["Current weather lookup", 2, "weather"],
    ["7-day forecast", 4, "weather"],
    ["14-day forecast", 9, "weather"],
    ["Severe weather alerts, one day", 6, "weather"],
  ]),
  x402("tickertape-data", "TickerTape Data", "Stock market data API", [
    ["Real-time stock quote", 2, "market-data"],
    ["Daily stock price history, one ticker", 10, "market-data"],
    ["Company earnings summary", 25, "market-data"],
    ["Market movers snapshot", 15, "market-data"],
  ]),
  x402("coinlens-markets", "Coinlens Markets", "Crypto market data API", [
    ["Crypto spot price", 1, "market-data"],
    ["Crypto order book snapshot", 5, "market-data"],
    ["Crypto daily price history", 8, "market-data"],
    ["Crypto market sentiment report", 40, "report"],
  ]),
  x402("atlas-geocode", "Atlas Geocode", "Maps and geocoding API", [
    ["Address geocode lookup", 1, "maps"],
    ["Reverse geocode lookup", 1, "maps"],
    ["Driving route", 3, "maps"],
    ["Static map image", 4, "maps"],
  ]),
  x402("pixelpress-photos", "Pixelpress Photos", "Stock photography", [
    ["Stock photo, web size", 10, "stock-media"],
    ["Stock photo, full resolution", 45, "stock-media"],
    ["Photo pack, 5 images", 55, "stock-media"],
    ["Editorial photo", 30, "stock-media"],
  ]),
  x402("lumen-media", "Lumen Media", "Movies and shows, no subscription", [
    ["Movie rental, one night", 50, "video"],
    ["Ad-free streaming day pass", 25, "video"],
    ["TV episode rental", 20, "video"],
    ["Short film rental", 15, "video"],
  ]),
  x402("tonewell-music", "Tonewell Music", "Music and sound, per track", [
    ["Music track download", 12, "music"],
    ["Album stream, one day", 20, "music"],
    ["Royalty-free background track", 40, "music"],
    ["Sound effect", 5, "music"],
  ]),
  x402("castaway-podcasts", "Castaway Podcasts", "Premium podcast episodes", [
    ["Premium podcast episode", 8, "podcast"],
    ["Ad-free podcast day pass", 15, "podcast"],
    ["Podcast transcript", 4, "podcast"],
    ["Bonus episode bundle", 30, "podcast"],
  ]),
  x402("framehaus-video", "Framehaus Video", "Stock video and motion backgrounds", [
    ["Stock video clip, 10 seconds", 35, "stock-media"],
    ["Stock video clip, HD 30 seconds", 60, "stock-media"],
    ["Animated background loop", 25, "stock-media"],
    ["Stock photo, web size", 14, "stock-media"],
  ]),
  x402("parsely-ocr", "Parsely OCR", "Document parsing API", [
    ["OCR, one page", 2, "ai-tools"],
    ["PDF to text, up to 20 pages", 15, "ai-tools"],
    ["Receipt parsing", 3, "ai-tools"],
    ["Table extraction, one page", 6, "ai-tools"],
  ]),
  x402("lingua-translate", "Lingua Translate", "Translation API", [
    ["Translate 1,000 characters", 2, "translation"],
    ["Document translation, one page", 12, "translation"],
    ["Language detection", 1, "translation"],
    ["Subtitle translation, 10 minutes", 30, "translation"],
  ]),
  x402("promptforge-inference", "Promptforge Inference", "AI model calls, pay as you go", [
    ["Text generation, 1,000 tokens", 3, "ai-tools"],
    ["Image generation, one image", 8, "ai-tools"],
    ["Speech to text, one minute", 2, "ai-tools"],
    ["Text embedding batch", 1, "ai-tools"],
  ]),
  x402("glyphworks-fonts", "Glyphworks Fonts", "Fonts for web and print", [
    ["Web font, single style", 30, "design"],
    ["Font family trial, one day", 10, "design"],
    ["Icon font", 20, "design"],
    ["Handwriting font", 45, "design"],
  ]),
  x402("iconbarn", "Iconbarn", "Icons and illustrations", [
    ["Icon pack, 50 icons", 25, "design"],
    ["Single SVG icon", 2, "design"],
    ["Spot illustration", 15, "design"],
    ["Emoji set", 18, "design"],
  ]),
  x402("gridlock-puzzles", "Gridlock Puzzles", "Crosswords and logic puzzles", [
    ["Daily crossword", 5, "games"],
    ["Sudoku pack, 10 puzzles", 8, "games"],
    ["Crossword archive day pass", 20, "games"],
    ["Logic puzzle", 3, "games"],
  ]),
  x402("pocket-arcade", "Pocket Arcade", "Browser games and extras", [
    ["Arcade game, one hour", 10, "games"],
    ["Extra lives, 5 pack", 5, "games"],
    ["Level pack", 25, "games"],
    ["Character skin", 15, "games"],
  ]),
  x402("vaultline-storage", "Vaultline Storage", "Cloud storage by the day", [
    ["Cloud storage, 1 GB for a day", 2, "cloud"],
    ["Cloud storage, 10 GB for a day", 10, "cloud"],
    ["File share link", 1, "cloud"],
    ["Encrypted backup, one-time", 30, "cloud"],
  ]),
  x402("tunnelbee-vpn", "Tunnelbee VPN", "VPN passes with no account", [
    ["VPN hour pass", 5, "vpn"],
    ["VPN day pass", 20, "vpn"],
    ["VPN week pass", 60, "vpn"],
    ["Dedicated IP, one day", 35, "vpn"],
  ]),
  x402("scorebook-stats", "Scorebook Stats", "Sports data API", [
    ["Live game score", 1, "sports"],
    ["Player season stats", 4, "sports"],
    ["Team history report", 12, "sports"],
    ["Match prediction", 9, "sports"],
  ]),

  // ---------- Card-only merchants: physical goods priced in dollars ----------
  card(
    "ember-coffee",
    "Ember Coffee Roasters",
    "Small-batch coffee",
    {
      route: "query", action: "pay", productField: "item",
      number: "cardNumber", cvc: "cvc", name: "name",
      expiry: { kind: "single", name: "expiry", format: "MM/YY" },
      labels: "for", wording: 0, autocomplete: true, layout: "stacked", submit: ["button", "Pay"], steps: 1,
    },
    [
      ["Whole bean coffee, 12 oz", 1450, "coffee"],
      ["Ground coffee, 12 oz", 1350, "coffee"],
      ["Cold brew concentrate", 1100, "coffee"],
      ["Coffee sampler, 3 bags", 2400, "coffee"],
    ],
  ),
  card(
    "steepwell-tea",
    "Steepwell Tea",
    "Loose leaf and bagged teas",
    {
      route: "path", action: "order", productField: "sku",
      number: "cc_number", cvc: "cc_cvv", name: ["cc_first", "cc_last"],
      expiry: { kind: "split", month: "exp_month", year: "exp_year", control: "select", yearDigits: 4 },
      email: "email",
      labels: "wrap", wording: 1, autocomplete: false, layout: "table", submit: ["input", "Place order"], steps: 1,
    },
    [
      ["Green tea, 20 bags", 650, "tea"],
      ["Black tea, loose leaf 4 oz", 900, "tea"],
      ["Herbal tea sampler", 1200, "tea"],
      ["Matcha powder, 1 oz", 1600, "tea"],
    ],
  ),
  card(
    "crumbtrail-snacks",
    "Crumbtrail Snacks",
    "Snacks for the road",
    {
      route: "cart", action: "charge", productField: "product_id",
      number: "pan", cvc: "cvv2", name: "holder",
      expiry: { kind: "single", name: "exp", format: "MM/YYYY" },
      zip: "postal",
      labels: "placeholder", wording: 2, autocomplete: false, layout: "list", submit: ["button", "Complete purchase"], steps: 1,
    },
    [
      ["Trail mix, 1 lb", 800, "snacks"],
      ["Dark chocolate bar", 450, "snacks"],
      ["Granola bars, 6 pack", 700, "snacks"],
      ["Dried mango", 550, "snacks"],
    ],
  ),
  card(
    "hotline-sauces",
    "Hotline Sauces",
    "Hot sauce, mild to reckless",
    {
      route: "query", action: "checkout", productField: "p",
      number: "f1", cvc: "f4", name: "f2",
      expiry: { kind: "single", name: "f3", format: "MMYY" },
      decoy: "promo",
      labels: "aria", wording: 3, autocomplete: true, layout: "fieldset", submit: ["button", "Submit payment"], steps: 1,
    },
    [
      ["Hot sauce, medium", 700, "sauces"],
      ["Hot sauce, extra hot", 800, "sauces"],
      ["BBQ sauce", 650, "sauces"],
      ["Hot sauce gift set", 2200, "sauces"],
    ],
  ),
  card(
    "goldencomb-honey",
    "Goldencomb Honey",
    "Raw honey and beeswax",
    {
      route: "path", action: "pay", productField: "itemId",
      number: "card-number", cvc: "card-cvc", name: "card-name",
      expiry: { kind: "split", month: "card-exp-mm", year: "card-exp-yy", control: "input", yearDigits: 2 },
      email: "contact_email",
      labels: "for", wording: 4, autocomplete: false, layout: "split", submit: ["button", "Buy now"], steps: 2,
    },
    [
      ["Wildflower honey, 12 oz", 1100, "pantry"],
      ["Honey sticks, 20 pack", 600, "pantry"],
      ["Creamed honey", 1300, "pantry"],
      ["Beeswax candle", 900, "candles"],
    ],
  ),
  card(
    "brightline-goods",
    "Brightline Goods",
    "Stickers, pins, and totes",
    {
      route: "query", action: "purchase", productField: "item",
      number: "ccnum", cvc: "cccvv", name: "ccname",
      expiry: { kind: "single", name: "ccexp", format: "MM/YY" },
      decoy: "gift",
      labels: "wrap", wording: 2, autocomplete: true, layout: "stacked", submit: ["input", "Pay now"], steps: 1,
    },
    [
      ["Sticker pack", 300, "gifts"],
      ["Canvas tote bag", 1200, "bags"],
      ["Enamel pin", 600, "gifts"],
      ["Postcard set", 500, "stationery"],
    ],
  ),
  card(
    "inkwell-stationery",
    "Inkwell Stationery",
    "Notebooks, pens, and planners",
    {
      route: "cart", action: "pay", productField: "line_item",
      number: "payment[number]", cvc: "payment[cvc]", name: "payment[name]",
      expiry: { kind: "split", month: "payment[month]", year: "payment[year]", control: "select", yearDigits: 2 },
      zip: "payment[zip]",
      labels: "for", wording: 1, autocomplete: true, layout: "fieldset", submit: ["button", "Confirm and pay"], steps: 1,
    },
    [
      ["Dot grid notebook", 900, "stationery"],
      ["Gel pens, 5 pack", 700, "stationery"],
      ["Sticky notes, 6 pack", 400, "stationery"],
      ["Weekly planner", 1500, "stationery"],
    ],
  ),
  card(
    "foldedcorner-books",
    "Folded Corner Books",
    "New and used paperbacks",
    {
      route: "path", action: "submit-order", productField: "book",
      number: "txtCardNo", cvc: "txtCvv", name: ["txtFirst", "txtLast"],
      expiry: { kind: "single", name: "txtExp", format: "MM/YY" },
      email: "txtEmail",
      labels: "for", wording: 3, autocomplete: false, layout: "table", submit: ["input", "Submit Order"], steps: 1,
    },
    [
      ["Paperback novel", 1300, "books"],
      ["Used paperback", 500, "books"],
      ["Bookmark set", 300, "books"],
      ["Book light", 1100, "lighting"],
    ],
  ),
  card(
    "sketchyard-art",
    "Sketchyard Art Supply",
    "Supplies for drawing and painting",
    {
      route: "query", action: "pay", productField: "art",
      number: "number", cvc: "verification", name: "cardholder",
      expiry: { kind: "single", name: "expiration", format: "MM/YYYY" },
      labels: "placeholder", wording: 0, autocomplete: true, layout: "split", submit: ["button", "Pay"], steps: 1,
    },
    [
      ["Sketchbook", 1000, "art-supplies"],
      ["Colored pencils, 24 pack", 1400, "art-supplies"],
      ["Watercolor set", 1800, "art-supplies"],
      ["Drawing pencils, 6 pack", 600, "art-supplies"],
    ],
  ),
  card(
    "deskhaven-office",
    "Deskhaven Office",
    "Everything for your desk",
    {
      route: "cart", action: "order", productField: "sku",
      number: "billing_card", cvc: "billing_code", name: "billing_name",
      expiry: { kind: "split", month: "billing_month", year: "billing_year", control: "input", yearDigits: 4 },
      email: "billing_email", decoy: "phone",
      labels: "aria", wording: 4, autocomplete: false, layout: "list", submit: ["button", "Order"], steps: 2,
    },
    [
      ["Desk organizer", 1700, "office"],
      ["Gel pens, 5 pack", 600, "stationery"],
      ["Dot grid notebook", 1100, "stationery"],
      ["Mouse pad", 800, "office"],
    ],
  ),
  card(
    "cablecove",
    "Cablecove",
    "Cables and chargers",
    {
      route: "path", action: "charge", productField: "pid",
      number: "cardnumber", cvc: "securitycode", name: "nameoncard",
      expiry: { kind: "single", name: "expdate", format: "MMYY" },
      labels: "wrap", wording: 1, autocomplete: false, layout: "stacked", submit: ["button", "Charge card"], steps: 1,
    },
    [
      ["USB-C cable, 6 ft", 900, "electronics"],
      ["USB-C cable, 3 ft", 600, "electronics"],
      ["Wall charger, 20W", 1500, "electronics"],
      ["Cable organizer clips", 400, "electronics"],
    ],
  ),
  card(
    "voltmart",
    "Voltmart",
    "Phone and laptop accessories",
    {
      route: "query", action: "pay", productField: "productCode",
      number: "x_card_num", cvc: "x_card_code", name: "x_name",
      expiry: { kind: "single", name: "x_exp_date", format: "MM/YY" },
      email: "x_email", zip: "x_zip",
      labels: "for", wording: 2, autocomplete: false, layout: "table", submit: ["input", "Checkout"], steps: 1,
    },
    [
      ["USB-C cable, 6 ft", 1100, "electronics"],
      ["Phone stand", 1000, "electronics"],
      ["Wall charger, 20W", 1300, "electronics"],
      ["Wireless earbuds", 2900, "electronics"],
    ],
  ),
  card(
    "casecraft",
    "Casecraft",
    "Cases and screen protection",
    {
      route: "cart", action: "complete", productField: "item",
      number: "CardNo", cvc: "CVV", name: "CardHolder",
      expiry: { kind: "split", month: "ExpMonth", year: "ExpYear", control: "select", yearDigits: 4 },
      labels: "for", wording: 0, autocomplete: true, layout: "fieldset", submit: ["button", "Complete order"], steps: 1,
    },
    [
      ["Phone case, clear", 1200, "electronics"],
      ["Screen protector, 2 pack", 800, "electronics"],
      ["Phone grip", 700, "electronics"],
      ["Laptop sleeve, 13 inch", 2200, "bags"],
    ],
  ),
  card(
    "keystone-keyboards",
    "Keystone Keyboards",
    "Mechanical keyboard parts",
    {
      route: "path", action: "pay", productField: "kit",
      number: "a", cvc: "d", name: "b",
      expiry: { kind: "single", name: "c", format: "MM/YY" },
      decoy: "promo",
      labels: "for", wording: 3, autocomplete: false, layout: "split", submit: ["button", "Pay securely"], steps: 1,
    },
    [
      ["Keycap set", 2500, "keyboards"],
      ["Wrist rest", 1400, "keyboards"],
      ["Keyboard cleaning kit", 900, "keyboards"],
      ["Switch sampler", 1200, "keyboards"],
    ],
  ),
  card(
    "lumenlamp",
    "Lumenlamp",
    "Lamps and small lights",
    {
      route: "query", action: "buy", productField: "lamp",
      number: "card_no", cvc: "card_csc", name: ["given_name", "family_name"],
      expiry: { kind: "split", month: "card_mm", year: "card_yyyy", control: "input", yearDigits: 4 },
      labels: "placeholder", wording: 4, autocomplete: true, layout: "stacked", submit: ["button", "Buy"], steps: 1,
    },
    [
      ["LED desk lamp", 2400, "lighting"],
      ["Book light", 900, "lighting"],
      ["Night light", 700, "lighting"],
      ["LED strip, 6 ft", 1300, "lighting"],
    ],
  ),
  card(
    "wick-and-wax",
    "Wick & Wax",
    "Hand-poured candles",
    {
      route: "cart", action: "payment", productField: "candle",
      number: "cc-number", cvc: "cc-csc", name: "cc-name",
      expiry: { kind: "single", name: "cc-exp", format: "MM/YY" },
      email: "email",
      labels: "aria", wording: 1, autocomplete: true, layout: "list", submit: ["input", "Pay"], steps: 2,
    },
    [
      ["Soy candle, lavender", 1400, "candles"],
      ["Soy candle, cedar", 1400, "candles"],
      ["Tea lights, 12 pack", 600, "candles"],
      ["Beeswax candle", 1100, "candles"],
    ],
  ),
  card(
    "sprout-plants",
    "Sprout Plant Shop",
    "Small plants and planters",
    {
      route: "path", action: "order", productField: "plant",
      number: "debit_credit", cvc: "sec", name: "owner",
      expiry: { kind: "single", name: "valid_thru", format: "MM/YY" },
      labels: "for", wording: 2, autocomplete: false, layout: "table", submit: ["button", "Send order"], steps: 1,
    },
    [
      ["Succulent, 2 inch pot", 600, "plants"],
      ["Herb seed kit", 1200, "plants"],
      ["Ceramic planter", 1600, "plants"],
      ["Plant food", 500, "plants"],
    ],
  ),
  card(
    "solesocks",
    "Solesocks",
    "Socks for every day",
    {
      route: "query", action: "pay", productField: "sku",
      number: "cardNum", cvc: "cardCvv", name: "cardName",
      expiry: { kind: "split", month: "cardExpMonth", year: "cardExpYear", control: "select", yearDigits: 2 },
      zip: "zipCode",
      labels: "wrap", wording: 3, autocomplete: false, layout: "split", submit: ["button", "Pay for order"], steps: 1,
    },
    [
      ["Crew socks, 3 pack", 1200, "clothing"],
      ["Wool hiking socks", 1500, "clothing"],
      ["Ankle socks, 6 pack", 1400, "clothing"],
      ["Novelty socks", 800, "clothing"],
    ],
  ),
  card(
    "threadbare-tees",
    "Threadbare Tees",
    "T-shirts and caps",
    {
      route: "cart", action: "finish", productField: "tee",
      number: "payment_card_number", cvc: "payment_card_cvc", name: "payment_card_name",
      expiry: { kind: "single", name: "payment_card_expiry", format: "MM/YYYY" },
      decoy: "gift",
      labels: "for", wording: 4, autocomplete: true, layout: "stacked", submit: ["button", "Finish checkout"], steps: 1,
    },
    [
      ["Plain cotton t-shirt", 1500, "clothing"],
      ["Graphic t-shirt", 2200, "clothing"],
      ["Baseball cap", 1800, "clothing"],
      ["Canvas tote bag", 1000, "bags"],
    ],
  ),
  card(
    "panhandle-kitchen",
    "Panhandle Kitchen",
    "Kitchen tools",
    {
      route: "path", action: "pay", productField: "item",
      number: "n1", cvc: "n4", name: "n2",
      expiry: { kind: "split", month: "n3a", year: "n3b", control: "input", yearDigits: 2 },
      email: "n5",
      labels: "wrap", wording: 0, autocomplete: false, layout: "fieldset", submit: ["input", "Pay"], steps: 1,
    },
    [
      ["Silicone spatula", 700, "kitchen"],
      ["Kitchen towels, 2 pack", 900, "kitchen"],
      ["Measuring cups", 1100, "kitchen"],
      ["Bottle opener", 500, "kitchen"],
    ],
  ),
  card(
    "pawprint-pets",
    "Pawprint Pet Supply",
    "Treats and toys for pets",
    {
      route: "query", action: "checkout", productField: "treat",
      number: "card", cvc: "code", name: "name",
      expiry: { kind: "single", name: "exp", format: "MM/YY" },
      labels: "for", wording: 1, autocomplete: false, layout: "list", submit: ["button", "Place your order"], steps: 1,
    },
    [
      ["Dog treats, 8 oz", 800, "pets"],
      ["Cat toy mice, 3 pack", 500, "pets"],
      ["Pet waste bags, 120 count", 700, "pets"],
      ["Collapsible pet bowl", 900, "pets"],
    ],
  ),
  card(
    "tumbleweed-toys",
    "Tumbleweed Toys",
    "Classic toys and games",
    {
      route: "cart", action: "pay", productField: "toy",
      number: "ccNumber", cvc: "ccSecurity", name: ["firstName", "lastName"],
      expiry: { kind: "single", name: "ccExpiry", format: "MMYY" },
      email: "emailAddress",
      labels: "placeholder", wording: 3, autocomplete: true, layout: "table", submit: ["button", "Pay"], steps: 2,
    },
    [
      ["Wooden puzzle", 1300, "toys"],
      ["Yo-yo", 600, "toys"],
      ["Bouncy balls, 10 pack", 400, "toys"],
      ["Card game", 1000, "toys"],
    ],
  ),
  card(
    "spokeshop-bikes",
    "Spokeshop Bikes",
    "Bike parts and accessories",
    {
      route: "path", action: "order", productField: "part",
      number: "acct", cvc: "cid", name: "fullname",
      expiry: { kind: "split", month: "mo", year: "yr", control: "select", yearDigits: 4 },
      labels: "aria", wording: 2, autocomplete: false, layout: "stacked", submit: ["button", "Order now"], steps: 1,
    },
    [
      ["Bike bell", 800, "cycling"],
      ["Tire patch kit", 500, "cycling"],
      ["Bike light set", 1800, "cycling"],
      ["Water bottle cage", 700, "cycling"],
    ],
  ),
  card(
    "trailhead-outdoor",
    "Trailhead Outdoor",
    "Gear for day hikes",
    {
      route: "query", action: "pay", productField: "gear",
      number: "card_number", cvc: "cvv", name: "name_on_card",
      expiry: { kind: "single", name: "expiry_date", format: "MM/YY" },
      zip: "postcode", decoy: "phone",
      labels: "for", wording: 0, autocomplete: true, layout: "split", submit: ["button", "Pay"], steps: 1,
    },
    [
      ["Carabiners, 2 pack", 600, "outdoor"],
      ["Water bottle, 20 oz", 1600, "outdoor"],
      ["Wool hiking socks", 1300, "clothing"],
      ["Headlamp", 2000, "outdoor"],
    ],
  ),
  card(
    "glowkind-skincare",
    "Glowkind Skincare",
    "Simple skincare",
    {
      route: "cart", action: "purchase", productField: "sku",
      number: "cardnumber", cvc: "cvc", name: "cardholder",
      expiry: { kind: "split", month: "month", year: "year", control: "input", yearDigits: 2 },
      labels: "wrap", wording: 4, autocomplete: false, layout: "fieldset", submit: ["input", "Complete Purchase"], steps: 1,
    },
    [
      ["Lip balm", 400, "skincare"],
      ["Hand cream", 900, "skincare"],
      ["Face masks, 3 pack", 1200, "skincare"],
      ["Sunscreen SPF 30", 1400, "skincare"],
    ],
  ),
];

export const findMerchant = (id: string) => MERCHANTS.find((merchant) => merchant.id === id);
