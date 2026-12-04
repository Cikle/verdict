const KEY = "verdict.tested";
export const ALPHA = 0.05;
/** With 1,000 twins the highest percentile that can be told apart from "beat them all" is 99.9%. */
export const MAX_RESOLVABLE = 0.999;

/** Šidák: percentile needed to rule out luck after n tries, 0.95^(1/n). */
export function adjustedBar(n: number): number {
  return (1 - ALPHA) ** (1 / Math.max(1, n));
}

export function passesAdjusted(percentile: number, n: number): boolean {
  return percentile >= adjustedBar(n);
}

export function beyondTwins(n: number): boolean {
  return adjustedBar(n) > MAX_RESOLVABLE;
}

export function readTested(store?: Pick<Storage, "getItem">): string[] {
  try {
    const v: unknown = JSON.parse((store ?? globalThis.localStorage)?.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Remember a rule hash (deduped) and return how many different rules were tested. Works without storage. */
export function recordTested(hash: string, store?: Pick<Storage, "getItem" | "setItem">): number {
  const all = new Set(readTested(store));
  all.add(hash);
  try {
    (store ?? globalThis.localStorage)?.setItem(KEY, JSON.stringify([...all]));
  } catch {
    /* storage blocked: count for this run only */
  }
  return all.size;
}

export function resetTested(store?: Pick<Storage, "removeItem">): void {
  try {
    (store ?? globalThis.localStorage)?.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}

/** HTML block for the verdict area. */
export function luckHtml(percentile: number, n: number, verdict = ""): string {
  const bar = adjustedBar(n);
  const barTxt = `${(bar * 100).toFixed(bar > 0.99 ? 2 : 1)}%`;
  const line =
    verdict === "NOT ENOUGH TRADES"
      ? "Too few trades to judge against any bar"
      : `Against the adjusted bar: ${passesAdjusted(percentile, n) ? "PASS" : verdict === "FAIL" ? "FAIL" : "still luck"}`;
  return (
    `<div class="luck">` +
    `<p class="luck-count"><span>You have tested ${n} rule${n === 1 ? "" : "s"} here. With ${n} tr${n === 1 ? "y" : "ies"}, the bar to rule out luck is ${n <= 1 ? "95%" : `${barTxt} instead of 95%`}.</span>` +
    `<button id="luck-reset" type="button" class="plain">Reset count</button></p>` +
    `<p><strong>${line}</strong></p>` +
    (beyondTwins(n)
      ? `<p class="muted">1,000 twins cannot show more than 99.9%, so this bar is past what they can measure. Percentile moves in steps of 0.1%, so above the 99.9% bar only a rule that beats all 1,000 twins can still pass.</p>`
      : "") +
    `<p class="muted">The more rules you try, the more likely one passes by chance. We tried 60 famous rules: 5 passed on 2020-22, and none of the top 3 held up on 2023-25. ` +
    `<a href="https://github.com/Cikle/verdict/blob/main/docs/pass-search.md">How we checked</a></p>` +
    `</div>`
  );
}
