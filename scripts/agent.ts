// The Verdict agent: recompute each rule's verdict, read its live signal, ask Claude, apply the guardrails in code,
// swap on SaucerSwap (Hedera testnet) and post every decision to an HCS topic. A registry rule is traded only if its ENS
// name r-<hash8>.verdict.eth resolves on Sepolia to that rule's hash (ensListed below).
// Run: HEDERA_ENV_FILE=<path> ANTHROPIC_KEY_FILE=<path> npx vite-node scripts/agent.ts [--once] [--dry-run] [--demo]
// --dry-run: no swap, no HCS post. --demo: also run the demo rule (labelled demo in every message). --demo-at <ISO>, --request <HBAR>: see below.
// Without --once it runs hourly.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import {
  AccountAllowanceApproveTransaction,
  AccountId,
  Client,
  ContractExecuteTransaction,
  ContractFunctionParameters,
  ContractId,
  Hbar,
  PrivateKey,
  ReceiptStatusError,
  TokenAssociateTransaction,
  TokenId,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  type TransactionId,
} from "@hashgraph/sdk";
import { AGENT_PROMPT, DECISION_SCHEMA, DEMO, approvalsOf, decisionText, encodeLog, executeApproved, factsMessage, fetchLog, fetchTopic, guard, liveSignal, positionOf, spentSince, type Decision, type Facts, type LogEntry, type Logged } from "../src/agent";
import { applyReview, criticEntry, review, type CriticState, type Review } from "../src/critic";
import { BAR_MS, fetchCandles, sliceWindow } from "../src/data";
import { ruleHash } from "../src/hash";
import { MIRROR, SAUCER, marketText, routerQuote } from "../src/hedera";
import { loadRegistry, type RegistryEntry } from "../src/registry";
import { resolveText, ruleName, ruleNameMismatch } from "../src/ens";
import type { Rule } from "../src/rule";
import { runVerdict } from "../src/twins";
import { forwardProgressText, forwardStart } from "../src/explain";
import { forwardResult, forwardTrades } from "../src/view-verdict";
import { readEnv } from "./env";
import { updateAgentRecords } from "./ens-write";
import { ETHERSCAN, rawKey } from "./evm";
import { SITE } from "./ens-write";
import { buyMarket, payingFetch } from "./x402";

const MARKET_URL = process.env.MARKET_URL ?? `${SITE}/api/market`;

// SaucerSwap V1 on Hedera testnet. Source: https://docs.saucerswap.finance/developerx/contract-deployments (testnet section).
// Checked before every swap: the quote must come back from the router through the mirror node, or the agent holds.
const ROUTER = ContractId.fromString(SAUCER.router); // SaucerSwapV1RouterV3
const WHBAR = TokenId.fromString(SAUCER.whbar);
const TOKEN = TokenId.fromString(SAUCER.sauce); // SAUCE (testnet), the asset the agent buys with HBAR
const SLIPPAGE = 0.05;

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const once = args.includes("--once");
// --demo-at <ISO time>: read the demo rule's signal at that past bar instead of now (logged as `at`). The verdict and the swap stay real.
const atIdx = args.indexOf("--demo-at");
const demoAt = atIdx >= 0 ? Date.parse(args[atIdx + 1] ?? "") : null;
// --request <HBAR>: owner test of the approval path. The demo rule's answer is this buy instead of Claude's, logged as such;
// guard() still decides, so above MAX_TRADE_HBAR it becomes a request that waits for `npm run approve`.
const reqIdx = args.indexOf("--request");
const request = reqIdx >= 0 ? Number(args[reqIdx + 1]) : null;
if (request !== null && !(request > 0)) fail("--request needs a size in HBAR");
const demo = args.includes("--demo") || demoAt !== null || request !== null;
const AGENT_JSON = "public/agent.json";

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}
const paths = existsSync("agent.paths") ? readEnv("agent.paths") : {}; // optional gitignored file: the two paths, no secrets
const envPath = process.env.HEDERA_ENV_FILE ?? paths.HEDERA_ENV_FILE ?? fail("HEDERA_ENV_FILE is not set");
const keyPath = process.env.ANTHROPIC_KEY_FILE ?? paths.ANTHROPIC_KEY_FILE ?? fail("ANTHROPIC_KEY_FILE is not set");
if (demoAt !== null && !(demoAt > Date.parse(DEMO.rule.window.start) && demoAt <= Date.parse(DEMO.rule.window.end)))
  fail("--demo-at needs an ISO time inside the demo rule's window");
