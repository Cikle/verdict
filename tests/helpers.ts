import { readFileSync } from "node:fs";
import { fromFixture } from "../src/data";
import type { AgentRecords } from "../src/ens";

/** Agent ENS records with only `texts` set, plus overrides. */
export const agentRecords = (texts: Record<string, string>, more: Partial<AgentRecords> = {}): AgentRecords => ({
  texts,
  wallet: "",
  payment: null,
  account: "",
  consent: null,
  registration: null,
  resolver: "",
  ...more,
});

export const loadFixture = (name: string) =>
  fromFixture(JSON.parse(readFileSync(`fixtures/${name}.json`, "utf8")));

export const good = {
  v: 1,
  asset: "BTCUSDT",
  timeframe: "1d",
  window: { start: "2022-01-01T00:00:00Z", end: "2024-12-31T00:00:00Z" },
  entry: [
    { type: "price_vs_sma", n: 50, side: "above" },
    { type: "rsi", n: 14, op: "<", value: 40 },
  ],
  exit: [{ type: "breakout", n: 10, dir: "low" }],
  max_hold_bars: 30,
};
