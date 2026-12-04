// MCP (Model Context Protocol) over Streamable HTTP, stateless: one JSON-RPC 2.0 request in, one JSON answer out.
// Read-only tools over the same public data the site uses: public/*.json, ENS on Sepolia, the Hedera mirror node.
// No keys, no model calls. Served by functions/api/mcp.ts; `fetchFn` resolves "./<file>.json" to the site's static files.
import { decisionText, demoEntry, fetchLog } from "./agent";
import { describe } from "./describe";
import { AGENT_KEYS, AGENT_NAME, ENS_PARENT, readAgentRecords, RULE_KEYS, resolveTexts, ruleName } from "./ens";
import { checkOnChain, hashscanUrl, TOPIC_RE } from "./hedera";
import { erc8004Url } from "./onchain";
import { HASH_RE, loadRegistry, type RegistryEntry } from "./registry";

export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const MAX_BODY_BYTES = 16_384;
const NAME_RE = /^r-[0-9a-f]{8}\.verdict\.eth$/;

export interface McpDeps {
  fetchFn: typeof fetch;
  origin: string; // links in answers point here, e.g. https://verdict-84k.pages.dev
  now?: number;
}

type Id = string | number | null;
export type RpcResponse = { jsonrpc: "2.0"; id: Id; result: unknown } | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string } };

