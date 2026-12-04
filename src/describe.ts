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
    case "ema_cross":
      return `the ${b.fast}-bar exponential average crosses ${b.dir === "up" ? "above" : "below"} the ${b.slow}-bar one on this bar`;
    case "macd":
      return `MACD(${b.fast}, ${b.slow}, ${b.signal}) is ${b.op} its signal line`;
    case "bollinger":
      return `the close is ${b.side === "below_lower" ? "below the lower" : "above the upper"} Bollinger band (${b.n} bars, ${b.k} standard deviations)`;
    case "volume_spike":
      return `volume is more than ${b.mult} times its average of the prior ${b.n} bars`;
    case "hold_bars":
      return `the trade has been held ${b.n} bars`;
  }
}

const join = (xs: string[], word: string) =>
  xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}`;

export function describe(rule: Rule): string {
  const exits = rule.exit.map(block);
  if (rule.max_hold_bars !== undefined) exits.push(`${rule.max_hold_bars} bars have passed`);
  const { stop_loss_pct: sl, take_profit_pct: tp, trailing_stop_pct: tr } = rule;
  if (sl !== undefined) exits.push(`the close is ${sl}% or more below the buy price`);
  if (tp !== undefined) exits.push(`the close is ${tp}% or more above the buy price`);
  if (tr !== undefined) exits.push(`the close is ${tr}% or more below its highest close since the buy`);
  const entries = rule.entry.map(block);
  if (rule.entry_any) entries.push(`at least one of these is true: ${join(rule.entry_any.map(block), "or")}`);
  return (
    `Long-only on ${rule.asset} ${rule.timeframe} candles from ${rule.window.start.slice(0, 10)} to ` +
    `${rule.window.end.slice(0, 10)}: buy at the next open when ${join(entries, "and")}; ` +
    `sell at the next open when ${join(exits, "or")}; fee ${rule.fee_bps} bps per side.` +
    (sl !== undefined || tp !== undefined || tr !== undefined
      ? " Stops look at closing prices only: when a close is past the level, the sale happens at the next open, which can be worse than the level."
      : "")
  );
}
