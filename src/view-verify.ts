import { fetchLog, type Logged } from "./agent";
import { AGENT_KEYS, AGENT_NAME, RULE_KEYS, ruleName } from "./ens";
import { esc } from "./format";
import { consensusToIso, TOPIC_RE } from "./hedera";
import { erc8004Url, ETHERSCAN, fillAgentEns, fillEns, GATE } from "./onchain";

const link = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
const fail = (thing: string) => `<span class="muted">Couldn't read ${esc(thing)} right now. Try again in a minute.</span>`;

/** Newest decision that carries a swap tx (fetchLog returns newest first). */
export const latestSwap = (list: Logged[]) => list.find((e) => e.action !== "hold" && e.tx);

async function topicOf(file: string): Promise<string> {
  const t = ((await (await fetch(`./${file}`)).json()) as { topic_id?: string }).topic_id ?? "";
  if (!TOPIC_RE.test(t)) throw new Error("no topic");
  return t;
}

const when = (e: Logged) => consensusToIso(e.ts).replace("T", " ").slice(0, 16);

const CLAIMS: { id: string; claim: string }[] = [
  { id: "rules", claim: "Rules are registered on Hedera before they are tested." },
  { id: "post", claim: "The agent posts every decision to Hedera." },
  { id: "swap", claim: "The agent swapped on SaucerSwap." },
  { id: "agent-ens", claim: "The agent has an ENS name with live records." },
  { id: "rule-ens", claim: "Rules get ENS names." },
  { id: "erc", claim: "The agent has an ERC-8004 identity." },
  { id: "gate", claim: "A Uniswap v4 hook refuses FAIL rules on-chain." },
];

export async function renderVerify(app: HTMLElement) {
  app.innerHTML =
    `<h1>Verify</h1><p class="lead">Every claim Verdict makes, with the proof to open. Each proof is read live from Hedera and Sepolia when this page loads.</p>` +
    `<table class="kv gate"><tbody>` +
    CLAIMS.map((c) => `<tr><th scope="row">${esc(c.claim)}</th><td><div data-slot="${c.id}" aria-live="polite"><span class="loading">Reading...</span></div></td></tr>`).join("") +
    `</tbody></table>`;
  const slot = (id: string) => app.querySelector<HTMLElement>(`[data-slot="${id}"]`);
  // Set only while the slot is still on the page, so leaving #/verify mid-fetch is harmless.
  const put = (id: string, html: string) => {
    const el = slot(id);
    if (el?.isConnected) el.innerHTML = html;
  };
  const stripHeading = (id: string) => slot(id)?.querySelector("h2")?.remove();

  const ensSlot = (id: string) => slot(id);
  const agentEns = ensSlot("agent-ens");
  const ruleEns = ensSlot("rule-ens");
  const name = ruleName(GATE.ruleHash);

  // ENS and ERC-8004 reads run in parallel with the Hedera ones.
  const tasks: Promise<void>[] = [];

  tasks.push(
    (async () => {
      try {
        const t = await topicOf("hedera.json");
        put("rules", link(`https://hashscan.io/testnet/topic/${t}`, `Registry topic ${t} on HashScan`));
      } catch {
        put("rules", fail("the registry topic"));
      }
    })(),
  );

  tasks.push(
    (async () => {
      let list: Logged[];
      let t: string;
      try {
        t = await topicOf("agent.json");
        list = await fetchLog(t);
      } catch {
        put("post", fail("the agent topic"));
        put("swap", fail("the agent topic"));
        return;
      }
      const last = list[0];
      put("post", last ? link(`https://hashscan.io/testnet/topic/${t}/message/${last.seq}`, `Latest decision, message ${last.seq}, ${when(last)} UTC`) : `<span class="muted">The agent has not posted a decision yet.</span>`);
      const s = latestSwap(list);
      put("swap", s ? link(`https://hashscan.io/testnet/transaction/${s.tx}`, `Swap tx from ${when(s)} UTC on HashScan`) : `<span class="muted">No swap in the latest ${list.length} decisions.</span>`);
    })(),
  );

  tasks.push(
    (async () => {
      let agentId = "";
      try {
        agentId = ((await (await fetch("./ens.json")).json()) as { agentId?: string }).agentId ?? "";
      } catch {
        /* handled below */
      }
      const ok = /^\d+$/.test(agentId);
      put("erc", ok ? link(erc8004Url(agentId), `Agent id ${agentId} on Etherscan`) : fail("the agent id"));
      if (agentEns?.isConnected) {
        await fillAgentEns(agentEns, AGENT_NAME, AGENT_KEYS, ok ? agentId : "");
        stripHeading("agent-ens");
      }
    })(),
  );

  tasks.push(
    (async () => {
      if (!ruleEns?.isConnected) return;
      await fillEns(ruleEns, name, RULE_KEYS, "");
      stripHeading("rule-ens");
    })(),
  );

  put(
    "gate",
    [
      link(`${ETHERSCAN}/address/${GATE.address}`, "Gate contract"),
      ...GATE.swaps.map((s) => link(`${ETHERSCAN}/tx/${s.tx}`, s.label)),
    ].join("<br>"),
  );

  await Promise.all(tasks);
}
