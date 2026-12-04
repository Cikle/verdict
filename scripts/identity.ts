// Links the agent's Hedera account back to its ERC-8004 identity: sets the account memo to the agent's registry entry
// (the ERC-8004 registration file already lists this account, see registrationUri in scripts/ens-write.ts).
// The memo format is ours, not a standard: "erc8004:<CAIP-10 registry>#<agentId>". Idempotent: sends nothing when it is already set.
// Run: HEDERA_ENV_FILE=<path> npx vite-node scripts/identity.ts --once [--dry-run]
import { existsSync, readFileSync } from "node:fs";
import { AccountId, AccountUpdateTransaction, Client, PrivateKey } from "@hashgraph/sdk";
import { MIRROR } from "../src/hedera";
import { readEnv } from "./env";
import { ERC8004_IDENTITY } from "./ens-write";
import { SEPOLIA_CHAIN_ID } from "./evm";

const args = process.argv.slice(2);
if (!args.includes("--once")) throw new Error("pass --once");
const paths = existsSync("agent.paths") ? readEnv("agent.paths") : {};
const envPath = process.env.HEDERA_ENV_FILE ?? paths.HEDERA_ENV_FILE;
if (!envPath) throw new Error("HEDERA_ENV_FILE is not set");
const env = readEnv(envPath);
const me = AccountId.fromString(env.HEDERA_ACCOUNT_ID!);
const agentId = (JSON.parse(readFileSync("public/ens.json", "utf8")) as { agentId?: string }).agentId;
if (!agentId) throw new Error("no ERC-8004 agentId in public/ens.json");
const memo = `erc8004:eip155:${SEPOLIA_CHAIN_ID}:${ERC8004_IDENTITY}#${agentId}`;

const cur = ((await (await fetch(`${MIRROR}/api/v1/accounts/${me}`)).json()) as { memo?: string }).memo;
console.log(`account ${me} memo now: ${JSON.stringify(cur)}`);
if (cur === memo) console.log("up to date");
else if (args.includes("--dry-run")) console.log(`would set: ${memo}`);
else {
  const client = Client.forTestnet().setOperator(me, PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY!));
  const r = await new AccountUpdateTransaction().setAccountId(me).setAccountMemo(memo).execute(client);
  const rec = await r.getRecord(client);
  console.log(`memo set: ${memo} https://hashscan.io/testnet/transaction/${rec.consensusTimestamp.toString()}`);
  client.close();
}
