import type { Candle } from "./data";
import { explain } from "./explain";
import { verdictHtml } from "./format";
import { histogramSvg } from "./histogram";
import type { Rule } from "./rule";
import { framePace, N_TWINS, runVerdict, runVerdictLive, type Verdict } from "./twins";

const BUILD_MS = 1900; // twins; then ~0.7 s for the marks, then the word
const MARKS_MS = 700;

const stampHtml = (r: Verdict) => verdictHtml(r.verdict, explain(r.verdict, r.percentile, r.real.nTrades, r.twins.length));
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Runs the verdict into `box` as direct children: stamp, then `under(r)`, then the histogram (a grid parent spaces them).
 *  The bars grow as each twin is computed, the rule's marker drops in, then the verdict word lands.
 *  With reduced motion the final result renders at once. Resolves once the word is shown. */
export async function animateVerdict(
  box: HTMLElement, rule: Rule, k: Candle[], hash: string, under: (r: Verdict) => string = () => "", signal?: AbortSignal,
): Promise<Verdict> {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const r = runVerdict(rule, k, hash);
    box.innerHTML = stampHtml(r) + under(r) + histogramSvg(r.twins, r.real.totalReturn);
    return r;
  }
  box.setAttribute("aria-busy", "true"); // screen readers wait for the end instead of hearing every frame
  try {
    box.innerHTML =
      `<div class="stamp tally"><p class="tally-n"><span class="num">0</span> <span class="of">/ ${N_TWINS.toLocaleString("en-US")} random twins</span></p>` +
      `<p class="pace">Every twin is computed in your browser as the bars grow, slowed down so you can watch.</p></div>` +
      histogramSvg([], 0, N_TWINS);
    const num = box.querySelector<HTMLElement>(".tally-n .num")!;
    const r = await runVerdictLive(rule, k, hash, (done, n, real) => {
      signal?.throwIfAborted(); // a newer run or a left page stops the build
      num.textContent = n.toLocaleString("en-US");
      box.querySelector(".hist")!.outerHTML = histogramSvg(done, real.totalReturn, N_TWINS);
    }, N_TWINS, framePace(BUILD_MS));
    await wait(MARKS_MS); // the marks drop in by CSS once the last twin is in
    box.querySelector(".stamp")!.outerHTML = stampHtml(r) + under(r);
    box.querySelector(".stamp")!.classList.add("reveal");
    return r;
  } finally {
    box.removeAttribute("aria-busy");
  }
}
