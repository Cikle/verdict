import { readFileSync } from "node:fs";
import { hexToBytes } from "@noble/hashes/utils";
import { describe, expect, it } from "vitest";
import { abiEncode, addressArg, agentRegistrationKey, bytesArg, stringArg } from "../src/ens";
import { encodeMessage } from "../src/hedera";
import { handleMcp, TOOLS } from "../src/mcp";
import type { RegistryEntry } from "../src/registry";

const registry = JSON.parse(readFileSync("public/registry.json", "utf8")) as RegistryEntry[];
const registered = registry.find((e) => e.hedera)!;
const example = registry.find((e) => e.example)!;
const agentTopic = (JSON.parse(readFileSync("public/agent.json", "utf8")) as { topic_id: string }).topic_id;
const b64 = (s: string) => btoa(s);
const regKey = agentRegistrationKey(11155111, "0x8004A818BFB912233c491871b3d84c89A494BD9e", 4242);
const urReturn =(value: string) => "0x" + abiEncode([bytesArg(hexToBytes(abiEncode([stringArg(value)]))), addressArg("0x" + "11".repeat(20))]);

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** Site files from public/, the Hedera mirror and the Sepolia RPC, all mocked. Every ENS text record resolves to "rec". */
const fetchFn = (async (input: string, init?: { body?: string }) => {
  if (input.startsWith("./")) return new Response(readFileSync(`public/${input.slice(2)}`, "utf8"));
  const seqMsg = input.match(/\/topics\/(0\.0\.\d+)\/messages\/(\d+)$/);
  if (seqMsg) {
    const e = registry.find((x) => x.hedera?.seq === Number(seqMsg[2]))!;
    return reply({ message: b64(encodeMessage(e.hash)), topic_id: seqMsg[1], consensus_timestamp: e.hedera!.consensus_timestamp });
  }
  if (input.includes(`/topics/${agentTopic}/messages?`)) {
    const log = { v: 1, rule: registered.hash, name: "x", verdict: "PASS", pct: 0.97, signal: "entry", action: "buy", size: 5, reason: "signal", tx: "0.0.1-1-1" };
    return reply({ messages: [{ message: b64(JSON.stringify(log)), sequence_number: 9, consensus_timestamp: "1796400000.000000001" }] });
  }
  const body = init?.body ? (JSON.parse(init.body) as { id: number; method: string } | { id: number }[]) : null;
  // The agent resolver's change events: one ENSIP-25 key, agent id 4242 (only ENS knows it).
  if (body && !Array.isArray(body) && body.method === "eth_getLogs") return reply({ jsonrpc: "2.0", id: 1, result: [{ data: "0x" + abiEncode([stringArg(regKey), stringArg("1")]) }] });
  if (Array.isArray(body)) return reply(body.map((r) => ({ jsonrpc: "2.0", id: r.id, result: urReturn("rec") })));
  return reply({}, 404);
}) as unknown as typeof fetch;

const deps = { fetchFn, origin: "https://site.test", now: Date.parse("2026-12-04T00:00:00Z") };
const rpc = (method: string, params?: unknown, id: number | string = 1) => handleMcp({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }, deps);
const call = async (name: string, args?: unknown) => {
  const r = (await rpc("tools/call", { name, ...(args !== undefined ? { arguments: args } : {}) })) as { result?: { structuredContent: Record<string, unknown>; isError?: boolean }; error?: { code: number } };
  return r;
};

