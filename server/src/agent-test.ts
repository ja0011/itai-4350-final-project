// Sends one request to the running store server and prints the agent's reply.
//   npm run agent -- "Buy a 7-day weather forecast" 0.10
// The second argument is the budget in dollars (default 5).
const [message = "Buy a 7-day weather forecast", budget = "5"] = process.argv.slice(2);

const response = await fetch("http://localhost:3000/api/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ message, budget: Number(budget) }),
});

const data = await response.json();
console.log(`HTTP ${response.status}`);
console.log(`You: ${message} (budget $${Number(budget).toFixed(2)})`);
console.log(`Intent: ${JSON.stringify(data.intent)} after ${data.intentAttempts} model call(s)`);
console.log(`Agent: ${data.reply ?? data.error}`);
console.log(`Balance: ${data.balance}`);
console.log("Purchases:", data.purchases);

export {};
