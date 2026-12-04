import { chainName, consentKey, readAgentRecords, resolveTexts, SEPOLIA_CHAIN_ID, type AgentRecords } from "./ens";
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
export const erc8004Url = (agentId: string, registry: string) => `${ETHERSCAN}/nft/${registry}/${agentId}`;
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

const addrLink = (a: string, chainId = SEPOLIA_CHAIN_ID) =>
  chainId === SEPOLIA_CHAIN_ID ? ext(`${ETHERSCAN}/address/${a}`, a) : esc(a);
const day = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
/** A record row: plain-language label, value, and the record key it came from. */
const rec = (label: string, key: string, v: string) => `<tr><th scope="row">${esc(label)}<br><code class="key">${esc(key)}</code></th><td>${v}</td></tr>`;
const none = `<span class="muted">not set</span>`;

/** Every record of the agent name, decoded: ENSIP-25/26/28/31, addr, and the agent's own decision records. */
export function agentEnsHtml(name: string, r: AgentRecords | null | Error, heading = "Agent identity"): string {
  if (!r || r instanceof Error) return ensHtml(name, r, heading);
  const head = `${heading ? `<h2>${esc(heading)}</h2>` : ""}<p class="lead">${ext(ensApp(name), name)} on ENS (Sepolia). Every row is resolved live from Sepolia through the ENS UniversalResolver; the ERC-8004 id is read from the ENSIP-25 record key.</p>`;
  const t = r.texts;
  const reg = r.registration;
  const ID = "ERC-8004 agent id (ENSIP-25)";
  const regRow =
    reg instanceof Error
      ? rec(ID, "agent-registration[…]", `<span class="muted">Couldn't list the record keys right now (${esc(reg.message)}).</span>`)
      : reg
        ? rec(ID, reg.key, `${ext(erc8004Url(reg.agentId, reg.registry), reg.agentId)} in registry ${addrLink(reg.registry, reg.chainId)} on ${esc(chainName(reg.chainId))}`)
        : rec(ID, "agent-registration[…]", none);
  const c = r.consent;
  const consent = !r.account
    ? none
    : `${addrLink(r.account)} on Sepolia<br>` +
      (!c
        ? `<span class="muted">no consent record</span>`
        : !c.signed
          ? `<span class="st no">consent signature does not match this account</span>`
          : c.expiresAt * 1000 < Date.now()
            ? `<span class="st no">consent expired ${esc(day(c.expiresAt))}</span>`
            : `consent signed by this account, valid until ${esc(day(c.expiresAt))}`);
  const pay = r.payment
    ? `<ol class="plain">${r.payment.map((p) => `<li>${p.address ? `token ${addrLink(p.address, p.chainId)}` : "native ETH"} on ${esc(chainName(p.chainId))}</li>`).join("")}</ol>`
    : none;
  const txt = (k: string, f = esc) => (t[k] ? f(t[k]) : none);
  const prose = (v: string) => `<p class="prose">${esc(v)}</p>`; // left-aligned text, not a right-aligned value
  const link = (v: string) => (/^https:\/\/[^\s"<>]+$/.test(v) ? ext(v, v) : esc(v));
  return (
    head +
    `<table class="kv gate"><tbody>` +
    rec("Latest decision", "agent.decision", t["agent.decision"] ? esc(t["agent.decision"]) : "none yet") +
    rec("HCS message", "agent.hcs", t["agent.hcs"] ? hcsHtml(t["agent.hcs"]) : "none yet") +
    regRow +
    rec("Wallet", "addr (ETH)", r.wallet ? addrLink(r.wallet) : none) +
    rec("Accounts with consent (ENSIP-28)", consentKey(r.account || "<account>"), consent) +
    rec("Paid in, by preference (ENSIP-31)", "payment-preference", pay) +
    rec("Description", "description", txt("description", prose)) +
    rec("What it does (ENSIP-26)", "agent-context", txt("agent-context", prose)) +
    rec("Endpoint", "agent-endpoint[web]", txt("agent-endpoint[web]", link)) +
    rec("Website", "url", txt("url", link)) +
    `</tbody></table>`
  );
}

/** Fills `slot` with the agent's live ENS block; returns the records (null if the read failed). */
export async function fillAgentEns(slot: HTMLElement, name: string, keys: readonly string[], heading = "Agent identity", read = readAgentRecords): Promise<AgentRecords | null> {
  slot.innerHTML = agentEnsHtml(name, null, heading);
  try {
    const r = await read(name, keys);
    if (slot.isConnected) slot.innerHTML = agentEnsHtml(name, r, heading);
    return r;
  } catch (e) {
    if (slot.isConnected) slot.innerHTML = agentEnsHtml(name, e as Error, heading);
    return null;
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
