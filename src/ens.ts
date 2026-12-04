// Read ENS names live from Sepolia with plain JSON-RPC eth_call: no ethers/viem, only keccak from @noble/hashes.
// Path: ENS UniversalResolver.resolve(dnsName, text(node, key)). It walks the ENSv2 registries (root -> .eth -> verdict.eth's
// subregistry) to the name's resolver, so a subname resolves the same way as verdict.eth.
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";

export let SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
/** Scripts point at a local anvil fork with this (scripts/ens-sync.ts --rpc=<url>); the browser keeps the public RPC. */
export const setSepoliaRpc = (url: string) => (SEPOLIA_RPC = url);
/** ENS UniversalResolver on Sepolia (docs.ens.domains/learn/deployments). */
export const UNIVERSAL_RESOLVER = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe";
export const ENS_PARENT = "verdict.eth";
export const AGENT_NAME = `agent.${ENS_PARENT}`;

/** Subname of a registered rule: r-<first 8 hex of the rule hash>.verdict.eth. */
export const ruleName = (hash: string) => `r-${hash.replace(/^0x/, "").slice(0, 8)}.${ENS_PARENT}`;

/** Text records a rule name carries (written by scripts/ens-sync.ts). */
export const RULE_KEYS = ["verdict.rule", "verdict.result", "verdict.hedera", "verdict.gate", "url", "description"] as const;
/** Text records of the agent name: ENSIP-26 + the agent's own decision records. */
export const AGENT_KEYS = ["description", "agent-context", "agent-endpoint[web]", "agent-endpoint[mcp]", "agent.decision", "agent.hcs", "url"] as const;

const hex = (b: Uint8Array) => bytesToHex(b);
const keccak = (b: Uint8Array) => keccak_256(b);

export const labelhash = (label: string) => hex(keccak(utf8ToBytes(label)));

/** ERC-7930 interoperable address for an EVM chain (eip155); address "" means the chain itself (a native asset in ENSIP-31). */
export function interopAddress(chainId: number, address = ""): string {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  const a = address.replace(/^0x/, "").toLowerCase();
  const len = (n: number) => n.toString(16).padStart(2, "0");
  return "0x0001" + "0000" + len(ref.length / 2) + ref + len(a.length / 2) + a;
}

/** ENSIP-25 key that links a name to its entry in an ERC-8004 agent registry. */
export const agentRegistrationKey = (chainId: number, registry: string, agentId: string | number | bigint) =>
  `agent-registration[${interopAddress(chainId, registry)}][${agentId}]`;

/** ENSIP-1 namehash, as 64 hex chars (no 0x). Labels are taken as given (lowercase ASCII here, no UTS-46 normalisation). */
export function namehash(name: string): string {
  let node: Uint8Array = new Uint8Array(32);
  if (name) for (const label of name.split(".").reverse()) node = keccak(new Uint8Array([...node, ...keccak(utf8ToBytes(label))]));
  return hex(node);
}

/** DNS wire format (ENSIP-10): length-prefixed labels, then a zero byte. */
export function dnsEncode(name: string): Uint8Array {
  const out: number[] = [];
  for (const label of name.split(".")) {
    const b = utf8ToBytes(label);
    if (b.length === 0 || b.length > 63) throw new Error(`bad label in ${name}`);
    out.push(b.length, ...b);
  }
  return new Uint8Array([...out, 0]);
}

// ---- minimal ABI encoding: 32-byte words, dynamic values go to the tail ----
export type AbiArg = { word: string } | { tail: string };
const word = (n: number | bigint) => n.toString(16).padStart(64, "0");
const padRight = (h: string) => h + "0".repeat((64 - (h.length % 64)) % 64);
export const bytesArg = (b: Uint8Array): AbiArg => ({ tail: word(b.length) + padRight(hex(b)) });
export const stringArg = (s: string) => bytesArg(utf8ToBytes(s));
export const wordArg = (h: string): { word: string } => ({ word: h.replace(/^0x/, "").toLowerCase().padStart(64, "0") });
export const addressArg = wordArg;
export const boolArg = (v: boolean) => wordArg(v ? "1" : "0");
/** string[]: length, then the strings encoded as a tuple. */
export const stringsArg = (list: string[]): AbiArg => ({ tail: word(list.length) + abiEncode(list.map(stringArg)) });

