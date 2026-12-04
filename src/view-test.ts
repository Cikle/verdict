import {
  assetOptions, blockList, defaultBlock, draftToRule, emptyDraft, ruleToDraft, timeframeOptions, withDate,
  type Draft, type ListName,
} from "./builder";
import { BAR_MS, fetchCandles, fromFixture, sliceWindow, type Candle } from "./data";
import { buildRow, covers, nextWindow, robustChecks, SUMMARY_NOTE, summary, type Row } from "./robust";
import { describe } from "./describe";
import { EXAMPLES } from "./examples";
import { errorList, esc, hashChip, pc, table, verdictTag } from "./format";
import { ruleHash } from "./hash";
import type { IdeaResponse, QA } from "./idea";
import { EXAMPLE_ANSWER, EXAMPLE_DATE, EXAMPLE_FIRST, EXAMPLE_IDEA, EXAMPLE_SECOND } from "./idea-example";
import { animateVerdict } from "./live";
import type { Block, Rule, Timeframe } from "./rule";
import { luckHtml, recordTested, resetTested } from "./luck";
import { validateRule } from "./validate";
import { mountCustomRun } from "./view-agent";

// Saved samples load on first use, so they stay out of the main bundle.
const SAMPLES = [
  { asset: "BTCUSDT", timeframe: "1d", load: () => import("../fixtures/btcusdt-1d-2022-2024.json") },
  { asset: "ETHUSDT", timeframe: "4h", load: () => import("../fixtures/ethusdt-4h-2024h1.json") },
  { asset: "BTCUSDT", timeframe: "1h", load: () => import("../fixtures/btcusdt-1h-2024h2.json") },
];

const EXAMPLE_LIST: { id: keyof typeof EXAMPLES; label: string; saved: boolean }[] = [
  { id: "demo", label: "BTC daily, 50-day average crossover (saved sample)", saved: true },
  { id: "btc1d", label: "BTC daily, trend plus momentum (saved sample)", saved: true },
  { id: "eth4h", label: "ETH 4-hour, oversold bounce (saved sample)", saved: true },
  { id: "btc1h", label: "BTC hourly, 24-hour breakout (saved sample)", saved: true },
  { id: "live", label: "BTC daily, above its 100-bar average (live download)", saved: false },
];

// State survives moving between pages.
let draft: Draft = emptyDraft();
let jsonText = JSON.stringify(draftToRule(draft), null, 2);
let saved = false; // false = download live from Binance

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function candlesFor(rule: Rule): Promise<Candle[]> {
  if (!saved) return fetchCandles(rule.asset, rule.timeframe, Date.parse(rule.window.start), Date.parse(rule.window.end));
  const s = SAMPLES.find((x) => x.asset === rule.asset && x.timeframe === rule.timeframe);
  if (!s) throw new Error(`There is no saved sample for ${rule.asset} ${rule.timeframe}. Choose "Live from Binance".`);
  return fromFixture((await s.load()).default);
}

/** Saved sample when it covers the whole window, else a live download. */
async function robustCandles(rule: Rule): Promise<Candle[]> {
  const s = saved && SAMPLES.find((x) => x.asset === rule.asset && x.timeframe === rule.timeframe);
  if (s) {
    const all = fromFixture((await s.load()).default);
    if (covers(all, Date.parse(rule.window.start), Date.parse(rule.window.end), BAR_MS[rule.timeframe])) return sliceWindow(all, rule.window);
  }
  return sliceWindow(await fetchCandles(rule.asset, rule.timeframe, Date.parse(rule.window.start), Date.parse(rule.window.end)), rule.window);
}

const rowHtml = (r: Row) =>
  `<tr><td data-label="Market">${esc(r.label)}<br>${hashChip(r.hash)}</td>` +
  (r.error || !r.verdict
    ? `<td data-label="Result" colspan="3" class="muted">Could not run: ${esc(r.error ?? "")}</td>`
    : `<td data-label="Verdict">${verdictTag(r.verdict)}</td><td data-label="Beat" class="n">${Math.round(r.beat! * 100)}% of twins</td><td data-label="Trades" class="n">${r.trades}</td>`) +
  `</tr>`;

