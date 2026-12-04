// One x402 purchase of the agent's market line, end to end on Hedera testnet, and the setup it needs.
// Run: HEDERA_ENV_FILE=<path> npx vite-node scripts/x402-pay.ts --once [--url https://<site>/api/market]
// First run: creates the data seller account (same key as the agent, 0 HBAR) and saves it as data_account_id in public/agent.json.
// Without --url it serves functions/api/market.ts on 127.0.0.1:4313 for this one call, so it works before a deploy.
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey } from "@hashgraph/sdk";
import { MIRROR } from "../src/hedera";
import { readEnv } from "./env";
import { buyMarket, payingFetch } from "./x402";

const args = process.argv.slice(2);
if (!args.includes("--once")) throw new Error("pass --once");
const urlIdx = args.indexOf("--url");
const paths = existsSync("agent.paths") ? readEnv("agent.paths") : {};
const envPath = process.env.HEDERA_ENV_FILE ?? paths.HEDERA_ENV_FILE;
if (!envPath) throw new Error("HEDERA_ENV_FILE is not set");
const env = readEnv(envPath);
const me = env.HEDERA_ACCOUNT_ID!;
const AGENT_JSON = "public/agent.json";
const cfg = JSON.parse(readFileSync(AGENT_JSON, "utf8")) as Record<string, string>;

if (!cfg.data_account_id) {
  const key = PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY!);
  const client = Client.forTestnet().setOperator(AccountId.fromString(me), key);
  const r = await (await new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(new Hbar(0)).setAccountMemo("verdict x402 data seller").execute(client)).getReceipt(client);
  client.close();
  cfg.data_account_id = r.accountId!.toString();
  writeFileSync(AGENT_JSON, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`data seller account ${cfg.data_account_id}`);
}

let url = urlIdx >= 0 ? args[urlIdx + 1]! : "";
let close = () => {};
if (!url) {
  const { onRequestGet } = await import("../functions/api/market"); // after the account id is saved: src/x402.ts reads it on import
  const server = createServer(async (req, res) => {
    const r = await onRequestGet({ request: new Request(`http://127.0.0.1:4313${req.url}`, { headers: req.headers as Record<string, string> }) });
    const h: Record<string, string> = {};
    r.headers.forEach((v, k) => (h[k] = v));
    res.writeHead(r.status, h);
    res.end(await r.text());
  });
  await new Promise<void>((ok) => server.listen(4313, "127.0.0.1", ok));
  close = () => server.close();
  url = "http://127.0.0.1:4313/api/market";
}

try {
  const unpaid = await fetch(url);
  console.log(`without payment: HTTP ${unpaid.status}, PAYMENT-REQUIRED ${unpaid.headers.has("PAYMENT-REQUIRED") ? "present" : "missing"}`);
  const { market, tx } = await buyMarket(url, payingFetch(me, env.HEDERA_PRIVATE_KEY!));
  console.log(`paid 0.01 HBAR to ${cfg.data_account_id}, settlement ${tx}`);
  console.log(`market: ${market}`);
  const id = tx.includes("@") ? tx.replace("@", "-").replace(/\.(\d+)$/, "-$1") : tx;
  await new Promise((r) => setTimeout(r, 5000)); // the mirror node lags consensus by a few seconds
  const t = (await (await fetch(`${MIRROR}/api/v1/transactions/${id}`)).json()) as { transactions?: { consensus_timestamp: string; result: string }[] };
  const c = t.transactions?.[0];
  console.log(c ? `${c.result} https://hashscan.io/testnet/transaction/${c.consensus_timestamp}` : `not on the mirror node yet: ${id}`);
} finally {
  close();
}
