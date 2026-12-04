import { addressArg, calldata, chainName, consentKey, ethCalls, readAgentRecords, resolveTexts, SEPOLIA_CHAIN_ID, type AgentRecords } from "./ens";
import { esc, hashChip, verdictTag } from "./format";
import type { VerdictLabel } from "./twins";

/** VerdictGate (Uniswap v4 hook) on Sepolia, see contracts/README.md. Wallets, rules and demo swaps: public/gate.json. */
export const GATE = {
  address: "0x2875138e705CEAfc4B1c94133c84575E01BA0080",
  /** Registered forward-test rule whose ENS name the Verify page shows. */
  ensRuleHash: "2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846",
  /** ENS name on Sepolia whose text records carry the registry's records (contracts/script/Ens.s.sol). */
  ens: "verdict.eth",
};

/** One wallet the gate knows, with the rule it carries. `hash` and `result` are written by scripts/ens-sync.ts. */
export interface GateStrategy {
  wallet: string;
  name: string;
  note?: string;
  rule: unknown;
  hash?: string;
  result?: { verdict: VerdictLabel; percentile: number; trades: number };
  /** The last setVerdict tx the sync sent for this wallet. */
  setTx?: string;
}
export interface GateSwap {
  label: string;
  wallet: string;
  tx: string;
  ok: boolean;
}
export interface GateData {
  address: string;
  pool: { router: string; token0: string; token1: string; fee: number; tickSpacing: number };
  strategies: GateStrategy[];
  swaps: GateSwap[];
}
/** What verdictOf(wallet) returns on-chain now; hash "" when never set. */
export interface OnChainVerdict {
  hash: string;
  pass: boolean;
}

export const verdictOfCall = (wallet: string) => calldata("verdictOf(address)", [addressArg(wallet)]);
export function decodeVerdictOf(ret: string | null): OnChainVerdict {
  const h = (ret ?? "").replace(/^0x/, "");
  if (h.length < 128) return { hash: "", pass: false };
  const hash = h.slice(0, 64);
  return { hash: /^0+$/.test(hash) ? "" : hash, pass: BigInt("0x" + h.slice(64, 128)) === 1n };
}

/** verdictOf for every strategy, one batched eth_call to Sepolia. */
export const readGate = async (g: GateData, rpc?: string, fetchFn: typeof fetch = fetch): Promise<OnChainVerdict[]> =>
  (await ethCalls(g.strategies.map((s) => ({ to: g.address, data: verdictOfCall(s.wallet) })), rpc, fetchFn)).map(decodeVerdictOf);

export async function loadGate(fetchFn: typeof fetch = fetch): Promise<GateData> {
  const res = await fetchFn("./gate.json");
  if (!res.ok) throw new Error(`Could not load the gate data (HTTP ${res.status}).`);
  return (await res.json()) as GateData;
}

export const ETHERSCAN = "https://sepolia.etherscan.io";
export const erc8004Url = (agentId: string, registry: string) => `${ETHERSCAN}/nft/${registry}/${agentId}`;
const ext = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
const TX_RE = /^0x[0-9a-f]{64}$/i;
/** Etherscan link for a tx hash from gate.json; anything that is not a 32-byte hex hash is shown as plain text. */
export const txLink = (tx: string, text: string) => (TX_RE.test(tx) ? ext(`${ETHERSCAN}/tx/${tx}`, text) : `<span class="muted">invalid tx</span>`);
const row = (k: string, v: string) => `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function onChainCell(s: GateStrategy, live: OnChainVerdict | undefined | null | Error): string {
  if (live === null) return `<span class="loading">Reading...</span>`;
  if (live === undefined || live instanceof Error) return `<span class="muted">Couldn't read</span>`;
  if (!live.hash) return `<span class="muted">Not set</span>`;
  const tag = verdictTag(live.pass ? "PASS" : "FAIL");
  const stale = s.result && live.pass !== (s.result.verdict === "PASS");
  if (live.hash !== s.hash || stale) return `${tag} <span class="muted">for rule ${esc(live.hash.slice(0, 8))}, not synced yet</span>`;
  return s.setTx ? `${tag}<br>${txLink(s.setTx, "setVerdict tx")}` : tag;
}

