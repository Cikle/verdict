// Keeps Verdict's ENS names on Sepolia in step with the registry. Idempotent: only what differs is sent.
//   ENS_ENV_FILE=<env file with PRIVATE_KEY> npx vite-node scripts/ens-sync.ts [--dry-run]
//   npx vite-node scripts/ens-sync.ts --dry-run --owner=<address>   (simulates every step from that address, no key)
//   npx vite-node scripts/ens-sync.ts status                         (read only, no key)
//   npx vite-node scripts/ens-sync.ts gate [--swap] [--dry-run]      (only the VerdictGate step, scripts/gate-write.ts;
//                                                                     --swap also sends one demo swap per wallet with a key)
// The full sync also runs the gate step: verdicts computed with the site's engine, setVerdict only where the hook differs.
// The env file is the verdict.eth owner's (PRIVATE_KEY); it may also hold AGENT_ADDRESS, the agent's EVM address,
// which gets the delegated record keys and the addr record. AGENT_ADDRESS can also come from the environment.
// Every transaction is simulated first (eth_estimateGas). The key is never printed.
import { existsSync, readFileSync } from "node:fs";
import { AGENT_KEYS, AGENT_NAME, ENS_PARENT, RULE_KEYS, resolveTexts, ruleName, setSepoliaRpc } from "../src/ens";
import type { RegistryEntry } from "../src/registry";
import { forwardResult, forwardTrades } from "../src/view-verdict";
import { addressOf, ETHERSCAN, rawKey, readEnv, rpc, Sender } from "./evm";
import {
  AGENT_TEXT_KEYS,
  canWrite,
  consentPublished,
  ensureAgent,
  ensureParent,
  publishAgentConsent,
  readConfig,
  syncDemo,
  syncRules,
  updateAgentRecords,
  type EnsConfig,
} from "./ens-write";
import { demoEntry } from "../src/agent";
import { swapDemo, syncGate } from "./gate-write";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const rpcUrl = args.find((a) => a.startsWith("--rpc="))?.slice(6);
if (rpcUrl) setSepoliaRpc(rpcUrl); // e.g. a local anvil fork for a test run
const registry = JSON.parse(readFileSync("public/registry.json", "utf8")) as RegistryEntry[];
const topicId = (JSON.parse(readFileSync("public/hedera.json", "utf8")) as { topic_id: string }).topic_id;

async function status() {
  const cfg = readConfig();
  console.log(`config: ${JSON.stringify(cfg)}`);
  const names = [ENS_PARENT, AGENT_NAME, ...registry.filter((e) => e.hedera).map((e) => ruleName(e.hash)), ruleName((await demoEntry()).hash)];
  for (const n of names) console.log(n, await resolveTexts(n, n === AGENT_NAME ? AGENT_KEYS : RULE_KEYS));
  if (cfg?.agent) {
    // description and the rule names are negative controls: the agent must NOT hold them, so false is correct there.
    for (const k of [...AGENT_TEXT_KEYS, "description"])
      console.log(`agent ${cfg.agent} may write ${AGENT_NAME} ${k}: ${await canWrite(cfg.agentResolver, AGENT_NAME, k, cfg.agent)} (expected ${k === "description" ? "false" : "true"})`);
    const rule = registry.find((e) => e.hedera);
    if (rule) console.log(`agent may write ${ruleName(rule.hash)} agent.decision: ${await canWrite(cfg.rulesResolver, ruleName(rule.hash), "agent.decision", cfg.agent)} (expected false: the agent writes only on ${AGENT_NAME})`);
  }
}

