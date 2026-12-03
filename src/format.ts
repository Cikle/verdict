export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
export const shortHash = (h: string) => h.slice(0, 12);

/** Two-column table of label / value rows. Values are plain text. */
export function table(rows: [string, string][]): string {
  return (
    `<table class="kv"><tbody>` +
    rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("") +
    `</tbody></table>`
  );
}

export const errorList = (errors: string[]) => `<ul class="err">${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`;