const ok = (id: Id, result: unknown): RpcResponse => ({ jsonrpc: "2.0", id, result });
export const rpcError = (id: Id, code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

/** Bad tool arguments: answered as JSON-RPC -32602, like an unknown tool. */
class BadParams extends Error {}

const READ_ONLY = { readOnlyHint: true, openWorldHint: true };
export const TOOLS = [
  {
    name: "get_verdict",
    title: "Get a rule's verdict",
    description:
      "One rule from the Verdict registry, by full SHA-256 hash or by its ENS name r-<8 hex>.verdict.eth: the rule in words and as JSON, " +
      "its forward-test window, its Hedera pre-registration (checked live on the mirror node) and its forward result. " +
      "For a registered rule the result is the live ENS text record verdict.result; this server does not rerun the 1,000-twin test (the page link does).",
    inputSchema: {
      type: "object",
      properties: {
        hash: { type: "string", pattern: "^(0x)?[0-9a-f]{64}$", description: "Full rule hash, 64 hex characters" },
        name: { type: "string", pattern: NAME_RE.source, description: "ENS name of a registered rule, e.g. r-2b56d543.verdict.eth" },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_rules",
    title: "List rules",
    description: "Every rule in the Verdict registry: hash, name, ENS name (registered rules only) and status (example result, or the forward window).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "get_agent",
    title: "Get the agent's identity",
    description:
      "agent.verdict.eth, resolved live from ENS on Sepolia: its records, ERC-8004 agent id (ENSIP-25), wallet (addr), payment preference (ENSIP-31); plus the Hedera topic it logs every decision to, " +
      "and its latest decision from the Hedera mirror node.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
];

async function staticJson<T>(d: McpDeps, file: string): Promise<T> {
  const res = await d.fetchFn(`./${file}`);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function windowStatus(e: RegistryEntry, now: number): string {
  if (e.example) return `example: ${e.result!.verdict}`;
  const { start, end } = e.rule.window;
  if (now < Date.parse(start)) return `registered, forward window opens ${start}`;
  if (now <= Date.parse(end)) return `forward test open until ${end}`;
  return `forward window closed ${end}`;
}

async function listRules(d: McpDeps) {
  const now = d.now ?? Date.now();
  const rules = (await loadRegistry(d.fetchFn)).map((e) => ({
    hash: e.hash,
    name: e.name,
    ens_name: e.hedera ? ruleName(e.hash) : null,
    status: windowStatus(e, now),
    page: `${d.origin}/#/v/${e.hash}`,
  }));
  return { count: rules.length, rules };
}

function verdictArgs(args: Record<string, unknown>): { hash?: string; name?: string } {
  const { hash, name } = args;
  if ((hash === undefined) === (name === undefined)) throw new BadParams("give exactly one of hash or name");
  if (hash !== undefined) {
    if (typeof hash !== "string" || hash.length > 66) throw new BadParams("hash must be 64 hex characters");
    const h = hash.toLowerCase().replace(/^0x/, "");
    if (!HASH_RE.test(h)) throw new BadParams("hash must be 64 hex characters");
    return { hash: h };
  }
  if (typeof name !== "string" || name.length > 64 || !NAME_RE.test(name.toLowerCase())) throw new BadParams(`name must look like r-<8 hex>.${ENS_PARENT}`);
  return { name: name.toLowerCase() };
}

async function getVerdict(d: McpDeps, args: Record<string, unknown>) {
  const want = verdictArgs(args);
  const demo = await demoEntry();
  const list = [...(await loadRegistry(d.fetchFn)), demo];
  // Examples have no ENS name, so a name only matches registered rules and the agent's demo rule.
  const e = want.hash ? list.find((x) => x.hash === want.hash) : list.find((x) => (x.hedera || x === demo) && ruleName(x.hash) === want.name);
  if (!e) return { error: `no rule ${want.hash ?? want.name} in the registry`, list: "call list_rules" };
  const now = d.now ?? Date.now();
  const page = `${d.origin}/#/v/${e.hash}`;
  const base = {
    hash: e.hash,
    name: e.name,
    rule_text: describe(e.rule),
    rule: e.rule,
    window: { ...e.rule.window, status: windowStatus(e, now) },
    page,
  };
  if (e === demo) {
    const ens_name = ruleName(e.hash);
    const records = await resolveTexts(ens_name, RULE_KEYS, undefined, d.fetchFn).catch((x: unknown) => new Error(errText(x)));
    return {
      ...base,
      window: { ...e.rule.window, status: "demo backtest window on saved candles" },
      demo: true,
      ens_name,
      note: "The agent's demo rule: backtested on saved candles, not registered on Hedera, so it has no forward test.",
      ens_records: records instanceof Error ? null : records,
      ...(records instanceof Error ? { ens_error: records.message } : {}),
    };
  }
  if (!e.hedera) return { ...base, example: true, forward: { source: "example rule: backtest result stored in registry.json", ...e.result } };

  const ens_name = ruleName(e.hash);
  const [{ topic_id }, records] = await Promise.all([
    staticJson<{ topic_id: string }>(d, "hedera.json"),
    resolveTexts(ens_name, RULE_KEYS, undefined, d.fetchFn).catch((x: unknown) => new Error(errText(x))),
  ]);
  const chain = TOPIC_RE.test(topic_id) ? await checkOnChain({ hash: e.hash, hedera: e.hedera }, topic_id, d.fetchFn) : { state: "error" };
  const result = records instanceof Error ? null : records["verdict.result"] || null;
  return {
    ...base,
    registered_at: e.registered_at,
    ens_name,
    hedera: { ...e.hedera, mirror_check: chain.state, url: hashscanUrl(e.hedera) },
    forward: {
      result,
      source:
        `ENS text record verdict.result on ${ens_name}, written by scripts/ens-sync.ts from the same forward test the site runs. ` +
        `The test needs fresh candles and 1,000 random twins, so this server does not rerun it; ${page} recomputes it in the browser.`,
      ...(records instanceof Error ? { ens_error: records.message } : {}),
    },
    ens_records: records instanceof Error ? null : records,
  };
}

async function getAgent(d: McpDeps) {
  // Identity comes from ENS, resolved now: the ERC-8004 id from the ENSIP-25 key, the wallet from addr, payment from ENSIP-31.
  const [agentJson, rec] = await Promise.all([
    staticJson<{ topic_id?: string }>(d, "agent.json").catch(() => ({}) as { topic_id?: string }),
    readAgentRecords(AGENT_NAME, AGENT_KEYS, undefined, d.fetchFn).catch((x: unknown) => new Error(errText(x))),
  ]);
  const reg = rec instanceof Error || rec.registration instanceof Error ? null : rec.registration;
  const topic = agentJson.topic_id && TOPIC_RE.test(agentJson.topic_id) ? agentJson.topic_id : null;
  let latest: unknown = null;
  if (topic) {
    try {
      const e = (await fetchLog(topic, false, d.fetchFn))[0];
      if (e) {
        const { seq, ts, ...entry } = e;
        latest = { text: decisionText(e), seq, time: new Date(Number(ts.split(".")[0]) * 1000).toISOString(), url: hashscanUrl({ topic_id: topic, seq, consensus_timestamp: ts }), ...entry };
      }
    } catch (x) {
      latest = { error: errText(x) };
    }
  }
  return {
    ens_name: AGENT_NAME,
    address: rec instanceof Error ? null : rec.wallet || null,
    erc8004: reg ? { agent_id: reg.agentId, registry: `eip155:${reg.chainId}:${reg.registry}`, url: erc8004Url(reg.agentId, reg.registry), ens_key: reg.key } : null,
    payment_preference: rec instanceof Error || !rec.payment ? null : rec.payment.map((p) => `eip155:${p.chainId}${p.address ? `:${p.address}` : " native"}`),
    decision_topic: topic,
    latest_decision: latest,
    ens_records: rec instanceof Error ? null : rec.texts,
    ...(rec instanceof Error ? { ens_error: rec.message } : rec.registration instanceof Error ? { erc8004_error: rec.registration.message } : {}),
    page: `${d.origin}/#/agent`,
  };
}

async function callTool(d: McpDeps, params: Record<string, unknown>) {
  const { name, arguments: a = {} } = params;
  if (typeof a !== "object" || a === null || Array.isArray(a)) throw new BadParams("arguments must be an object");
  const args = a as Record<string, unknown>;
  if (name !== "get_verdict" && Object.keys(args).length > 0) throw new BadParams(`${String(name)} takes no arguments`);
  let data: Record<string, unknown>;
  try {
    if (name === "get_verdict") data = await getVerdict(d, args);
    else if (name === "list_rules") data = await listRules(d);
    else if (name === "get_agent") data = await getAgent(d);
    else throw new BadParams(`unknown tool ${String(name)}`);
  } catch (e) {
    if (e instanceof BadParams) throw e;
    return { content: [{ type: "text", text: `Failed: ${errText(e)}` }], isError: true };
  }
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data, ...("error" in data ? { isError: true } : {}) };
}

/** One JSON-RPC message in; the answer, or null for a notification (the caller sends 202 with no body). */
export async function handleMcp(msg: unknown, d: McpDeps): Promise<RpcResponse | null> {
  if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return rpcError(null, -32600, "send one JSON-RPC 2.0 request object (no batches)");
  const m = msg as Record<string, unknown>;
  const id = m.id;
  if (id !== undefined && typeof id !== "string" && typeof id !== "number") return rpcError(null, -32600, "id must be a string or number");
  // A JSON-RPC response from the client (we never send requests, so it answers nothing): 202 like a notification.
  if (m.jsonrpc === "2.0" && m.method === undefined && ("result" in m || "error" in m)) return null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError((id as Id) ?? null, -32600, 'need jsonrpc "2.0" and a method');
  if (id === undefined) return null; // notifications (notifications/initialized, ...) need no answer
  const params = m.params ?? {};
  if (typeof params !== "object" || params === null || Array.isArray(params)) return rpcError(id, -32602, "params must be an object");
  const p = params as Record<string, unknown>;
  switch (m.method) {
    case "initialize": {
      const asked = typeof p.protocolVersion === "string" ? p.protocolVersion : "";
      return ok(id, {
        protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "verdict", title: "Verdict", version: "1.0.0" },
        instructions: `Read-only tools over Verdict: trading rules pre-registered on Hedera and named on ENS as r-<hash>.${ENS_PARENT}, and the agent ${AGENT_NAME}.`,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS });
    case "tools/call":
      try {
        return ok(id, await callTool(d, p));
      } catch (e) {
        return rpcError(id, -32602, errText(e));
      }
    default:
      return rpcError(id, -32601, `method not found: ${m.method}`);
  }
}
