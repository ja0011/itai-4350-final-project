// the wallet that pays with x402
import { CdpX402Client } from "@coinbase/cdp-sdk/x402";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createPublicClient, erc20Abi, http } from "viem";
import { baseSepolia } from "viem/chains";
import { formatUsd } from "./catalog.js";
import { POLICY } from "./policy.js";

const USDC_BASE_SEPOLIA = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const ATOMIC_PER_CENT = 10_000n;

const BASE_SEPOLIA_RPC_URL = "https://sepolia.base.org";
const BALANCE_CACHE_MS = 5_000;

export type Purchase = {
  item: string;
  amount: string;
  method: "x402" | "One-time card" | "Card";
};

const purchases: Purchase[] = [];

export const getPurchases = () => [...purchases];

export function recordPurchase(purchase: Purchase) {
  purchases.push(purchase);
}

export const WALLET_LIFETIME_CAP_CENTS = 5000;
const x402Client = new CdpX402Client({
  environment: "development",
  spendControls: {
    maxAmountPerPayment: { atomic: BigInt(POLICY.perPaymentCents.x402) * ATOMIC_PER_CENT, asset: USDC_BASE_SEPOLIA },
    maxCumulativeSpend: { atomic: BigInt(WALLET_LIFETIME_CAP_CENTS) * ATOMIC_PER_CENT, asset: USDC_BASE_SEPOLIA },
    allowedNetworks: ["eip155:84532"],
  },
});
export const fetchWithPayment = wrapFetchWithPayment(globalThis.fetch, x402Client);
console.log(`[startup] ${new Date().toISOString()} buyer x402 client constructed (no network call)`);

export const getBuyerAddress = async () => (await x402Client.getAddresses()).evmAddress;

const rpc = createPublicClient({ chain: baseSepolia, transport: http(BASE_SEPOLIA_RPC_URL) });

let lastKnownCents: number | undefined;
let lastReadAt = 0;
let inFlight: Promise<number> | undefined;

async function readOnchainUsdcCents() {
  const atomic = await rpc.readContract({
    address: USDC_BASE_SEPOLIA,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [await getBuyerAddress()],
  });
  return Number(atomic / ATOMIC_PER_CENT);
}

export async function getOnchainUsdcCents(): Promise<number> {
  if (lastKnownCents !== undefined && Date.now() - lastReadAt < BALANCE_CACHE_MS) {
    return lastKnownCents;
  }
  inFlight ??= readOnchainUsdcCents()
    .then((cents) => {
      lastKnownCents = cents;
      lastReadAt = Date.now();
      return cents;
    })
    .catch((error) => {
      console.error("On-chain USDC balance read failed:", error instanceof Error ? error.message : "unknown error");
      if (lastKnownCents === undefined) throw new Error("On-chain USDC balance is unavailable.");
      return lastKnownCents;
    })
    .finally(() => {
      inFlight = undefined;
    });
  return inFlight;
}

export function invalidateBalanceCache() {
  lastReadAt = 0;
}

export async function getBalance() {
  return formatUsd(await getOnchainUsdcCents());
}

export async function getBalanceFields() {
  try {
    return { balance: await getBalance(), balanceSource: "onchain" as const };
  } catch {
    return { balance: null, balanceSource: "unavailable" as const };
  }
}
