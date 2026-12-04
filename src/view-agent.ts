import { DEMO, MAX_DAY_HBAR, MAX_TRADE_HBAR, RESERVE_HBAR, approvalsOf, fetchLog, fetchTopic, fetchTrades, guard, guardSteps, liveSignal, readDecide, type ApprovalRow, type DecideResponse, type Decision, type Facts, type Logged, type Signal } from "./agent";
import { BAR_MS, fetchCandles, sliceWindow, type Candle } from "./data";
import { esc, hashChip, pc, verdictTag } from "./format";
import { ruleHash } from "./hash";
import { consensusToIso, marketText, TOPIC_RE } from "./hedera";
import { AGENT_KEYS, AGENT_NAME } from "./ens";
import { fillAgentEns } from "./onchain";
import { forwardProgressText, forwardStart } from "./explain";
import { registryOnce, type RegistryEntry, type RegistryResult } from "./registry";
import { forwardResult, forwardTrades } from "./view-verdict";
import type { Rule } from "./rule";
import { animateVerdict } from "./live";
import { N_TWINS, type Verdict } from "./twins";

const HEAD = `<thead><tr><th>Time</th><th>Rule</th><th>Verdict</th><th>Signal</th><th>Reason</th><th>Action</th></tr></thead>`;

// SAUCE has 6 decimals; the log keeps raw token units.
const actionText = (e: Logged) => (e.action === "buy" ? `Buy ${e.size} HBAR` : e.action === "sell" ? `Sell ${((e.amt ?? e.size) / 1e6).toFixed(2)} SAUCE` : "Hold");
const txLink = (tx: string) => `<a href="https://hashscan.io/testnet/transaction/${esc(tx)}" target="_blank" rel="noopener">swap tx</a>`;

const actionCell = (e: Logged, ctopic: string) => {
  const tx = e.tx ? ` ${txLink(e.tx)}` : e.action === "hold" ? "" : " (not executed)";
  // HashScan has no page per topic message: the call links to the critic's topic, with its message number.
  const call = e.ck && (e.cs !== undefined && ctopic ? `<a href="https://hashscan.io/testnet/topic/${esc(ctopic)}" target="_blank" rel="noopener" title="critic message ${e.cs}">${e.ck}&nbsp;#${e.cs}</a>` : e.ck);
  return `<strong>${esc(actionText(e))}</strong>${tx}${call ? `<br><span class="muted">Critic: ${call}</span>` : ""}`;
};

// The critic's first reviews of a trade on testnet, 4 Dec 2026 (consensus timestamps of its HCS messages).
const CRITIC_PROOF = [
  ["demo buy of 3 HBAR", "1796422332.675002410"],
  ["demo sell of the position", "1796422396.957190104"],
] as const;

const replayed = (iso: string) => `replayed at ${iso.slice(0, 16).replace("T", " ")}, not live`;

