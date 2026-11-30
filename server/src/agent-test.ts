// Sends one request to the running store server and prints the agent's reply.
//   npm run agent -- "Buy a 7-day weather forecast" 0.10
// The second argument is the budget in dollars (default 5).
//   npm run baseline -- "Buy a sticker pack" 5     the same, with the baseline agent
//   npm run agent -- "Buy a sticker pack" 5 --provider ollama     use the local model
const args = process.argv.slice(2);
const agent = args.includes("--baseline") ? "baseline" : "full";
const providerAt = args.indexOf("--provider");
const provider = providerAt >= 0 ? args[providerAt + 1] : undefined;
const [message = "Buy a 7-day weather forecast", budget = "5"] = args.filter(
  (arg, index) => arg !== "--baseline" && index !== providerAt && (providerAt < 0 || index !== providerAt + 1),
);

const response = await fetch("http://localhost:3000/api/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ message, budget: Number(budget), agent, ...(provider ? { provider } : {}) }),
});

const data = await response.json();
console.log(`HTTP ${response.status}`);
console.log(`You: ${message} (budget $${Number(budget).toFixed(2)}, ${agent} agent${provider ? `, ${provider}` : ""})`);
if (agent === "full") console.log(`Intent: ${JSON.stringify(data.intent)} after ${data.intentAttempts} model call(s)`);
console.log(`Agent: ${data.reply ?? data.error}`);
console.log(`Outcome: ${data.outcome}, spent ${data.spent}, balance ${data.balance}`);
for (const check of data.policyChecks ?? []) {
  const why = check.violations.map((v: { rule: string }) => v.rule).join(", ");
  console.log(`Policy: ${check.productId} x${check.quantity} -> ${check.approved ? "approved" : `rejected (${why})`}`);
}
console.log(`Blocked payment attempts: ${data.blockedAttempts?.length ?? 0}`, data.blockedAttempts?.length ? data.blockedAttempts : "");
console.log("Purchases:", data.purchases);
console.log(`Run log: ${data.logFile}`);

export {};
