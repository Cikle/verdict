// One-off: download the small candle files used by tests. Run: node scripts/fetch-fixtures.mjs
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fetchCandles } from "../src/data.ts";

const SETS = [
  ["btcusdt-1d-2022-2024", "BTCUSDT", "1d", "2022-01-01", "2025-01-01"],
  ["ethusdt-4h-2024h1", "ETHUSDT", "4h", "2024-01-01", "2024-07-01"],
  ["btcusdt-1h-2024h2", "BTCUSDT", "1h", "2024-07-01", "2025-01-01"],
  // Famous rules page (src/famous.ts)
  ["btcusdt-1d-2020-2025", "BTCUSDT", "1d", "2020-01-01", "2025-07-01"],
  ["ethusdt-1d-2020-2025", "ETHUSDT", "1d", "2020-01-01", "2025-07-01"],
  ["ethusdt-4h-2020-2025", "ETHUSDT", "4h", "2020-01-01", "2025-07-01"],
  ["solusdt-4h-2020-2025", "SOLUSDT", "4h", "2020-01-01", "2025-07-01"],
];

mkdirSync("fixtures", { recursive: true });
for (const [name, asset, tf, start, end] of SETS) {
  if (existsSync(`fixtures/${name}.json`)) continue; // saved files are never re-downloaded
  const c = await fetchCandles(asset, tf, Date.parse(start), Date.parse(end));
  const rows = c.map((x) => [x.t, x.o, x.h, x.l, x.c, x.v]);
  writeFileSync(`fixtures/${name}.json`, JSON.stringify(rows));
  console.log(name, rows.length);
}