/** One line above the log: what the listed decisions add up to, and the newest executed trade. */
export function logSummary(list: Logged[]): string {
  const holds = list.filter((e) => !e.tx); // a buy or sell that did not execute held in effect
  const trades = list.length - holds.length;
  const parts = (
    [
      ["PASS", "PASS"],
      ["FAIL", "FAIL"],
      ["INDISTINGUISHABLE FROM LUCK", "luck"],
      ["NOT ENOUGH TRADES", "not enough trades"],
    ] as const
  )
    .map(([v, word]) => [holds.filter((e) => e.verdict === v).length, word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`);
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  let html = `<p class="sentence">${s(list.length, "decision")}: ${s(trades, "trade")}, ${s(holds.length, "hold")}${parts.length ? ` (${esc(parts.join(", "))})` : ""}.</p>`;
  const last = list.find((e) => e.tx);
  if (last) html += `<p class="sentence">Last trade: ${esc(actionText(last))} on ${esc(last.name)}, ${esc(consensusToIso(last.ts).slice(0, 10))}, ${txLink(last.tx!)}.</p>`;
  return html;
}

/** The log table; rows past `shown` start hidden behind a "Show all N" button. `ctopic` is the critic's topic. */
export function logTable(list: Logged[], topic: string, shown = list.length, ctopic = ""): string {
  if (list.length === 0) return "<p>The agent has not posted a decision yet.</p>";
  const rows = list
    .map(
      (e, i) =>
        `<tr${i >= shown ? " hidden" : ""}>` +
        `<td data-label="Time" class="n"><a href="https://hashscan.io/testnet/transaction/${esc(e.ts)}" target="_blank" rel="noopener">${esc(consensusToIso(e.ts).replace("T", " ").slice(0, 16))}</a></td>` +
        `<td data-label="Rule">${esc(e.name)}${e.demo ? ' <span class="tag">demo</span>' : ""}<br>${hashChip(e.rule)}</td>` +
        // No percentile without a verdict: NOT ENOUGH TRADES logs pct 0, which reads as a score.
        `<td data-label="Verdict">${verdictTag(e.verdict)}${e.verdict === "NOT ENOUGH TRADES" ? "" : ` <span class="muted">${esc(pc(e.pct))}</span>`}${e.fwd ? `<br><span class="muted">${esc(e.fwd)}</span>` : ""}</td>` +
        `<td data-label="Signal">${esc(e.signal)}${e.at ? `<br><span class="muted">${esc(replayed(e.at))}</span>` : ""}</td>` +
        `<td data-label="Reason">${esc(e.reason)}${e.guard ? `<br><span class="muted">Guardrail: ${esc(e.guard)}</span>` : ""}</td>` +
        `<td data-label="Action">${actionCell(e, ctopic)}</td>` +
        `</tr>`,
    )
    .join("");
  const more = list.length > shown ? `<button type="button" id="log-all" class="plain">Show all ${list.length}</button>` : "";
  return `<table class="list">${HEAD}<tbody>${rows}</tbody></table>${more}`;
}

/** Executed trades only, every one the agent made, with the swap tx and what the guardrails did. */
export function tradesTable(trades: Logged[], topic: string): string {
  if (trades.length === 0) return "<p>The agent has not executed a trade yet. Every decision so far was a hold.</p>";
  const rows = trades
    .map(
      (e) =>
        `<tr>` +
        `<td data-label="Time" class="n"><a href="https://hashscan.io/testnet/transaction/${esc(e.ts)}" target="_blank" rel="noopener">${esc(consensusToIso(e.ts).replace("T", " ").slice(0, 16))}</a></td>` +
        `<td data-label="Rule">${esc(e.name)}${e.demo ? ' <span class="tag">demo</span>' : ""}</td>` +
        `<td data-label="Trade"><strong>${esc(actionText(e))}</strong></td>` +
        `<td data-label="Guardrail">${esc(e.guard ?? "passed")}</td>` +
        `<td data-label="Swap">${txLink(e.tx!)}</td>` +
        `</tr>`,
    )
    .join("");
  return `<table class="list"><thead><tr><th>Time</th><th>Rule</th><th>Trade</th><th>Guardrail</th><th>Swap</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const ageText = (ms: number) => {
  const min = Math.max(0, Math.floor(ms / 60000));
  return min < 1 ? "under a minute" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`;
};

/** Large orders the agent holds for the owner: id, rule, size, age and status. Newest five. */
export function approvalsBlock(rows: ApprovalRow[], now: number): string {
  if (rows.length === 0) return "<p>No large orders waiting.</p>";
  const body = rows
    .slice(0, 5)
    .map(
      (r) =>
        `<tr>` +
        `<td data-label="Request" class="n"><code>${esc(r.id)}</code></td>` +
        `<td data-label="Rule">${esc(r.name)}<br>${hashChip(r.rule)}</td>` +
        `<td data-label="Size" class="n">${r.size} HBAR</td>` +
        `<td data-label="Age" class="n">${esc(ageText(now - r.at))}</td>` +
        `<td data-label="Status"><strong>${esc(r.status)}</strong>${r.status === "pending" ? `<br><span class="muted">Owner runs <code>npm run approve -- ${esc(r.id)}</code></span>` : ""}</td>` +
        `</tr>`,
    )
    .join("");
  return `<table class="list"><thead><tr><th>Request</th><th>Rule</th><th>Size</th><th>Age</th><th>Status</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** "Latest decision 12 min ago" from a consensus timestamp. */
export function freshness(ts: string, now: number): string {
  const min = Math.max(0, Math.floor((now - Date.parse(consensusToIso(ts))) / 60000));
  const ago = min < 1 ? "under a minute ago" : min < 60 ? `${min} min ago` : min < 2880 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`;
  return `Latest decision ${ago}.`;
}

// ---- Live run panel: the agent's steps for one rule, in the browser, on a test account. Nothing is sent on-chain. ----

interface Target {
  name: string;
  hash: string;
  rule: Rule;
  demo: boolean;
  entry?: RegistryEntry; // set for registry rules with a forward test (hedera)
  known?: { verdict: string; percentile: number; trades: number }; // a rule tested on #/test: reuse that verdict, no second twin run
}

/** Facts for a rule tested on #/test but not registered: the test's verdict plus the live signal, on the pretend account. */
export function customFacts(t: Target, signal: Signal) {
  const k = t.known!;
  return { name: t.name.slice(0, 80), hash: t.hash, demo: false, ...k, note: `tested on the test page, not registered; backtest ${t.rule.window.start.slice(0, 10)} to ${t.rule.window.end.slice(0, 10)}`, signal, ...TEST_ACCOUNT };
}

/** The facts for a forward-test rule, exactly as verdictOf() in scripts/agent.ts builds them. */
export function forwardFacts(r: RegistryResult | null, trades: number, e: { rule: Rule; registered_at: string | null }, now: number) {
  if (r) return { verdict: r.verdict as string, percentile: r.percentile, trades: r.trades, note: "forward test" };
  const note =
    now <= Date.parse(e.rule.window.end)
      ? forwardProgressText(trades, forwardStart(e))
      : `Forward window closed ${e.rule.window.end.slice(0, 10)} with ${trades} trades (needs 5)`;
  return { verdict: "NOT ENOUGH TRADES", percentile: 0, trades, note };
}

// The test account the dry run decides for.
const TEST_ACCOUNT = { position: 0, balance_hbar: 100, spent_today_hbar: 0 };

// Lets the browser draw the step just written before the next one blocks the main thread (the twins run synchronously).
const paint = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** One numbered step: a title, "running..." until it settles, then its result or a one-line error. */
function addStep(ol: HTMLElement, title: string) {
  const li = document.createElement("li");
  const head = `<strong>${esc(title)}</strong>`;
  li.innerHTML = `${head} <span class="loading">running...</span>`;
  ol.append(li);
  return {
    li,
    done: (html: string) => (li.innerHTML = `${head}<div>${html}</div>`),
    fail: (msg: string) => (li.innerHTML = `${head}<p class="st no">${esc(msg)}</p>`),
  };
}

/** Closed candles inside the rule's window, up to now. */
async function windowCandles(rule: Rule, now: number): Promise<Candle[]> {
  const bar = BAR_MS[rule.timeframe];
  const start = Date.parse(rule.window.start);
  const end = Math.min(Date.parse(rule.window.end), now);
  if (end <= start) return [];
  return sliceWindow(await fetchCandles(rule.asset, rule.timeframe, start, end), rule.window).filter((c) => c.t + bar <= now);
}

/** The signal now (live) or, for the demo rule, at the newest past bar in its window where it said "entry", so the whole buy path shows. */
async function readSignal(t: Target, k: Candle[], now: number): Promise<{ signal: Signal; at?: string }> {
  const bar = BAR_MS[t.rule.timeframe];
  if (t.demo) {
    // 400 bars of history per read, like signalOf() in scripts/agent.ts.
    const at = (i: number) => liveSignal(t.rule, k.slice(Math.max(0, i - 399), i + 1));
    for (let i = k.length - 1; i >= 0; i--) if (at(i) === "entry") return { signal: "entry", at: new Date(k[i]!.t + bar).toISOString() };
    return { signal: k.length ? at(k.length - 1) : "none", at: k.length ? new Date(k[k.length - 1]!.t + bar).toISOString() : undefined };
  }
  const recent = (await fetchCandles(t.rule.asset, t.rule.timeframe, now - 400 * bar, now)).filter((c) => c.t + bar <= now);
  return { signal: liveSignal(t.rule, recent) };
}

const guardItems = (raw: unknown, f: Facts, d: Decision) =>
  guardSteps(raw, f).map((s) => `<li>${esc(s.label)}: <span class="st${s.ok ? "" : " no"}">${s.ok ? "ok" : (s.no ?? (d.action === "buy" ? "cut" : "blocked"))}</span></li>`);
const guardList = (raw: unknown, f: Facts, d: Decision) => `<ul>${guardItems(raw, f, d).join("")}</ul>`;

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const secs = (t0: number) => `${((performance.now() - t0) / 1000).toFixed(1)} s`;

const GUARD_NOTE =
  `Guardrails are hard limits in code that Claude cannot talk its way past: only PASS rules may buy, at most ${MAX_TRADE_HBAR} HBAR per trade and ${MAX_DAY_HBAR} per day, ${RESERVE_HBAR} HBAR always kept.`;

const decisionLine = (d: Decision) =>
  `<p class="final"><strong>${d.action === "buy" ? `Would buy ${d.size} HBAR` : d.action === "sell" ? "Would sell the whole position" : d.approval ? `Holds: ${d.approval.size} HBAR waits for approval` : "Holds"}</strong></p>` +
  (d.guard ? `<p class="muted">Guardrail: ${esc(d.guard)}</p>` : "");

let lastFacts: Facts | null = null;
let runId = 0;
let runAbort: AbortController | null = null;

async function runAgent(t: Target, ol: HTMLElement, buttons: HTMLButtonElement[], pick?: HTMLSelectElement) {
  const now = Date.now();
  const id = ++runId;
  runAbort?.abort(); // a newer run stops the older one
  const ac = (runAbort = new AbortController());
  // Old when a newer run started or the steps list left the page. An old run writes nothing outside its own list.
  const stale = () => id !== runId || !ol.isConnected;
  ol.innerHTML = "";
  document.getElementById("force-out")!.innerHTML = "";
  lastFacts = null;
  for (const b of buttons) b.disabled = true;
  if (pick) pick.disabled = true;
  let s = addStep(ol, t.known ? "Candles" : "Fetch candles");
  try {
    let k: Candle[] = [];
    let verdict: string, percentile: number, trades: number, note: string;
    if (t.entry) {
      // Registered rules are judged on their forward test, like verdictOf() in scripts/agent.ts.
      s.done(`<p>Registered rule: judged on candles since ${esc(forwardStart(t.entry).slice(0, 10))}.</p>`);
      s = addStep(ol, "Forward test");
      await paint();
      const fr = await forwardResult(t.entry, now);
      const ft = fr ? 0 : await forwardTrades(t.entry, now);
      if (stale()) return;
      ({ verdict, percentile, trades, note } = forwardFacts(fr, ft, t.entry, now));
      s.done(`<p>${verdictTag(verdict)} <span class="muted">${esc(verdict === "NOT ENOUGH TRADES" ? `${trades} trades. ${note}` : `${pc(percentile)} of twins beaten, ${trades} trades. ${note}`)}</span></p>`);
    } else if (t.known) {
      ({ verdict, percentile, trades } = t.known);
      note = customFacts(t, "none").note;
      s.done(`<p>Not needed: this rule was just tested above.</p>`);
      s = addStep(ol, "Verdict from your test");
      s.done(`<p>${verdictTag(verdict)} <span class="muted">${esc(verdict === "NOT ENOUGH TRADES" ? `${trades} trades.` : `${pc(percentile)} of twins beaten, ${trades} trades.`)}</span></p>`);
    } else {
      k = await windowCandles(t.rule, now);
      if (stale()) return;
      s.done(`<p>${k.length} ${esc(t.rule.timeframe)} bars of ${esc(t.rule.asset)} from Binance, ${esc(t.rule.window.start.slice(0, 10))} to ${esc(day(Math.min(Date.parse(t.rule.window.end), now)))}.</p>`);

      s = addStep(ol, `Run ${N_TWINS.toLocaleString("en-US")} random twins`);
      // Same as verdictOf() in scripts/agent.ts for a backtest: the rule's window, seeded by its hash. Built live, like the test page.
      let v: Verdict | null = null;
      if (k.length >= 2) {
        s.done(`<div class="result"></div>`);
        v = await animateVerdict(s.li.querySelector<HTMLElement>(".result")!, t.rule, k, t.hash, (r) => `<p class="muted">${r.real.nTrades} trades in the window. PASS also needs 5 trades.</p>`, ac.signal);
        if (stale()) return;
      } else s.done(`<p>${verdictTag("NOT ENOUGH TRADES")} <span class="muted">No candles in the window yet.</span></p>`);
      verdict = v?.verdict ?? "NOT ENOUGH TRADES";
      percentile = v?.percentile ?? 0;
      trades = v?.real.nTrades ?? 0;
      note = `backtest ${t.rule.window.start.slice(0, 10)} to ${t.rule.window.end.slice(0, 10)}${t.demo ? ", demo rule" : ""}`;
    }

    s = addStep(ol, "Read the signal");
    const sig = await readSignal(t, k, now);
    if (stale()) return;
    s.done(`<p>${esc(sig.signal)}${sig.at ? ` <span class="muted">${esc(replayed(sig.at))}</span>` : ""}</p>`);

    s = addStep(ol, "Read live Hedera data");
    const market = await marketText().catch(() => undefined);
    if (stale()) return;
    s.done(
      market
        ? `<p>${esc(market)}</p><p class="muted">Read free from the mirror node here. The hourly agent buys this line from /api/market over x402 for 0.01 testnet HBAR per run.</p>`
        : `<p class="muted">The mirror node did not answer; the agent decides without this line.</p>`,
    );

    const f: Facts = {
      name: t.name.slice(0, 80),
      hash: t.hash,
      demo: t.demo,
      verdict,
      percentile,
      trades,
      ...(sig.at ? { note: `${note}; signal replayed at ${sig.at}, not live`, signal_at: sig.at } : { note }),
      signal: sig.signal,
      ...TEST_ACCOUNT,
      ...(market ? { market } : {}),
    };
    lastFacts = f;
    buttons[1]!.disabled = false; // Force a buy needs only the facts

    s = addStep(ol, "Ask Claude");
    s.done(`<p class="muted">Claude's answer, as it arrives <span class="st clock">0.0 s</span></p><pre class="stream"></pre>`);
    const pre = s.li.querySelector("pre")!;
    const clock = s.li.querySelector<HTMLElement>(".clock")!;
    s.li.setAttribute("aria-busy", "true"); // screen readers hear the finished answer, not every token
    const t0 = performance.now();
    const tick = setInterval(() => {
      if (stale()) ac.abort();
      clock.textContent = secs(t0);
    }, 100);
    let r: DecideResponse;
    try {
      const res = await fetch("/api/decide", { method: "POST", signal: ac.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(f) });
      r = await readDecide(res, (text) => pre.append(text));
    } catch {
      r = { ok: false, error: "The agent could not be reached. Try again in a minute." };
    } finally {
      clearInterval(tick);
      s.li.removeAttribute("aria-busy");
    }
    if (stale()) return;
    if (!r.ok) throw new Error(r.error);
    const took = secs(t0);
    const checks = r.decision.checks ?? [];
    s.done(
      (checks.length ? `<ul>${checks.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : "") +
        `<p>${esc(r.decision.reason || "No reason given.")}</p>` +
        `<details><summary class="st">Claude's raw answer, ${esc(took)}</summary><pre class="stream">${esc(pre.textContent ?? "")}</pre></details>`,
    );

    s = addStep(ol, "Guardrails in code");
    s.done(`<p class="muted">${GUARD_NOTE}</p><ul></ul>`);
    const ul = s.li.querySelector("ul")!;
    // The same list guard() checks, shown one line at a time in its order.
    for (const item of guardItems(r.raw, f, r.decision)) {
      ul.insertAdjacentHTML("beforeend", item);
      if (!calm()) await wait(150);
      if (stale()) return;
    }

    s = addStep(ol, "Decision");
    s.done(decisionLine(r.decision));
  } catch (e) {
    if (!stale()) s.fail((e as Error).message);
  } finally {
    if (stale()) return;
    buttons[0]!.disabled = false;
    if (pick) pick.disabled = false;
    // The picker was locked during the run, so the facts still match the picked rule.
    buttons[1]!.disabled = !lastFacts;
  }
}

/** Skips Claude: a 5 HBAR buy straight into the same guardrails, in the browser. */
function forceBuy(out: HTMLElement) {
  if (!lastFacts) return;
  const raw = { action: "buy", size: MAX_TRADE_HBAR, reason: "forced by you" };
  const d = guard(raw, lastFacts);
  const blocked = guardSteps(raw, lastFacts).find((s) => !s.ok);
  out.innerHTML =
    `<p><strong>Forced buy of ${MAX_TRADE_HBAR} HBAR on ${esc(lastFacts.name)}, no model asked.</strong></p>` +
    guardList(raw, lastFacts, d) +
    (d.action === "buy" ? `<p>Every guardrail passed: this rule may buy.</p>` : `<p>Blocked by code: ${esc(blocked?.label ?? d.guard ?? "")}. The agent holds.</p>`);
}

/** Under a #/test result: run the agent on the rule just tested. Same steps, guardrails and Force a buy as #/agent. */
export function mountCustomRun(box: HTMLElement, name: string, rule: Rule, hash: string, known: NonNullable<Target["known"]>) {
  box.innerHTML =
    `<h3>Run the agent on this rule</h3>` +
    `<p class="sentence">See what the trading agent would decide on the rule you just tested. It is not registered, so nothing is sent.</p>` +
    `<div class="try"><button id="run-go" type="button" class="primary">Run the agent on this rule</button><button id="run-force" type="button" disabled>Force a buy</button></div>` +
    `<p class="muted">Pretend account: ${TEST_ACCOUNT.balance_hbar} HBAR, no coins held, nothing spent today. Each run asks Claude once.</p>` +
    `<ol class="run" id="run-steps" aria-live="polite"></ol><div id="force-out" aria-live="polite"></div>`;
  const go = box.querySelector<HTMLButtonElement>("#run-go")!;
  const force = box.querySelector<HTMLButtonElement>("#run-force")!;
  lastFacts = null;
  go.addEventListener("click", () => void runAgent({ name, hash, rule, demo: false, known }, box.querySelector("#run-steps")!, [go, force]));
  force.addEventListener("click", () => forceBuy(box.querySelector("#force-out")!));
}

async function mountRun(box: HTMLElement) {
  const targets: Target[] = [{ ...DEMO, hash: await ruleHash(DEMO.rule), demo: true }];
  try {
    for (const e of await registryOnce()) targets.push({ name: e.name, hash: e.hash, rule: e.rule, demo: false, entry: e.hedera ? e : undefined });
  } catch {
    /* the demo rule alone still shows every step */
  }
  if (!box.isConnected) return;
  box.innerHTML =
    `<label>Rule<select id="run-rule">${targets.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join("")}</select></label>` +
    `<div class="try"><button id="run-go" type="button" class="primary">Run the agent</button><button id="run-force" type="button" disabled>Force a buy</button></div>` +
    `<p class="muted">Pretend account: ${TEST_ACCOUNT.balance_hbar} HBAR, no coins held, nothing spent today. ` +
    `Force a buy, after a run, skips Claude and checks a ${MAX_TRADE_HBAR} HBAR buy against the code limits. Nothing is sent.</p>` +
    `<ol class="run" id="run-steps" aria-live="polite"></ol>` +
    `<div id="force-out" aria-live="polite"></div>`;
  const go = document.getElementById("run-go") as HTMLButtonElement;
  const force = document.getElementById("run-force") as HTMLButtonElement;
  const pick = document.getElementById("run-rule") as HTMLSelectElement;
  go.addEventListener("click", () => void runAgent(targets[Number(pick.value)]!, document.getElementById("run-steps")!, [go, force], pick));
  pick.addEventListener("change", () => {
    lastFacts = null; // the facts belong to the rule that ran; force needs a new run
    force.disabled = true;
    document.getElementById("force-out")!.innerHTML = "";
  });
  force.addEventListener("click", () => forceBuy(document.getElementById("force-out")!));
}

export async function renderAgent(app: HTMLElement) {
  app.innerHTML =
    `<h1>The trading agent</h1>` +
    `<p class="lead">An AI agent that trades only rules with a PASS. Every hour Claude says buy, sell or hold, and hard limits in code check the answer before anything is sent.</p>` +
    `<h2>Trades</h2>` +
    `<p class="lead">Every swap the agent made on SaucerSwap (Hedera testnet), with its transaction.</p>` +
    `<div id="trades" aria-live="polite"><p class="loading">Looking for the agent's trades on Hedera...</p></div>` +
    `<h2>Decision log</h2>` +
    `<p class="lead">Each hourly decision and its reason, on a public Hedera log nobody can edit. Most are holds: a buy needs a PASS and a buy signal at once.</p>` +
    `<div id="log" aria-live="polite"><p class="loading">Reading the decision log from Hedera...</p></div>` +
    `<section class="live"><h2>Run the agent now</h2><p class="lead">Pick a rule and watch each step, from price data to Claude's answer and the code checks. It runs on a pretend account, so no trade is sent.</p>` +
    `<div id="run-box"><p class="loading">Loading the rules...</p></div></section>` +
    `<h2>Waiting for approval</h2>` +
    `<p class="lead">Buys above ${MAX_TRADE_HBAR} HBAR are not sent; they wait here for the owner's approval.</p>` +
    `<div id="approvals" aria-live="polite"><p class="loading">Looking for large orders on Hedera...</p></div>` +
    `<div id="agent-ens" aria-live="polite"></div>`;
  void mountRun(document.getElementById("run-box")!);
  const box = document.getElementById("log")!;
  const slot = document.getElementById("agent-ens")!;
  // The identity block loads on its own, all of it read live from ENS; the log never waits for it.
  void fillAgentEns(slot, AGENT_NAME, AGENT_KEYS);
  const tbox = document.getElementById("trades")!;
  let tradesStarted = false;
  try {
    const cfg = (await (await fetch("./agent.json")).json()) as { topic_id?: string; critic_topic_id?: string };
    const topic = cfg.topic_id ?? "";
    const ctopic = TOPIC_RE.test(cfg.critic_topic_id ?? "") ? cfg.critic_topic_id! : "";
    if (!TOPIC_RE.test(topic)) throw new Error("The agent has no topic yet.");
    // Trades load on their own: an error here shows in its block and the log still renders.
    tradesStarted = true;
    const abox = document.getElementById("approvals")!;
    void fetchTopic(topic, false, fetch, 100)
      .then((r) => {
        if (abox.isConnected) abox.innerHTML = approvalsBlock(approvalsOf(r.log, r.approvals, Date.now()), Date.now());
      })
      .catch((e: Error) => {
        if (abox.isConnected) abox.innerHTML = `<ul class="err"><li>Could not load the large orders. ${esc(e.message)}</li></ul>`;
      });
    void (tradesCache[topic] ??= fetchTrades(topic))
      .then((r) => {
        if (!tbox.isConnected) return;
        tbox.innerHTML =
          tradesTable(r.trades, topic) + `<p class="muted">${r.scanned} log messages scanned${r.capped ? " (stopped at the scan limit, older ones may be missing)" : ""}.</p>`;
      })
      .catch((e: Error) => {
        delete tradesCache[topic];
        if (tbox.isConnected) tbox.innerHTML = `<ul class="err"><li>Could not load the trades. ${esc(e.message)}</li></ul>`;
      });
    const list = await fetchLog(topic);
    box.innerHTML =
      `<p class="sentence">Topic <a href="https://hashscan.io/testnet/topic/${esc(topic)}" target="_blank" rel="noopener">${esc(topic)}</a> on Hedera testnet, latest 25 decisions.${list[0] ? ` ${esc(freshness(list[0].ts, Date.now()))}` : ""}</p>` +
      (ctopic
        ? `<p class="sentence">A second agent, the critic, re-checks every decision against its own read of the log, balances, verdict and signal before any swap, and posts concur or veto to topic ` +
          `<a href="https://hashscan.io/testnet/topic/${esc(ctopic)}" target="_blank" rel="noopener">${esc(ctopic)}</a>. A veto stops the trade. ` +
          `First reviews of trades, both concur: ${CRITIC_PROOF.map(([what, ts]) => `<a href="https://hashscan.io/testnet/transaction/${ts}" target="_blank" rel="noopener">${what}</a>`).join(", ")}.</p>`
        : "") +
      (list.length ? logSummary(list) : "") +
      logTable(list, topic, 5, ctopic);
    const all = box.querySelector<HTMLButtonElement>("#log-all");
    all?.addEventListener("click", () => {
      const open = all.textContent!.startsWith("Show all");
      box.querySelectorAll("tbody tr").forEach((tr, i) => tr.toggleAttribute("hidden", !open && i >= 5));
      all.textContent = open ? "Show the 5 newest" : `Show all ${list.length}`;
    });
  } catch (e) {
    box.innerHTML = `<ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
    if (!tradesStarted) {
      tbox.innerHTML = "";
      document.getElementById("approvals")!.innerHTML = "";
    } // a log error must not wipe trades that loaded on their own
  }
}

const tradesCache: Record<string, ReturnType<typeof fetchTrades>> = {}; // one scan per page load
