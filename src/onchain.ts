import { addressArg, calldata, ethCalls, resolveTexts } from "./ens";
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
export const erc8004Url = (agentId: string) => `${ETHERSCAN}/nft/0x8004A818BFB912233c491871b3d84c89A494BD9e/${agentId}`;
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
    `<h2>On-chain gate</h2>` +
    `<p class="lead">VerdictGate is a Uniswap v4 hook on Sepolia testnet. In a pool that uses it, a wallet can swap only if its Verdict result is PASS; any other swap is refused with <code>NotPassed</code>. ` +
    `Each wallet below carries one rule. Its verdict is computed by this site's own engine and written to the hook by <code>scripts/ens-sync.ts</code>. The last column is read live from the hook on Sepolia.</p>` +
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
    slot.innerHTML = `<h2>On-chain gate</h2><ul class="err"><li>${esc((e as Error).message)}</li></ul>`;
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
