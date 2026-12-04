// Keeps the VerdictGate hook on Sepolia in step with verdicts this site computes. Used by scripts/ens-sync.ts.
// public/gate.json lists the wallets and the rule each carries; the sync writes each rule's hash and computed result
// back to that file and calls setVerdict(wallet, ruleHash, pass) only where the hook holds something else.
import { readFileSync, writeFileSync } from "node:fs";
import { fetchCandles, sliceWindow } from "../src/data";
import { addressArg, boolArg, bytesArg, calldata, wordArg } from "../src/ens";
import { ruleHash } from "../src/hash";
import { readGate, type GateData, type GateStrategy, type GateSwap, type OnChainVerdict } from "../src/onchain";
import { runVerdict } from "../src/twins";
import { validateRule } from "../src/validate";
import { call, Sender } from "./evm";

export const GATE_FILE = "public/gate.json";
export const readGateFile = () => JSON.parse(readFileSync(GATE_FILE, "utf8")) as GateData;
const writeGateFile = (g: GateData) => writeFileSync(GATE_FILE, JSON.stringify(g, null, 2) + "\n");

/** The rule's hash and verdict with the site's own engine (same candles and twins as the Test page). An open window is not PASS. */
export async function computeStrategy(s: GateStrategy, nowMs: number): Promise<GateStrategy> {
  const v = validateRule(s.rule);
  if (!v.ok) throw new Error(`${s.name}: ${v.errors.join("; ")}`);
  const hash = await ruleHash(v.rule);
  const { start, end } = v.rule.window;
  if (Date.parse(end) > nowMs) return { ...s, hash, result: undefined };
  const k = sliceWindow(await fetchCandles(v.rule.asset, v.rule.timeframe, Date.parse(start), Date.parse(end)), v.rule.window);
  const r = runVerdict(v.rule, k, hash);
  return { ...s, hash, result: { verdict: r.verdict, percentile: Math.round(r.percentile * 1000) / 1000, trades: r.real.nTrades } };
}

export const passes = (s: GateStrategy) => s.result?.verdict === "PASS";

/** Indexes of strategies whose on-chain (hash, pass) differs from the computed one. */
export const gateUpdates = (strategies: GateStrategy[], live: OnChainVerdict[]) =>
  strategies.flatMap((s, i) => (live[i]?.hash === s.hash && live[i]?.pass === passes(s) ? [] : [i]));

export const setVerdictCall = (s: GateStrategy) => calldata("setVerdict(address,bytes32,bool)", [addressArg(s.wallet), wordArg(s.hash!), boolArg(passes(s))]);

/** PoolSwapTest.swap(key, (zeroForOne, -1e15 exact in, min price), (false, false), "") on the demo pool. Empty hookData: the hook checks tx.origin. */
export function swapCall(g: GateData): string {
  const p = g.pool;
  const exactIn = (1n << 256n) - 10n ** 15n; // int256 -1e15, two's complement
  const MIN_SQRT_PRICE_PLUS_1 = 4295128740n;
  const hex = (n: bigint | number) => wordArg(BigInt(n).toString(16));
  return calldata("swap((address,address,uint24,int24,address),(bool,int256,uint160),(bool,bool),bytes)", [
    // static tuples are encoded inline, word by word
    addressArg(p.token0), addressArg(p.token1), hex(p.fee), hex(p.tickSpacing), addressArg(g.address),
    boolArg(true), hex(exactIn), hex(MIN_SQRT_PRICE_PLUS_1),
    boolArg(false), boolArg(false),
    bytesArg(new Uint8Array()),
  ]);
}

/** Computes every strategy, writes the file (unless dry) and sends setVerdict where the hook differs. Returns the updated data. */
export async function syncGate(owner: Sender, dry: boolean, nowMs = Date.now()): Promise<GateData> {
  const file = readGateFile();
  const g = { ...file, strategies: await Promise.all(file.strategies.map((s) => computeStrategy(s, nowMs))) };
  const live = await readGate(g);
  g.strategies.forEach((s, i) => console.log(`gate ${s.wallet}: computed ${s.result?.verdict ?? "open"} for ${s.hash!.slice(0, 8)}, on chain ${live[i]!.pass ? "PASS" : "not PASS"} for ${live[i]!.hash.slice(0, 8) || "nothing"}`));
  const todo = gateUpdates(g.strategies, live);
  if (todo.length === 0) console.log("gate: up to date");
  for (const i of todo) {
    const s = g.strategies[i]!;
    const what = `setVerdict(${s.wallet}, ${s.hash!.slice(0, 8)}, ${passes(s)})`;
    if (dry) await owner.simulate(g.address, setVerdictCall(s), what);
    else g.strategies[i] = { ...s, setTx: (await owner.send(g.address, setVerdictCall(s), what)).hash };
  }
  if (!dry) writeGateFile(g);
  return g;
}

/**
 * One swap per wallet that has a key, in file order, recorded in public/gate.json. A wallet whose hook result is not
 * PASS is sent with a fixed gas limit so the refusal is mined as a failed tx. Dry run: eth_call only.
 */
export async function swapDemo(g: GateData, senders: Sender[], dry: boolean): Promise<GateSwap[]> {
  const data = swapCall(g);
  const live = await readGate(g);
  const swaps: GateSwap[] = [];
  for (const [i, s] of g.strategies.entries()) {
    const from = senders.find((x) => x.address.toLowerCase() === s.wallet.toLowerCase());
    if (!from) {
      console.log(`swap ${s.wallet}: no key, skipped`);
      continue;
    }
    const pass = live[i]!.pass;
    const label = `${pass ? "PASS" : "FAIL"} wallet swaps, ${pass ? "allowed" : "refused"}`;
    const sim = await call(g.pool.router, data, from.address).then(() => "goes through", (e: Error) => `reverts (${e.message.slice(0, 120)})`);
    console.log(`swap ${s.wallet} (${label}): eth_call ${sim}`);
    if (dry) continue;
    const r = await from.send(g.pool.router, data, label, 0n, pass ? undefined : 1_000_000n);
    if (r.ok !== pass) throw new Error(`${label}: expected ${pass ? "success" : "a revert"}, got the opposite`);
    swaps.push({ label, wallet: s.wallet, tx: r.hash, ok: r.ok });
  }
  if (!dry && swaps.length) writeGateFile({ ...g, swaps });
  return swaps;
}
