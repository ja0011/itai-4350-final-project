// Shared by every page of the site: the nav, the footer, and small helpers.
const REPO_URL = "https://github.com/ja0011/itai-4350-final-project";

const NAV = [
  ["/app", "Try it"],
  ["/proposal", "Proposal"],
  ["/final", "Final report"],
  ["/stores", "Stores"],
];

/** Escapes text for use inside HTML. */
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
}

function getJson(url) {
  return fetch(url).then((response) => response.json());
}

/** "x402" or "card only", as a small tag. */
function methodTag(method) {
  if (!method) return "";
  return method === "x402" ? '<span class="tag x402">x402</span>' : '<span class="tag card-only">card only</span>';
}

/** { count, of } as "69.0% (87/126)". */
function ratioText(r) {
  return !r || !r.of ? "n/a" : ((100 * r.count) / r.of).toFixed(1) + "% (" + r.count + "/" + r.of + ")";
}

(function chrome() {
  const here = location.pathname.replace(/\/$/, "") || "/";
  const nav = document.getElementById("nav");
  if (nav) {
    nav.outerHTML =
      `<header class="nav${document.body.classList.contains("landing") ? " on-dark" : ""}"><div class="wrap">` +
      '<a class="brand" href="/">x402 Shopping Agent</a>' +
      '<nav class="nav-links" aria-label="Site">' +
      NAV.map(([href, label]) => `<a href="${href}"${here === href ? ' class="on" aria-current="page"' : ""}>${label}</a>`).join("") +
      "</nav></div></header>";
  }
  const footer = document.getElementById("footer");
  if (footer) {
    footer.outerHTML =
      '<footer class="footer on-dark"><div class="wrap">' +
      "<span>ITAI-4350 final project. Testnet USDC and Stripe test mode only. No real money moves.</span>" +
      `<a href="${REPO_URL}">Code on GitHub</a>` +
      "</div></footer>";
  }
})();
