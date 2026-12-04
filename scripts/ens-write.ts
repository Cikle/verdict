// Writes Verdict's ENS names on Sepolia (ENSv2). Used by scripts/ens-sync.ts and by the Hedera agent (updateAgentRecords).
//
// Layout (all ENSv2 contracts are the official Sepolia deployments, docs.ens.domains/learn/deployments):
//   verdict.eth                  ETHRegistry name; its subregistry is our UserRegistry proxy (VerifiableFactory)
//   agent.verdict.eth            resolver: a PermissionedResolver proxy used by this name only
//   r-<hash8>.verdict.eth        one per registered rule; resolver: a shared PermissionedResolver proxy for rule names
// PermissionedResolver scopes Enhanced Access Control roles per record key, not per name. The agent therefore gets its
// own resolver, and the agent key is granted ROLE_SET_TEXT / ROLE_SET_DATA only for its decision and consent keys there:
// it can edit those records of agent.verdict.eth and nothing else.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import {
  AGENT_NAME,
  ENS_PARENT,
  RULE_KEYS,
  abiEncode,
  addressArg,
  agentRegistrationKey,
  bytesArg,
  calldata,
  CONSENT_TYPEHASH,
  consentDigest,
  consentDomain,
  decodeBytesAt,
  decodeString,
  dnsEncode,
  interopAddress,
  labelhash,
  namehash,
  resolveCall,
  resolveTexts,
  ruleName,
  UNIVERSAL_RESOLVER,
  stringArg,
  wordArg,
  type AbiArg,
} from "../src/ens";
import { demoEntry } from "../src/agent";
import { describe } from "../src/describe";
import { forwardProgressText, forwardStart } from "../src/explain";
import { checkOnChain } from "../src/hedera";
import { GATE } from "../src/onchain";
import type { RegistryEntry, RegistryResult } from "../src/registry";
import { addressOf, call, rawKey, rpc, SEPOLIA_CHAIN_ID, Sender } from "./evm";

export const SITE = "https://verdict-84k.pages.dev";
/** MCP server (functions/api/mcp.ts), published as agent-endpoint[mcp] and as an ERC-8004 service. */
export const MCP_ENDPOINT = `${SITE}/api/mcp`;
export const ETH_REGISTRY = "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4";
export const VERIFIABLE_FACTORY = "0xda70306c98e97ece36f997a21368e53298572991";
export const USER_REGISTRY_IMPL = "0x9bd8a88719068d09ecee662f36c0e3856708366a";
export const PERMISSIONED_RESOLVER_IMPL = "0x115eb53f0c60696633855f90b138178fb40b2b2c";
/** ERC-8004 Identity Registry on Sepolia (github.com/erc-8004/erc-8004-contracts). */
export const ERC8004_IDENTITY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
/** Circle's USDC on Sepolia, for the ENSIP-31 payment preference. */
export const SEPOLIA_USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
export const CONFIG_FILE = "public/ens.json";

// Enhanced Access Control role bits (contracts-v2 RegistryRolesLib / PermissionedResolverLib). Admin role = role << 128.
const withAdmin = (r: bigint) => r | (r << 128n);
const REG = { REGISTRAR: 1n, UNREGISTER: 1n << 12n, RENEW: 1n << 16n, SET_SUBREGISTRY: 1n << 20n, SET_RESOLVER: 1n << 24n, UPGRADE: 1n << 124n };
const RES = { SET_ADDRESS: 1n, SET_TEXT: 1n << 4n, SET_DATA: 1n << 24n, UPGRADE: 1n << 124n };
export const REGISTRY_OWNER_ROLES = Object.values(REG).reduce((a, r) => a | withAdmin(r), 0n);
export const RESOLVER_OWNER_ROLES = Object.values(RES).reduce((a, r) => a | withAdmin(r), 0n);
const TOKEN_ROLES = withAdmin(REG.SET_RESOLVER) | withAdmin(REG.SET_SUBREGISTRY);

