import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAMOUS } from "../src/famous";
import { famousEntries } from "../src/famous-run";
import { ruleHash } from "../src/hash";
import type { RegistryEntry } from "../src/registry";

const saved = JSON.parse(readFileSync("public/famous.json", "utf8")) as RegistryEntry[];

describe("famous rules", () => {
  it("every saved hash matches its rule", async () => {
    expect(saved.map((e) => e.name)).toEqual(FAMOUS.map((f) => f.name));
    for (const e of saved) expect(await ruleHash(e.rule)).toBe(e.hash);
  });

  it("re-running the engine on the saved candles gives the saved verdicts", async () => {
    const again = await famousEntries((f) => JSON.parse(readFileSync(`fixtures/${f}.json`, "utf8")));
    expect(again).toEqual(saved);
  }, 120_000);
});
