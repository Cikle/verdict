import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { explain, wholePct } from "../src/explain";
import { esc } from "../src/format";
import { ruleHash } from "../src/hash";
import { HASH_RE, loadRegistry, verifyRuleText, type RegistryEntry } from "../src/registry";
import { EXAMPLES } from "../src/examples";
import { GATE, gateHtml } from "../src/onchain";

const entries = JSON.parse(readFileSync("public/registry.json", "utf8")) as RegistryEntry[];

describe("registry file", () => {
  it("has three examples and every hash matches its rule", async () => {
    expect(entries.filter((e) => e.example)).toHaveLength(3);
    for (const e of entries) {
      expect(e.hash).toMatch(HASH_RE);
      expect(await ruleHash(e.rule)).toBe(e.hash);
    }
  });

  it("loadRegistry reads the list and rejects a non-list", async () => {
    const ok = async () => ({ ok: true, status: 200, json: async () => entries }) as Response;
    expect(await loadRegistry(ok)).toHaveLength(entries.length);
    const bad = async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response;
    await expect(loadRegistry(bad)).rejects.toThrow("not a list");
  });

  it("drops entries with a bad hash or an unknown verdict", async () => {
    const evil = { ...entries[0]!, result: { ...entries[0]!.result, verdict: "<img src=x onerror=alert(1)>" } };
    const badHash = { ...entries[0]!, hash: "<img src=x>" };
    const f = async () => ({ ok: true, status: 200, json: async () => [evil, badHash, entries[1]] }) as Response;
    expect(await loadRegistry(f)).toEqual([entries[1]]);
  });

  it("escaped text never contains a tag", () => {
    expect(esc("<img src=x onerror=alert(1)>")).not.toContain("<img");
    expect(explain("<b>" as never, 0.5, 10, 1000)).toBe("");
  });
});

describe("verify box", () => {
  const e = entries[0]!;
  it("matches the same rule however it is formatted", async () => {
    expect((await verifyRuleText(JSON.stringify(EXAMPLES.btc1d, null, 4), e.hash)).state).toBe("match");
    expect((await verifyRuleText(JSON.stringify(e.rule), e.hash)).state).toBe("match");
  });
  it("does not match a changed rule", async () => {
    const edited = { ...e.rule, fee_bps: 11 };
    expect((await verifyRuleText(JSON.stringify(edited), e.hash)).state).toBe("no-match");
  });
  it("reports bad JSON and invalid rules", async () => {
    expect((await verifyRuleText("{", e.hash)).state).toBe("invalid");
    expect((await verifyRuleText("{}", e.hash)).state).toBe("invalid");
  });
});

describe("on-chain gate section", () => {
  it("names a registered rule and links the swaps in order, none while empty", () => {
    expect(entries.some((e) => e.hash === GATE.ruleHash && e.hedera)).toBe(true);
    expect(gateHtml({ ...GATE, swaps: [] })).not.toContain("/tx/");
    const html = gateHtml(GATE);
    expect(html.match(/sepolia\.etherscan\.io\/tx\//g)).toHaveLength(3);
    expect(html.indexOf(GATE.swaps[1]!.tx)).toBeGreaterThan(html.indexOf(GATE.swaps[0]!.tx));
    expect(gateHtml(GATE)).toContain("https://sepolia.app.ens.domains/verdict.eth?tab=records");
  });
});

describe("explain", () => {
  it("says it plainly", () => {
    expect(explain("PASS", 0.973, 40, 1000)).toBe("Beat 97% of 1,000 random twins that traded just as often. 95% is the bar.");
  });
  it("never rounds a near miss up to the bar", () => {
    expect(wholePct(0.9499)).toBe("94%");
    expect(explain("INDISTINGUISHABLE FROM LUCK", 0.9499, 40, 1000)).toContain("94%");
  });
  it("too few trades names the trade count", () => {
    expect(explain("NOT ENOUGH TRADES", 0, 3, 1000)).toContain("Only 3 trades");
  });
});
