import { fetchLog, type Logged } from "./agent";
import { AGENT_KEYS, AGENT_NAME, ENS_PARENT, parseName, readAgentRecords, resolveRule, RULE_KEYS, ruleName } from "./ens";
import { esc, hashChip } from "./format";
import { consensusToIso, MIRROR, TOPIC_RE } from "./hedera";
import { erc8004Url, ETHERSCAN, fillEns, GATE, loadGate, txLink } from "./onchain";
import { registryOnce } from "./registry";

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
  { id: "rules", claim: "Live rules are timestamped on Hedera before their test starts." },
  { id: "post", claim: "The agent posts every decision to Hedera." },
  { id: "swap", claim: "The agent swapped on SaucerSwap." },
  { id: "critic", claim: "A second agent reviews every decision on Hedera." },
  { id: "x402", claim: "The agent pays for its market data over x402." },
  { id: "agent-ens", claim: "The agent has an ENS name with live records." },
  { id: "rule-ens", claim: "Rules get ENS names." },
  { id: "erc", claim: "The agent is listed in ERC-8004, a public registry of AI agents." },
  { id: "link", claim: "Its Hedera account points to that ERC-8004 entry." },
  { id: "gate", claim: "A Uniswap v4 hook lets PASS wallets swap and refuses FAIL ones." },
];

function wireLookup(form: HTMLFormElement, input: HTMLInputElement, out: HTMLElement) {
  let n = 0;
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const id = ++n; // a newer lookup wins
    const name = parseName(input.value);
    if (!name) {
      out.innerHTML = `<p class="st no">That is not an ENS name. Try one like r-&lt;8 hex&gt;.${esc(ENS_PARENT)}.</p>`;
      return;
    }
    out.innerHTML = `<p class="loading">Resolving ${esc(name)} on Sepolia...</p>`;
    let html: string;
    try {
      const r = await resolveRule(name);
      if ("error" in r) html = `<p class="st no">${esc(r.error)}.</p>`;
      else {
        const e = (await registryOnce().catch(() => [])).find((x) => x.hash === r.hash);
        html =
          `<p class="sentence"><code>verdict.rule</code> of ${esc(name)}: ${hashChip(r.hash)}</p>` +
          `<p class="sentence">${e ? `That is "${esc(e.name)}" in the registry.` : "No rule with this hash is in the registry."} <a href="#/v/${esc(name)}">Open its verdict</a></p>`;
      }
    } catch (e) {
      html = `<p class="st no">Couldn't read ENS right now (${esc((e as Error).message)}). Try again in a minute.</p>`;
    }
    if (id === n && out.isConnected) out.innerHTML = html;
  });
}

