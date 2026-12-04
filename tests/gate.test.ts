import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO } from "../src/agent";
import { ruleHash } from "../src/hash";
import { decodeVerdictOf, fillGate, gateHtml, GATE, type GateData, type OnChainVerdict } from "../src/onchain";
import type { RegistryEntry } from "../src/registry";
import { validateRule } from "../src/validate";
import { gateUpdates, setVerdictCall, swapCall } from "../scripts/gate-write";

const g = JSON.parse(readFileSync("public/gate.json", "utf8")) as GateData;
const registry = JSON.parse(readFileSync("public/registry.json", "utf8")) as RegistryEntry[];
const [pass, fail] = g.strategies;
const word = (h: string) => h.padStart(64, "0");
const onChain = (hash: string, ok: boolean) => "0x" + hash + word(ok ? "1" : "0");

describe("gate data file", () => {
  it("is the live gate, each hash is its rule's and the sync's results are a PASS and a FAIL", async () => {
    expect(g.address).toBe(GATE.address);
    for (const s of g.strategies) {
      const v = validateRule(s.rule);
      expect(v.ok).toBe(true);
      if (v.ok) expect(await ruleHash(v.rule)).toBe(s.hash);
    }
    // the PASS wallet carries the agent's demo rule (the one PASS, tests/zz-search.test.ts)
    expect(await ruleHash(DEMO.rule)).toBe(pass!.hash);
    expect(pass!.result!.verdict).toBe("PASS");
    expect(fail!.result!.verdict).toBe("FAIL");
    // the FAIL wallet carries a registry example, with the same stored verdict
    expect(registry.find((e) => e.hash === fail!.hash)?.result?.verdict).toBe("FAIL");
  });
  it("records a refused swap for the FAIL wallet after an allowed one for the PASS wallet", () => {
    expect(g.swaps.map((s) => [s.wallet, s.ok])).toEqual([
      [pass!.wallet, true],
      [fail!.wallet, false],
    ]);
  });
});

describe("verdictOf decoding and the sync diff", () => {
  it("reads unset, PASS and FAIL", () => {
    expect(decodeVerdictOf(null)).toEqual({ hash: "", pass: false });
    expect(decodeVerdictOf(onChain(word("0"), false))).toEqual({ hash: "", pass: false });
    expect(decodeVerdictOf(onChain(pass!.hash!, true))).toEqual({ hash: pass!.hash, pass: true });
    expect(decodeVerdictOf(onChain(fail!.hash!, false))).toEqual({ hash: fail!.hash, pass: false });
  });
  it("sends only where hash or pass differ", () => {
    const same: OnChainVerdict[] = [{ hash: pass!.hash!, pass: true }, { hash: fail!.hash!, pass: false }];
    expect(gateUpdates(g.strategies, same)).toEqual([]);
    expect(gateUpdates(g.strategies, [{ hash: "ab".repeat(32), pass: true }, same[1]!])).toEqual([0]);
    expect(gateUpdates(g.strategies, [same[0]!, { hash: fail!.hash!, pass: true }])).toEqual([1]);
    expect(gateUpdates(g.strategies, [{ hash: "", pass: false }, { hash: "", pass: false }])).toEqual([0, 1]);
  });
  it("encodes setVerdict and the demo swap", () => {
    // selectors come from calldata(); the encoding itself was checked against the live pool with eth_call (gate --swap --dry-run)
    const sv = setVerdictCall(pass!);
    expect(sv).toHaveLength(2 + 8 + 3 * 64);
    expect(sv.slice(10)).toBe(word(pass!.wallet.slice(2).toLowerCase()) + pass!.hash + word("1"));
    expect(setVerdictCall(fail!).slice(-64)).toBe(word("0"));
    // 11 head words (3 static tuples inline + bytes offset) + empty bytes length word
    const sw = swapCall(g);
    expect(sw).toHaveLength(2 + 8 + 12 * 64);
    expect(sw.slice(10 + 10 * 64, 10 + 11 * 64)).toBe(word((11 * 32).toString(16)));
  });
});

describe("gate block", () => {
  it("shows each wallet's rule, the computed result and the live state", () => {
    const loading = gateHtml(g, null);
    expect(loading).toContain(pass!.name);
    expect(loading).toContain("Reading...");
    const live = gateHtml(g, [{ hash: pass!.hash!, pass: true }, { hash: fail!.hash!, pass: false }]);
    expect(live).not.toContain("Reading...");
    expect(live).not.toContain("not synced");
    // swaps plus the setVerdict tx shown next to each matching on-chain result
    expect(live.match(/sepolia\.etherscan\.io\/tx\//g)).toHaveLength(g.swaps.length + g.strategies.filter((s) => s.setTx).length);
    expect(gateHtml({ ...g, swaps: [] }, null)).not.toContain("/tx/");
    expect(gateHtml(g, [{ hash: "ab".repeat(32), pass: true }, { hash: "", pass: false }])).toContain("not synced yet");
    expect(gateHtml(g, new Error("down"))).toContain("Couldn't read");
  });
  it("links only well-formed tx hashes", () => {
    const bad = gateHtml({ ...g, swaps: [{ ...g.swaps[0]!, tx: 'x"><script>' }] }, null);
    expect(bad).toContain("invalid tx");
    expect(bad).not.toContain("<script>");
  });
  it("flags an on-chain pass that disagrees with the computed verdict", () => {
    const wrong = gateHtml(g, [{ hash: pass!.hash!, pass: false }, { hash: fail!.hash!, pass: true }]);
    expect(wrong.match(/not synced yet/g)).toHaveLength(2);
  });
  it("fills a slot from the data file, then the live read", async () => {
    const slot = { innerHTML: "" } as HTMLElement;
    await fillGate(slot, async () => g, async () => [{ hash: pass!.hash!, pass: true }, { hash: fail!.hash!, pass: false }]);
    expect(slot.innerHTML).toContain("On chain now");
    await fillGate(slot, async () => g, async () => Promise.reject(new Error("rpc down")));
    expect(slot.innerHTML).toContain("Couldn't read");
    await fillGate(slot, async () => Promise.reject(new Error("HTTP 404")));
    expect(slot.innerHTML).toContain("HTTP 404");
  });
});