/** Text records the agent key may write on agent.verdict.eth. */
export const AGENT_TEXT_KEYS = ["agent.decision", "agent.hcs"] as const;
export type AgentTextKey = (typeof AGENT_TEXT_KEYS)[number];
/** ENSIP-28 data keys for the agent's own Sepolia account (the agent signs the consent itself). */
export const consentKeys = (account: string, chainId = SEPOLIA_CHAIN_ID) => [`accounts[${chainId}]`, `accounts[${chainId}][${account.toLowerCase()}]`];

export interface EnsConfig {
  subregistry: string;
  rulesResolver: string;
  agentResolver: string;
  agent?: string; // agent EVM address
  agentId?: string; // ERC-8004 id
}
export const readConfig = (): EnsConfig | null => (existsSync(CONFIG_FILE) ? (JSON.parse(readFileSync(CONFIG_FILE, "utf8")) as EnsConfig) : null);
const writeConfig = (c: EnsConfig) => writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2) + "\n");

const uintArg = (n: bigint | number) => wordArg(BigInt(n).toString(16));
const word0 = (ret: string) => ret.replace(/^0x/, "").slice(0, 64);
const asAddress = (ret: string) => "0x" + word0(ret).slice(24);
const ZERO = "0x0000000000000000000000000000000000000000";
const label = (name: string) => name.split(".")[0]!;
/** Grant[] = (address account, uint256 roleBitmap)[]: static tuples, so the array is the length plus the words. */
const grantsArg = (grants: [string, bigint][]): AbiArg => ({ tail: uintArg(grants.length).word + grants.map(([a, r]) => addressArg(a).word + uintArg(r).word).join("") });
const bytesListArg = (list: string[]): AbiArg => ({ tail: uintArg(list.length).word + abiEncode(list.map((h) => bytesArg(hexToBytes(h.replace(/^0x/, ""))))) });

const setTextCall = (name: string, key: string, value: string) => calldata("setText(bytes,string,string)", [bytesArg(dnsEncode(name)), stringArg(key), stringArg(value)]);
const setDataCall = (name: string, key: string, value: string) => calldata("setData(bytes,string,bytes)", [bytesArg(dnsEncode(name)), stringArg(key), bytesArg(hexToBytes(value.replace(/^0x/, "")))]);
const setAddrCall = (name: string, a: string) => calldata("setAddress(bytes,uint256,bytes)", [bytesArg(dnsEncode(name)), uintArg(60), bytesArg(hexToBytes(a.replace(/^0x/, "")))]);
const multicall = (calls: string[]) => calldata("multicall(bytes[])", [bytesListArg(calls)]);

const salt = (tag: string) => BigInt("0x" + bytesToHex(keccak_256(utf8ToBytes(tag))));
const predictProxy = async (deployer: string, s: bigint) => asAddress(await call(VERIFIABLE_FACTORY, calldata("predictProxyAddress(address,uint256)", [addressArg(deployer), uintArg(s)])));
const hasCode = async (a: string) => (await rpc("eth_getCode", [a, "latest"])) !== "0x";

/** Sends, or on a dry run simulates (later steps may revert in simulation because earlier ones were not sent). */
const exec = (s: Sender, dry: boolean, to: string, data: string, what: string) => (dry ? s.simulate(to, data, what) : s.send(to, data, what));

/** A VerifiableFactory proxy, deployed once per (owner, tag). */
async function ensureProxy(owner: Sender, impl: string, tag: string, init: string, what: string, dry: boolean): Promise<string> {
  const addr = await predictProxy(owner.address, salt(tag));
  if (await hasCode(addr)) return addr;
  await exec(owner, dry, VERIFIABLE_FACTORY, calldata("deployProxy(address,uint256,bytes)", [addressArg(impl), uintArg(salt(tag)), bytesArg(hexToBytes(init.slice(2)))]), `deploy ${what} ${addr}`);
  return addr;
}

