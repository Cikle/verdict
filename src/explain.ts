import { MIN_TRADES, type VerdictLabel } from "./twins";

/** Shown while a registered rule's forward window is open and it has too few trades for a verdict. */
export const forwardProgressText = (trades: number, since: string, min = MIN_TRADES) =>
  `Forward test: ${trades} of ${min} trades so far (needs ${min}), since ${since.slice(0, 10)}`;

/** When a rule's forward test really starts: the later of its window start and its registration (see forwardCandles). */
export const forwardStart = (e: { rule: { window: { start: string } }; registered_at: string | null }) =>
  new Date(Math.max(Date.parse(e.rule.window.start), Date.parse(e.registered_at ?? e.rule.window.start))).toISOString();

/** Whole percent, rounded down so 94.9% never reads as the 95% bar. */
export const wholePct = (x: number) => `${Math.floor(x * 100)}%`;

/** The one line under the verdict. */
export function explain(verdict: VerdictLabel, percentile: number, nTrades: number, nTwins: number): string {
  const twins = `${nTwins.toLocaleString("en-US")} random twins that traded just as often`;
  switch (verdict) {
    case "PASS":
      return `Beat ${wholePct(percentile)} of ${twins}. 95% is the bar.`;
    case "FAIL":
      return `Beat only ${wholePct(percentile)} of ${twins}, and ended below the typical twin.`;
    case "INDISTINGUISHABLE FROM LUCK":
      return `Beat ${wholePct(percentile)} of ${twins}. It needs 95% to count as more than luck.`;
    case "NOT ENOUGH TRADES":
      return `Only ${nTrades} trades. At least 5 are needed before a comparison means anything.`;
    default:
      return "";
  }
}
