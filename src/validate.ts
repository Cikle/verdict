import { DEFAULT_FEE_BPS, TIMEFRAMES, type Block, type Rule } from "./rule";

export type ValidationResult = { ok: true; rule: Rule } | { ok: false; errors: string[] };

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const BLOCK_KEYS: Record<string, string[]> = {
  price_vs_sma: ["type", "n", "side"],
  rsi: ["type", "n", "op", "value"],
  breakout: ["type", "n", "dir"],
  pct_change: ["type", "n", "op", "value"],
  hold_bars: ["type", "n"],
};

function checkBlock(b: unknown, where: string, isExit: boolean, errs: string[]): Block | null {
  if (!isObj(b)) {
    errs.push(`${where} must be an object`);
    return null;
  }
  const t = b.type;
  if (typeof t !== "string" || !(t in BLOCK_KEYS)) {
    errs.push(`${where}.type must be one of ${Object.keys(BLOCK_KEYS).join(", ")}`);
    return null;
  }
  const before = errs.length;
  for (const k of Object.keys(b)) {
    if (!BLOCK_KEYS[t]!.includes(k)) errs.push(`${t}.${k} is not a known field`);
  }
  if (!isInt(b.n) || b.n < 1 || b.n > 1000) errs.push(`${t}.n must be a whole number 1-1000`);
  if (t === "hold_bars" && !isExit) errs.push("hold_bars can only be used in exit");
  if (t === "price_vs_sma" && b.side !== "above" && b.side !== "below")
    errs.push(`${t}.side must be "above" or "below"`);
  if (t === "breakout" && b.dir !== "high" && b.dir !== "low") errs.push(`${t}.dir must be "high" or "low"`);
  if (t === "rsi" || t === "pct_change") {
    if (b.op !== "<" && b.op !== ">") errs.push(`${t}.op must be "<" or ">"`);
    if (!isNum(b.value)) errs.push(`${t}.value must be a number`);
    else if (t === "rsi" && (b.value < 0 || b.value > 100)) errs.push("rsi.value must be 0-100");
  }
  return errs.length === before ? (b as unknown as Block) : null;
}

function checkList(x: unknown, name: "entry" | "exit", errs: string[]): Block[] {
  if (!Array.isArray(x)) {
    errs.push(`${name} must be a list of blocks`);
    return [];
  }
  return x.flatMap((b, i) => {
    const r = checkBlock(b, `${name}[${i}]`, name === "exit", errs);
    return r ? [r] : [];
  });
}

export function validateRule(input: unknown): ValidationResult {
  const errs: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ["rule must be a JSON object"] };
  const r = input;
  for (const k of Object.keys(r)) {
    if (!["v", "asset", "timeframe", "window", "fee_bps", "entry", "exit", "max_hold_bars"].includes(k))
      errs.push(`${k} is not a known field`);
  }
  if (r.v !== 1) errs.push("v must be 1");
  if (typeof r.asset !== "string" || !/^[A-Z0-9]{3,20}$/.test(r.asset))
    errs.push('asset must be an upper-case symbol like "BTCUSDT"');
  if (!TIMEFRAMES.includes(r.timeframe as never)) errs.push('timeframe must be "1h", "4h" or "1d"');

  const w = r.window;
  if (!isObj(w)) errs.push("window must be {start, end}");
  else {
    const s = Date.parse(String(w.start));
    const e = Date.parse(String(w.end));
    if (Number.isNaN(s)) errs.push("window.start must be an ISO date");
    if (Number.isNaN(e)) errs.push("window.end must be an ISO date");
    if (!Number.isNaN(s) && !Number.isNaN(e) && s >= e) errs.push("window.start must be before window.end");
  }

  const fee = r.fee_bps === undefined ? DEFAULT_FEE_BPS : r.fee_bps;
  if (!isNum(fee) || fee < 0 || fee > 1000) errs.push("fee_bps must be a number 0-1000");

  if (r.max_hold_bars !== undefined && (!isInt(r.max_hold_bars) || r.max_hold_bars < 1))
    errs.push("max_hold_bars must be a whole number >= 1");

  const entry = checkList(r.entry, "entry", errs);
  const exit = checkList(r.exit, "exit", errs);
  if (Array.isArray(r.entry) && r.entry.length === 0) errs.push("entry needs at least one block");
  if (Array.isArray(r.exit) && r.exit.length === 0 && r.max_hold_bars === undefined)
    errs.push("exit needs at least one block or max_hold_bars");

  if (errs.length) return { ok: false, errors: errs };
  const rule: Rule = {
    v: 1,
    asset: r.asset as string,
    timeframe: r.timeframe as Rule["timeframe"],
    window: { start: (w as Obj).start as string, end: (w as Obj).end as string },
    fee_bps: fee as number,
    entry,
    exit,
    ...(r.max_hold_bars !== undefined ? { max_hold_bars: r.max_hold_bars as number } : {}),
  };
  return { ok: true, rule };
}