const subregistryOf = async (registry: string, lbl: string) => asAddress(await call(registry, calldata("getSubregistry(string)", [stringArg(lbl)])));
const resolverOf = async (registry: string, lbl: string) => asAddress(await call(registry, calldata("getResolver(string)", [stringArg(lbl)])));
const expiryOf = async (registry: string, lbl: string) => BigInt("0x" + word0(await call(registry, calldata("getExpiry(uint256)", [wordArg(labelhash(lbl))]))));

/** verdict.eth gets a UserRegistry as its subregistry, plus the two resolvers. Idempotent. */
export async function ensureParent(owner: Sender, dry: boolean): Promise<EnsConfig> {
  const parent = label(ENS_PARENT);
  let sub = await subregistryOf(ETH_REGISTRY, parent);
  if (sub === ZERO) {
    const init = calldata("initialize((address,uint256)[])", [grantsArg([[owner.address, REGISTRY_OWNER_ROLES]])]);
    sub = await ensureProxy(owner, USER_REGISTRY_IMPL, "verdict.eth subregistry v1", init, "UserRegistry for verdict.eth", dry);
    await exec(owner, dry, ETH_REGISTRY, calldata("setSubregistry(uint256,address)", [wordArg(labelhash(parent)), addressArg(sub)]), `setSubregistry(${ENS_PARENT}, ${sub})`);
  }
  const resolverInit = calldata("initialize((address,uint256)[],bytes[])", [grantsArg([[owner.address, RESOLVER_OWNER_ROLES]]), bytesListArg([])]);
  const rulesResolver = await ensureProxy(owner, PERMISSIONED_RESOLVER_IMPL, "verdict rules resolver v1", resolverInit, "PermissionedResolver for rule names", dry);
  const agentResolver = await ensureProxy(owner, PERMISSIONED_RESOLVER_IMPL, "verdict agent resolver v1", resolverInit, "PermissionedResolver for agent.verdict.eth", dry);
  const cfg = { ...(readConfig() ?? {}), subregistry: sub, rulesResolver, agentResolver };
  if (!dry) writeConfig(cfg);
  return cfg;
}

/** Registers `name` (a direct child of verdict.eth) in the subregistry with `resolver`, unless it already has one. */
async function ensureSubname(owner: Sender, cfg: EnsConfig, name: string, resolver: string, dry: boolean) {
  const lbl = label(name);
  if (!dry || (await hasCode(cfg.subregistry))) {
    const cur = await resolverOf(cfg.subregistry, lbl);
    if (cur.toLowerCase() === resolver.toLowerCase()) return;
    if (cur !== ZERO) throw new Error(`${name} already points at resolver ${cur}`);
  }
  // A subname cannot outlive its parent.
  const expiry = await expiryOf(ETH_REGISTRY, label(ENS_PARENT));
  const data = calldata("register(string,address,address,address,uint256,uint64)", [stringArg(lbl), addressArg(owner.address), addressArg(ZERO), addressArg(resolver), uintArg(TOKEN_ROLES), uintArg(expiry)]);
  await exec(owner, dry, cfg.subregistry, data, `register ${name} -> resolver ${resolver}`);
}

/** Writes only the records that differ from what resolves live now. */
async function writeTexts(sender: Sender, resolver: string, name: string, want: Record<string, string>, dry: boolean, extra: string[] = []) {
  const live = await resolveTexts(name, Object.keys(want));
  const changed = Object.keys(want).filter((k) => live[k] !== want[k]);
  const calls = [...changed.map((k) => setTextCall(name, k, want[k]!)), ...extra];
  if (calls.length === 0) return console.log(`${name}: up to date`);
  await exec(sender, dry, resolver, multicall(calls), `${calls.length} record call(s) on ${name}: ${changed.join(", ")}${extra.length ? ` + ${extra.length} more` : ""}`);
}

