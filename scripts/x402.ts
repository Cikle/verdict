// The agent's x402 client: buys the live Hedera data line from GET /api/market, paying 0.01 testnet HBAR per read.
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
import { PrivateKey, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

/** A fetch that pays x402 HBAR quotes on Hedera testnet from `accountId`. */
export function payingFetch(accountId: string, ecdsaKey: string): typeof fetch {
  const signer = createClientHederaSigner(accountId, PrivateKey.fromStringECDSA(ecdsaKey), { network: "hedera:testnet" });
  // Spend control: HBAR only, at most 0.02 HBAR (2,000,000 tinybars) per payment; any higher quote is refused before signing.
  const client = new x402Client()
    .register("hedera:testnet", new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets: [{ network: "hedera:testnet", asset: "0.0.0", maxAmountPerPayment: "2000000" }] });
  return wrapFetchWithPayment(fetch, client) as typeof fetch;
}

/** Buy the market line. Returns it with the settlement transaction id; throws if anything is not paid and settled. */
export async function buyMarket(url: string, pay: typeof fetch): Promise<{ market: string; tx: string }> {
  const res = await pay(url);
  const body = (await res.json().catch(() => ({}))) as { market?: unknown; error?: unknown };
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${String(body.error ?? "").slice(0, 120)}`);
  const header = res.headers.get("PAYMENT-RESPONSE");
  const s = header ? decodePaymentResponseHeader(header) : null;
  if (!s?.success || typeof body.market !== "string") throw new Error("answer without a settled payment");
  return { market: body.market, tx: s.transaction };
}
