import { describe, expect, it } from "vitest";
import { BAR_MS, fetchCandles, parseKlines } from "../src/data";

const row = (t: number) => [t, "1.5", "2", "1", "1.8", "10", t + 1, "0", 0, "0", "0", "0"];

describe("data", () => {
  it("parses kline rows", () => {
    expect(parseKlines([row(1000)])).toEqual([{ t: 1000, o: 1.5, h: 2, l: 1, c: 1.8, v: 10 }]);
  });

  it("pages until a short page and sends the right start times", async () => {
    const step = BAR_MS["1h"];
    const urls: string[] = [];
    const fake = async (u: string) => {
      urls.push(u);
      const start = Number(new URL(u).searchParams.get("startTime"));
      const n = urls.length === 1 ? 1000 : 250;
      return { ok: true, status: 200, json: async () => Array.from({ length: n }, (_, i) => row(start + i * step)) };
    };
    const got = await fetchCandles("BTCUSDT", "1h", 0, 5000 * step, fake);
    expect(got).toHaveLength(1250);
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1]!).searchParams.get("startTime")).toBe(String(1000 * step));
    expect(got[1249]!.t - got[0]!.t).toBe(1249 * step);
  });

  it("throws a readable error on HTTP failure", async () => {
    const bad = async () => ({ ok: false, status: 451, json: async () => ({}) });
    await expect(fetchCandles("BTCUSDT", "1d", 0, 1e9, bad)).rejects.toThrow("HTTP 451");
  });
});