export function resultText(e: RegistryEntry, r: RegistryResult | null, nowMs: number, trades?: number): string {
  // No "today" in the text: a date that changes daily would rewrite every rule on every sync and spend gas.
  if (r) return `${r.verdict}: beat ${Math.round(r.percentile * 100)}% of ${r.twins} twins over ${r.trades} trades (forward test ending ${e.rule.window.end.slice(0, 10)})`;
  if (nowMs > Date.parse(e.rule.window.end)) return `NOT ENOUGH TRADES: window closed ${e.rule.window.end.slice(0, 10)}`;
  // The trade count changes the text only when a trade happens, so it costs gas only then.
  return `open: ${forwardProgressText(trades ?? 0, forwardStart(e))}`;
}

/** The text records of a rule name. `result` is the forward result now (null while open). */
export function ruleRecords(e: RegistryEntry, result: RegistryResult | null, nowMs: number, trades?: number): Record<(typeof RULE_KEYS)[number], string> {
  return {
    "verdict.rule": "0x" + e.hash,
    "verdict.result": resultText(e, result, nowMs, trades),
    "verdict.hedera": `topic ${e.hedera!.topic_id} seq ${e.hedera!.seq}`,
    "verdict.gate": `sepolia:${GATE.address}`,
    url: `${SITE}/#/v/${e.hash}`,
    description: `Verdict rule "${e.name}": ${describe(e.rule)}`,
  };
}

/**
 * One subname per registered rule, records from public/registry.json, only for entries whose hash the Hedera mirror confirms.
 * `forward` computes the forward-test result (scripts/ens-sync.ts passes the site's own forwardResult).
 */
export async function syncRules(
  owner: Sender,
  cfg: EnsConfig,
  registry: RegistryEntry[],
  topicId: string,
  forward: (e: RegistryEntry, nowMs: number) => Promise<RegistryResult | null>,
  dry: boolean,
  tradesSoFar?: (e: RegistryEntry, nowMs: number) => Promise<number>,
) {
  const now = Date.now();
  for (const e of registry.filter((x) => x.hedera)) {
    const name = ruleName(e.hash);
    const chain = await checkOnChain({ hash: e.hash, hedera: e.hedera! }, topicId);
    if (chain.state !== "match") {
      console.log(`skip ${name}: Hedera mirror says ${chain.state}`);
      continue;
    }
    await ensureSubname(owner, cfg, name, cfg.rulesResolver, dry);
    const r = await forward(e, now);
    const trades = !r && tradesSoFar ? await tradesSoFar(e, now) : undefined;
    await writeTexts(owner, cfg.rulesResolver, name, ruleRecords(e, r, now, trades), dry);
  }
}

/**
 * The agent's demo rule is not in the registry (no Hedera registration), but the agent trades it, so it gets a subname too.
 * Its result is the backtest on the saved candles, as computed by the gate step (`result`).
 */
export async function syncDemo(owner: Sender, cfg: EnsConfig, hash: string, result: { verdict: string; percentile: number; trades: number } | undefined, dry: boolean) {
  const name = ruleName(hash);
  await ensureSubname(owner, cfg, name, cfg.rulesResolver, dry);
  const { rule } = await demoEntry();
  await writeTexts(
    owner,
    cfg.rulesResolver,
    name,
    {
      "verdict.rule": "0x" + hash,
      "verdict.result": result
        ? `${result.verdict}: beat ${Math.round(result.percentile * 100)}% of 1,000 twins over ${result.trades} trades (backtest on saved candles, ${rule.window.start.slice(0, 10)} to ${rule.window.end.slice(0, 10)})`
        : "not computed",
      "verdict.hedera": "none: demo rule, not registered on Hedera",
      "verdict.gate": `sepolia:${GATE.address}`,
      url: `${SITE}/#/v/${hash}`,
      description: `Verdict demo rule, the one the agent trades: ${describe(rule)}`,
    },
    dry,
  );
}

export const AGENT_CONTEXT =
  "Verdict agent. It trades only rules whose Verdict is PASS (the rule beat at least 95% of 1,000 random twins: a forward test for registered rules, a backtest for the demo rule). " +
  "It swaps on Hedera testnet and logs every decision to a Hedera Consensus Service topic. " +
  `Rules it may trade are listed as r-<hash>.${ENS_PARENT}; each carries verdict.rule, verdict.result and verdict.hedera. ` +
  "Its latest decision is in the text record agent.decision (written by the agent's own key), the HCS reference in agent.hcs.";

