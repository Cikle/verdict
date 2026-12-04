import { demoEntry } from "./agent";
import { BAR_MS, fetchCandles } from "./data";
import { parseName, resolveRule, RULE_KEYS, ruleName } from "./ens";
import { famousOnce } from "./famous";
import { fillEns } from "./onchain";
import { describe } from "./describe";
import { runBacktest } from "./backtest";
import { explain, forwardProgressText, forwardStart } from "./explain";
import { errorList, esc, hashChip, pc, table, verdictHtml } from "./format";
import { checkOnChain, consensusToIso, hashscanUrl } from "./hedera";
import { HASH_RE, registryOnce, verifyRuleText, type RegistryEntry, type RegistryResult } from "./registry";
import type { BoardRow } from "./leaderboard";
import { shareUrl } from "./share";
import { MIN_TRADES, runVerdict } from "./twins";
import { registeredText, windowText } from "./view-registry";

const MIN_FORWARD_TRADES = MIN_TRADES;

/** Candles that closed inside the forward window after registration (empty before it starts). */
async function forwardCandles(e: RegistryEntry, nowMs: number) {
  const { rule } = e;
  const from = Math.max(Date.parse(rule.window.start), Date.parse(e.registered_at!));
  const to = Math.min(Date.parse(rule.window.end), nowMs);
  if (to <= from) return [];
  return (await fetchCandles(rule.asset, rule.timeframe, from, to)).filter((c) => c.t >= from && c.t + BAR_MS[rule.timeframe] <= nowMs);
}

/** Trades the rule has made so far in its forward window (no twins run: cheap). */
export async function forwardTrades(e: RegistryEntry, nowMs: number): Promise<number> {
  const k = await forwardCandles(e, nowMs);
  return k.length === 0 ? 0 : runBacktest(e.rule, k).nTrades;
}

/** Leaderboard row: one candle fetch; the twins run only once the window has closed with enough trades. */
export async function forwardRow(e: RegistryEntry, nowMs: number): Promise<BoardRow> {
  const k = await forwardCandles(e, nowMs);
  const closed = nowMs > Date.parse(e.rule.window.end);
  const row: BoardRow = { entry: e, trades: 0, ret: null, hold: null, closed };
  if (k.length > 0) {
    const bt = runBacktest(e.rule, k);
    row.trades = bt.nTrades;
    row.ret = bt.totalReturn;
    row.hold = bt.buyHold;
  }
  if (closed) {
    if (row.trades < MIN_FORWARD_TRADES) row.verdict = "NOT ENOUGH TRADES";
    else {
      const v = runVerdict(e.rule, k, e.hash);
      row.verdict = v.verdict;
      row.percentile = v.percentile;
    }
  }
  return row;
}

/** Forward test for a registered rule: only candles that closed after the registration time. */
export async function forwardResult(e: RegistryEntry, nowMs: number): Promise<RegistryResult | null> {
  const { rule } = e;
  const k = await forwardCandles(e, nowMs);
  if (k.length === 0) return null;
  const r = runVerdict(rule, k, e.hash);
  if (r.real.nTrades < MIN_FORWARD_TRADES) return null;
  return {
    verdict: r.verdict,
    percentile: r.percentile,
    total_return: r.real.totalReturn,
    buy_hold: r.real.buyHold,
    max_drawdown: r.real.maxDrawdown,
    trades: r.real.nTrades,
    twins: r.twins.length,
  };
}

/** No forward result: still running, or the window closed with fewer than MIN_FORWARD_TRADES trades. */
export function pendingHtml(e: RegistryEntry, nowMs: number, trades = 0): string {
  if (nowMs > Date.parse(e.rule.window.end)) {
    return verdictHtml(
      "NOT ENOUGH TRADES",
      `The window has closed with fewer than ${MIN_FORWARD_TRADES} trades. At least ${MIN_FORWARD_TRADES} are needed before a comparison means anything.`,
    );
  }
  return `<p class="verdict">${esc(forwardProgressText(trades, forwardStart(e)))}</p>`;
}

const shareButton = (e: RegistryEntry, r: RegistryResult) =>
  `<p class="share"><button type="button" class="plain" data-copy="${esc(shareUrl(location.origin, e.hash, e.name, r.verdict, r.percentile))}">Copy share link</button></p>`;

