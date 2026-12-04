// Share links: /s/<hash>?v=pass&p=97&n=<name>. Crawlers drop the #fragment, so this path carries the card facts.
// The facts are what the sharer saw; the page they redirect to recomputes the real verdict from the hash.
import { esc } from "./format";
import { HASH_RE } from "./hash";

const CODES = {
  pass: "PASS",
  fail: "FAIL",
  luck: "INDISTINGUISHABLE FROM LUCK",
  none: "NOT ENOUGH TRADES",
} as const;
type Code = keyof typeof CODES;
export type ShareVerdict = (typeof CODES)[Code];

export const MAX_NAME = 80;

export interface ShareFacts {
  hash: string;
  name: string;
  verdict: ShareVerdict | null;
  pct: number | null; // whole percent of twins beaten, 0..100
}

const codeOf = (v: ShareVerdict) => (Object.keys(CODES) as Code[]).find((k) => CODES[k] === v)!;

/** The shareable URL for a verdict. `percentile` is 0..1 like RegistryResult.percentile. */
export function shareUrl(origin: string, hash: string, name: string, verdict: ShareVerdict, percentile: number): string {
  const q = new URLSearchParams({ v: codeOf(verdict) });
  if (verdict !== "NOT ENOUGH TRADES") q.set("p", String(Math.floor(percentile * 100)));
  q.set("n", cleanName(name));
  return `${origin}/s/${hash}?${q}`;
}

/** Strip control characters, collapse whitespace (\s includes the line/paragraph separators), cap the length. */
export function cleanName(s: string): string {
  const t = s.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_NAME ? t.slice(0, MAX_NAME - 1).trimEnd() + "…" : t;
}

/** Facts from a share URL; null when the hash is not a rule hash. Bad or missing v/p/n are dropped, never trusted. */
export function parseShare(hash: string, q: URLSearchParams): ShareFacts | null {
  if (!HASH_RE.test(hash)) return null;
  const v = q.get("v") ?? "";
  const verdict = (Object.keys(CODES) as string[]).includes(v) ? CODES[v as Code] : null;
  const p = q.get("p") ?? "";
  const pct = verdict && verdict !== "NOT ENOUGH TRADES" && /^\d{1,3}$/.test(p) && Number(p) <= 100 ? Number(p) : null;
  return { hash, name: cleanName((q.get("n") ?? "").slice(0, 1000)), verdict, pct };
}

/** Card title and description (plain text; escape before putting in HTML). */
export function shareMeta(f: ShareFacts): { title: string; description: string } {
  const name = f.name || `Rule ${f.hash.slice(0, 8)}`;
  const beat = f.pct === null ? "" : `Beat ${f.pct}% of random twins that traded just as often. `;
  const line =
    f.verdict === "PASS"
      ? `${beat}95% is the bar.`
      : f.verdict === "FAIL"
        ? `${beat}Ended below the typical twin.`
        : f.verdict === "INDISTINGUISHABLE FROM LUCK"
          ? `${beat}It needs 95% to count as more than luck.`
          : f.verdict === "NOT ENOUGH TRADES"
            ? "Too few trades for a verdict. At least 5 are needed."
            : "Tested against random twins that traded just as often.";
  return {
    title: f.verdict ? `${name}: ${f.verdict}` : `${name} on Verdict`,
    description: `${line} Is this trading rule skill, or luck?`,
  };
}

/** The tiny page crawlers read; people are sent straight on to the hash route. */
export function sharePage(f: ShareFacts, origin: string): string {
  const { title, description } = shareMeta(f);
  const target = `/#/v/${f.hash}`;
  const self = `${origin}/s/${f.hash}`;
  const image = `${origin}/og-${f.verdict ? codeOf(f.verdict) : "base"}.png`; // static cards, see scripts/og-cards.mjs
  const m = (k: string, v: string, attr = "property") => `<meta ${attr}="${k}" content="${esc(v)}">`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<title>${esc(title)}</title>` +
    m("description", description, "name") +
    m("og:type", "website") +
    m("og:site_name", "Verdict") +
    m("og:title", title) +
    m("og:description", description) +
    m("og:url", self) +
    m("og:image", image) +
    m("og:image:width", "1200") +
    m("og:image:height", "630") +
    m("og:image:alt", f.verdict ? `Verdict: ${f.verdict}` : "Verdict: is your trading rule skill, or luck?") +
    m("twitter:card", "summary_large_image", "name") +
    m("twitter:title", title, "name") +
    m("twitter:description", description, "name") +
    m("twitter:image", image, "name") +
    `<meta http-equiv="refresh" content="0; url=${esc(target)}">` +
    `<link rel="canonical" href="${esc(self)}">` +
    `</head><body style="background:#0b0c0e;color:#e9eaec;font-family:system-ui,sans-serif">` +
    `<p><a href="${esc(target)}" style="color:#c6f23f">Open the verdict</a></p></body></html>`
  );
}