/** ERC-8004 registration file (data: URI). Lists the agent's Hedera account (CAIP-10) and its two HCS topics from public/agent.json. */
export function registrationUri(agentId?: string): string {
  const h = JSON.parse(readFileSync("public/agent.json", "utf8")) as { account_id?: string; topic_id?: string; critic_topic_id?: string };
  const file = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: AGENT_NAME,
    description: AGENT_CONTEXT,
    services: [
      { name: "web", endpoint: SITE },
      { name: "ENS", endpoint: AGENT_NAME, version: "v1" },
      { name: "MCP", endpoint: MCP_ENDPOINT, version: "2025-11-25" },
      ...(h.account_id ? [{ name: "Hedera account", endpoint: `hedera:testnet:${h.account_id}` }] : []),
      ...(h.topic_id ? [{ name: "HCS decision log", endpoint: `https://hashscan.io/testnet/topic/${h.topic_id}` }] : []),
      ...(h.critic_topic_id ? [{ name: "HCS critic reviews", endpoint: `https://hashscan.io/testnet/topic/${h.critic_topic_id}` }] : []),
    ],
    x402Support: false,
    active: true,
    ...(agentId ? { registrations: [{ agentId: Number(agentId), agentRegistry: `eip155:${SEPOLIA_CHAIN_ID}:${ERC8004_IDENTITY}` }] } : {}),
  };
  return "data:application/json;base64," + Buffer.from(JSON.stringify(file)).toString("base64");
}

/** ERC-721 Transfer(from, to, tokenId) from the registry in a receipt: the new agentId. */
const TRANSFER = "0x" + bytesToHex(keccak_256(utf8ToBytes("Transfer(address,address,uint256)")));
function mintedId(logs: { address: string; topics: string[] }[]): string {
  const l = logs.find((x) => x.address.toLowerCase() === ERC8004_IDENTITY.toLowerCase() && x.topics[0] === TRANSFER);
  if (!l) throw new Error("no ERC-8004 Transfer event in the receipt");
  return BigInt(l.topics[3]!).toString();
}

/**
 * agent.verdict.eth: subname, ERC-8004 entry (ENSIP-25), ENSIP-26 records, ENSIP-31 payment preference, addr = agent
 * wallet, and the delegation of the agent's own keys. `agent` is the agent's EVM address; without it only the
 * agent-independent parts are written.
 */
