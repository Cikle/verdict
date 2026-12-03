import { describe, expect, it } from "vitest";
import { BAR_MS } from "../src/data";
import type { Timeframe } from "../src/rule";
import { loadFixture } from "./helpers";

const SETS: [string, Timeframe, number][] = [
  ["btcusdt-1d-2022-2024", "1d", 1096],
  ["ethusdt-4h-2024h1", "4h", 1092],
  ["btcusdt-1h-2024h2", "1h", 4416],
];

describe("fixtures", () => {
  for (const [name, tf, n] of SETS) {
    it(`${name} is complete, gap-free and sane`, () => {
      const c = loadFixture(name);
      expect(c).toHaveLength(n);
      for (let i = 1; i < c.length; i++) expect(c[i]!.t - c[i - 1]!.t).toBe(BAR_MS[tf]);
      for (const x of c) {
        expect(x.l).toBeLessThanOrEqual(Math.min(x.o, x.c));
        expect(x.h).toBeGreaterThanOrEqual(Math.max(x.o, x.c));
      }
    });
  }
});
