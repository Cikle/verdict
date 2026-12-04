import { describe } from "./describe";
import { wholePct } from "./explain";
import { famousOnce, SKIPPED } from "./famous";
import { esc, verdictTag } from "./format";
import { MIN_TRADES, type VerdictLabel } from "./twins";

/** Under MIN_TRADES no twins comparison is made, so none is shown. */
export function famousLine(r: { verdict: string; percentile: number; twins: number; trades: number }): string {
  const beat = r.trades < MIN_TRADES ? "" : `<span>Beat ${wholePct(r.percentile)} of ${r.twins.toLocaleString("en-US")} twins</span> `;
  return `<p class="fam-line">${verdictTag(r.verdict as VerdictLabel)} ${beat}<span>${r.trades} trades</span></p>`;
}

export async function renderFamous(app: HTMLElement) {
  app.innerHTML =
    `<h1>Famous rules on trial</h1>` +
    `<p class="lead">Rules traders repeat. Here is how each did against chance. Every rule was frozen with a hash, run on saved candles, ` +
    `and compared with 1,000 random twins that trade as often and stay in the market as long. Beating 95% of the twins is the bar. ` +
    `These are the textbook versions of each rule, with the usual settings and a 0.1% fee per side. Nothing was tuned.</p><div id="fam"><p class="loading">Loading...</p></div>`;
  const box = document.getElementById("fam")!;
  try {
    const list = await famousOnce();
    box.innerHTML =
      `<ul class="famous">` +
      list
        .map((e) => {
          const r = e.result!;
          return (
            `<li><h2>${esc(e.name)}</h2>` +
            `<p class="sentence">${esc(describe(e.rule))}</p>` +
            famousLine(r) +
            `<p><a href="#/v/${e.hash}">Open full verdict</a></p></li>`
          );
        })
        .join("") +
      `<li><h2>Left out</h2>` +
      SKIPPED.map((s) => `<p><strong>${esc(s.name)}.</strong> ${esc(s.why)}</p>`).join("") +
      `</li></ul>`;
  } catch (e) {
    box.innerHTML = `<ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
  }
}
