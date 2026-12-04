import { describe, expect, it } from "vitest";
import type { Logged } from "../src/agent";
import { agentEnsHtml, ensHtml } from "../src/onchain";
import { latestSwap } from "../src/view-verify";
import { agentRecords } from "./helpers";

const e = (seq: number, action: "buy" | "sell" | "hold", tx?: string) => ({ seq, action, tx }) as Logged;

describe("latestSwap", () => {
  it("picks the newest decision with a swap tx", () => {
    expect(latestSwap([e(3, "hold"), e(2, "buy", "0.0.1-2-3"), e(1, "buy", "0.0.1-1-1")])?.seq).toBe(2);
  });
  it("is undefined when nothing swapped", () => {
    expect(latestSwap([e(2, "hold"), e(1, "buy")])).toBeUndefined();
  });
  it("finds a swap behind more than 25 holds", () => {
    const holds = Array.from({ length: 60 }, (_, i) => e(100 - i, "hold"));
    expect(latestSwap([...holds, e(5, "sell", "0.0.1-5-5")])?.seq).toBe(5);
  });
});

describe("empty ENS heading", () => {
  it("renders no h2 in any state", () => {
    expect(ensHtml("a.eth", null, "")).not.toContain("<h2>");
    expect(ensHtml("a.eth", {}, "")).not.toContain("<h2>");
    expect(agentEnsHtml("a.eth", null, "")).not.toContain("<h2>");
    expect(agentEnsHtml("a.eth", agentRecords({ "agent.decision": "buy" }), "")).not.toContain("<h2>");
  });
  it("keeps the default headings", () => {
    expect(agentEnsHtml("a.eth", agentRecords({ "agent.decision": "buy" }))).toContain("<h2>Agent identity</h2>");
  });
});
