// Cloudflare Pages Function: GET /api/market -> the agent's live Hedera data line, sold over x402 for 0.01 testnet HBAR.
// No payment: 402 with the terms (PAYMENT-REQUIRED header and body). With a PAYMENT-SIGNATURE header: verify with the
// facilitator, read the data, then settle; the data is only returned after the payment settled. Holds no key.
import { HTTPFacilitatorClient, decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import { marketText } from "../../src/hedera";
import { FACILITATOR, PAY_TO, marketPaymentRequired, marketRequirements, sameTerms } from "../../src/x402";

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

const unpaid = (url: string, error?: string) => {
  const pr = marketPaymentRequired(url, error);
  return json(pr, 402, { "PAYMENT-REQUIRED": encodePaymentRequiredHeader(pr) });
};

export async function onRequestGet({ request }: { request: Request }): Promise<Response> {
  if (!PAY_TO) return json({ error: "Payments are not set up on this server." }, 503);
  const url = new URL(request.url).origin + "/api/market";
  const sig = request.headers.get("PAYMENT-SIGNATURE");
  if (!sig) return unpaid(url);
  let payload: PaymentPayload;
  try {
    payload = decodePaymentSignatureHeader(sig);
  } catch {
    return unpaid(url, "unreadable PAYMENT-SIGNATURE header");
  }
  const req = marketRequirements();
  if (!sameTerms(payload.accepted, req)) return unpaid(url, "the payment does not match these terms");
  const facilitator = new HTTPFacilitatorClient({ url: FACILITATOR, timeoutMs: 30_000 });
  try {
    const v = await facilitator.verify(payload, req);
    if (!v.isValid) return unpaid(url, `payment rejected: ${v.invalidReason ?? "invalid"}`);
  } catch (e) {
    return json({ error: `the facilitator did not answer (${(e as Error).message.slice(0, 80)})` }, 502);
  }
  // Read before settling: no data, no charge.
  let market: string;
  try {
    market = await marketText();
  } catch (e) {
    return json({ error: `the mirror node did not answer (${(e as Error).message.slice(0, 80)})` }, 502);
  }
  try {
    const s = await facilitator.settle(payload, req);
    if (!s.success) return unpaid(url, `settlement failed: ${s.errorReason ?? "unknown"}`);
    return json({ market, transaction: s.transaction }, 200, { "PAYMENT-RESPONSE": encodePaymentResponseHeader(s) });
  } catch (e) {
    return json({ error: `settlement outcome unknown (${(e as Error).message.slice(0, 80)})` }, 502);
  }
}
