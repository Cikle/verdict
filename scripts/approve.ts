// Approve a large order the agent is holding: posts {v:1, approve: <id>} to the agent's HCS topic with the operator key.
// The topic's submit key is that key, so only the owner can post it. Hedera testnet only.
// Run: HEDERA_ENV_FILE=<path> npm run approve -- <request id>     (--check: look the request up, post nothing)
import { existsSync, readFileSync } from "node:fs";
import { AccountId, Client, PrivateKey, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import { approvalsOf, encodeApprove, fetchTopic } from "../src/agent";
import { readEnv } from "./env";

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}
const args = process.argv.slice(2);
const check = args.includes("--check");
const id = args.find((a) => !a.startsWith("--")) ?? fail("Usage: npm run approve -- <request id>");
if (!/^[0-9a-f]{8}$/.test(id)) fail("A request id is 8 hex characters, as shown on #/agent.");

const paths = existsSync("agent.paths") ? readEnv("agent.paths") : {};
const envPath = process.env.HEDERA_ENV_FILE ?? paths.HEDERA_ENV_FILE ?? fail("HEDERA_ENV_FILE is not set");
const env = readEnv(envPath);
for (const k of ["HEDERA_ACCOUNT_ID", "HEDERA_PRIVATE_KEY"]) if (!env[k]) fail(`${k} is missing in the env file`);

const topic = existsSync("public/agent.json") ? (JSON.parse(readFileSync("public/agent.json", "utf8")) as { topic_id?: string }).topic_id : undefined;
if (!topic) fail("public/agent.json has no topic_id.");

const { log, approvals } = await fetchTopic(topic, true);
const req = approvalsOf(log, approvals, Date.now()).find((r) => r.id === id);
if (!req) fail(`No large order ${id} in topic ${topic}.`);
console.log(`${req.id}: ${req.name}, ${req.size} HBAR, ${req.status}`);
if (req.status !== "pending") fail(req.status === "approved" ? "Already approved, the next agent run executes it." : `Nothing to approve: it is ${req.status}.`);
if (check) process.exit(0);

const client = Client.forTestnet().setOperator(AccountId.fromString(env.HEDERA_ACCOUNT_ID!), PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY!));
const r = await (await new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(encodeApprove(id)).execute(client)).getReceipt(client);
console.log(`approved #${r.topicSequenceNumber} https://hashscan.io/testnet/topic/${topic}/message/${r.topicSequenceNumber}`);
client.close();