describe("MCP JSON-RPC handler", () => {
  it("initialize echoes a known protocol version, falls back otherwise", async () => {
    const r = (await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } })) as { result: { protocolVersion: string; capabilities: object; serverInfo: { name: string } } };
    expect(r.result.protocolVersion).toBe("2025-03-26");
    expect(r.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(r.result.serverInfo.name).toBe("verdict");
    const f = (await rpc("initialize", { protocolVersion: "1999-01-01" })) as { result: { protocolVersion: string } };
    expect(f.result.protocolVersion).toBe("2025-11-25");
  });

  it("tools/list names the three read-only tools", async () => {
    const r = (await rpc("tools/list")) as { result: { tools: typeof TOOLS } };
    expect(r.result.tools.map((t) => t.name)).toEqual(["get_verdict", "list_rules", "get_agent"]);
    for (const t of r.result.tools) expect(t.annotations.readOnlyHint).toBe(true);
  });

  it("list_rules: every registry entry, ENS names only for registered rules", async () => {
    const s = (await call("list_rules")).result!.structuredContent as { count: number; rules: { hash: string; ens_name: string | null; status: string; page: string }[] };
    expect(s.count).toBe(registry.length);
    const reg = s.rules.find((x) => x.hash === registered.hash)!;
    expect(reg.ens_name).toBe(`r-${registered.hash.slice(0, 8)}.verdict.eth`);
    expect(reg.page).toBe(`https://site.test/#/v/${registered.hash}`);
    expect(s.rules.find((x) => x.hash === example.hash)!.status).toMatch(/^example: /);
  });

  it("get_verdict by name: rule text, Hedera checked on the mirror, result from ENS", async () => {
    const r = await call("get_verdict", { name: `R-${registered.hash.slice(0, 8)}.verdict.eth` });
    const s = r.result!.structuredContent as { hash: string; rule_text: string; hedera: { mirror_check: string; seq: number }; forward: { result: string } };
    expect(r.result!.isError).toBeUndefined();
    expect(s.hash).toBe(registered.hash);
    expect(s.rule_text.length).toBeGreaterThan(10);
    expect(s.hedera.mirror_check).toBe("match");
    expect(s.hedera.seq).toBe(registered.hedera!.seq);
    expect(s.forward.result).toBe("rec");
  });

  it("get_verdict by hash (0x ok); an example carries its stored result", async () => {
    const s = (await call("get_verdict", { hash: "0x" + example.hash.toUpperCase() })).result!.structuredContent as { example: boolean; forward: { verdict: string } };
    expect(s.example).toBe(true);
    expect(s.forward.verdict).toBe(example.result!.verdict);
  });

  it("get_verdict by name: the agent's demo rule has an ENS name too", async () => {
    const s = (await call("get_verdict", { name: "r-09e24be4.verdict.eth" })).result!.structuredContent as { demo: boolean; hash: string; ens_records: Record<string, string> };
    expect(s.demo).toBe(true);
    expect(s.hash.slice(0, 8)).toBe("09e24be4");
    expect(s.ens_records["verdict.rule"]).toBe("rec");
  });

  it("get_verdict: an unknown rule is a tool error, not a protocol error", async () => {
    const r = await call("get_verdict", { hash: "0".repeat(64) });
    expect(r.result!.isError).toBe(true);
  });

  it("get_agent: ERC-8004 id from the ENSIP-25 record, topic, latest decision, ENS records", async () => {
    const s = (await call("get_agent")).result!.structuredContent as { erc8004: { agent_id: string; registry: string }; decision_topic: string; latest_decision: { text: string; seq: number }; ens_records: Record<string, string> };
    expect(s.erc8004.agent_id).toBe("4242");
    expect(s.erc8004.registry).toBe("eip155:11155111:0x8004a818bfb912233c491871b3d84c89a494bd9e");
    expect(s.decision_topic).toBe(agentTopic);
    expect(s.latest_decision.seq).toBe(9);
    expect(s.latest_decision.text).toContain("buy r-");
    expect(s.ens_records["agent-endpoint[mcp]"]).toBe("rec");
  });

  it("bad tool input is -32602", async () => {
    for (const args of [{}, { hash: "abc" }, { name: "agent.verdict.eth" }, { hash: "a".repeat(64), name: "r-aaaaaaaa.verdict.eth" }, { hash: 5 }, { name: "r-" + "a".repeat(200) }, []])
      expect((await call("get_verdict", args)).error?.code).toBe(-32602);
    expect((await call("list_rules", { x: 1 })).error?.code).toBe(-32602);
    expect((await call("nope")).error?.code).toBe(-32602);
  });

  it("protocol errors: unknown method, bad envelope, batch; notifications get no answer", async () => {
    expect(((await rpc("resources/list")) as { error: { code: number } }).error.code).toBe(-32601);
    expect(((await handleMcp({ id: 1, method: "ping" }, deps)) as { error: { code: number } }).error.code).toBe(-32600);
    expect(((await handleMcp([{ jsonrpc: "2.0", id: 1, method: "ping" }], deps)) as { error: { code: number } }).error.code).toBe(-32600);
    expect(((await handleMcp({ jsonrpc: "2.0", id: {}, method: "ping" }, deps)) as { error: { code: number } }).error.code).toBe(-32600);
    expect(((await rpc("tools/list", [1])) as { error: { code: number } }).error.code).toBe(-32602);
    expect(await handleMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, deps)).toBeNull();
    expect(await handleMcp({ jsonrpc: "2.0", id: 4, result: {} }, deps)).toBeNull();
    expect(await rpc("ping", undefined, "a")).toEqual({ jsonrpc: "2.0", id: "a", result: {} });
  });
});
