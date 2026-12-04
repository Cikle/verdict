import { HASH_RE } from "./hash";
import type { Rule } from "./rule";

export const MIRROR = "https://testnet.mirrornode.hedera.com";
export const TOPIC_RE = /^0\.0\.\d+$/;

// SaucerSwap V1 on Hedera testnet (https://docs.saucerswap.finance/developerx/contract-deployments, testnet section).
export const SAUCER = { router: "0.0.19264", whbar: "0.0.15058", sauce: "0.0.1183558" };
/** 0.0.n as a long-zero EVM address. */
export const longZero = (id: string) => "0x" + BigInt(id.split(".")[2]!).toString(16).padStart(40, "0");
const word = (x: bigint | string) => (typeof x === "bigint" ? x.toString(16) : x.replace(/^0x/, "")).padStart(64, "0");

/** Router getAmountsOut through the mirror node's read-only contract call: the last amount of the path. */
export async function routerQuote(amountIn: bigint, path: string[], fetchFn: typeof fetch = fetch): Promise<bigint> {
  const data = "0xd06ca61f" + word(amountIn) + word(64n) + word(BigInt(path.length)) + path.map(word).join(""); // getAmountsOut(uint256,address[])
  const res = await fetchFn(`${MIRROR}/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ data, to: longZero(SAUCER.router), block: "latest" }),
  });
  if (!res.ok) throw new Error(`no quote from the router (HTTP ${res.status})`);
  const h = (((await res.json()) as { result?: string }).result ?? "").replace(/^0x/, "");
  const out = h.length < 64 ? 0n : BigInt("0x" + h.slice(-64));
  if (out <= 0n) throw new Error("the router quoted 0: no liquidity");
  return out;
}

/** Live Hedera data for the agent, one line: the network's HBAR/USD exchange rate and SaucerSwap's price for 1 HBAR. */
export async function marketText(fetchFn: typeof fetch = fetch): Promise<string> {
  const [rate, sauce] = await Promise.all([
    fetchFn(`${MIRROR}/api/v1/network/exchangerate`).then(async (r) => {
      if (!r.ok) throw new Error(`exchange rate HTTP ${r.status}`);
      const c = ((await r.json()) as { current_rate: { cent_equivalent: number; hbar_equivalent: number } }).current_rate;
      return c.cent_equivalent / c.hbar_equivalent / 100;
    }),
    routerQuote(100_000_000n, [longZero(SAUCER.whbar), longZero(SAUCER.sauce)], fetchFn), // 1 HBAR in tinybars -> SAUCE units (6 decimals)
  ]);
  return `HBAR/USD ${rate.toFixed(4)} (Hedera network exchange rate); 1 HBAR buys ${(Number(sauce) / 1e6).toFixed(2)} SAUCE on SaucerSwap testnet (router quote)`;
}

export interface HederaInfo {
  topic_id: string;
  seq: number;
  consensus_timestamp: string; // mirror node format "seconds.nanos"
}

export type ChainState = "match" | "mismatch" | "not_found" | "error";

/** The on-chain message: the hash only, no rule text. */
export const encodeMessage = (hash: string) => JSON.stringify({ v: 1, hash });

export function decodeMessage(text: string): string | null {
  try {
    const m = JSON.parse(text) as { v?: unknown; hash?: unknown };
    return m && m.v === 1 && typeof m.hash === "string" && HASH_RE.test(m.hash) ? m.hash : null;
  } catch {
    return null;
  }
}

/** Mirror node "1700000000.123456789" -> ISO UTC (millisecond precision). */
export function consensusToIso(ts: string): string {
  const [s = "0", ns = "0"] = ts.split(".");
  return new Date(Number(s) * 1000 + Number(ns.padEnd(3, "0").slice(0, 3))).toISOString();
}

export function isHederaInfo(h: unknown): h is HederaInfo {
  const x = h as HederaInfo | null;
  return (
    !!x &&
    typeof x.topic_id === "string" &&
    TOPIC_RE.test(x.topic_id) &&
    Number.isInteger(x.seq) &&
    x.seq > 0 &&
    typeof x.consensus_timestamp === "string" &&
    /^\d+\.\d+$/.test(x.consensus_timestamp)
  );
}

// HashScan has no page per topic message; the message's transaction page (by consensus timestamp) shows it.
export const hashscanMsg = (ts: string) => `https://hashscan.io/testnet/transaction/${ts}`;
export const hashscanUrl = (h: HederaInfo) => hashscanMsg(h.consensus_timestamp);

/** A registered rule is a forward test: its window must start after the registration time. */
export function forwardCheck(rule: Rule, nowMs: number): string | null {
  return Date.parse(rule.window.start) > nowMs ? null : "window.start must be after the registration time (forward test)";
}

/** Checks before a rule goes on chain (nowMs) and again before it is appended (consensus time). */
export function registerCheck(rule: Rule, hash: string, list: { hash: string }[], atMs: number): string | null {
  if (list.some((e) => e.hash === hash)) return "This rule hash is already in public/registry.json";
  return forwardCheck(rule, atMs);
}

/** Ask the public mirror node for the message and compare it with the entry's hash and the known topic. */
export async function checkOnChain(
  entry: { hash: string; hedera: HederaInfo },
  topicId: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ state: ChainState; consensus_timestamp?: string }> {
  try {
    const res = await fetchFn(`${MIRROR}/api/v1/topics/${entry.hedera.topic_id}/messages/${entry.hedera.seq}`);
    if (res.status === 404) return { state: "not_found" };
    if (!res.ok) return { state: "error" };
    const m = (await res.json()) as { message?: string; topic_id?: string; consensus_timestamp?: string };
    if (typeof m.message !== "string") return { state: "error" };
    const hash = decodeMessage(atob(m.message));
    const ts = entry.hedera.consensus_timestamp;
    const ok = hash === entry.hash && m.topic_id === topicId && entry.hedera.topic_id === topicId && /^\d+\.\d+$/.test(ts) && m.consensus_timestamp === ts;
    return { state: ok ? "match" : "mismatch", consensus_timestamp: m.consensus_timestamp };
  } catch {
    return { state: "error" };
  }
}