async function checkRobustness(rule: Rule, out: HTMLElement, btn: HTMLButtonElement) {
  btn.disabled = true;
  const now = Date.now();
  const checks = robustChecks(rule, now);
  const rows: Row[] = [];
  const status = (s: string) => (out.innerHTML = `<p class="loading">${esc(s)}</p>` + robustTable(rows));
  const robustTable = (rs: Row[]) =>
    rs.length
      ? `<table class="list robust"><thead><tr><th>Market or period</th><th>Verdict</th><th>Beat</th><th>Trades</th></tr></thead><tbody>${rs.map(rowHtml).join("")}</tbody></table>`
      : "";
  for (const [i, c] of checks.entries()) {
    status(`Running ${i + 1} of ${checks.length}: ${c.label}...`);
    rows.push(await buildRow(c, robustCandles));
  }
  out.innerHTML =
    `<p class="sentence">${esc(summary(rows))}</p><p class="muted">${esc(SUMMARY_NOTE)}</p>` +
    robustTable(rows) +
    `<p class="muted">Same rule each time. Only the market or period changed, so each row has its own hash.${nextWindow(rule, now) === null ? " No later period is shown: the window already reaches today." : ""}</p>`;
  btn.disabled = false;
}

function show(out: HTMLElement) {
  out.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  out.focus({ preventScroll: true });
}

async function run() {
  const out = $("out");
  let parsed: unknown;
  try {
    parsed = JSON.parse($<HTMLTextAreaElement>("rule").value);
  } catch (e) {
    out.innerHTML = errorList([`The rule is not valid JSON: ${(e as Error).message}`]);
    show(out);
    return;
  }
  const v = validateRule(parsed);
  if (!v.ok) {
    out.innerHTML = errorList(v.errors);
    show(out);
    return;
  }
  const rule = v.rule;
  const btns = [$<HTMLButtonElement>("run"), $<HTMLButtonElement>("try")]; // one run at a time, so two builds never share #out
  for (const b of btns) b.disabled = true;
  out.innerHTML = `<p class="loading">${saved ? "Loading candles..." : "Downloading candles..."}</p>`;
  show(out);
  try {
    const candles = sliceWindow(await candlesFor(rule), rule.window);
    if (candles.length < 2) throw new Error("No candles inside the rule's window.");
    const hash = await ruleHash(rule);
    out.innerHTML = `<div class="result"></div>`;
    const res = out.firstElementChild as HTMLElement;
    const building = animateVerdict(res, rule, candles, hash, (r) => luckHtml(r.percentile, recordTested(hash), r.verdict));
    show(out); // again: the stamp and chart now exist, so the page is tall enough to bring them to the top
    const r = await building;
    res.insertAdjacentHTML(
      "beforeend",
      `<div class="facts">` +
      table([
        ["Rule return", pc(r.real.totalReturn)],
        ["Buy and hold", pc(r.real.buyHold)],
        ["Median twin", pc(r.median)],
        ["Max drawdown", pc(-r.real.maxDrawdown)],
        ["Trades", String(r.real.nTrades)],
      ]) +
      `<div class="about"><p class="sentence">${esc(describe(rule))}</p>` +
      `<p>Rule hash ${hashChip(hash, `#/v/${hash}`)}</p><p class="muted">Tested here, not registered anywhere.</p></div>` +
      `</div><div class="robust-box"><button id="robust" type="button">Check robustness</button><p class="muted">Runs the same rule on other coins and on a later period. A rule that only works once is probably luck.</p><div id="robust-out" aria-live="polite"></div></div><div class="robust-box" id="custom-run"></div>`,
    );
    mountCustomRun($("custom-run"), "Your rule", rule, hash, { verdict: r.verdict, percentile: r.percentile, trades: r.real.nTrades });
    const rb = $<HTMLButtonElement>("robust");
    rb.addEventListener("click", () => void checkRobustness(rule, $("robust-out"), rb));
  } catch (e) {
    out.innerHTML = errorList([(e as Error).message]);
  } finally {
    $("luck-reset")?.addEventListener("click", () => {
      resetTested();
      $("luck-reset").closest(".luck")!.innerHTML = `<p class="muted">Count reset. Run a rule to start again.</p>`;
    });
    for (const b of btns) b.disabled = false;
  }
}

// AI helper state: the idea, the questions it asked, and the answers so far.
let asked: string[] = [];
let answers: QA[] = [];