export async function ensureAgent(owner: Sender, cfg: EnsConfig, agent: string | undefined, dry: boolean): Promise<EnsConfig> {
  await ensureSubname(owner, cfg, AGENT_NAME, cfg.agentResolver, dry);
  let agentId = cfg.agentId;
  if (!agentId) {
    if (dry) await owner.simulate(ERC8004_IDENTITY, calldata("register(string)", [stringArg(registrationUri())]), `ERC-8004 register ${AGENT_NAME}`);
    else {
      const r = await owner.send(ERC8004_IDENTITY, calldata("register(string)", [stringArg(registrationUri())]), "ERC-8004 register");
      agentId = mintedId(r.logs);
      writeConfig((cfg = { ...cfg, agentId }));
    }
  }
  // The registration file names its own agentId, so it is set after the mint (and retried on a later run if that failed).
  if (agentId && !dry) {
    const uri = registrationUri(agentId);
    let cur = "";
    try {
      cur = decodeString((await call(ERC8004_IDENTITY, calldata("tokenURI(uint256)", [uintArg(BigInt(agentId))]))).replace(/^0x/, ""));
    } catch {
      /* not visible on this RPC node yet */
    }
    if (cur !== uri) {
      await owner.send(ERC8004_IDENTITY, calldata("setAgentURI(uint256,string)", [uintArg(BigInt(agentId)), stringArg(uri)]), `ERC-8004 agent ${agentId} URI`);
    }
  }
  const want: Record<string, string> = {
    description: "Verdict agent: trades only rules with a PASS verdict, on Hedera testnet.",
    url: SITE,
    "agent-context": AGENT_CONTEXT,
    "agent-endpoint[web]": SITE,
    "agent-endpoint[mcp]": MCP_ENDPOINT,
    ...(agentId ? { [agentRegistrationKey(SEPOLIA_CHAIN_ID, ERC8004_IDENTITY, agentId)]: "1" } : {}),
  };
  // ENSIP-31: USDC on Sepolia first, then native Sepolia ETH. ERC-7930 addresses concatenated.
  const pay = interopAddress(SEPOLIA_CHAIN_ID, SEPOLIA_USDC) + interopAddress(SEPOLIA_CHAIN_ID).slice(2);
  const extra: string[] = [];
  if ((await liveBytes(AGENT_NAME, dataCall(AGENT_NAME, "payment-preference"))) !== pay.slice(2)) extra.push(setDataCall(AGENT_NAME, "payment-preference", pay));
  if (agent) {
    const addrCall = calldata("addr(bytes32,uint256)", [wordArg(namehash(AGENT_NAME)), uintArg(60)]);
    if ((await liveBytes(AGENT_NAME, addrCall)) !== agent.slice(2).toLowerCase()) extra.push(setAddrCall(AGENT_NAME, agent));
    if (agent.toLowerCase() !== cfg.agent?.toLowerCase()) {
      // grantSetterRoles takes an example setter call; the role is scoped to its key (the value and name are ignored).
      const grants = [...AGENT_TEXT_KEYS.map((k) => setTextCall(AGENT_NAME, k, "")), ...consentKeys(agent).map((k) => setDataCall(AGENT_NAME, k, "0x"))];
      extra.push(...grants.map((g) => calldata("grantSetterRoles(bytes,address)", [bytesArg(hexToBytes(g.slice(2))), addressArg(agent)])));
      // A rotated key must not keep writing: revoke whatever the old agent still holds (idempotent: nothing left, nothing sent).
      if (cfg.agent) extra.push(...(await revokeCalls(cfg, cfg.agent)));
    }
  }
  await writeTexts(owner, cfg.agentResolver, AGENT_NAME, want, dry, extra);
  if (agent && !dry) writeConfig((cfg = { ...cfg, agent }));
  return cfg;
}

/**
 * revokeRoles calls for every key the agent was delegated on agent.verdict.eth. The role resource of a record key is
 * uint256(keccak256(key)) (PermissionedResolverLib.resource; roles(resource, agent) read live is non-zero for held keys).
 * Only keys the account still holds roles on.
 */
export async function revokeCalls(cfg: EnsConfig, oldAgent: string): Promise<string[]> {
  const out: string[] = [];
  for (const k of [...AGENT_TEXT_KEYS, ...consentKeys(oldAgent)]) {
    const resource = BigInt("0x" + bytesToHex(keccak_256(utf8ToBytes(k))));
    const held = BigInt("0x" + word0(await call(cfg.agentResolver, calldata("roles(uint256,address)", [uintArg(resource), addressArg(oldAgent)]))));
    if (held !== 0n) out.push(calldata("revokeRoles(uint256,uint256,address)", [uintArg(resource), uintArg(held), addressArg(oldAgent)]));
  }
  return out;
}

// ---------------- called by the agent with its own key ----------------

function agentSender(agentKey: string): { s: Sender; cfg: EnsConfig } {
  const cfg = readConfig();
  if (!cfg) throw new Error(`${CONFIG_FILE} is missing; run scripts/ens-sync.ts first`);
  const s = new Sender(rawKey(agentKey));
  if (s.address.toLowerCase() !== cfg.agent?.toLowerCase()) throw new Error(`this key (${s.address}) is not the delegated agent ${cfg.agent}`);
  return { s, cfg };
}

