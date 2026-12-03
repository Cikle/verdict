import { describe } from "./describe";
import { esc, shortHash } from "./format";
import { loadRegistry, type RegistryEntry } from "./registry";

export const windowText = (e: RegistryEntry) => `${e.rule.window.start.slice(0, 10)} to ${e.rule.window.end.slice(0, 10)}`;
export const registeredText = (e: RegistryEntry) => (e.registered_at ? e.registered_at.replace("T", " ").slice(0, 16) + " UTC" : "example");
const verdictCell = (e: RegistryEntry) => (e.result ? e.result.verdict : "forward test, open to see");

export function registryTable(list: RegistryEntry[]): string {
  if (list.length === 0) return "<p>No rules are registered yet.</p>";
  const rows = list
    .map(
      (e) =>
        `<tr>` +
        `<td data-label="Name">${esc(e.name)}${e.example ? ' <span class="tag">example</span>' : ""}</td>` +
        `<td data-label="Rule">${esc(describe(e.rule))}</td>` +
        `<td data-label="Hash"><a href="#/v/${esc(e.hash)}">${esc(shortHash(e.hash))}</a></td>` +
        `<td data-label="Registered">${esc(registeredText(e))}</td>` +
        `<td data-label="Window">${esc(windowText(e))}</td>` +
        `<td data-label="Verdict"><strong>${esc(verdictCell(e))}</strong></td>` +
        `</tr>`,
    )
    .join("");
  return (
    `<table class="list"><thead><tr><th>Name</th><th>Rule</th><th>Hash</th><th>Registered at</th><th>Window</th><th>Verdict</th></tr></thead>` +
    `<tbody>${rows}</tbody></table>`
  );
}

export async function renderRegistry(app: HTMLElement) {
  app.innerHTML = `<h1>Registry</h1><p class="lead">Rules that were frozen with a hash before they were tested. Open one to see everything about it and to check a rule against its hash.</p><div id="reg">Loading...</div>`;
  const box = document.getElementById("reg")!;
  try {
    box.innerHTML = registryTable(await loadRegistry());
  } catch (e) {
    box.innerHTML = `<ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
  }
}
