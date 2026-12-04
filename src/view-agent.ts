import { MAX_DAY_HBAR, MAX_TRADE_HBAR, RESERVE_HBAR, fetchLog, type Logged } from "./agent";
import { esc, hashChip, pc, verdictTag } from "./format";
import { consensusToIso, TOPIC_RE } from "./hedera";
import { AGENT_KEYS, AGENT_NAME } from "./ens";
import { fillAgentEns } from "./onchain";

const HEAD = `<thead><tr><th>Time</th><th>Rule</th><th>Verdict</th><th>Signal</th><th>Reason</th><th>Action</th></tr></thead>`;

const actionCell = (e: Logged) => {
  // SAUCE has 6 decimals; the log keeps raw token units.
  const what = e.action === "buy" ? `Buy ${e.size} HBAR` : e.action === "sell" ? `Sell ${((e.amt ?? e.size) / 1e6).toFixed(2)} SAUCE` : "Hold";
  const tx = e.tx ? ` <a href="https://hashscan.io/testnet/transaction/${esc(e.tx)}" target="_blank" rel="noopener">swap tx</a>` : e.action === "hold" ? "" : " (not executed)";
  return `<strong>${esc(what)}</strong>${tx}`;
};

export function logTable(list: Logged[], topic: string): string {
  if (list.length === 0) return "<p>The agent has not posted a decision yet.</p>";
  const rows = list
    .map(
      (e) =>
        `<tr>` +
        `<td data-label="Time" class="n"><a href="https://hashscan.io/testnet/topic/${esc(topic)}/message/${e.seq}" target="_blank" rel="noopener">${esc(consensusToIso(e.ts).replace("T", " ").slice(0, 16))}</a></td>` +
        `<td data-label="Rule">${esc(e.name)}${e.demo ? ' <span class="tag">demo</span>' : ""}<br>${hashChip(e.rule)}</td>` +
        `<td data-label="Verdict">${verdictTag(e.verdict)} <span class="muted">${esc(pc(e.pct))}</span>${e.fwd ? `<br><span class="muted">${esc(e.fwd)}</span>` : ""}</td>` +
        `<td data-label="Signal">${esc(e.signal)}${e.at ? `<br><span class="muted">replayed at ${esc(e.at.slice(0, 16).replace("T", " "))}, not live</span>` : ""}</td>` +
        `<td data-label="Reason">${esc(e.reason)}${e.guard ? `<br><span class="muted">Guardrail: ${esc(e.guard)}</span>` : ""}</td>` +
        `<td data-label="Action">${actionCell(e)}</td>` +
        `</tr>`,
    )
    .join("");
  return `<table class="list">${HEAD}<tbody>${rows}</tbody></table>`;
}

export async function renderAgent(app: HTMLElement) {
  app.innerHTML =
    `<h1>Agent</h1>` +
    `<p class="lead">The Verdict agent trades only rules that earned a PASS. Every run it recomputes each rule's verdict, reads its signal on live Binance candles, and asks Claude what to do. ` +
    `Code then enforces the limits: only PASS rules may buy, at most ${MAX_TRADE_HBAR} HBAR per trade and ${MAX_DAY_HBAR} HBAR per day, ${RESERVE_HBAR} HBAR always kept. ` +
    `It swaps on SaucerSwap (Hedera testnet) and posts every decision to a Hedera topic. This list is read live from that topic.</p>` +
    `<div id="agent-ens" aria-live="polite"></div>` +
    `<div id="log" aria-live="polite"><p class="loading">Reading the decision log from Hedera...</p></div>`;
  const box = document.getElementById("log")!;
  const slot = document.getElementById("agent-ens")!;
  // The identity block loads on its own; the log never waits for ens.json.
  void (async () => {
    let agentId = "";
    try {
      agentId = ((await (await fetch("./ens.json")).json()) as { agentId?: string }).agentId ?? "";
    } catch {
      /* the id row is left out */
    }
    if (slot.isConnected) await fillAgentEns(slot, AGENT_NAME, AGENT_KEYS, /^\d+$/.test(agentId) ? agentId : "");
  })();
  try {
    const topic = ((await (await fetch("./agent.json")).json()) as { topic_id?: string }).topic_id ?? "";
    if (!TOPIC_RE.test(topic)) throw new Error("The agent has no topic yet.");
    box.innerHTML =
      `<p class="sentence">Topic <a href="https://hashscan.io/testnet/topic/${esc(topic)}" target="_blank" rel="noopener">${esc(topic)}</a> on Hedera testnet, latest 25 decisions.</p>` +
      logTable(await fetchLog(topic), topic);
  } catch (e) {
    box.innerHTML = `<ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
  }
}