/**
 * The agent writes its own records on agent.verdict.eth after a decision, e.g.
 * updateAgentRecords(key, { "agent.decision": "PASS r-2b56d543: swap 5 HBAR", "agent.hcs": "0.0.123#7" }).
 * Only the delegated keys are accepted; the resolver enforces the same rule on-chain.
 */
export async function updateAgentRecords(agentKey: string, records: Partial<Record<AgentTextKey, string>>): Promise<string> {
  const { s, cfg } = agentSender(agentKey);
  const calls = Object.entries(records).map(([k, v]) => {
    if (!(AGENT_TEXT_KEYS as readonly string[]).includes(k)) throw new Error(`the agent may not write ${k}`);
    return setTextCall(AGENT_NAME, k, v!);
  });
  return (await s.send(cfg.agentResolver, multicall(calls), `agent records (${calls.length})`)).hash;
}

// ENSIP-28 consent digest lives in src/ens.ts (the site checks the signature too).
export { CONSENT_TYPEHASH, consentDigest, consentDomain };
/** abi.encode(uint256 expiresAt, bytes signature) with a 65-byte r|s|v signature by the account itself. */
export function consentValue(agentKey: string, node: string, expiresAt: number): string {
  const sig = secp256k1.sign(consentDigest(node, addressOf(rawKey(agentKey)), expiresAt), rawKey(agentKey));
  const rsv = sig.r.toString(16).padStart(64, "0") + sig.s.toString(16).padStart(64, "0") + (27 + sig.recovery).toString(16);
  return "0x" + abiEncode([uintArg(expiresAt), bytesArg(hexToBytes(rsv))]);
}

/** ENSIP-28: the agent lists its own Sepolia account on agent.verdict.eth with its signed consent (valid 1 year). */
export async function publishAgentConsent(agentKey: string): Promise<string> {
  const { s, cfg } = agentSender(agentKey);
  const expiresAt = Math.floor(Date.now() / 1000) + 365 * 86400;
  const [listKey, proofKey] = consentKeys(s.address);
  const calls = [setDataCall(AGENT_NAME, listKey!, "0x" + addressArg(s.address).word), setDataCall(AGENT_NAME, proofKey!, consentValue(agentKey, namehash(AGENT_NAME), expiresAt))];
  return (await s.send(cfg.agentResolver, multicall(calls), "agent consent (ENSIP-28)")).hash;
}

/** A consent value is abi.encode(uint256 expiresAt, bytes sig): live only while expiresAt is in the future. */
export const consentLive = (valueHex: string, nowSec: number): boolean => valueHex.length >= 64 && BigInt("0x" + valueHex.slice(0, 64)) > BigInt(nowSec);

/** Is the agent's ENSIP-28 consent record set on agent.verdict.eth and not expired? */
export async function consentPublished(cfg: EnsConfig, account: string): Promise<boolean> {
  // PermissionedResolver answers only through resolve(name, call) (ENSIP-10), so read via the UniversalResolver.
  return consentLive(await liveBytes(AGENT_NAME, dataCall(AGENT_NAME, consentKeys(account)[1]!)), Math.floor(Date.now() / 1000));
}

const dataCall = (name: string, key: string) => calldata("data(bytes32,string)", [wordArg(namehash(name)), stringArg(key)]);
/** A bytes-returning record (data, addr) resolved live; "" when unset or unresolvable. Hex without 0x. */
async function liveBytes(name: string, inner: string): Promise<string> {
  try {
    return decodeBytesAt(decodeBytesAt((await call(UNIVERSAL_RESOLVER, resolveCall(name, inner))).replace(/^0x/, "")));
  } catch {
    return "";
  }
}

/** Can `from` write text `key` of `name` on `resolver`? Simulated with eth_call, nothing is sent. */
export async function canWrite(resolver: string, name: string, key: string, from: string): Promise<boolean> {
  try {
    await call(resolver, setTextCall(name, key, "probe"), from);
    return true;
  } catch {
    return false;
  }
}
