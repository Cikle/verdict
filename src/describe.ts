import type { Block, Rule } from "./rule";

function block(b: Block): string {
  switch (b.type) {
    case "price_vs_sma":
      return `the close is ${b.side} its ${b.n}-bar average`;
    case "rsi":
      return `RSI(${b.n}) is ${b.op === "<" ? "below" : "above"} ${b.value}`;
    case "breakout":
      return `the close is ${b.dir === "high" ? "above the prior" : "below the prior"} ${b.n}-bar ${b.dir}`;
    case "pct_change":
      return `the close is ${b.op === "<" ? "less" : "more"} than ${b.value}% versus ${b.n} bars ago`;
    case "hold_bars":
      return `the trade has been held ${b.n} bars`;
  }
}

const join = (xs: string[], word: string) =>
  xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}`;

export function describe(rule: Rule): string {
  const exits = rule.exit.map(block);
  if (rule.max_hold_bars !== undefined) exits.push(`${rule.max_hold_bars} bars have passed`);
  return (
    `Long-only on ${rule.asset} ${rule.timeframe} candles from ${rule.window.start.slice(0, 10)} to ` +
    `${rule.window.end.slice(0, 10)}: buy at the next open when ${join(rule.entry.map(block), "and")}; ` +
    `sell at the next open when ${join(exits, "or")}; fee ${rule.fee_bps} bps per side.`
  );
}
