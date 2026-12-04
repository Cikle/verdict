import { resolveTexts } from "./ens";
import { esc, hashChip } from "./format";

/** VerdictGate (Uniswap v4 hook) on Sepolia, see contracts/README.md. */
export const GATE = {
  address: "0x2875138e705CEAfc4B1c94133c84575E01BA0080",
  passStrategy: "0x7FC760C37Bf92B1784462B64582b4B722cD04878",
  ruleHash: "2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846",
  /** Sepolia demo swaps in order (same wallet and pool, contracts/README.md); rows are hidden while empty. */
  swaps: [
    { label: "1. PASS swap, allowed", tx: "0x5bc6f27deddca800d081cffc3a2e9f8be9a3907eadafd0d07b1b4a5432aefd44" },
    { label: "2. FAIL swap, refused", tx: "0x26f42c8f11641b1642f73c47cb03fb3a7be1ac7e479e83cde7414a9f118e520e" },
    { label: "3. PASS swap again, allowed", tx: "0xe4a65941aeb7f7f35f3852733c3b3338f8da64218cc743c691ac54b03967b246" },
  ],
  /** ENS name on Sepolia whose text records carry this rule's hash and result (contracts/script/Ens.s.sol). */
  ens: "verdict.eth",
};

export const ETHERSCAN = "https://sepolia.etherscan.io";
export const erc8004Url = (agentId: string) => `${ETHERSCAN}/nft/0x8004A818BFB912233c491871b3d84c89A494BD9e/${agentId}`;
const ext = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
const row = (k: string, v: string) => `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`;

export function gateHtml(g = GATE): string {
  return (
    `<h2>On-chain gate</h2>` +
    `<p class="lead">VerdictGate is a Uniswap v4 hook on Sepolia testnet. In a pool that uses it, a wallet can swap only if its Verdict result is PASS. ` +
    `Any other wallet's swap is refused with <code>NotPassed</code>. For the demo, the attester marked its own wallet PASS for the forward-test rule below; that rule's own verdict is still open.</p>` +
    `<table class="kv gate"><tbody>` +
    row("Gate contract", ext(`${ETHERSCAN}/address/${g.address}`, g.address)) +
    row("PASS wallet", ext(`${ETHERSCAN}/address/${g.passStrategy}`, g.passStrategy)) +
    row("Rule", hashChip(g.ruleHash, `#/v/${g.ruleHash}`)) +
    g.swaps.map((s) => row(s.label, ext(`${ETHERSCAN}/tx/${s.tx}`, `${s.tx.slice(0, 10)}… on Etherscan`))).join("") +
    `</tbody></table>` +
    `<div class="ens-live" data-ens="${esc(g.ens)}" aria-live="polite"></div>`
  );
}

const ensApp = (name: string) => `https://sepolia.app.ens.domains/${name}?tab=records`;

/** An ENS name and its records as read from Sepolia; `records` null while loading, Error if the read failed. */
export function ensHtml(name: string, records: Record<string, string> | null | Error, heading = "Name"): string {
  const head = `${heading ? `<h2>${esc(heading)}</h2>` : ""}<p class="lead">${ext(ensApp(name), name)} on ENS (Sepolia). Records resolved live from Sepolia through the ENS UniversalResolver, not copied from this site.</p>`;
  if (records === null) return head + `<p class="loading">Reading ${esc(name)} from Sepolia...</p>`;
  if (records instanceof Error) return head + `<p class="muted">Couldn't read ENS right now (${esc(records.message)}). Try again in a minute; this says nothing about the records.</p>`;
  const set = Object.entries(records).filter(([, v]) => v);
  if (set.length === 0) return head + `<p class="muted">This name has no records yet.</p>`;
  const val = (v: string) => (/^https:\/\/[^\s"<>]+$/.test(v) ? ext(v, v) : esc(v));
  return head + `<table class="kv gate"><tbody>${set.map(([k, v]) => `<tr><th scope="row"><code>${esc(k)}</code></th><td>${val(v)}</td></tr>`).join("")}</tbody></table>`;
}

/** agent.hcs is "<topic>#<sequence>"; anything else is shown as plain text. */
export const hcsHtml = (v: string) => {
  const m = /^(\d+\.\d+\.\d+)#(\d+)$/.exec(v);
  return m ? ext(`https://hashscan.io/testnet/topic/${m[1]}/message/${m[2]}`, v) : esc(v);
};

/** The agent's ENS name as read live: latest decision, HCS message, ERC-8004 id; same states as ensHtml. */
export function agentEnsHtml(name: string, records: Record<string, string> | null | Error, agentId: string, heading = "Agent identity"): string {
  if (!records || records instanceof Error) return ensHtml(name, records, heading);
  const head = `${heading ? `<h2>${esc(heading)}</h2>` : ""}<p class="lead">${ext(ensApp(name), name)} on ENS (Sepolia). Records resolved live from Sepolia through the ENS UniversalResolver, not copied from this site.</p>`;
  return (
    head +
    `<table class="kv gate"><tbody>` +
    row("Latest decision", records["agent.decision"] ? esc(records["agent.decision"]) : "none yet") +
    row("HCS message", records["agent.hcs"] ? hcsHtml(records["agent.hcs"]) : "none yet") +
    (agentId ? row("ERC-8004 agent id", ext(erc8004Url(agentId), agentId)) : "") +
    row("ENS name", ext(`${ETHERSCAN}/enslookup-search?search=${name}`, name)) +
    `</tbody></table>`
  );
}

/** Fills `slot` with the agent's live ENS block. */
export async function fillAgentEns(slot: HTMLElement, name: string, keys: readonly string[], agentId: string, read = resolveTexts, heading = "Agent identity") {
  slot.innerHTML = agentEnsHtml(name, null, agentId, heading);
  try {
    slot.innerHTML = agentEnsHtml(name, await read(name, keys), agentId, heading);
  } catch (e) {
    slot.innerHTML = agentEnsHtml(name, e as Error, agentId, heading);
  }
}

/** Fills `slot` with the name's live records. */
export async function fillEns(slot: HTMLElement, name: string, keys: readonly string[], heading = "Name", read = resolveTexts) {
  slot.innerHTML = ensHtml(name, null, heading);
  try {
    slot.innerHTML = ensHtml(name, await read(name, keys), heading);
  } catch (e) {
    slot.innerHTML = ensHtml(name, e as Error, heading);
  }
}