async function askHelper(withAnswers: boolean) {
  const box = $("idea-out");
  const msg = $("idea-msg"); // loading and errors go here, so the questions and typed answers survive a failure
  const ideaBox = $<HTMLTextAreaElement>("idea");
  const idea = ideaBox.value;
  // Saved into `answers` only when the request works, so a failed redraft can be retried.
  const next = withAnswers
    ? [...answers, ...asked.map((q, i) => ({ q, a: $<HTMLInputElement>(`ans-${i}`).value.trim() })).filter((x) => x.a)]
    : [];
  const btn = $<HTMLButtonElement>("draft");
  const redraft = document.getElementById("redraft") as HTMLButtonElement | null;
  // Locked while waiting, so the idea cannot change under an answer that is on its way.
  const ex = $<HTMLButtonElement>("see-example");
  btn.disabled = ex.disabled = ideaBox.readOnly = true;
  if (redraft) redraft.disabled = true;
  msg.innerHTML = `<p class="loading">Drafting a rule...</p>`;
  try {
    const res = await fetch("/api/idea", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idea, answers: next }),
    });
    const r = (await res.json()) as IdeaResponse;
    if (!r.ok) {
      msg.innerHTML = errorList([r.error]);
      return;
    }
    answers = next;
    draft = ruleToDraft(r.rule);
    saved = false;
    drawInputs();
    writeJson();
    asked = r.questions;
    msg.innerHTML = "";
    box.innerHTML =
      `<p>${esc(r.note)}</p><p class="muted">The rule is loaded below. Check it, then run the verdict.</p>` +
      (asked.length
        ? `<h3>To sharpen it</h3>` +
          asked.map((q, i) => `<label>${esc(q)}<input id="ans-${i}" type="text" autocomplete="off" maxlength="200"></label>`).join("") +
          `<button id="redraft" type="button">Answer and redraft</button>`
        : "");
  } catch {
    msg.innerHTML = errorList(["The helper could not be reached. Build the rule by hand below."]);
  } finally {
    btn.disabled = ex.disabled = ideaBox.readOnly = false;
    if (redraft?.isConnected) redraft.disabled = false;
  }
}

/** Play the saved transcript in the helper's own layout. No request is made. */
function showExample() {
  const q = EXAMPLE_ANSWER.q;
  const r = validateRule(EXAMPLE_SECOND.rule);
  if (!r.ok) return;
  asked = [];
  answers = [];
  $<HTMLTextAreaElement>("idea").value = EXAMPLE_IDEA;
  $("idea-msg").innerHTML = "";
  draft = ruleToDraft(r.rule);
  saved = false;
  drawInputs();
  writeJson();
  $("idea-out").innerHTML =
    `<p class="muted">Saved example from ${EXAMPLE_DATE}, not a live call.</p>` +
    `<p>${esc(EXAMPLE_FIRST.note)}</p>` +
    `<h3>To sharpen it</h3>` +
    `<label>${esc(q)}<input type="text" value="${esc(EXAMPLE_ANSWER.a)}" readonly></label>` +
    `<p>${esc(EXAMPLE_SECOND.note)}</p><p class="muted">The rule is loaded below. Check it, then run the verdict.</p>`;
}

/** Put a rule into the builder and JSON box. */
function loadExample(id: keyof typeof EXAMPLES, fromSaved: boolean) {
  const v = validateRule(EXAMPLES[id]);
  if (!v.ok) return;
  draft = ruleToDraft(v.rule);
  saved = fromSaved;
  drawInputs();
  writeJson();
}

function writeJson() {
  jsonText = JSON.stringify(draftToRule(draft), null, 2);
  $<HTMLTextAreaElement>("rule").value = jsonText;
}

function drawBlocks() {
  $("entry-blocks").innerHTML = blockList(draft, "entry");
  $("entry-any-blocks").innerHTML = blockList(draft, "entry_any");
  $("exit-blocks").innerHTML = blockList(draft, "exit");
}

function drawInputs() {
  $<HTMLSelectElement>("asset").innerHTML = assetOptions(draft.asset);
  $<HTMLSelectElement>("timeframe").innerHTML = timeframeOptions(draft.timeframe);
  $<HTMLInputElement>("start").value = draft.start.slice(0, 10);
  $<HTMLInputElement>("end").value = draft.end.slice(0, 10);
  $<HTMLInputElement>("fee").value = String(draft.fee_bps);
  $<HTMLInputElement>("maxhold").value = draft.max_hold === null ? "" : String(draft.max_hold);
  for (const [id, v] of [["stoploss", draft.stop_loss], ["takeprofit", draft.take_profit], ["trailing", draft.trailing_stop]] as const)
    $<HTMLInputElement>(id).value = v === null ? "" : String(v);
  $<HTMLSelectElement>("source").value = saved ? "saved" : "live";
  drawBlocks();
}

