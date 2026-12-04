import { describe } from "./describe";
import { esc, hashChip, verdictTag } from "./format";
import { RULE_KEYS } from "./ens";
import { fillEns, gateHtml } from "./onchain";
import { registryOnce, type RegistryEntry } from "./registry";

export const windowText = (e: RegistryEntry) => `${e.rule.window.start.slice(0, 10)} to ${e.rule.window.end.slice(0, 10)}`;
export const registeredText = (e: RegistryEntry) => (e.registered_at ? e.registered_at.replace("T", " ").slice(0, 16) + " UTC" : "example");
const verdictCell = (e: RegistryEntry) => (e.result ? verdictTag(e.result.verdict) : `<span class="muted">Forward test, open to see</span>`);

const HEAD = `<thead><tr><th>Name</th><th>Rule</th><th>Hash</th><th>Registered at</th><th>Window</th><th>Verdict</th></tr></thead>`;

export function registryTable(list: RegistryEntry[]): string {
  if (list.length === 0) return "<p>No rules are registered yet.</p>";
  const rows = list
    .map(
      (e) =>
        `<tr>` +
        `<td data-label="Name">${esc(e.name)}${e.example ? ' <span class="tag">example</span>' : ""}</td>` +
        `<td data-label="Rule">${esc(describe(e.rule))}</td>` +
        `<td data-label="Hash">${hashChip(e.hash, `#/v/${e.hash}`)}</td>` +
        `<td data-label="Registered" class="n">${esc(registeredText(e)).replace(" ", " <br>")}</td>` +
        `<td data-label="Window" class="n">${esc(windowText(e)).replace(" to ", " <br>to ")}</td>` +
        `<td data-label="Verdict">${verdictCell(e)}</td>` +
        `</tr>`,
    )
    .join("");
  return `<table class="list reg">${HEAD}<tbody>${rows}</tbody></table>`;
}

const skeleton = () =>
  `<table class="list reg" aria-busy="true" aria-label="Loading the registry">${HEAD}<tbody>` +
  `<tr>${'<td><span class="sk"></span></td>'.repeat(6)}</tr>`.repeat(3) +
  `</tbody></table>`;

export async function renderRegistry(app: HTMLElement) {
  app.innerHTML = `<h1>Registry</h1><p class="lead">Rules that were frozen with a hash before they were tested. Open one to see everything about it and to check a rule against its hash.</p><div id="reg">${skeleton()}</div>${gateHtml()}`;
  const ens = app.querySelector<HTMLElement>(".ens-live");
  if (ens) void fillEns(ens, ens.dataset.ens!, RULE_KEYS, "ENS name");
  const box = document.getElementById("reg")!;
  try {
    box.innerHTML = registryTable(await registryOnce());
  } catch (e) {
    box.innerHTML = `<ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
  }
}