const resultHtml = (e: RegistryEntry, r: RegistryResult) =>
  verdictHtml(r.verdict, explain(r.verdict, r.percentile, r.trades, r.twins)) +
  shareButton(e, r) +
  table([
    ["Rule return", pc(r.total_return)],
    ["Buy and hold", pc(r.buy_hold)],
    ["Max drawdown", pc(-r.max_drawdown)],
    ["Trades", String(r.trades)],
    ["Twins", r.twins.toLocaleString("en-US")],
  ]);

/** Registered rules: the forward test needs live candles, so the page shows first and the result follows. */
async function fillForward(e: RegistryEntry, slot: HTMLElement) {
  try {
    const r = await forwardResult(e, Date.now());
    const now = Date.now();
    slot.innerHTML = r ? resultHtml(e, r) : pendingHtml(e, now, await forwardTrades(e, now));
  } catch (err) {
    slot.innerHTML = errorList([(err as Error).message]);
  }
}

function chainHtml(e: RegistryEntry): string {
  const h = e.hedera!;
  return (
    `<p class="sentence">Registered on Hedera testnet at ${esc(registeredText(e))} (topic ${esc(h.topic_id)}, message #${h.seq}). ` +
    `<a href="${esc(hashscanUrl(h))}" target="_blank" rel="noopener">See it on HashScan</a></p>` +
    `<button id="chain" type="button">Check on Hedera</button><p class="muted">Asks Hedera directly whether that message holds this rule's hash.</p><div id="chain-out" aria-live="polite"></div>`
  );
}

/** The agent's demo rule: not in the registry, no stored result, but it has an ENS name. */
const isDemo = (e: RegistryEntry) => !e.hedera && !e.result && !e.example;

function entryHtml(e: RegistryEntry): string {
  const head =
    `<h1>${esc(e.name)}${e.example ? ' <span class="tag">example</span>' : ""}</h1>` +
    (isDemo(e)
      ? `<p class="lead">The agent's demo rule. It is not registered on Hedera; its backtest result is in the ENS record <code>verdict.result</code> below.</p>`
      : `<p class="lead">One rule, its result against luck, and the proof it was not changed after the test${e.hedera ? " (Hedera timestamp, ENS name)" : ""}.</p>`);
  const verdict = e.hedera
    ? `<p class="loading">Running the forward test on candles since ${esc(forwardStart(e).slice(0, 10))}...</p>`
    : e.result
      ? resultHtml(e, e.result)
      : "";
  const body =
    `<h2>The rule</h2>` +
    (e.hedera ? chainHtml(e) : "") +
    `<p class="sentence">${esc(describe(e.rule))}</p>` +
    table([
      ["Window", windowText(e)],
      ["Registered", isDemo(e) ? "no (demo rule)" : registeredText(e)],
    ]) +
    (e.hedera || isDemo(e) ? `<div id="ens-name" aria-live="polite"></div>` : `<p class="muted">Example, not registered: no ENS name.</p>`) +
    `<h2>Rule hash</h2><p>${hashChip(e.hash)}</p><p class="hashfull">${e.hash}</p>` +
    `<h2>Rule JSON</h2><pre>${esc(JSON.stringify(e.rule, null, 2))}</pre>`;
  return head + `<div id="fwd" aria-live="polite">${verdict}</div>` + body;
}

async function wireChain(e: RegistryEntry, fetchFn: typeof fetch = fetch) {
  document.getElementById("chain")?.addEventListener("click", async () => {
    const o = document.getElementById("chain-out")!;
    o.textContent = "Checking...";
    let topic = "";
    try {
      topic = ((await (await fetchFn("./hedera.json")).json()) as { topic_id?: string }).topic_id ?? "";
    } catch {
      /* topic stays empty, the check reports a mismatch */
    }
    const c = await checkOnChain({ hash: e.hash, hedera: e.hedera! }, topic);
    let when = "";
    try {
      when = consensusToIso(c.consensus_timestamp ?? "").replace("T", " ").slice(0, 19);
    } catch {
      if (c.state === "match") c.state = "error"; // an unreadable timestamp is never shown as a match
    }
    o.innerHTML =
      c.state === "match"
        ? `<p class="verdict pass">Match</p><p class="explain">The message on Hedera holds this hash. Consensus time: ${esc(when)} UTC.</p>`
        : c.state === "mismatch"
          ? `<p class="verdict">No match</p><p class="explain">The message on Hedera does not hold this hash, or is not on the registry topic.</p>`
          : c.state === "not_found"
            ? `<p class="verdict">No match</p><p class="explain">The mirror node has no such message yet. It can lag a few seconds.</p>`
            : `<p class="verdict">Could not check</p><p class="explain">The mirror node did not answer. Try again.</p>`;
  });
}

