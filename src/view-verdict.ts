import { BAR_MS, fetchCandles } from "./data";
import { describe } from "./describe";
import { explain } from "./explain";
import { errorList, esc, pc, table } from "./format";
import { checkOnChain, consensusToIso, hashscanUrl } from "./hedera";
import { HASH_RE, loadRegistry, verifyRuleText, type RegistryEntry, type RegistryResult } from "./registry";
import { runVerdict } from "./twins";
import { registeredText, windowText } from "./view-registry";

const MIN_FORWARD_TRADES = 5;

/** Forward test for a registered rule: only candles that closed after the registration time. */
async function forwardResult(e: RegistryEntry, nowMs: number): Promise<RegistryResult | null> {
  const { rule } = e;
  const from = Math.max(Date.parse(rule.window.start), Date.parse(e.registered_at!));
  const to = Math.min(Date.parse(rule.window.end), nowMs);
  if (to <= from) return null;
  const k = (await fetchCandles(rule.asset, rule.timeframe, from, to)).filter((c) => c.t >= from && c.t + BAR_MS[rule.timeframe] <= nowMs);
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
export function pendingHtml(e: RegistryEntry, nowMs: number): string {
  if (nowMs > Date.parse(e.rule.window.end)) {
    return `<p class="verdict">NOT ENOUGH TRADES</p><p class="explain">The window has closed with fewer than ${MIN_FORWARD_TRADES} trades. At least ${MIN_FORWARD_TRADES} are needed before a comparison means anything.</p>`;
  }
  return `<p class="verdict">Forward test running since ${esc(e.registered_at!.slice(0, 10))}, check back later</p>`;
}

function chainHtml(e: RegistryEntry): string {
  const h = e.hedera!;
  return (
    `<p class="sentence">Registered on Hedera testnet at ${esc(registeredText(e))} (topic ${esc(h.topic_id)}, message #${h.seq}). ` +
    `<a href="${esc(hashscanUrl(h))}" target="_blank" rel="noopener">See it on HashScan</a></p>` +
    `<button id="chain" type="button">Check on Hedera</button><div id="chain-out" aria-live="polite"></div>`
  );
}

async function entryHtml(e: RegistryEntry): Promise<string> {
  let r = e.result;
  let running = "";
  if (e.hedera) {
    try {
      r = (await forwardResult(e, Date.now())) ?? undefined;
    } catch (err) {
      running = errorList([(err as Error).message]);
    }
    if (!r) running ||= pendingHtml(e, Date.now());
  }
  const head = `<h1>${esc(e.name)}${e.example ? ' <span class="tag">example</span>' : ""}</h1>`;
  const body =
    (e.hedera ? chainHtml(e) : "") +
    `<p class="sentence">${esc(describe(e.rule))}</p>` +
    table([
      ...(r
        ? ([
            ["Rule return", pc(r.total_return)],
            ["Buy and hold", pc(r.buy_hold)],
            ["Max drawdown", pc(-r.max_drawdown)],
            ["Trades", String(r.trades)],
            ["Twins", String(r.twins)],
          ] as [string, string][])
        : []),
      ["Window", windowText(e)],
      ["Registered", registeredText(e)],
    ]) +
    `<h2>Rule hash</h2><p class="hash">${e.hash}</p>` +
    `<h2>Rule JSON</h2><pre>${esc(JSON.stringify(e.rule, null, 2))}</pre>`;
  const verdict = r
    ? `<p class="verdict${r.verdict === "PASS" ? " pass" : ""}">${esc(r.verdict)}</p><p class="explain">${esc(explain(r.verdict, r.percentile, r.trades, r.twins))}</p>`
    : running;
  return head + verdict + body;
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

export async function renderVerdict(app: HTMLElement, hash: string) {
  if (!HASH_RE.test(hash)) {
    app.innerHTML = `<h1>Verdict</h1>${errorList(["That is not a rule hash. A hash is 64 characters, 0-9 and a-f."])}`;
    return;
  }
  app.innerHTML = "Loading...";
  let head: string;
  let entry: RegistryEntry | undefined;
  try {
    const e = (entry = (await loadRegistry()).find((x) => x.hash === hash));
    head = e
      ? await entryHtml(e)
      : `<h1>Verdict</h1><p>No rule with this hash is in the registry.</p><h2>Rule hash</h2><p class="hash">${hash}</p>`;
  } catch (err) {
    head = `<h1>Verdict</h1>${errorList([(err as Error).message])}<p class="hash">${hash}</p>`;
  }
  app.innerHTML =
    head +
    `<h2>Verify</h2><p class="lead">Paste a rule's JSON. Verdict hashes it again and says whether it is the rule behind this hash. Spacing and key order do not matter.</p>` +
    `<textarea id="verify-text" rows="10" spellcheck="false" aria-label="Rule JSON to verify"></textarea>` +
    `<button id="verify" type="button" class="primary">Verify</button>` +
    `<div id="verify-out" aria-live="polite"></div>`;
  if (entry?.hedera) wireChain(entry);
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
