import type { Timeframe } from "./rule";

export interface Candle {
  t: number; // open time, ms since epoch UTC
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export const BAR_MS: Record<Timeframe, number> = {
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

// Public, key-less, answers with access-control-allow-origin: *
export const BASE_URL = "https://data-api.binance.vision/api/v3/klines";
const PAGE = 1000;

/** Binance kline rows -> candles. Row: [openTime, open, high, low, close, volume, ...] */
export function parseKlines(rows: unknown[][]): Candle[] {
  return rows.map((r) => ({ t: Number(r[0]), o: +String(r[1]), h: +String(r[2]), l: +String(r[3]), c: +String(r[4]), v: +String(r[5]) }));
}

/** Compact fixture format: [t, o, h, l, c, v][] */
export function fromFixture(rows: number[][]): Candle[] {
  return rows.map(([t, o, h, l, c, v]) => ({ t: t!, o: o!, h: h!, l: l!, c: c!, v: v! }));
}

/** Candles that open inside [start, end). */
export const sliceWindow = (k: Candle[], w: { start: string; end: string }): Candle[] =>
  k.filter((x) => x.t >= Date.parse(w.start) && x.t < Date.parse(w.end));

type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Fetch every candle that opens in [startMs, endMs), paging 1000 at a time. */
export async function fetchCandles(
  asset: string,
  tf: Timeframe,
  startMs: number,
  endMs: number,
  fetchFn: FetchFn = (u) => fetch(u),
): Promise<Candle[]> {
  const out: Candle[] = [];
  let from = startMs;
  while (from < endMs) {
    const url = `${BASE_URL}?symbol=${asset}&interval=${tf}&startTime=${from}&endTime=${endMs - 1}&limit=${PAGE}`;
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`candle download failed (HTTP ${res.status}) for ${asset} ${tf}`);
    const rows = (await res.json()) as unknown[][];
    if (!Array.isArray(rows)) throw new Error("unexpected candle response");
    const got = parseKlines(rows);
    out.push(...got);
    if (got.length < PAGE) break;
    from = got[got.length - 1]!.t + BAR_MS[tf];
  }
  return out;
}