export function abiEncode(args: AbiArg[]): string {
  let head = "";
  let tail = "";
  for (const a of args) {
    if ("word" in a) head += a.word;
    else {
      head += word(32 * args.length + tail.length / 2);
      tail += a.tail;
    }
  }
  return head + tail;
}

/** Calldata for `sig` (e.g. "text(bytes32,string)") with 0x prefix. */
export const calldata = (sig: string, args: AbiArg[]) => "0x" + hex(keccak(utf8ToBytes(sig))).slice(0, 8) + abiEncode(args);

/** Dynamic `bytes` value whose offset sits in word `i` of `data` (hex, no 0x). Returns hex without 0x. */
export function decodeBytesAt(data: string, i = 0): string {
  const off = Number(BigInt("0x" + data.slice(i * 64, i * 64 + 64))) * 2;
  const len = Number(BigInt("0x" + data.slice(off, off + 64))) * 2;
  if (off + 64 + len > data.length) throw new Error("ABI data is too short");
  return data.slice(off + 64, off + 64 + len);
}
export const decodeString = (data: string) => new TextDecoder().decode(hexToBytes(decodeBytesAt(data)));

/** Calldata for UniversalResolver.resolve(dnsName, innerCall). */
export const resolveCall = (name: string, inner: string) =>
  calldata("resolve(bytes,bytes)", [bytesArg(dnsEncode(name)), bytesArg(hexToBytes(inner.replace(/^0x/, "")))]);
export const textCall = (name: string, key: string) => calldata("text(bytes32,string)", [wordArg(namehash(name)), stringArg(key)]);

/** resolve() returns (bytes result, address resolver); the inner result here is an ABI string. */
export function decodeResolvedText(ret: string): string {
  return decodeString(decodeBytesAt(ret.replace(/^0x/, "")));
}

type RpcRes = { id: number; result?: string; error?: { code?: number; message: string } };
const isRevert = (e: { code?: number; message: string }) => e.code === 3 || /revert/i.test(e.message);

