// The critic: a second agent that reviews every decision before any money moves and posts concur or veto to its own HCS topic.
// It re-reads the state on its own (decision log from the mirror node, balances, a fresh verdict and signal) and checks the
// proposed trade against it with fixed rules. A veto turns the trade into a hold. No model call: rules only, so it is cheap and exact.
import { MAX_DAY_HBAR, MAX_TRADE_HBAR, RESERVE_HBAR, type Decision, type Signal } from "./agent";
import { HASH_RE } from "./hash";

/** What the critic read on its own, independent of the facts the main agent was given. */
export interface CriticState {
  verdict: string;
  signal: Signal;
  position: number; // token units this rule holds, from the HCS decision log
  tokens: number; // token units in the account
  spent: number; // HBAR spent on buys today, from the HCS decision log
  hbar: number; // account balance
}

export type CriticCall = "concur" | "veto";
export interface Review {
  call: CriticCall;
  why: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Concur or veto one decision. Holds move no money, so they always get a concur and need no state. */
export function review(d: Decision, s?: CriticState): Review {
  const veto = (why: string): Review => ({ call: "veto", why });
  if (d.action === "hold") return { call: "concur", why: "hold: no money moves" };
  if (!s) return veto(`${d.action}: no state read`);
  if (d.action === "sell") {
    const held = Math.min(s.position, s.tokens);
    if (!(held > 0)) return veto("sell: the decision log shows no position for this rule");
    if (d.size > held) return veto(`sell: size ${d.size} is above the ${held} units held`);
    return { call: "concur", why: `sell ${d.size} units: position on the log matches the account` };
  }
  // A buy with `ref` runs a large order the owner approved: it may exceed the trade limit and needs no fresh entry signal.
  if (s.verdict !== "PASS") return veto(`buy: verdict recomputed as ${s.verdict}, not PASS`);
  if (!d.ref && s.signal !== "entry") return veto(`buy: fresh signal is ${s.signal}, not entry`);
  if (s.position > 0) return veto("buy: the decision log shows this rule already holds a position");
  if (!d.ref && d.size > MAX_TRADE_HBAR) return veto(`buy: ${d.size} HBAR is above the ${MAX_TRADE_HBAR} HBAR trade limit`);
  if (r2(s.spent + d.size) > MAX_DAY_HBAR) return veto(`buy: ${r2(s.spent)} HBAR already spent today, ${d.size} more breaks the ${MAX_DAY_HBAR} HBAR day limit`);
  if (r2(s.hbar - d.size) < RESERVE_HBAR) return veto(`buy: would leave ${r2(s.hbar - d.size)} HBAR, below the ${RESERVE_HBAR} HBAR reserve`);
  return { call: "concur", why: `buy ${d.size} HBAR: PASS, ${d.ref ? `owner-approved order ${d.ref}` : "entry signal"}, ${r2(s.spent)} of ${MAX_DAY_HBAR} HBAR spent today` };
}

/** One HCS message per review, on the critic's topic. `of` is the decision it reviewed, e.g. "buy 5". */
export interface CriticEntry {
  v: 1;
  rule: string;
  of: string;
  call: CriticCall;
  why: string;
}

export const criticEntry = (rule: string, d: Decision, r: Review): CriticEntry => ({ v: 1, rule, of: `${d.action} ${d.size}`, call: r.call, why: r.why.slice(0, 200) });

export function decodeCritic(text: string): CriticEntry | null {
  try {
    const m = JSON.parse(text) as CriticEntry;
    return m?.v === 1 && HASH_RE.test(m.rule) && typeof m.of === "string" && (m.call === "concur" || m.call === "veto") && typeof m.why === "string" ? m : null;
  } catch {
    return null;
  }
}

/** The decision after the critic: a veto turns a trade into a hold and says why. */
export function applyReview(d: Decision, r: Review): Decision {
  if (r.call === "concur" || d.action === "hold") return d;
  const g = `critic veto: ${r.why}`;
  return { ...d, action: "hold", size: 0, guard: d.guard ? `${d.guard}; ${g}` : g };
}
