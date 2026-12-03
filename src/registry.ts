import { consensusToIso, isHederaInfo, type HederaInfo } from "./hedera";
import { HASH_RE, ruleHash } from "./hash";
import type { Rule } from "./rule";
import type { VerdictLabel } from "./twins";
import { validateRule } from "./validate";

export interface RegistryResult {
  verdict: VerdictLabel;
  percentile: number;
  total_return: number;
  buy_hold: number;
  max_drawdown: number; // positive fraction
  trades: number;
  twins: number;
}

export interface RegistryEntry {
  name: string;
  hash: string; // full SHA-256 of the canonical rule JSON
  registered_at: string | null; // ISO time of the registration; null for examples
  example?: boolean;
  hedera?: HederaInfo; // pre-registration on Hedera testnet; absent for examples
  rule: Rule;
  result?: RegistryResult; // examples only; a registered rule gets its result from the forward test
}

export { HASH_RE };
const VERDICTS: string[] = ["PASS", "FAIL", "INDISTINGUISHABLE FROM LUCK", "NOT ENOUGH TRADES"];

export async function loadRegistry(fetchFn: typeof fetch = fetch): Promise<RegistryEntry[]> {
  const res = await fetchFn("./registry.json");
  if (!res.ok) throw new Error(`Could not load the registry (HTTP ${res.status}).`);
  const list = (await res.json()) as unknown;
  if (!Array.isArray(list)) throw new Error("The registry file is not a list.");
  return (list as RegistryEntry[]).filter(
    (e) =>
      e &&
      typeof e.name === "string" &&
      typeof e.hash === "string" &&
      HASH_RE.test(e.hash) &&
      validateRule(e.rule).ok &&
      (e.hedera === undefined ? VERDICTS.includes(e.result?.verdict as string) : isHederaInfo(e.hedera) && e.registered_at === consensusToIso(e.hedera.consensus_timestamp)),
  );
}

let once: Promise<RegistryEntry[]> | null = null;
/** One shared load per page visit (started at app start); a failed load is retried next time. */
export const registryOnce = () =>
  (once ??= loadRegistry().catch((e) => {
    once = null;
    throw e;
  }));

export type VerifyResult =
  | { state: "match"; hash: string }
  | { state: "no-match"; hash: string }
  | { state: "invalid"; errors: string[] };

/** Re-hash pasted rule JSON the same way the test page does (validated, defaults filled, keys sorted). */
export async function verifyRuleText(text: string, expected: string): Promise<VerifyResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { state: "invalid", errors: [`Not valid JSON: ${(e as Error).message}`] };
  }
  const v = validateRule(parsed);
  if (!v.ok) return { state: "invalid", errors: v.errors };
  const hash = await ruleHash(v.rule);
  return { state: hash === expected ? "match" : "no-match", hash };
}