/** eth_call batch in one HTTP request. A reverted call (no resolver, unknown name) gives null; any other per-call error (rate limit, batch limit) or a missing answer throws. */
export async function ethCalls(calls: { to: string; data: string }[], rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch): Promise<(string | null)[]> {
  const body = calls.map((c, id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [c, "latest"] }));
  const res = await fetchFn(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Sepolia RPC answered HTTP ${res.status}`);
  const out = (await res.json()) as RpcRes[] | RpcRes;
  if (!Array.isArray(out)) throw new Error(out.error?.message ?? "Sepolia RPC error");
  const byId = new Map<number, string | null>();
  for (const r of out) {
    if (r.error && !isRevert(r.error)) throw new Error(r.error.message || "Sepolia RPC error");
    byId.set(r.id, r.result && r.result !== "0x" ? r.result : null);
  }
  return calls.map((_, i) => {
    if (!byId.has(i)) throw new Error("Sepolia RPC left a call unanswered");
    return byId.get(i)!;
  });
}

/** Text records of one name, resolved live; a missing record is "". */
export async function resolveTexts(name: string, keys: readonly string[], rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch): Promise<Record<string, string>> {
  const rets = await ethCalls(keys.map((k) => ({ to: UNIVERSAL_RESOLVER, data: resolveCall(name, textCall(name, k)) })), rpc, fetchFn);
  const out: Record<string, string> = {};
  keys.forEach((k, i) => {
    let v = "";
    try {
      v = rets[i] ? decodeResolvedText(rets[i]!) : "";
    } catch {
      /* malformed answer counts as missing */
    }
    out[k] = v;
  });
  return out;
}

export async function resolveText(name: string, key: string, rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch): Promise<string> {
  return (await resolveTexts(name, [key], rpc, fetchFn))[key]!;
}

// ---------------- read path: a name to its rule, the agent name to its records ----------------

export const SEPOLIA_CHAIN_ID = 11155111;

/** A lowercase ENS name of two or more labels (a-z, 0-9, hyphen), or null. */
export function parseName(input: string): string | null {
  const n = input.trim().toLowerCase().replace(/\.$/, "");
  return /^(?:[a-z0-9-]{1,63}\.)+[a-z0-9-]{1,63}$/.test(n) ? n : null;
}

/**
 * The rule hash (64 hex, no 0x) that `name`'s verdict.rule record names. A rule name r-<8hex>.verdict.eth must also
 * point at a hash starting with those 8 hex, so a name can't vouch for another rule.
 */
export function ruleHashOf(name: string, record: string): { hash: string } | { error: string } {
  if (!record) return { error: `${name} has no verdict.rule record on Sepolia` };
  const m = /^0x([0-9a-f]{64})$/.exec(record.trim().toLowerCase());
  if (!m) return { error: `${name}'s verdict.rule record is not a rule hash` };
  const short = /^r-([0-9a-f]{8})\./.exec(name)?.[1];
  if (short && !m[1]!.startsWith(short)) return { error: `${name} points at rule ${m[1]!.slice(0, 8)}, not ${short}` };
  return { hash: m[1]! };
}

/** Why the rule name of `hash` does not vouch for it; null when its verdict.rule record is exactly this hash. */
export function ruleNameMismatch(hash: string, record: string): string | null {
  const name = ruleName(hash);
  const r = ruleHashOf(name, record);
  return "error" in r ? r.error : r.hash !== hash.toLowerCase() ? `${name} names a different rule (${r.hash.slice(0, 16)}...)` : null;
}

/** Resolves `name` live and returns the rule hash its verdict.rule record names (or why it can't). */
export async function resolveRule(name: string, rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch) {
  return ruleHashOf(name, await resolveText(name, "verdict.rule", rpc, fetchFn));
}

export interface Interop {
  chainId: number;
  address: string; // "0x..." lowercase, "" for the chain itself
}

/** Decodes ERC-7930 interoperable addresses (eip155 only), back to back as in ENSIP-31. Null if malformed. */
export function decodeInterop(hex: string): Interop[] | null {
  let h = hex.replace(/^0x/, "").toLowerCase();
  const out: Interop[] = [];
  while (h) {
    if (!/^[0-9a-f]+$/.test(h) || !h.startsWith("00010000")) return null; // version 1, chain type eip155
    const rl = parseInt(h.slice(8, 10), 16) * 2;
    const al = parseInt(h.slice(10 + rl, 12 + rl), 16) * 2;
    if (!rl || (al !== 0 && al !== 40) || h.length < 12 + rl + al) return null;
    out.push({ chainId: Number(BigInt("0x" + h.slice(10, 10 + rl))), address: al ? "0x" + h.slice(12 + rl, 12 + rl + al) : "" });
    h = h.slice(12 + rl + al);
  }
  return out.length ? out : null;
}

export const chainName = (id: number) => (id === SEPOLIA_CHAIN_ID ? "Sepolia" : id === 1 ? "Ethereum" : `chain ${id}`);

/** ENSIP-25 key agent-registration[<ERC-7930 registry>][<agentId>] split into its parts, or null. */
export function parseAgentRegistrationKey(key: string): { chainId: number; registry: string; agentId: string } | null {
  const m = /^agent-registration\[(0x[0-9a-fA-F]+)\]\[(\d+)\]$/.exec(key);
  const a = m ? decodeInterop(m[1]!) : null;
  return a && a.length === 1 && a[0]!.address ? { chainId: a[0]!.chainId, registry: a[0]!.address, agentId: m![2]! } : null;
}

