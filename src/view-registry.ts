import { describe } from "./describe";
import { wholePct } from "./explain";
import { errorList, esc, hashChip, pc, verdictTag } from "./format";
import { daysLeft, rankBoard, type BoardRow } from "./leaderboard";
import { MIN_TRADES } from "./twins";
import { forwardRow } from "./view-verdict";
import { RULE_KEYS } from "./ens";
import { fillEns, fillGate, GATE } from "./onchain";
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

const BOARD_HEAD = `<thead><tr><th>Rule</th><th>Trades</th><th>Return</th><th>Buy and hold</th><th>Days left</th><th>Verdict</th></tr></thead>`;
const BOARD_HEAD_HTML =
  `<h2>Live forward tests</h2><p class="lead">These rules are tested only on prices that came after their timestamp, so nobody could have fitted them to the past. ` +
  `A rule gets its verdict once it has ${MIN_TRADES} trades.</p>`;

export function boardHtml(rows: BoardRow[], errors: string[], nowMs: number): string {
  const body = rankBoard(rows)
    .map((r) => {
      const e = r.entry;
      const verdict = r.verdict
        ? verdictTag(r.verdict) + (r.percentile === undefined ? "" : ` <span class="muted">${esc(wholePct(r.percentile))}</span>`)
        : `<span class="muted">Open</span>`;
      return (
        `<tr><td data-label="Rule">${esc(e.name)}<br>${hashChip(e.hash, `#/v/${e.hash}`)}</td>` +
        `<td data-label="Trades" class="n">${r.trades} of ${MIN_TRADES}</td>` +
        `<td data-label="Return" class="n">${r.ret === null ? "none yet" : esc(pc(r.ret))}</td>` +
        `<td data-label="Buy and hold" class="n">${r.hold === null ? "none yet" : esc(pc(r.hold))}</td>` +
        `<td data-label="Days left" class="n">${r.closed ? "closed" : daysLeft(e, nowMs)}</td>` +
        `<td data-label="Verdict">${verdict}</td></tr>`
      );
    })
    .join("");
  return (
    BOARD_HEAD_HTML +
    (rows.length ? `<table class="list board">${BOARD_HEAD}<tbody>${body}</tbody></table>` : errors.length ? "" : `<p>No rule is in a forward test yet.</p>`) +
    (errors.length ? errorList(errors) : "")
  );
}

async function fillBoard(slot: HTMLElement, list: RegistryEntry[]) {
  const live = list.filter((e) => e.hedera && e.registered_at);
  if (live.length === 0) return void (slot.innerHTML = boardHtml([], [], Date.now()));
  const now = Date.now();
  const res = await Promise.allSettled(live.map((e) => forwardRow(e, now)));
  const rows: BoardRow[] = [];
  const errors: string[] = [];
  res.forEach((r, i) => (r.status === "fulfilled" ? rows.push(r.value) : errors.push(`${live[i]!.name}: ${String((r.reason as Error)?.message ?? r.reason)}`)));
  slot.innerHTML = boardHtml(rows, errors, now);
}

export async function renderRegistry(app: HTMLElement) {
  app.innerHTML =
    `<h1>Registry: rules locked in before testing</h1><p class="lead">Each rule here is locked by its hash, a fingerprint that changes if one character changes. ` +
    `The live rules were also timestamped on Hedera before their test began, so nobody can tweak a rule after seeing its result. Click a hash to see that rule's proof.</p>` +
    `<div id="board" aria-live="polite">${BOARD_HEAD_HTML}<p class="muted">Loading the live candles…</p></div>` +
    `<h2>All rules</h2><p class="lead">Rules marked example were tested on past prices only. The others are in the live forward test above.</p><div id="reg">${skeleton()}</div>` +
    `<div class="gate-live" aria-live="polite"></div><div class="ens-live" aria-live="polite"></div>`;
  void fillGate(app.querySelector<HTMLElement>(".gate-live")!);
  void fillEns(app.querySelector<HTMLElement>(".ens-live")!, GATE.ens, RULE_KEYS, "verdict.eth, the project's ENS name");
  const box = document.getElementById("reg")!;
  const board = document.getElementById("board")!; // looked up before any await: the user may leave the page
  try {
    const list = await registryOnce();
    box.innerHTML = registryTable(list);
    await fillBoard(board, list).catch((e) => {
      board.innerHTML = `${BOARD_HEAD_HTML}${errorList([(e as Error).message])}`;
    });
  } catch (e) {
    box.innerHTML = `<ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
    board.innerHTML = ""; // registry error above already explains it
  }
}