const env = readEnv(envPath);
for (const k of ["HEDERA_ACCOUNT_ID", "HEDERA_PRIVATE_KEY"]) if (!env[k]) fail(`${k} is missing in the env file`);
const me = AccountId.fromString(env.HEDERA_ACCOUNT_ID!);
const key = PrivateKey.fromStringECDSA(env.HEDERA_PRIVATE_KEY!);
const client = Client.forTestnet().setOperator(me, key);
const claude = new Anthropic({ apiKey: readFileSync(keyPath, "utf8").trim() });

const sol = (id: { toSolidityAddress(): string }) => "0x" + id.toSolidityAddress();
// Swap output goes to the account's EVM alias: SaucerSwap's token transfer to the long-zero address reverted ("Safe token transfer failed!").
const recipient = "0x" + key.publicKey.toEvmAddress();
/** Last uint256 of an ABI-encoded uint256[] return value (getAmountsOut and the swap functions). */
const lastAmount = (hex: string) => {
  const h = hex.replace(/^0x/, "");
  return h.length < 64 ? 0n : BigInt("0x" + h.slice(-64));
};
const mirrorTx = (t: TransactionId) => t.toString().replace("@", "-").replace(/\.(\d+)$/, "-$1");

async function mirror<T>(path: string): Promise<T> {
  const res = await fetch(MIRROR + path);
  if (!res.ok) throw new Error(`mirror node HTTP ${res.status} for ${path}`);
  return (await res.json()) as T;
}

const quote = (amountIn: bigint, path: string[]) => routerQuote(amountIn, path);

async function account(): Promise<{ hbar: number; token: number | null }> {
  const b = await mirror<{ balances: { balance: number }[] }>(`/api/v1/balances?account.id=${me}`);
  const t = await mirror<{ tokens: { balance: number }[] }>(`/api/v1/accounts/${me}/tokens?token.id=${TOKEN}`);
  return { hbar: (b.balances[0]?.balance ?? 0) / 1e8, token: t.tokens[0]?.balance ?? null }; // token null = not associated
}

/** Execute a guarded decision. Returns the tx id and the token amount bought or sold. */
const UNCONFIRMED = "amount unconfirmed: minimum out";

