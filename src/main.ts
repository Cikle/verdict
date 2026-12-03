import "./style.css";
import btc1d from "../fixtures/btcusdt-1d-2022-2024.json";
import eth4h from "../fixtures/ethusdt-4h-2024h1.json";
import btc1h from "../fixtures/btcusdt-1h-2024h2.json";
import { fetchCandles, fromFixture, sliceWindow, type Candle } from "./data";
import { describe } from "./describe";
import { EXAMPLES } from "./examples";
import { ruleHash } from "./hash";
import { histogramSvg } from "./histogram";
import type { Rule } from "./rule";
import { runVerdict, type VerdictLabel } from "./twins";
import { validateRule } from "./validate";

interface Source {
  id: string;
  label: string;
  rows?: number[][];
  asset?: string;
  timeframe?: string;
  example: object;
}

const SOURCES: Source[] = [
  { id: "btc1d", label: "BTCUSDT 1d, 2022-2024 (saved)", rows: btc1d, asset: "BTCUSDT", timeframe: "1d", example: EXAMPLES.btc1d },
  { id: "eth4h", label: "ETHUSDT 4h, Jan-Jun 2024 (saved)", rows: eth4h, asset: "ETHUSDT", timeframe: "4h", example: EXAMPLES.eth4h },
  { id: "btc1h", label: "BTCUSDT 1h, Jul-Dec 2024 (saved)", rows: btc1h, asset: "BTCUSDT", timeframe: "1h", example: EXAMPLES.btc1h },
  { id: "live", label: "Download live from Binance public data (the rule decides asset and window)", example: EXAMPLES.live },
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const pc = (x: number) => `${(x * 100).toFixed(1)}%`;

const source = $<HTMLSelectElement>("source");
const ruleBox = $<HTMLTextAreaElement>("rule");
const runBtn = $<HTMLButtonElement>("run");
const out = $("out");

source.innerHTML = SOURCES.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join("");
const current = () => SOURCES.find((s) => s.id === source.value)!;
const loadExample = () => (ruleBox.value = JSON.stringify(current().example, null, 2));
source.addEventListener("change", loadExample);
loadExample();

const EXPLAIN: Record<VerdictLabel, (pctl: number, n: number) => string> = {
  PASS: (p) => `The rule beat ${pc(p)} of its twins. 95% is the bar.`,
  FAIL: (p) => `The rule beat only ${pc(p)} of its twins and sits below the median twin.`,
  "INDISTINGUISHABLE FROM LUCK": (p) => `The rule beat ${pc(p)} of its twins. It needs 95% to count as more than luck.`,
  "NOT ENOUGH TRADES": (_, n) => `Only ${n} trades. At least 5 are needed before a comparison means anything.`,
};

function showErrors(errors: string[]) {
  out.innerHTML = `<ul class="err">${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`;
}

async function candlesFor(rule: Rule): Promise<Candle[]> {
  const s = current();
  if (s.rows) {
    if (rule.asset !== s.asset || rule.timeframe !== s.timeframe)
      throw new Error(`This saved file is ${s.asset} ${s.timeframe}, but the rule says ${rule.asset} ${rule.timeframe}.`);
    return fromFixture(s.rows);
  }
  return fetchCandles(rule.asset, rule.timeframe, Date.parse(rule.window.start), Date.parse(rule.window.end));
}

async function run() {
  let parsed: unknown;
  try {
    parsed = JSON.parse(ruleBox.value);
  } catch (e) {
    return showErrors([`The rule is not valid JSON: ${(e as Error).message}`]);
  }
  const v = validateRule(parsed);
  if (!v.ok) return showErrors(v.errors);
  const rule = v.rule;

  runBtn.disabled = true;
  out.textContent = "Running...";
  try {
    const candles = sliceWindow(await candlesFor(rule), rule.window);
    if (candles.length < 2) throw new Error("No candles inside the rule's window.");
    const hash = await ruleHash(rule);
    const t0 = performance.now();
    const r = runVerdict(rule, candles, hash);
    const ms = performance.now() - t0;
    const cls = r.verdict === "PASS" ? "verdict pass" : "verdict";
    out.innerHTML =
      `<p class="sentence">${esc(describe(rule))}</p>` +
      `<p class="hash">Rule hash (SHA-256): ${hash}<br>Local time ${new Date().toISOString()} (not yet registered anywhere)</p>` +
      `<p class="${cls}">${r.verdict}</p>` +
      `<p class="explain">${esc(EXPLAIN[r.verdict](r.percentile, r.real.nTrades))}</p>` +
      histogramSvg(r.twins, r.real.totalReturn) +
      `<dl>` +
      `<dt>Rule return</dt><dd>${pc(r.real.totalReturn)}</dd>` +
      `<dt>Median twin</dt><dd>${pc(r.median)}</dd>` +
      `<dt>Buy and hold</dt><dd>${pc(r.real.buyHold)}</dd>` +
      `<dt>Max drawdown</dt><dd>${pc(-r.real.maxDrawdown)}</dd>` +
      `<dt>Trades</dt><dd>${r.real.nTrades}</dd>` +
      `<dt>Bars in market</dt><dd>${r.real.barsInMarket} of ${candles.length}</dd>` +
      `<dt>Twins</dt><dd>${r.twins.length}, seed ${hash.slice(0, 8)},${ms.toFixed(0)} ms</dd>` +
      `</dl>`;
  } catch (e) {
    showErrors([(e as Error).message]);
  } finally {
    runBtn.disabled = false;
  }
}

runBtn.addEventListener("click", run);
