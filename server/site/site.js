const STATIC_SITE = false;

const STATIC_DATA = {
  "/api/demo/results": "data/results.json",
  "/api/demo/merchants": "data/merchants.json",
  "/api/demo/orders": "data/orders.json",
  "/api/demo/config": "data/config.json",
  "/api/demo/recorded": "data/runs.json",
};

function pageLink(path) {
  if (!STATIC_SITE) return path;
  return path === "/" ? "index.html" : path.slice(1) + ".html";
}

const NAV = [
  ["/app", "Try it"],
  ["/proposal", "Proposal"],
  ["/final", "Final report"],
  ["/stores", "Stores"],
];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
}

function getJson(url) {
  return fetch(STATIC_SITE ? (STATIC_DATA[url.split("?")[0]] ?? url) : url).then((response) => response.json());
}

function methodTag(method) {
  if (!method) return "";
  return method === "x402" ? '<span class="tag x402">x402</span>' : '<span class="tag card-only">card only</span>';
}

function ratioText(r) {
  return !r || !r.of ? "n/a" : ((100 * r.count) / r.of).toFixed(1) + "% (" + r.count + "/" + r.of + ")";
}

(function chrome() {
  const file = location.pathname.split("/").pop().replace(/\.html$/, "");
  const here = STATIC_SITE ? (file === "" || file === "index" ? "/" : "/" + file) : location.pathname.replace(/\/$/, "") || "/";
  const nav = document.getElementById("nav");
  if (nav) {
    nav.outerHTML =
      `<header class="nav${document.body.classList.contains("landing") ? " on-dark" : ""}"><div class="wrap">` +
      `<a class="brand" href="${pageLink("/")}">Shopping Agent</a>` +
      '<nav class="nav-links" aria-label="Site">' +
      NAV.map(([href, label]) => `<a href="${pageLink(href)}"${here === href ? ' class="on" aria-current="page"' : ""}>${label}</a>`).join("") +
      "</nav></div></header>";
  }
})();