// ENSIP-28 consent: EIP-712, domain {name, version, chainId} without verifyingContract.
const k256 = (s: string) => hex(keccak(utf8ToBytes(s)));
const uintWord = (n: number | bigint) => wordArg(BigInt(n).toString(16)).word;
export const CONSENT_TYPEHASH = k256("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)");
export const consentDomain = (chainId = SEPOLIA_CHAIN_ID) =>
  hex(keccak(hexToBytes(k256("EIP712Domain(string name,string version,uint256 chainId)") + k256("ENS Name Owned Accounts") + k256("1") + uintWord(chainId))));
export function consentDigest(node: string, account: string, expiresAt: number, chainId = SEPOLIA_CHAIN_ID): Uint8Array {
  const struct = keccak(hexToBytes(CONSENT_TYPEHASH + wordArg(node).word + uintWord(chainId) + addressArg(account).word + uintWord(expiresAt)));
  return keccak(new Uint8Array([0x19, 0x01, ...hexToBytes(consentDomain(chainId)), ...struct]));
}

/** ENSIP-28 data keys: the account list for a chain, and one account's consent. */
export const accountsKey = (chainId = SEPOLIA_CHAIN_ID) => `accounts[${chainId}]`;
export const consentKey = (account: string, chainId = SEPOLIA_CHAIN_ID) => `accounts[${chainId}][${account.toLowerCase()}]`;

/**
 * A consent value abi.encode(uint256 expiresAt, bytes sig) for `account` on `name`: when it expires and whether the
 * 65-byte signature recovers to the account itself. Null if malformed.
 */
export function checkConsent(valueHex: string, name: string, account: string): { expiresAt: number; signed: boolean } | null {
  try {
    const expiresAt = Number(BigInt("0x" + valueHex.slice(0, 64)));
    const sig = decodeBytesAt(valueHex, 1);
    if (sig.length !== 130) return null;
    const s = secp256k1.Signature.fromCompact(sig.slice(0, 128)).addRecoveryBit(parseInt(sig.slice(128), 16) - 27);
    const pub = s.recoverPublicKey(consentDigest(namehash(name), account, expiresAt)).toRawBytes(false);
    return { expiresAt, signed: "0x" + hex(keccak(pub.slice(1))).slice(24) === account.toLowerCase() };
  } catch {
    return null;
  }
}

export const dataCall = (name: string, key: string) => calldata("data(bytes32,string)", [wordArg(namehash(name)), stringArg(key)]);
export const addrCall = (name: string, coinType = 60) => calldata("addr(bytes32,uint256)", [wordArg(namehash(name)), wordArg(coinType.toString(16))]);

/** Resolves bytes-returning records (data, addr) of one name in one batch: hex without 0x, "" when unset; plus the name's resolver. */
export async function resolveBytes(name: string, inners: string[], rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch): Promise<{ values: string[]; resolver: string }> {
  const rets = await ethCalls(inners.map((d) => ({ to: UNIVERSAL_RESOLVER, data: resolveCall(name, d) })), rpc, fetchFn);
  let resolver = "";
  const values = rets.map((r) => {
    if (!r) return "";
    const h = r.replace(/^0x/, "");
    resolver ||= "0x" + h.slice(64 + 24, 128);
    try {
      return decodeBytesAt(decodeBytesAt(h));
    } catch {
      return "";
    }
  });
  return { values, resolver };
}

/** The key of a resolver's text/data change event: its data is abi (string key, value), so the key is the first dynamic field. */
export function eventKey(data: string): string | null {
  const h = data.replace(/^0x/, "");
  if (h.slice(0, 64) !== "40".padStart(64, "0")) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(hexToBytes(decodeBytesAt(h)));
  } catch {
    return null;
  }
}