/** #/v/<ENS name>: resolve the name's verdict.rule live on Sepolia, then show that rule's page. */
export async function renderVerdictName(app: HTMLElement, name: string) {
  const route = location.hash;
  app.innerHTML = `<h1>Verdict</h1><p class="loading">Resolving ${esc(name)} on Sepolia...</p>`;
  let r: Awaited<ReturnType<typeof resolveRule>>;
  try {
    r = await resolveRule(name);
  } catch (e) {
    r = { error: `Couldn't read ENS right now (${(e as Error).message}). Try again in a minute` };
  }
  if (location.hash !== route) return; // the reader moved on
  if ("error" in r) app.innerHTML = `<h1>Verdict</h1>${errorList([`${r.error}.`])}`;
  else await renderVerdict(app, r.hash, name);
}

export async function renderVerdict(app: HTMLElement, hash: string, from?: string) {
  if (!HASH_RE.test(hash)) {
    const name = parseName(hash);
    if (name && !/^[0-9a-f]*$/.test(name)) return renderVerdictName(app, name);
    app.innerHTML = `<h1>Verdict</h1>${errorList(["That is not a rule hash or an ENS name. A hash is 64 characters, 0-9 and a-f; a name looks like r-2b56d543.verdict.eth."])}`;
    return;
  }
  const resolved = from
    ? `<p class="sentence">Resolved from <a href="https://sepolia.app.ens.domains/${esc(from)}?tab=records" target="_blank" rel="noopener">${esc(from)}</a>: its <code>verdict.rule</code> record on Sepolia names this rule.</p>`
    : "";
  app.innerHTML = `<p class="loading">Loading the registry...</p>`;
  let head: string;
  let entry: RegistryEntry | undefined;
  try {
    const known = [...(await registryOnce()), ...(await famousOnce().catch(() => [])), await demoEntry()];
    const e = (entry = known.find((x) => x.hash === hash));
    head = e
      ? entryHtml(e)
      : `<h1>Verdict</h1><p>No rule with this hash is in the registry.</p><h2>Rule hash</h2><p>${hashChip(hash)}</p><p class="hashfull">${hash}</p>`;
  } catch (err) {
    head = `<h1>Verdict</h1>${errorList([(err as Error).message])}<p class="hash">${hash}</p>`;
  }
  app.innerHTML =
    head.replace("</h1>", "</h1>" + resolved) +
    `<h2>Check a rule against this hash</h2><p class="lead">Paste a rule's JSON to check it is the rule behind this hash. Spacing and key order do not matter.</p>` +
    `<textarea id="verify-text" rows="10" spellcheck="false" aria-label="Rule JSON to verify"></textarea>` +
    `<button id="verify" type="button" class="primary">Verify</button>` +
    `<div id="verify-out" aria-live="polite"></div>`;
  if (entry && (entry.hedera || isDemo(entry))) {
    if (entry.hedera) {
      wireChain(entry);
      void fillForward(entry, document.getElementById("fwd")!);
    }
    void fillEns(document.getElementById("ens-name")!, ruleName(entry.hash), RULE_KEYS, "ENS name");
  }
  document.getElementById("verify")!.addEventListener("click", async () => {
    const res = await verifyRuleText((document.getElementById("verify-text") as HTMLTextAreaElement).value, hash);
    const o = document.getElementById("verify-out")!;
    o.innerHTML =
      res.state === "invalid"
        ? errorList(res.errors)
        : res.state === "match"
          ? `<p class="verdict pass">Match</p><p class="explain">This JSON hashes to the hash above.</p>`
          : `<p class="verdict">No match</p><p class="explain">This JSON hashes to a different value:</p><p class="hash">${res.hash}</p>`;
  });
}
