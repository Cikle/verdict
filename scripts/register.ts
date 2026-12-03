// Pre-register a rule on Hedera testnet (HCS) and add it to public/registry.json.
// Run: HEDERA_ENV_FILE=<path> npx vite-node scripts/register.ts <rule.json> "<name>" [--dry-run]
// The env file holds HEDERA_ACCOUNT_ID=... and HEDERA_PRIVATE_KEY=... (ECDSA hex). The key is never printed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { AccountId, Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { ruleHash } from "../src/hash";
import { MIRROR, consensusToIso, encodeMessage, isHederaInfo, registerCheck, type HederaInfo } from "../src/hedera";
import type { RegistryEntry } from "../src/registry";
import { validateRule } from "../src/validate";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const [ruleFile, name] = args.filter((a) => a !== "--dry-run");
function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}
if (!ruleFile || !name) fail('usage: npx vite-node scripts/register.ts <rule.json> "<name>" [--dry-run]');

const parsed: unknown = JSON.parse(readFileSync(ruleFile!, "utf8"));
const v = validateRule(parsed);
if (!v.ok) fail(`Invalid rule:\n${v.errors.join("\n")}`);
const rule = v.rule;
const hash = await ruleHash(rule);
const REGISTRY = "public/registry.json";
const early = registerCheck(rule, hash, JSON.parse(readFileSync(REGISTRY, "utf8")) as RegistryEntry[], Date.now());
if (early) fail(early);
const message = encodeMessage(hash);
const HEDERA_JSON = "public/hedera.json";
const saved = existsSync(HEDERA_JSON) ? (JSON.parse(readFileSync(HEDERA_JSON, "utf8")) as { topic_id?: string }) : {};

if (dry) {
  console.log(`dry run: nothing is sent`);
  console.log(`rule hash: ${hash}`);
  console.log(saved.topic_id ? `topic: ${saved.topic_id} (reused)` : `topic: would create one (memo "verdict rule registry v1")`);
  console.log(`message: ${message}`);
  console.log(`registry: would append "${name}" with example: false`);
  process.exit(0);
}

function readEnv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}
const envPath = process.env.HEDERA_ENV_FILE;
if (!envPath) fail("HEDERA_ENV_FILE is not set");
const env = readEnv(envPath!);
for (const k of ["HEDERA_ACCOUNT_ID", "HEDERA_PRIVATE_KEY"]) if (!env[k]) fail(`${k} is missing in the env file`);

const client = Client.forTestnet().setOperator(AccountId.fromString(env.HEDERA_ACCOUNT_ID!), PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY!));

let topic_id = saved.topic_id;
if (!topic_id) {
  const r = await (await new TopicCreateTransaction().setTopicMemo("verdict rule registry v1").execute(client)).getReceipt(client);
  topic_id = r.topicId!.toString();
  writeFileSync(HEDERA_JSON, JSON.stringify({ network: "testnet", topic_id }, null, 2) + "\n");
  console.log(`created topic ${topic_id}`);
}

const receipt = await (await new TopicMessageSubmitTransaction().setTopicId(topic_id).setMessage(message).execute(client)).getReceipt(client);
const seq = Number(receipt.topicSequenceNumber);
console.log(`submitted message #${seq}`);
client.close();

// The mirror node lags a few seconds behind consensus.
let consensus_timestamp = "";
for (let i = 0; i < 10 && !consensus_timestamp; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  try {
    const res = await fetch(`${MIRROR}/api/v1/topics/${topic_id}/messages/${seq}`);
    if (res.ok) consensus_timestamp = ((await res.json()) as { consensus_timestamp: string }).consensus_timestamp;
  } catch {
    /* network error: retry */
  }
}
if (!consensus_timestamp) fail(`Message #${seq} on topic ${topic_id} is not on the mirror node yet; add it to the registry by hand.`);

const hedera: HederaInfo = { topic_id, seq, consensus_timestamp };
if (!isHederaInfo(hedera)) fail("The mirror node returned an unexpected timestamp.");
const entry: RegistryEntry = { name: name!, hash, registered_at: consensusToIso(consensus_timestamp), example: false, hedera, rule };
const list = JSON.parse(readFileSync(REGISTRY, "utf8")) as RegistryEntry[];
const late = registerCheck(rule, hash, list, Date.parse(entry.registered_at!));
if (late) fail(`Message #${seq} on topic ${topic_id} was submitted, but the rule cannot be registered: ${late}. Not added to the registry.`);
list.push(entry);
writeFileSync(REGISTRY, JSON.stringify(list, null, 2) + "\n");
console.log(`registered ${hash.slice(0, 12)} at ${entry.registered_at}`);
