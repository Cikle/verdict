import { describe, expect, it } from "vitest";
import { agentEnsHtml, hcsHtml } from "../src/onchain";
import { agentRecords } from "./helpers";

const REGISTRY = "0x8004a818bfb912233c491871b3d84c89a494bd9e";
const ACCOUNT = "0x6c859a580bd3d7b80311f6c1cbe035606722b31b";

describe("agent ENS block", () => {
  it("links an HCS reference to its topic page, escapes anything else", () => {
    expect(hcsHtml("0.0.123#7")).toContain('href="https://hashscan.io/testnet/topic/0.0.123"');
    expect(hcsHtml("<b>x</b>")).toBe("&#60;b&#62;x&#60;/b&#62;");
  });

  it("shows decision, HCS, the agent id from the ENSIP-25 key, accounts, payment; escapes values", () => {
    const h = agentEnsHtml(
      "agent.verdict.eth",
      agentRecords(
        { "agent.decision": "<i>buy</i>", "agent.hcs": "0.0.5#9" },
        {
          registration: { chainId: 11155111, registry: REGISTRY, agentId: "11602", key: `agent-registration[0x0001000003aa36a714${REGISTRY.slice(2)}][11602]` },
          account: ACCOUNT,
          consent: { expiresAt: 4_000_000_000, signed: true },
          payment: [
            { chainId: 11155111, address: "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238" },
            { chainId: 11155111, address: "" },
          ],
        },
      ),
    );
    expect(h).toContain("&#60;i&#62;buy&#60;/i&#62;");
    expect(h).not.toContain("<i>buy");
    expect(h).toContain("https://hashscan.io/testnet/topic/0.0.5");
    expect(h).not.toContain("/message/");
    expect(h).toContain(`/nft/${REGISTRY}/11602`);
    expect(h).toContain("consent signed by this account, valid until 2096");
    expect(h).toContain("native ETH on Sepolia");
    expect(h).toContain("token <a");
  });

  it("a consent whose signature fails is flagged", () => {
    const h = agentEnsHtml("agent.verdict.eth", agentRecords({}, { account: ACCOUNT, consent: { expiresAt: 4_000_000_000, signed: false } }));
    expect(h).toContain("does not match");
  });

  it("empty records say none yet; a failed read says couldn't read", () => {
    expect(agentEnsHtml("agent.verdict.eth", agentRecords({}))).toContain("none yet");
    expect(agentEnsHtml("agent.verdict.eth", agentRecords({}, { registration: new Error("pruned") }))).toContain("Couldn't list the record keys");
    expect(agentEnsHtml("agent.verdict.eth", new Error("HTTP 429"))).toContain("Couldn't read ENS right now");
  });
});
