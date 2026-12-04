import { describe, expect, it } from "vitest";
import { checkFacts } from "../src/agent";
import { longZero, marketText } from "../src/hedera";

describe("live Hedera data for the agent", () => {
  it("reads the exchange rate and the router quote", async () => {
    const fake = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/network/exchangerate")) return Response.json({ current_rate: { cent_equivalent: 472, hbar_equivalent: 100 } });
      const body = JSON.parse(String(init?.body)) as { to: string; data: string };
      expect(body.to).toBe(longZero("0.0.19264"));
      expect(body.data.startsWith("0xd06ca61f")).toBe(true);
      return Response.json({ result: "0x" + (55_590_000n).toString(16).padStart(64, "0") });
    }) as typeof fetch;
    expect(await marketText(fake)).toBe("HBAR/USD 0.0472 (Hedera network exchange rate); 1 HBAR buys 55.59 SAUCE on SaucerSwap testnet (router quote)");
  });

  it("long-zero address", () => {
    expect(longZero("0.0.19264")).toBe("0x0000000000000000000000000000000000004b40");
  });

  it("facts accept a short market line and reject a long one", () => {
    const f = { name: "n", hash: "a".repeat(64), demo: false, verdict: "PASS", percentile: 0.96, trades: 9, note: "", signal: "none", position: 0, balance_hbar: 100, spent_today_hbar: 0 };
    expect(checkFacts({ ...f, market: "HBAR/USD 0.05" })).toMatchObject({ ok: true, facts: { market: "HBAR/USD 0.05" } });
    expect(checkFacts({ ...f, market: "x".repeat(201) }).ok).toBe(false);
    expect(checkFacts(f)).toMatchObject({ ok: true });
  });
});