export function renderTest(app: HTMLElement) {
  app.innerHTML = `
    <h1>Is your trading rule better than luck?</h1>
    <p class="lead">Verdict tests a trading rule against 1,000 random twins: copies that trade just as often, but at random moments.
    If the rule beats 95% of its twins, it gets a PASS. If not, its wins were probably luck.</p>
    <ol class="steps">
      <li>You write a rule, or Claude drafts one from your words.</li>
      <li>Verdict tests it against luck. To go live, its fingerprint (hash) is timestamped on Hedera, so nobody can change it later.</li>
      <li>A live rule gets an ENS name. Once it earns a PASS, it may swap through the Uniswap gate and the agent may trade it.</li>
    </ol>
    <div class="try">
      <button id="try" type="button" class="primary">Try an example</button>
      <p>Tests a well-known BTC rule (50-day average crossover, 2022 to 2024) in a few seconds.</p>
    </div>

    <h2>What each sponsor's tech does here</h2>
    <ul class="sponsors">
      <li><strong>Hedera</strong> timestamps each registered rule before its live test starts, keeps the agent's public decision log, and runs the agent's swaps on SaucerSwap.
        See the <a href="#/registry">registry</a> and the <a href="#/agent">agent's log</a>.</li>
      <li><strong>Uniswap</strong>: a v4 hook (a small contract the pool calls before each swap) lets only wallets with a PASS rule swap.
        See the <a href="#/registry">gate and its two test swaps</a>.</li>
      <li><strong>ENS</strong> gives every live rule and the agent a name, like r-2b56d543.verdict.eth, that other agents can look up.
        The agent's name also lists its MCP endpoint, the address AI tools use to ask Verdict questions.
        See <a href="#/v/r-2b56d543.verdict.eth">a rule's name</a> and <a href="#/agent">the agent's</a>.</li>
      <li>Everything above, with a link to the proof on-chain: <a href="#/verify">Verify</a>.</li>
    </ul>

    <h2>Test a rule</h2>
    <p class="lead">Describe your idea in words, or build the rule step by step below. Then press Run verdict.</p>

    <section class="panel" aria-label="AI helper">
    <h2>Describe it in words</h2>
    <p class="lead">Write the idea, or paste a video transcript. Claude drafts a rule in the format below and asks about anything unclear.
    You still check the rule before it runs.</p>
    <label>Your idea<textarea id="idea" rows="4" maxlength="3000" placeholder="Buy bitcoin after a big dip, sell when it recovers"></textarea></label>
    <div class="try"><button id="draft" type="button">Draft a rule</button><button id="see-example" type="button" class="plain">See an example</button></div>
    <div id="idea-msg" aria-live="polite"></div>
    <div id="idea-out" aria-live="polite"></div>
    </section>

    <section class="panel" aria-label="Rule builder">
    <h2>Start from</h2>
    <label>Example<select id="example"><option value="">Pick an example to load</option>${EXAMPLE_LIST.map((e) => `<option value="${e.id}">${esc(e.label)}</option>`).join("")}</select></label>

    <h2>Market</h2>
    <div class="row">
      <label>Asset<select id="asset"></select></label>
      <label>Candle size<select id="timeframe"></select></label>
      <label>From<input type="date" id="start"></label>
      <label>To (not included)<input type="date" id="end"></label>
      <label>Fee per side (bps)<input type="number" id="fee" min="0" max="1000" step="any" inputmode="decimal"></label>
    </div>
    <label>Candles<select id="source"><option value="live">Live from Binance</option><option value="saved">Saved samples (works offline)</option></select></label>

    <h2>Buy when all of these are true</h2>
    <div id="entry-blocks"></div>

    <h2>And at least one of these (optional)</h2>
    <p class="lead">Leave this empty to buy as soon as everything above is true. Add blocks here to also need any one of them.</p>
    <div id="entry-any-blocks"></div>

    <h2>Sell when any of these is true</h2>
    <div id="exit-blocks"></div>
    <label>Or sell after this many bars (optional)<input type="number" id="maxhold" min="1" step="1" inputmode="numeric"></label>

    <h2>Stops (optional)</h2>
    <p class="lead">Stops look at closing prices only. When a close is past the level, the sale happens at the next open, which can be worse than the level.</p>
    <div class="row">
      <label>Stop-loss: sell when the close is this % below the buy price<input type="number" id="stoploss" min="0" step="any" inputmode="decimal"></label>
      <label>Take-profit: sell when the close is this % above the buy price<input type="number" id="takeprofit" min="0" step="any" inputmode="decimal"></label>
      <label>Trailing stop: sell when the close is this % below its highest close since the buy<input type="number" id="trailing" min="0" step="any" inputmode="decimal"></label>
    </div>

    <h2 id="rule-h">Rule JSON</h2>
    <p class="lead">The builder writes this. Paste your own rule here instead and the builder follows.</p>
    <textarea id="rule" rows="16" spellcheck="false" aria-labelledby="rule-h"></textarea>
    <button id="run" type="button" class="primary">Run verdict</button>
    </section>
    <section id="out" aria-live="polite" tabindex="-1"></section>`;

  $<HTMLTextAreaElement>("rule").value = jsonText;
  drawInputs();

  const num = (id: string) => ($<HTMLInputElement>(id).value === "" ? NaN : Number($<HTMLInputElement>(id).value));
  const field = (id: string, apply: () => void) => $(id).addEventListener("input", () => { apply(); writeJson(); });
  field("asset", () => (draft.asset = $<HTMLSelectElement>("asset").value));
  field("timeframe", () => (draft.timeframe = $<HTMLSelectElement>("timeframe").value as Timeframe));
  field("start", () => (draft.start = withDate(draft.start, $<HTMLInputElement>("start").value)));
  field("end", () => (draft.end = withDate(draft.end, $<HTMLInputElement>("end").value)));
  field("fee", () => (draft.fee_bps = num("fee")));
  field("maxhold", () => (draft.max_hold = $<HTMLInputElement>("maxhold").value === "" ? null : num("maxhold")));
  const optNum = (id: string) => ($<HTMLInputElement>(id).value === "" ? null : num(id));
  field("stoploss", () => (draft.stop_loss = optNum("stoploss")));
  field("takeprofit", () => (draft.take_profit = optNum("takeprofit")));
  field("trailing", () => (draft.trailing_stop = optNum("trailing")));
  $("source").addEventListener("input", () => (saved = $<HTMLSelectElement>("source").value === "saved"));

  $("example").addEventListener("input", () => {
    const ex = EXAMPLE_LIST.find((e) => e.id === $<HTMLSelectElement>("example").value);
    if (ex) loadExample(ex.id, ex.saved);
  });
  $("try").addEventListener("click", () => {
    loadExample("demo", true);
    $<HTMLSelectElement>("example").value = "demo";
    void run();
  });

  // Block rows: one handler for all of them.
  const blockOf = (el: HTMLElement) => {
    const row = el.closest<HTMLElement>(".block");
    return row ? { list: row.dataset.list as ListName, i: Number(row.dataset.i) } : null;
  };
  for (const id of ["entry-blocks", "entry-any-blocks", "exit-blocks"]) {
    $(id).addEventListener("input", (ev) => {
      const el = ev.target as HTMLInputElement | HTMLSelectElement;
      const at = blockOf(el);
      const f = el.dataset.f;
      if (!at || !f) return;
      const cur = draft[at.list][at.i]!;
      if (f === "type") {
        draft[at.list][at.i] = defaultBlock(el.value as Block["type"]);
        drawBlocks();
      } else {
        (cur as unknown as Record<string, unknown>)[f] = el.type === "number" ? (el.value === "" ? NaN : Number(el.value)) : el.value;
      }
      writeJson();
    });
    $(id).addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]");
      if (!btn) return;
      if (btn.dataset.act === "remove") {
        const at = blockOf(btn)!;
        draft[at.list].splice(at.i, 1);
      } else {
        const list = btn.closest<HTMLElement>(".add")!.dataset.list as ListName;
        const type = btn.closest<HTMLElement>(".add")!.querySelector("select")!.value as Block["type"];
        draft[list].push(defaultBlock(type));
      }
      drawBlocks();
      writeJson();
    });
  }

  // Pasted JSON: if it is a valid rule, the builder follows it.
  $("rule").addEventListener("input", () => {
    jsonText = $<HTMLTextAreaElement>("rule").value;
    try {
      const v = validateRule(JSON.parse(jsonText));
      if (v.ok) {
        draft = ruleToDraft(v.rule);
        drawInputs();
      }
    } catch {
      /* half-typed JSON: leave the builder alone */
    }
  });

  $("run").addEventListener("click", run);
  $("draft").addEventListener("click", () => void askHelper(false));
  $("see-example").addEventListener("click", showExample);
  // A changed idea makes old questions and answers stale.
  $("idea").addEventListener("input", () => {
    if (!asked.length && !answers.length) return;
    asked = [];
    answers = [];
    $("idea-out").innerHTML = "";
    $("idea-msg").innerHTML = "";
  });
  $("idea-out").addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).id === "redraft") void askHelper(true);
  });
}