/** The gate block. `live` is verdictOf per strategy as read from Sepolia: null while loading, Error if the read failed. */
export function gateHtml(g: GateData, live: OnChainVerdict[] | null | Error): string {
  const head = `<thead><tr><th>Wallet</th><th>Rule it carries</th><th>Computed</th><th>On chain now</th></tr></thead>`;
  const rows = g.strategies
    .map((s, i) => {
      const r = s.result;
      const computed = r ? `${verdictTag(r.verdict)} <span class="muted">beat ${Math.round(r.percentile * 100)}% of twins, ${r.trades} trades</span>` : `<span class="muted">Not computed yet</span>`;
      return (
        `<tr><td data-label="Wallet" class="n">${ext(`${ETHERSCAN}/address/${s.wallet}`, short(s.wallet))}</td>` +
        `<td data-label="Rule">${esc(s.name)}${s.hash ? `<br>${hashChip(s.hash)}` : ""}${s.note ? `<br><span class="muted">${esc(s.note)}</span>` : ""}</td>` +
        `<td data-label="Computed">${computed}</td>` +
        `<td data-label="On chain">${onChainCell(s, live instanceof Error ? live : live === null ? null : live[i])}</td></tr>`
      );
    })
    .join("");
  return (
    `<h2>Uniswap gate: only PASS rules may swap</h2>` +
    `<p class="lead">VerdictGate is a Uniswap v4 hook: a small contract the pool asks before every swap. It lets a wallet swap only if that wallet's rule has a PASS; ` +
    `any other swap is refused. Below: two test wallets, one PASS and one FAIL, and their two swaps on Sepolia (Ethereum's test network). ` +
    `The last column is read live from the contract.</p>` +
    `<table class="list gate-wallets">${head}<tbody>${rows}</tbody></table>` +
    `<table class="kv gate"><tbody>` +
    row("Gate contract", ext(`${ETHERSCAN}/address/${g.address}`, g.address)) +
    g.swaps.map((s) => row(s.label, `${txLink(s.tx, `${s.tx.slice(0, 10)}… on Etherscan`)} <span class="muted">${s.ok ? "succeeded" : "failed, as it should"}</span>`)).join("") +
    `</tbody></table>`
  );
}

/** Fills `slot` with the gate block: the data file first, then the live verdictOf reads. */
export async function fillGate(slot: HTMLElement, load = loadGate, read = readGate) {
  let g: GateData;
  try {
    g = await load();
  } catch (e) {
    slot.innerHTML = `<h2>Uniswap gate: only PASS rules may swap</h2><ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
    return;
  }
  slot.innerHTML = gateHtml(g, null);
  try {
    slot.innerHTML = gateHtml(g, await read(g));
  } catch (e) {
    slot.innerHTML = gateHtml(g, e as Error);
  }
}

const ensApp = (name: string) => `https://sepolia.app.ens.domains/${name}?tab=records`;

/** An ENS name and its records as read from Sepolia; `records` null while loading, Error if the read failed. */
const ruleLead = (name: string) =>
  `${ext(ensApp(name), name)} on ENS. Its text records (small public notes on the name) hold the rule's hash, its result and where it was timestamped on Hedera, ` +
  `so other agents can look the rule up by name. Read live from ENS on Sepolia, Ethereum's test network, not copied from this site.`;
const agentLead = (name: string) =>
  `The agent's ENS name is ${ext(ensApp(name), name)}. Its text records (small public notes on the name) say what it does, ` +
  `its wallet, its latest decision and where other agents can reach it, so anyone can look it up and check it. Every row is read live from ENS on Sepolia, Ethereum's test network.`;

export function ensHtml(name: string, records: Record<string, string> | null | Error, heading = "Name", lead = ruleLead(name)): string {
  const head = `${heading ? `<h2>${esc(heading)}</h2>` : ""}<p class="lead">${lead}</p>`;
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
  if (!r || r instanceof Error) return ensHtml(name, r, heading, agentLead(name));
  const head = `${heading ? `<h2>${esc(heading)}</h2>` : ""}<p class="lead">${agentLead(name)}</p>`;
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
    rec("MCP endpoint (where AI tools ask Verdict about rules)", "agent-endpoint[mcp]", txt("agent-endpoint[mcp]", link)) +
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