async function swap(d: Decision, associated: boolean): Promise<{ tx: string; amt: number; note?: string }> {
  const deadline = Math.floor(Date.now() / 1000) + 600;
  if (d.action === "buy") {
    if (!associated) await (await new TokenAssociateTransaction().setAccountId(me).setTokenIds([TOKEN]).execute(client)).getReceipt(client);
    const tiny = BigInt(Math.round(d.size * 1e8));
    const min = (await quote(tiny, [sol(WHBAR), sol(TOKEN)])) * BigInt(Math.round((1 - SLIPPAGE) * 1000)) / 1000n;
    const p = new ContractFunctionParameters().addUint256(Number(min)).addAddressArray([sol(WHBAR), sol(TOKEN)]).addAddress(recipient).addUint256(deadline);
    const r = await new ContractExecuteTransaction().setContractId(ROUTER).setGas(1_000_000).setPayableAmount(Hbar.fromTinybars(Number(tiny))).setFunction("swapExactETHForTokens", p).execute(client);
    const tx = mirrorTx(r.transactionId); // keep the id before awaiting the record: the buy has executed
    try {
      const rec = await r.getRecord(client);
      return { tx, amt: Number(lastAmount(Buffer.from(rec.contractFunctionResult?.bytes ?? []).toString("hex"))) };
    } catch (e) {
      if (e instanceof ReceiptStatusError) throw e; // the buy reverted: it must not be logged as executed
      return { tx, amt: Number(min), note: UNCONFIRMED }; // record unavailable: log the minimum out
    }
  }
  const amt = d.size;
  const min = (await quote(BigInt(amt), [sol(TOKEN), sol(WHBAR)])) * BigInt(Math.round((1 - SLIPPAGE) * 1000)) / 1000n;
  await (await new AccountAllowanceApproveTransaction().approveTokenAllowance(TOKEN, me, AccountId.fromString(ROUTER.toString()), amt).execute(client)).getReceipt(client);
  const p = new ContractFunctionParameters().addUint256(amt).addUint256(Number(min)).addAddressArray([sol(TOKEN), sol(WHBAR)]).addAddress(recipient).addUint256(deadline);
  try {
    const r = await new ContractExecuteTransaction().setContractId(ROUTER).setGas(1_000_000).setFunction("swapExactTokensForETH", p).execute(client);
    await r.getReceipt(client);
    return { tx: mirrorTx(r.transactionId), amt };
  } catch (e) {
    // Don't leave the router with an open allowance.
    try {
      await (await new AccountAllowanceApproveTransaction().approveTokenAllowance(TOKEN, me, AccountId.fromString(ROUTER.toString()), 0).execute(client)).getReceipt(client);
    } catch {
      // the reset failing must not replace the swap error
    }
    throw e;
  }
}

async function decide(f: Facts, now: number): Promise<Decision> {
  try {
    const msg = await claude.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 1000,
      output_config: { effort: "low", format: { type: "json_schema", schema: DECISION_SCHEMA } },
      system: AGENT_PROMPT,
      messages: [{ role: "user", content: factsMessage(f) }],
    });
    const text = msg.content.find((b) => b.type === "text");
    return guard(text && text.type === "text" ? JSON.parse(text.text) : null, f, now);
  } catch (e) {
    return { ...guard(null, f, now), guard: `model call failed (${(e as Error).message.slice(0, 80)})` };
  }
}

interface Target {
  name: string;
  hash: string;
  rule: Rule;
  demo: boolean;
  registered_at?: string | null;
  hedera?: unknown;
}

async function verdictOf(t: Target, now: number): Promise<Pick<Facts, "verdict" | "percentile" | "trades" | "note"> & { fwd?: string }> {
  if (t.hedera) {
    const e = { name: t.name, hash: t.hash, rule: t.rule, registered_at: t.registered_at ?? null };
    const r = await forwardResult(e, now);
    if (r) return { verdict: r.verdict, percentile: r.percentile, trades: r.trades, note: "forward test" };
    const trades = await forwardTrades(e, now);
    const fwd = now <= Date.parse(t.rule.window.end)
      ? forwardProgressText(trades, forwardStart(e))
      : `Forward window closed ${t.rule.window.end.slice(0, 10)} with ${trades} trades (needs 5)`;
    return { verdict: "NOT ENOUGH TRADES", percentile: 0, trades, note: fwd, fwd };
  }
  const { start, end } = t.rule.window;
  const k = sliceWindow(await fetchCandles(t.rule.asset, t.rule.timeframe, Date.parse(start), Date.parse(end)), t.rule.window);
  const v = runVerdict(t.rule, k, t.hash);
  return { verdict: v.verdict, percentile: v.percentile, trades: v.real.nTrades, note: `backtest ${start.slice(0, 10)} to ${end.slice(0, 10)}${t.demo ? ", demo rule" : ""}` };
}

async function signalOf(rule: Rule, at: number) {
  const bar = BAR_MS[rule.timeframe];
  const k = (await fetchCandles(rule.asset, rule.timeframe, at - 400 * bar, at)).filter((c) => c.t + bar <= at); // bars closed by `at` only
  return liveSignal(rule, k);
}

