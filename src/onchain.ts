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

const ETHERSCAN = "https://sepolia.etherscan.io";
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
    row("ENS name", ext(`https://sepolia.app.ens.domains/${g.ens}?tab=records`, g.ens)) +
    g.swaps.map((s) => row(s.label, ext(`${ETHERSCAN}/tx/${s.tx}`, `${s.tx.slice(0, 10)}… on Etherscan`))).join("") +
    `</tbody></table>`
  );
}
