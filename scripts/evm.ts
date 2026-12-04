// Minimal Sepolia transaction sender: EIP-1559 signing with @noble/curves, plain JSON-RPC. No ethers/viem.
// Keys are read from an env file by path at runtime and never printed.
import { readFileSync } from "node:fs";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { SEPOLIA_RPC } from "../src/ens";

export const SEPOLIA_CHAIN_ID = 11155111;
export const ETHERSCAN = "https://sepolia.etherscan.io";

const strip = (h: string) => h.replace(/^0x/, "");

/** KEY=value lines; quotes stripped. Same format as scripts/register.ts. */
export function readEnv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}

/** Raw 32-byte hex key from a Hedera ECDSA key string (raw hex or DER: the key is the last 32 bytes). */
export const rawKey = (k: string) => strip(k).slice(-64);

export function addressOf(privateKey: string): string {
  const pub = secp256k1.getPublicKey(strip(privateKey), false).slice(1);
  return "0x" + bytesToHex(keccak_256(pub)).slice(24);
}

// ---- RLP ----
type Rlp = Uint8Array | Rlp[];
/** Minimal big-endian bytes; 0 is empty. */
export const intBytes = (n: bigint | number) => {
  const h = BigInt(n).toString(16);
  return BigInt(n) === 0n ? new Uint8Array() : hexToBytes(h.length % 2 ? "0" + h : h);
};
const lenPrefix = (len: number, short: number) => (len < 56 ? [short + len] : [short + 55 + intBytes(len).length, ...intBytes(len)]);
export function rlp(x: Rlp): Uint8Array {
  if (x instanceof Uint8Array) return x.length === 1 && x[0]! < 0x80 ? x : new Uint8Array([...lenPrefix(x.length, 0x80), ...x]);
  const body = x.flatMap((i) => [...rlp(i)]);
  return new Uint8Array([...lenPrefix(body.length, 0xc0), ...body]);
}

export interface Tx {
  nonce: number;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gas: bigint;
  to: string;
  value?: bigint;
  data: string;
}

/** Signed EIP-1559 (type 2) raw transaction. */
export function signTx(tx: Tx, privateKey: string, chainId = SEPOLIA_CHAIN_ID): string {
  const fields: Rlp[] = [
    intBytes(chainId),
    intBytes(tx.nonce),
    intBytes(tx.maxPriorityFeePerGas),
    intBytes(tx.maxFeePerGas),
    intBytes(tx.gas),
    hexToBytes(strip(tx.to)),
    intBytes(tx.value ?? 0n),
    hexToBytes(strip(tx.data)),
    [],
  ];
  const digest = keccak_256(new Uint8Array([2, ...rlp(fields)]));
  const sig = secp256k1.sign(digest, strip(privateKey));
  return "0x02" + bytesToHex(rlp([...fields, intBytes(sig.recovery), intBytes(sig.r), intBytes(sig.s)]));
}

let rpcId = 0;
export async function rpc<T = string>(method: string, params: unknown[], url = SEPOLIA_RPC): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const j = (await res.json()) as { result?: T; error?: { message: string; data?: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}${j.error.data ? ` ${j.error.data}` : ""}`);
  return j.result as T;
}

export const call = (to: string, data: string, from?: string) => rpc("eth_call", [{ to, data, ...(from ? { from } : {}) }, "latest"]);

/** A wallet that sends transactions; every send is simulated first (eth_estimateGas), so a reverting call is never broadcast. */
export class Sender {
  readonly address: string;
  /** `key` signs; a bare address (dry runs) can only simulate. */
  constructor(private readonly key: string | { address: string }) {
    this.address = typeof key === "string" ? addressOf(key) : key.address;
  }

  /** Simulates the call from this address and prints the gas, or the revert. Nothing is sent. */
  async simulate(to: string, data: string, label: string): Promise<boolean> {
    try {
      console.log(`would send ${label}: ${BigInt(await rpc("eth_estimateGas", [{ from: this.address, to, data }]))} gas`);
      return true;
    } catch (e) {
      console.log(`would send ${label}: simulation reverts now (${(e as Error).message.slice(0, 160)})`);
      return false;
    }
  }

  /**
   * `gas` skips the simulation and sends with that limit; a mined revert then returns ok: false instead of throwing
   * (used to put a refused gate swap on-chain on purpose).
   */
  async send(to: string, data: string, label: string, value = 0n, gas?: bigint): Promise<{ hash: string; ok: boolean; logs: { address: string; topics: string[]; data: string }[] }> {
    const key = this.key;
    if (typeof key !== "string") throw new Error(`${label}: no key, simulate only`);
    const estimate = () => rpc("eth_estimateGas", [{ from: this.address, to, data, value: "0x" + value.toString(16) }]);
    // The public RPC is load-balanced: a node may not have the previous tx yet, so one failed estimate is retried after 6 s.
    const limit = gas ?? (BigInt(await estimate().catch(() => new Promise<string>((r) => setTimeout(() => r(estimate()), 6000)))) * 12n) / 10n;
    const [nonce, base, tip] = await Promise.all([
      rpc("eth_getTransactionCount", [this.address, "pending"]),
      rpc<{ baseFeePerGas: string }>("eth_getBlockByNumber", ["latest", false]),
      rpc("eth_maxPriorityFeePerGas", []),
    ]);
    const maxPriorityFeePerGas = BigInt(tip);
    const raw = signTx(
      { nonce: Number(nonce), maxPriorityFeePerGas, maxFeePerGas: BigInt(base.baseFeePerGas) * 2n + maxPriorityFeePerGas, gas: limit, to, data, value },
      key,
    );
    const hash = await rpc("eth_sendRawTransaction", [raw]);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const rc = await rpc<{ status: string; logs: { address: string; topics: string[]; data: string }[] } | null>("eth_getTransactionReceipt", [hash]);
      if (rc) {
        const ok = rc.status === "0x1";
        if (!ok && !gas) throw new Error(`${label} reverted: ${ETHERSCAN}/tx/${hash}`);
        console.log(`${label}${ok ? "" : " (reverted on-chain)"}: ${ETHERSCAN}/tx/${hash}`);
        return { hash, ok, logs: rc.logs };
      }
    }
    throw new Error(`${label}: no receipt after 3 min, ${ETHERSCAN}/tx/${hash}`);
  }
}
