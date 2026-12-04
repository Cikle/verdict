// Keeps Verdict's ENS names on Sepolia in step with the registry. Idempotent: only what differs is sent.
//   ENS_ENV_FILE=<env file with PRIVATE_KEY> npx vite-node scripts/ens-sync.ts [--dry-run]
//   npx vite-node scripts/ens-sync.ts --dry-run --owner=<address>   (simulates every step from that address, no key)
//   npx vite-node scripts/ens-sync.ts status                         (read only, no key)
// The env file is the verdict.eth owner's (PRIVATE_KEY); it may also hold AGENT_ADDRESS, the agent's EVM address,
// which gets the delegated record keys and the addr record. AGENT_ADDRESS can also come from the environment.
// Every transaction is simulated first (eth_estimateGas). The key is never printed.
import { readFileSync } from "node:fs";
import { AGENT_KEYS, AGENT_NAME, ENS_PARENT, RULE_KEYS, resolveTexts, ruleName } from "../src/ens";
import type { RegistryEntry } from "../src/registry";
import { forwardResult } from "../src/view-verdict";
import { ETHERSCAN, readEnv, rpc, Sender } from "./evm";
import { AGENT_TEXT_KEYS, canWrite, ensureAgent, ensureParent, readConfig, syncRules } from "./ens-write";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const registry = JSON.parse(readFileSync("public/registry.json", "utf8")) as RegistryEntry[];
const topicId = (JSON.parse(readFileSync("public/hedera.json", "utf8")) as { topic_id: string }).topic_id;

async function status() {
  const cfg = readConfig();
  console.log(`config: ${JSON.stringify(cfg)}`);
  const names = [ENS_PARENT, AGENT_NAME, ...registry.filter((e) => e.hedera).map((e) => ruleName(e.hash))];
  for (const n of names) console.log(n, await resolveTexts(n, n === AGENT_NAME ? AGENT_KEYS : RULE_KEYS));
  if (cfg?.agent) {
    for (const k of [...AGENT_TEXT_KEYS, "description"])
      console.log(`agent ${cfg.agent} may write ${AGENT_NAME} ${k}: ${await canWrite(cfg.agentResolver, AGENT_NAME, k, cfg.agent)}`);
    const rule = registry.find((e) => e.hedera);
    if (rule) console.log(`agent may write ${ruleName(rule.hash)} agent.decision: ${await canWrite(cfg.rulesResolver, ruleName(rule.hash), "agent.decision", cfg.agent)}`);
  }
}

if (args.includes("status")) await status();
else {
  const envPath = process.env.ENS_ENV_FILE;
  // A dry run needs no key: --owner=<address> simulates every step from that address.
  const env = envPath ? readEnv(envPath) : {};
  const ownerAddr = args.find((a) => a.startsWith("--owner="))?.slice(8);
  if (!env.PRIVATE_KEY && !(dry && ownerAddr)) throw new Error("set ENS_ENV_FILE (with PRIVATE_KEY), or pass --dry-run --owner=<address>");
  const owner = new Sender(env.PRIVATE_KEY ?? { address: ownerAddr! });
  const agent = process.env.AGENT_ADDRESS ?? env.AGENT_ADDRESS;
  if (agent && !/^0x[0-9a-fA-F]{40}$/.test(agent)) throw new Error("AGENT_ADDRESS is not an address");
  const before = BigInt(await rpc("eth_getBalance", [owner.address, "latest"]));
  console.log(`${dry ? "dry run, nothing is sent. " : ""}owner ${owner.address}, ${Number(before) / 1e18} Sepolia ETH`);
  let cfg = await ensureParent(owner, dry);
  await syncRules(owner, cfg, registry, topicId, forwardResult, dry);
  cfg = await ensureAgent(owner, cfg, agent, dry);
  const after = BigInt(await rpc("eth_getBalance", [owner.address, "latest"]));
  console.log(`spent ${Number(before - after) / 1e18} ETH, left ${Number(after) / 1e18}. Owner: ${ETHERSCAN}/address/${owner.address}`);
}
