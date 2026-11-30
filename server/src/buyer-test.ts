// pays for one x402 product without the ai to check the wallet works
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { CdpX402Client } from "@coinbase/cdp-sdk/x402";
import { wrapFetchWithPayment } from "@x402/fetch";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

const client = new CdpX402Client({ environment: "development" });

const { evmAddress } = await client.getAddresses();
console.log(`Paying from ${evmAddress}`);

const fetchWithPayment = wrapFetchWithPayment(globalThis.fetch, client);

const path = process.argv[2] ?? "/m/stratus-weather/x402/current-weather-lookup";
const response = await fetchWithPayment(`http://localhost:3000${path}`);

console.log(`HTTP ${response.status}`);
console.log(await response.text());