export async function renderVerify(app: HTMLElement) {
  app.innerHTML =
    `<h1>Verify: the proof behind every claim</h1><p class="lead">Each claim links to its proof on HashScan (Hedera) or Etherscan (Sepolia). ` +
    `Every proof is read live when this page loads.</p>` +
    `<table class="kv gate"><tbody>` +
    CLAIMS.map((c) => `<tr><th scope="row">${esc(c.claim)}</th><td><div data-slot="${c.id}" aria-live="polite"><span class="loading">Reading...</span></div></td></tr>`).join("") +
    `</tbody></table>` +
    `<h2>Look up a rule by name</h2><p class="lead">Type a rule's ENS name to read its <code>verdict.rule</code> hash, check it fits the name, and find the rule. Other agents check rules the same way.</p>` +
    `<form id="name-form"><label>ENS name<input id="name-in" placeholder="r-&lt;8 hex&gt;.${esc(ENS_PARENT)}" autocomplete="off" spellcheck="false" autocapitalize="off"></label>` +
    `<button type="submit" class="primary">Resolve</button></form><div id="name-out" aria-live="polite"></div>`;
  const nameIn = app.querySelector<HTMLInputElement>("#name-in")!;
  wireLookup(app.querySelector("#name-form")!, nameIn, app.querySelector("#name-out")!);
  // The example rule name is the rule verdict.eth's own verdict.rule record points at, resolved now, not a constant.
  const example = resolveRule(ENS_PARENT).then((r) => ("error" in r ? null : ruleName(r.hash)), () => null);
  void example.then((n) => {
    if (n && !nameIn.value) nameIn.value = n;
  });
  // Looked up once, so a later load of #/verify can never receive this load's writes.
  const slots = new Map(CLAIMS.map((c) => [c.id, app.querySelector<HTMLElement>(`[data-slot="${c.id}"]`)!]));
  const slot = (id: string) => slots.get(id)!;
  // Skipped once the slot has left the page (user navigated away mid-fetch).
  const put = (id: string, html: string) => {
    if (slot(id).isConnected) slot(id).innerHTML = html;
  };
  put("agent-ens", `<a href="#/agent">${esc(AGENT_NAME)}: its records, read live, are on the Agent page</a>`);
  const ruleEns = slot("rule-ens");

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
        // All pages (100 per read): a swap can sit behind more than 25 holds.
        list = await fetchLog(t, true);
      } catch {
        put("post", fail("the agent topic"));
        put("swap", fail("the agent topic"));
        return;
      }
      const last = list[0];
      put("post", last ? link(`https://hashscan.io/testnet/transaction/${last.ts}`, `Latest decision, message ${last.seq}, ${when(last)} UTC`) : `<span class="muted">The agent has not posted a decision yet.</span>`);
      const s = latestSwap(list);
      put("swap", s ? link(`https://hashscan.io/testnet/transaction/${s.tx}`, `Swap tx from ${when(s)} UTC on HashScan`) : `<span class="muted">No swap in the ${list.length} decisions logged.</span>`);
    })(),
  );

  // The critic topic and the agent's account memo, both from agent.json and the mirror node.
  const agentCfg = fetch("./agent.json").then((r) => r.json() as Promise<{ critic_topic_id?: string; account_id?: string }>);
  tasks.push(
    (async () => {
      const c = (await agentCfg.catch(() => ({}) as { critic_topic_id?: string })).critic_topic_id ?? "";
      put("critic", TOPIC_RE.test(c) ? link(`https://hashscan.io/testnet/topic/${c}`, `Critic topic ${c} on HashScan: concur or veto per decision`) : fail("the critic topic"));
    })(),
  );

  tasks.push(
    (async () => {
      // The agent id comes from the ENSIP-25 record key on agent.verdict.eth, not from this site.
      const r = await readAgentRecords(AGENT_NAME, AGENT_KEYS).then((a) => a.registration, () => null);
      const ok = !!r && !(r instanceof Error);
      put("erc", ok ? link(erc8004Url(r.agentId, r.registry), `Agent id ${r.agentId} on Etherscan, read from ${AGENT_NAME}`) : fail("the agent id"));
      // The way back: the Hedera account's memo names the same registry entry.
      try {
        const acct = (await agentCfg).account_id ?? "";
        if (!ok || !TOPIC_RE.test(acct)) throw new Error();
        const memo = ((await (await fetch(`${MIRROR}/api/v1/accounts/${acct}`)).json()) as { memo?: string }).memo ?? "";
        put(
          "link",
          memo.startsWith("erc8004:") && memo.endsWith(`#${r.agentId}`)
            ? `${link(`https://hashscan.io/testnet/account/${acct}`, `Account ${acct}`)} memo: <code>${esc(memo)}</code>`
            : `<span class="muted">Account ${esc(acct)} has no memo naming agent ${esc(r.agentId)}.</span>`,
        );
      } catch {
        put("link", fail("the agent's Hedera account"));
      }
    })(),
  );

  tasks.push(
    (async () => {
      const name = await example;
      if (!name) put("rule-ens", fail(`${ENS_PARENT}'s verdict.rule record`));
      else if (ruleEns.isConnected) await fillEns(ruleEns, name, RULE_KEYS, "");
    })(),
  );

  // The first purchase (4 Dec 2026, settled by the x402.org facilitator); later ones are in the agent's run log.
  put("x402", link("https://hashscan.io/testnet/transaction/1796422879.603867327", "0.01 HBAR settlement on HashScan, agent to data account"));

  tasks.push(
    (async () => {
      const swaps = await loadGate().then((g) => g.swaps, () => []);
      put("gate", [link(`${ETHERSCAN}/address/${GATE.address}`, "Gate contract"), ...swaps.map((s) => txLink(s.tx, s.label))].join("<br>"));
    })(),
  );

  await Promise.all(tasks);
}
