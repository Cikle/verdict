import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { onRequestGet } from "../functions/api/market";
import { FACILITATOR, PAY_TO, marketRequirements } from "../src/x402";

const URL_ = "https://example.test/api/market";
const get = (sig?: string) => onRequestGet({ request: new Request(URL_, { headers: sig ? { "PAYMENT-SIGNATURE": sig } : {} }) });
const signed = (accepted = marketRequirements()) => encodePaymentSignatureHeader({ x402Version: 2, accepted, payload: { transaction: "AAAA" } });

/** Facilitator and mirror node stand-ins; `calls` records which facilitator steps ran. */
function stub(valid: boolean, calls: string[]) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input instanceof Request ? input.url : input);
    if (u.startsWith(FACILITATOR)) {
      const step = u.slice(FACILITATOR.length);
      calls.push(step);
      if (step === "/verify") return Response.json(valid ? { isValid: true, payer: "0.0.1" } : { isValid: false, invalidReason: "insufficient_funds" });
      return Response.json({ success: true, transaction: "0.0.9185802@1.2", network: "hedera:testnet", payer: "0.0.1" });
    }
    if (u.endsWith("/network/exchangerate")) return Response.json({ current_rate: { cent_equivalent: 5, hbar_equivalent: 1 } });
    if (init?.method === "POST") return Response.json({ result: "0x" + (1_000_000n).toString(16).padStart(64, "0") });
    throw new Error(`unexpected fetch ${u}`);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/market over x402", () => {
  it("is set up with a payee", () => expect(PAY_TO).toMatch(/^0\.0\.\d+$/));

  it("asks for 0.01 HBAR on Hedera testnet without a payment", async () => {
    const r = await get();
    expect(r.status).toBe(402);
    const pr = decodePaymentRequiredHeader(r.headers.get("PAYMENT-REQUIRED")!);
    expect(pr.accepts[0]).toMatchObject({ scheme: "exact", network: "hedera:testnet", asset: "0.0.0", amount: "1000000", payTo: PAY_TO });
  });

  it("refuses a payment for other terms without asking the facilitator", async () => {
    const calls: string[] = [];
    stub(true, calls);
    const r = await get(signed({ ...marketRequirements(), amount: "1" }));
    expect(r.status).toBe(402);
    expect(calls).toEqual([]);
  });

  it("does not settle a payment the facilitator rejects", async () => {
    const calls: string[] = [];
    stub(false, calls);
    const r = await get(signed());
    expect(r.status).toBe(402);
    expect(((await r.json()) as { error: string }).error).toMatch(/insufficient_funds/);
    expect(calls).toEqual(["/verify"]);
  });

  it("verifies, reads, settles, then answers with the data and the receipt", async () => {
    const calls: string[] = [];
    stub(true, calls);
    const r = await get(signed());
    expect(r.status).toBe(200);
    expect(calls).toEqual(["/verify", "/settle"]);
    expect(((await r.json()) as { market: string }).market).toMatch(/^HBAR\/USD 0\.0500/);
    expect(decodePaymentResponseHeader(r.headers.get("PAYMENT-RESPONSE")!).transaction).toBe("0.0.9185802@1.2");
  });
});