/** The topic saved under `field` in public/agent.json, created on first use (not in a dry run). */
async function topicId(field: "topic_id" | "critic_topic_id", memo: string): Promise<string | null> {
  const saved: Record<string, string> = existsSync(AGENT_JSON) ? JSON.parse(readFileSync(AGENT_JSON, "utf8")) : { network: "testnet" };
  if (saved[field] || dry) return saved[field] ?? null;
  // The submit key means only this account can post to the topic.
  const r = await (await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey).execute(client)).getReceipt(client);
  const id = r.topicId!.toString();
  writeFileSync(AGENT_JSON, JSON.stringify({ ...saved, [field]: id }, null, 2) + "\n");
  console.log(`${field} ${id}`);
  return id;
}

/** The critic's own read of the state for one decision: the HCS log from the mirror node, balances, a fresh verdict and signal.
 *  `local` are this run's swaps, which the mirror node may not show yet. Holds need no read. */
async function criticState(t: Target, topic: string | null, now: number, signalAt: number, local: Logged[]): Promise<CriticState> {
  const [mirrorLog, acct, v, signal] = await Promise.all([topic ? fetchLog(topic, true) : [], account(), verdictOf(t, now), signalOf(t.rule, signalAt)]);
  const log = [...mirrorLog, ...local.filter((e) => !mirrorLog.some((m) => m.tx === e.tx))];
  return { verdict: v.verdict, signal, position: positionOf(log, t.hash), tokens: acct.token ?? 0, spent: spentSince(log, now - (now % 86_400_000)), hbar: acct.hbar };
}

/** Run the critic on one decision and post its call. A trade it cannot check or log is vetoed; a hold goes on without a review. */
async function critique(t: Target, d: Decision, topic: string | null, ctopic: string | null, now: number, signalAt: number, local: Logged[]) {
  let rv: Review;
  try {
    rv = review(d, d.action === "hold" ? undefined : await criticState(t, topic, now, signalAt, local));
  } catch (e) {
    rv = { call: "veto", why: `critic could not read the state (${(e as Error).message.slice(0, 80)})` };
  }
  const ce = criticEntry(t.hash, d, rv);
  console.log(`${t.hash.slice(0, 8)} critic: ${ce.call} ${ce.of}: ${ce.why}`);
  if (dry || !ctopic) return { rv, seq: undefined };
  try {
    const rec = await new TopicMessageSubmitTransaction().setTopicId(ctopic).setMessage(JSON.stringify(ce)).execute(client).then((r) => r.getRecord(client));
    console.log(`  critic logged #${rec.receipt.topicSequenceNumber} https://hashscan.io/testnet/transaction/${rec.consensusTimestamp.toString()}`);
    return { rv, seq: Number(rec.receipt.topicSequenceNumber) };
  } catch (e) {
    if (d.action === "hold") return { rv, seq: undefined };
    return { rv: { call: "veto" as const, why: `critic review not logged (${(e as Error).message.slice(0, 80)})` }, seq: undefined };
  }
}

/**
 * ENS is the source of truth for which rules the agent may trade: registry.json only lists candidates, and each one's
 * r-<hash8>.verdict.eth must resolve on Sepolia with verdict.rule equal to its hash. Anything else is refused (fail closed).
 */
async function ensListed(list: RegistryEntry[]): Promise<RegistryEntry[]> {
  let records: string[];
  try {
    records = await Promise.all(list.map((e) => resolveText(ruleName(e.hash), "verdict.rule")));
  } catch (e) {
    console.log(`ENS read failed, no registry rule is traded this run: ${(e as Error).message.slice(0, 120)}`);
    return [];
  }
  return list.filter((e, i) => {
    const why = ruleNameMismatch(e.hash, records[i]!);
    console.log(why ? `refuse ${e.hash.slice(0, 8)} "${e.name}": ${why}` : `ENS ${ruleName(e.hash)} -> ${e.hash.slice(0, 8)}: ok`);
    return !why;
  });
}

