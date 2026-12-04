import { describe, expect, it } from "vitest";
import type { Logged } from "../src/agent";
import { latestSwap } from "../src/view-verify";

const e = (seq: number, action: "buy" | "sell" | "hold", tx?: string) => ({ seq, action, tx }) as Logged;

describe("latestSwap", () => {
  it("picks the newest decision with a swap tx", () => {
    expect(latestSwap([e(3, "hold"), e(2, "buy", "0.0.1-2-3"), e(1, "buy", "0.0.1-1-1")])?.seq).toBe(2);
  });
  it("is undefined when nothing swapped", () => {
    expect(latestSwap([e(2, "hold"), e(1, "buy")])).toBeUndefined();
  });
});
