import { HASH_RE } from "./hash";
import type { Rule } from "./rule";

export const MIRROR = "https://testnet.mirrornode.hedera.com";
export const TOPIC_RE = /^0\.0\.\d+$/;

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
