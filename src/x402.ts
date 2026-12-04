// x402 (v2, exact scheme, HBAR on Hedera testnet) for GET /api/market: the agent pays per read for its live Hedera data line.
// Settlement goes through the public x402.org facilitator, which pays the network fee and submits the payer's signed transfer.
import agent from "../public/agent.json";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";

export const FACILITATOR = "https://x402.org/facilitator";
export const MARKET_PRICE_TINYBARS = "1000000"; // 0.01 HBAR per read
// shortcut: the facilitator's fee payer is fixed here (from its /supported, 4 Dec 2026); if it changes, verify fails with 402. Upgrade: read /supported.
export const FEE_PAYER = "0.0.9185802";
/** The account paid for the data: a second account of ours (the "data seller"), not the agent's own. Empty until created. */
export const PAY_TO: string = (agent as { data_account_id?: string }).data_account_id ?? "";

export const marketRequirements = (): PaymentRequirements => ({
  scheme: "exact",
  network: "hedera:testnet",
  asset: "0.0.0",
  amount: MARKET_PRICE_TINYBARS,
  payTo: PAY_TO,
  maxTimeoutSeconds: 120,
  extra: { feePayer: FEE_PAYER },
});

export const marketPaymentRequired = (url: string, error?: string): PaymentRequired => ({
  x402Version: 2,
  ...(error ? { error } : {}),
  resource: { url, description: "Live Hedera data line for the Verdict agent: HBAR/USD exchange rate and SaucerSwap quote", mimeType: "application/json" },
  accepts: [marketRequirements()],
});

/** The payer must have accepted exactly our terms. */
export const sameTerms = (a: PaymentRequirements | undefined, b: PaymentRequirements) =>
  !!a && a.scheme === b.scheme && a.network === b.network && a.asset === b.asset && a.amount === b.amount && a.payTo === b.payTo;