async function run() {
  const now = Date.now();
  const list = await ensListed(await loadRegistry((async () => new Response(readFileSync("public/registry.json", "utf8"))) as unknown as typeof fetch));
  const targets: Target[] = list.map((e) => ({ name: e.name, hash: e.hash, rule: e.rule, demo: false, registered_at: e.registered_at, hedera: e.hedera }));
  if (demo) targets.push({ ...DEMO, hash: await ruleHash(DEMO.rule), demo: true });

  const topic = await topicId("topic_id", "verdict agent decisions v1");
  const ctopic = await topicId("critic_topic_id", "verdict critic reviews v1");
  const { log, approvals } = topic ? await fetchTopic(topic, true) : { log: [], approvals: [] }; // a failed read stops the run: the limits need the log
  const requests = approvalsOf(log, approvals, now);
  // Close requests that ran out their 24 h, once each.
  for (const r of requests) {
    if (r.status !== "expired" || r.closed || dry || !topic) continue;
    const x: LogEntry = { v: 1, rule: r.rule, name: r.name, verdict: r.ref.verdict, pct: r.ref.pct, signal: r.ref.signal, action: "hold", size: 0, reason: `Large order ${r.id} (${r.size} HBAR) ${r.approved ? "was approved but could not run within the limits before it expired" : "expired without approval"}.`, ref: r.id, expired: true, ...(r.ref.demo ? { demo: true } : {}) };
    try {
      await (await new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(encodeLog(x)).execute(client)).getReceipt(client);
      console.log(`${r.rule.slice(0, 8)} large order ${r.id} expired, logged`);
    } catch (e) {
      console.error(`could not log the expiry of ${r.id}: ${(e as Error).message.slice(0, 120)}`); // retried next run
    }
  }
  let spent = spentSince(log, now - (now % 86_400_000));
  // Live Hedera data for the model; context only, the limits do not use it. Bought over x402 (0.01 HBAR); if that fails,
  // read free from the mirror node and say so in the line; if both fail, leave it out. Bought before the balance read,
  // so the reserve check sees the payment.
  const market = dry
    ? await marketText().catch(() => undefined)
    : await (async () => buyMarket(MARKET_URL, payingFetch(me.toString(), env.HEDERA_PRIVATE_KEY!)))() // async: a throw in setup also falls back
        .then(({ market, tx }) => (console.log(`market line bought over x402, settlement ${tx}`), market))
        .catch(async (e: Error) => {
          console.warn(`warning: x402 purchase failed (${e.message.slice(0, 120)}), reading the mirror node directly`);
          return marketText().then((m) => `${m} [free read, x402 purchase failed]`).catch(() => undefined);
        });
  let acct = await account();
  let last: Record<string, string> | null = null; // the last logged decision, written to ENS once at the end

  for (const t of targets) {
    const at = t.demo && demoAt !== null ? new Date(demoAt).toISOString() : undefined;
    const { fwd, ...v } = await verdictOf(t, now);
    const f: Facts = {
      name: t.name,
      hash: t.hash,
      demo: t.demo,
      ...v,
      ...(at ? { note: `${v.note}; signal replayed at ${at}, not live`, signal_at: at } : {}),
      signal: await signalOf(t.rule, demoAt !== null && t.demo ? demoAt : now),
      position: Math.min(positionOf(log, t.hash), acct.token ?? 0),
      balance_hbar: acct.hbar,
      spent_today_hbar: spent,
      ...(market ? { market } : {}),
    };
    const open = requests.filter((r) => r.rule === t.hash);
    const approved = open.find((r) => r.status === "approved");
    if (!approved && open.some((r) => r.status === "pending")) {
      console.log(`${t.hash.slice(0, 8)} large order ${open.find((r) => r.status === "pending")!.id} waits for approval, no new decision`);
      continue; // one open request per rule: no hourly repeats while the owner has not answered
    }
    const proposed = approved
      ? executeApproved(approved, f)
      : t.demo && request !== null
        ? guard({ action: "buy", size: request, reason: `Owner test of the approval flow: a ${request} HBAR buy, not Claude's answer.` }, f, now)
        : await decide(f, now);
    // The critic reviews before any money moves; a veto makes the trade a hold.
    const c = await critique(t, proposed, topic, ctopic, now, demoAt !== null && t.demo ? demoAt : now, log.filter((e) => e.seq === 0));
    const d = applyReview(proposed, c.rv);
    const entry: LogEntry = { v: 1, rule: t.hash, name: t.name.slice(0, 60), verdict: f.verdict, pct: f.percentile, signal: f.signal, action: d.action, size: d.size, reason: d.reason, ...(fwd ? { fwd } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.approval ? { approval: d.approval } : {}), ...(d.ref ? { ref: d.ref } : {}), ...(t.demo ? { demo: true } : {}), ...(at ? { at } : {}), ck: c.rv.call, ...(c.seq !== undefined ? { cs: c.seq } : {}) };
    if (d.action !== "hold" && !dry) {
      try {
        // Check the message fits before any money moves (worst-case tx and amt), so the post after the swap can't fail on size.
        encodeLog({ ...entry, guard: d.guard ? `${d.guard}; ${UNCONFIRMED}` : UNCONFIRMED, tx: "0.0.9999999999-9999999999-999999999", amt: Number.MAX_SAFE_INTEGER });
        const { note, ...s } = await swap(d, acct.token !== null);
        Object.assign(entry, s);
        if (note) entry.guard = d.guard ? `${d.guard}; ${note}` : note;
        if (d.action === "buy") spent += d.size;
        log.push({ ...entry, seq: 0, ts: String(now / 1000) });
      } catch (e) {
        entry.guard = `swap failed: ${(e as Error).message.slice(0, 120)}`;
      }
    }
    console.log(`${t.hash.slice(0, 8)} ${f.verdict} signal=${f.signal} -> ${entry.action} ${entry.size}${entry.tx ? ` tx ${entry.tx}` : ""}${entry.guard ? ` [${entry.guard}]` : ""}: ${entry.reason}`);
    if (!dry && topic) {
      try {
        const r = await (await new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(encodeLog(entry)).execute(client)).getReceipt(client);
        console.log(`  logged #${r.topicSequenceNumber} https://hashscan.io/testnet/topic/${topic}`);
        if (!t.demo) last = { "agent.decision": decisionText(entry), "agent.hcs": `${topic}#${r.topicSequenceNumber}` }; // agent.decision tracks the registry rules, not the demo
      } catch (e) {
        if (!entry.tx) throw e; // nothing was swapped: the limits are still right, the loop retries
        // A swap with no log line would undercount position and daily spend on the next run: stop.
        console.error(`swap ${entry.tx} went through but logging it failed: ${(e as Error).message}`);
        process.exit(1);
      }
    }
    if (entry.tx) {
      // After the swap is logged: a failed refresh must not mark the swap failed, but stale balances would break the limits, so stop.
      try {
        acct = await account();
      } catch (e) {
        console.error(`swap ${entry.tx} is logged but the balance refresh failed: ${(e as Error).message}`);
        process.exit(1);
      }
    }
  }
  if (last) {
    // Best effort: ENS is a view of the Hedera log, a failure here never touches the log or the trades.
    try {
      const hash = await updateAgentRecords(rawKey(env.HEDERA_PRIVATE_KEY!), last);
      console.log(`ENS agent.verdict.eth: ${last["agent.decision"]} ${ETHERSCAN}/tx/${hash}`);
    } catch (e) {
      console.warn(`warning: ENS agent records not updated: ${(e as Error).message.slice(0, 160)}`);
    }
  }
}

if (once) await run();
else
  for (;;) {
    await run().catch((e: Error) => console.error(`run failed: ${e.message}`)); // the next hourly run tries again
    await new Promise((r) => setTimeout(r, 3_600_000));
  }
client.close();