/** With the agent's own key: its ENSIP-28 consent and its HCS topic (from public/agent.json, written by scripts/agent.ts). */
async function agentSelf(owner: Sender, cfg: EnsConfig, agentKey: string, agent: string) {
  const AGENT_JSON = "public/agent.json";
  const topic = existsSync(AGENT_JSON) ? (JSON.parse(readFileSync(AGENT_JSON, "utf8")) as { topic_id?: string }).topic_id : undefined;
  const hcs = topic ? `hedera testnet topic ${topic}` : undefined;
  const needConsent = !(await consentPublished(cfg, agent));
  // Only a starting value: after a decision the agent itself keeps agent.hcs as "<topic>#<seq>", which sync must not overwrite.
  const needHcs = hcs !== undefined && !(await resolveTexts(AGENT_NAME, ["agent.hcs"]))["agent.hcs"];
  if (!needConsent && !needHcs) return console.log("agent records: up to date");
  // The agent pays for its own record writes; top it up from the owner when it is nearly empty (testnet only).
  if (BigInt(await rpc("eth_getBalance", [agent, "latest"])) < AGENT_MIN_WEI) await owner.send(agent, "0x", `fund agent ${agent}`, AGENT_TOPUP_WEI);
  if (needConsent) await publishAgentConsent(agentKey);
  if (needHcs) await updateAgentRecords(agentKey, { "agent.hcs": hcs });
}
const AGENT_MIN_WEI = 5n * 10n ** 14n; // 0.0005 ETH
const AGENT_TOPUP_WEI = 2n * 10n ** 15n; // 0.002 ETH

if (args.includes("status")) await status();
else {
  const envPath = process.env.ENS_ENV_FILE;
  // A dry run needs no key: --owner=<address> simulates every step from that address.
  const env = envPath ? readEnv(envPath) : {};
  const ownerKey = env.PRIVATE_KEY ?? process.env.PRIVATE_KEY;
  const ownerAddr = args.find((a) => a.startsWith("--owner="))?.slice(8);
  if (!ownerKey && !(dry && ownerAddr)) throw new Error("set PRIVATE_KEY or ENS_ENV_FILE (with PRIVATE_KEY), or pass --dry-run --owner=<address>");
  const owner = new Sender(ownerKey ?? { address: ownerAddr! });
  // The agent's EVM identity is its Hedera ECDSA key (the same key signs its swaps and HCS posts), unless AGENT_ADDRESS says otherwise.
  const hederaKey = process.env.HEDERA_ENV_FILE ? readEnv(process.env.HEDERA_ENV_FILE).HEDERA_PRIVATE_KEY : undefined;
  const agentKey = hederaKey ? rawKey(hederaKey) : undefined;
  const agent = process.env.AGENT_ADDRESS ?? env.AGENT_ADDRESS ?? (agentKey && addressOf(agentKey));
  if (agent && !/^0x[0-9a-fA-F]{40}$/.test(agent)) throw new Error("AGENT_ADDRESS is not an address");
  const before = BigInt(await rpc("eth_getBalance", [owner.address, "latest"]));
  console.log(`${dry ? "dry run, nothing is sent. " : ""}owner ${owner.address}, ${Number(before) / 1e18} Sepolia ETH`);
  if (args.includes("gate")) {
    const g = await syncGate(owner, dry);
    if (args.includes("--swap")) {
      const agentSender = agentKey ? new Sender(agentKey) : undefined;
      if (agentSender && !dry && BigInt(await rpc("eth_getBalance", [agentSender.address, "latest"])) < AGENT_MIN_WEI)
        await owner.send(agentSender.address, "0x", `fund ${agentSender.address}`, AGENT_TOPUP_WEI);
      await swapDemo(g, agentSender ? [owner, agentSender] : [owner], dry);
    }
  } else {
    let cfg = await ensureParent(owner, dry);
    await syncRules(owner, cfg, registry, topicId, forwardResult, dry, forwardTrades);
    const g = await syncGate(owner, dry);
    const demo = await demoEntry();
    await syncDemo(owner, cfg, demo.hash, g.strategies.find((s) => s.hash === demo.hash)?.result, dry);
    cfg = await ensureAgent(owner, cfg, agent, dry);
    if (agentKey && agent?.toLowerCase() === addressOf(agentKey).toLowerCase() && !dry) await agentSelf(owner, cfg, agentKey, agent);
  }
  const after = BigInt(await rpc("eth_getBalance", [owner.address, "latest"]));
  console.log(`spent ${Number(before - after) / 1e18} ETH, left ${Number(after) / 1e18}. Owner: ${ETHERSCAN}/address/${owner.address}`);
}