/**
 * Public Sepolia RPC that serves eth_getLogs over the whole chain (publicnode allows 50k blocks and prunes old logs).
 * Only used to list record keys; every value is still resolved through SEPOLIA_RPC.
 */
export const LOGS_RPC = "https://gateway.tenderly.co/public/sepolia";

/**
 * Record keys a resolver has set, read from its change events: ENS records can't be listed, their events can.
 * Whole history from LOGS_RPC; if that fails, the last 49k blocks from `rpc`.
 */
export async function resolverKeys(resolver: string, rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch, logsRpc = LOGS_RPC): Promise<Set<string>> {
  const logs = async (url: string, fromBlock: string, toBlock = "latest") => {
    const res = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{ address: resolver, fromBlock, toBlock }] }), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`RPC answered HTTP ${res.status}`);
    const j = (await res.json()) as { result?: { data: string }[]; error?: { message: string } };
    if (!j.result) throw new Error(j.error?.message ?? "no logs in the answer");
    return j.result;
  };
  let list: { data: string }[];
  try {
    list = await logs(logsRpc, "0x0");
  } catch {
    const res = await fetchFn(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }), signal: AbortSignal.timeout(10_000) });
    const latest = Number(((await res.json()) as RpcRes).result);
    if (!latest) throw new Error("Sepolia RPC gave no block number");
    list = await logs(rpc, "0x" + Math.max(0, latest - 49_000).toString(16));
  }
  return new Set(list.map((l) => eventKey(l.data)).filter((k): k is string => !!k));
}

export interface AgentRecords {
  texts: Record<string, string>;
  wallet: string; // addr (coin type 60), "" if unset
  payment: Interop[] | null; // ENSIP-31, in order of preference
  account: string; // ENSIP-28 account listed for Sepolia
  consent: { expiresAt: number; signed: boolean } | null;
  registration: { chainId: number; registry: string; agentId: string; key: string } | null | Error; // ENSIP-25 with its value set; Error if the keys couldn't be listed
  resolver: string;
}

/**
 * Every record of an agent name, resolved live: ENSIP-26 texts, addr, ENSIP-31 payment preference, ENSIP-28 account and
 * its consent (signature checked), and the ENSIP-25 registration, whose key (and so the agent id) comes from the
 * resolver's events and whose value is then resolved like any other record.
 */
export async function readAgentRecords(name: string, keys: readonly string[], rpc = SEPOLIA_RPC, fetchFn: typeof fetch = fetch): Promise<AgentRecords> {
  const [texts, b] = await Promise.all([
    resolveTexts(name, keys, rpc, fetchFn),
    resolveBytes(name, [addrCall(name), dataCall(name, "payment-preference"), dataCall(name, accountsKey())], rpc, fetchFn),
  ]);
  const [addr, pay, acct] = b.values as [string, string, string];
  const wallet = addr.length === 40 ? "0x" + addr : "";
  // accounts[chain] holds abi-encoded address words; Verdict lists one.
  const account = /^0{24}[0-9a-f]{40}$/.test(acct.slice(0, 64)) ? "0x" + acct.slice(24, 64) : "";
  const [consentHex, registration] = await Promise.all([
    account ? resolveBytes(name, [dataCall(name, consentKey(account))], rpc, fetchFn).then((r) => r.values[0]!) : Promise.resolve(""),
    (async () => {
      if (!b.resolver) return null;
      try {
        const found = [...(await resolverKeys(b.resolver, rpc, fetchFn))].filter((k) => parseAgentRegistrationKey(k));
        if (!found.length) return null;
        const live = await resolveTexts(name, found, rpc, fetchFn);
        const key = found.find((k) => live[k]);
        return key ? { ...parseAgentRegistrationKey(key)!, key } : null;
      } catch (e) {
        return e as Error; // the other records still show
      }
    })(),
  ]);
  return { texts, wallet, payment: pay ? decodeInterop(pay) : null, account, consent: consentHex ? checkConsent(consentHex, name, account) : null, registration, resolver: b.resolver };
}
