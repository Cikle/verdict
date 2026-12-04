import type { Candle } from "./data";
import type { Block, Rule } from "./rule";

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

/** Exponential average, alpha 2/(n+1), seeded with the simple average of the first n values. First value at n-1.
 *  NaNs at the start of the input (e.g. a MACD line) are skipped: the seed starts at the first finite value. */
export function ema(c: number[], n: number): number[] {
  const out = new Array<number>(c.length).fill(NaN);
  const s = c.findIndex((x) => !Number.isNaN(x));
  if (s < 0 || c.length < s + n) return out;
  let cur = 0;
  for (let i = s; i < s + n; i++) cur += c[i]!;
  cur /= n;
  out[s + n - 1] = cur;
  const a = 2 / (n + 1);
  for (let i = s + n; i < c.length; i++) {
    cur = a * c[i]! + (1 - a) * cur;
    out[i] = cur;
  }
  return out;
}

/** MACD line (fast EMA - slow EMA) and its signal line (EMA of the MACD line). */
export function macd(c: number[], fast: number, slow: number, signal: number) {
  const f = ema(c, fast);
  const s = ema(c, slow);
  const line = c.map((_, i) => f[i]! - s[i]!);
  return { line, signal: ema(line, signal) };
}

/** Bollinger bands: n-bar average +/- k population standard deviations of the close. */
export function bollinger(c: number[], n: number, k: number) {
  const mid = sma(c, n);
  const sd = c.map((_, i) => {
    if (i < n - 1) return NaN;
    let ss = 0;
    for (let j = i - n + 1; j <= i; j++) ss += (c[j]! - mid[i]!) ** 2;
    return Math.sqrt(ss / n);
  });
  return { lower: mid.map((m, i) => m - k * sd[i]!), upper: mid.map((m, i) => m + k * sd[i]!) };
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
    case "ema_cross": {
      // the cross happens on this bar: the order flipped since the bar before (a tie counts as not above)
      const f = ema(close, b.fast);
      const s = ema(close, b.slow);
      for (let i = 1; i < k.length; i++)
        out[i] = b.dir === "up" ? f[i]! > s[i]! && f[i - 1]! <= s[i - 1]! : f[i]! < s[i]! && f[i - 1]! >= s[i - 1]!;
      break;
    }
    case "macd": {
      const m = macd(close, b.fast, b.slow, b.signal);
      for (let i = 0; i < k.length; i++) out[i] = b.op === "above" ? m.line[i]! > m.signal[i]! : m.line[i]! < m.signal[i]!;
      break;
    }
    case "bollinger": {
      const band = bollinger(close, b.n, b.k);
      for (let i = 0; i < k.length; i++) out[i] = b.side === "below_lower" ? close[i]! < band.lower[i]! : close[i]! > band.upper[i]!;
      break;
    }
    case "volume_spike":
      // volume beyond mult x the average of the n bars BEFORE this one
      for (let i = b.n; i < k.length; i++) {
        let sum = 0;
        for (let j = i - b.n; j < i; j++) sum += k[j]!.v;
        out[i] = k[i]!.v > (b.mult * sum) / b.n;
      }
      break;
    case "hold_bars":
      break; // depends on the open position, handled by the engine
  }
  return out;
}

/** Truth of the entry condition at the close of each bar: every `entry` block and, if given, any `entry_any` block. */
export function entrySignal(rule: Rule, k: Candle[]): boolean[] {
  const all = rule.entry.map((b) => blockSignal(b, k));
  const any = rule.entry_any?.map((b) => blockSignal(b, k));
  return k.map((_, i) => all.every((s) => s[i]) && (!any || any.some((s) => s[i])));
}
