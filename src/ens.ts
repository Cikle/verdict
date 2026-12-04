// Read ENS names live from Sepolia with plain JSON-RPC eth_call: no ethers/viem, only keccak from @noble/hashes.
// Path: ENS UniversalResolver.resolve(dnsName, text(node, key)). It walks the ENSv2 registries (root -> .eth -> verdict.eth's
// subregistry) to the name's resolver, so a subname resolves the same way as verdict.eth.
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
export const AGENT_KEYS = ["description", "agent-context", "agent-endpoint[web]", "agent.decision", "agent.hcs", "url"] as const;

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
