export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
/** The hash's short "fingerprint": first 8 and last 4 hex chars. */
export const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;

/** Two-column table of label / value rows. Values are plain text. */
export function table(rows: [string, string][]): string {
  return (
    `<table class="kv"><tbody>` +
    rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("") +
    `</tbody></table>`
  );
}

export const errorList = (errors: string[]) => `<ul class="err">${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`;

const TINT: Record<string, string> = {
  PASS: "v-pass",
  FAIL: "v-fail",
  "INDISTINGUISHABLE FROM LUCK": "v-luck",
  "NOT ENOUGH TRADES": "v-none",
};

/** The verdict stamp: the one chrome element on the page. */
export const verdictHtml = (label: string, text: string) =>
  `<div class="stamp"><p class="verdict chrome ${TINT[label] ?? "v-luck"}${label.length > 12 ? " long" : ""}">${esc(label)}</p><p class="explain">${esc(text)}</p></div>`;

/** Small static chrome label for tables. */
export const verdictTag = (label: string) =>
  `<span class="vtag chrome ${TINT[label] ?? "v-luck"}">${esc(label.charAt(0) + label.slice(1).toLowerCase())}</span>`;

/** Hash fingerprint chip: short form, full hash on hover and on copy. `hash` must already match HASH_RE. */
export const hashChip = (hash: string, href?: string) =>
  `<span class="chip" title="${esc(hash)}">` +
  (href ? `<a href="${esc(href)}">${esc(shortHash(hash))}</a>` : `<span>${esc(shortHash(hash))}</span>`) +
  `<button type="button" class="copy" data-copy="${esc(hash)}" aria-label="Copy the full hash">Copy</button></span>`;
