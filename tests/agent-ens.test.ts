import { describe, expect, it } from "vitest";
import { agentEnsHtml, hcsHtml } from "../src/onchain";

describe("agent ENS block", () => {
  it("links an HCS reference to the topic message, escapes anything else", () => {
    expect(hcsHtml("0.0.123#7")).toContain('href="https://hashscan.io/testnet/topic/0.0.123/message/7"');
    expect(hcsHtml("<b>x</b>")).toBe("&#60;b&#62;x&#60;/b&#62;");
  });

  it("shows decision, HCS, agent id; escapes values", () => {
    const h = agentEnsHtml("agent.verdict.eth", { "agent.decision": "<i>buy</i>", "agent.hcs": "0.0.5#9" }, "11602");
    expect(h).toContain("&#60;i&#62;buy&#60;/i&#62;");
    expect(h).not.toContain("<i>buy");
    expect(h).toContain("/message/9");
    expect(h).toContain("11602");
    expect(h).toContain("enslookup-search?search=agent.verdict.eth");
  });

  it("empty records say none yet; a failed read says couldn't read", () => {
    expect(agentEnsHtml("agent.verdict.eth", {}, "")).toContain("none yet");
    expect(agentEnsHtml("agent.verdict.eth", new Error("HTTP 429"), "1")).toContain("Couldn't read ENS right now");
  });
});
