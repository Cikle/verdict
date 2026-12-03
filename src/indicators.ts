import type { Candle } from "./data";
import type { Block } from "./rule";

// Every series is indexed by bar and only uses bars <= that index. NaN = not enough history yet.

export function sma(c: number[], n: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < c.length; i++) {
    sum += c[i]!;
    if (i >= n) sum -= c[i - n]!;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Wilder RSI. First value at index n. */
export function rsi(c: number[], n: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  if (c.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = c[i]! - c[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  const val = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[n] = val();
  for (let i = n + 1; i < c.length; i++) {
    const d = c[i]! - c[i - 1]!;
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = val();
  }
  return out;
}

const cmp = (x: number, op: "<" | ">", y: number) => (op === "<" ? x < y : x > y); // NaN -> false

/** Truth of a (non hold_bars) block at the close of each bar. */
export function blockSignal(b: Block, k: Candle[]): boolean[] {
  const close = k.map((x) => x.c);
  const out = new Array<boolean>(k.length).fill(false);
  switch (b.type) {
    case "price_vs_sma": {
      const m = sma(close, b.n);
      for (let i = 0; i < k.length; i++) out[i] = b.side === "above" ? close[i]! > m[i]! : close[i]! < m[i]!;
      break;
    }
    case "rsi": {
      const r = rsi(close, b.n);
      for (let i = 0; i < k.length; i++) out[i] = cmp(r[i]!, b.op, b.value);
      break;
    }
    case "breakout":
      // close beyond the extreme of the n bars BEFORE this one
      for (let i = b.n; i < k.length; i++) {
        let ext = b.dir === "high" ? -Infinity : Infinity;
        for (let j = i - b.n; j < i; j++) ext = b.dir === "high" ? Math.max(ext, k[j]!.h) : Math.min(ext, k[j]!.l);
        out[i] = b.dir === "high" ? close[i]! > ext : close[i]! < ext;
      }
      break;
    case "pct_change":
      for (let i = b.n; i < k.length; i++) out[i] = cmp((close[i]! / close[i - b.n]! - 1) * 100, b.op, b.value);
      break;
    case "hold_bars":
      break; // depends on the open position, handled by the engine
  }
  return out;
}
