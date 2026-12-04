// Read-only check of the SaucerSwap testnet ids the agent uses, and a 1 HBAR quote. Sends nothing.
// Run: npx vite-node scripts/probe.ts
import { ContractId, TokenId } from "@hashgraph/sdk";
import { MIRROR } from "../src/hedera";

const ROUTER = ContractId.fromString("0.0.19264");
const WHBAR = TokenId.fromString("0.0.15058");
const TOKEN = TokenId.fromString("0.0.1183558");
const get = async (p: string) => {
  const r = await fetch(MIRROR + p);
  return r.ok ? ((await r.json()) as Record<string, unknown>) : { status: r.status };
};
const c = await get(`/api/v1/contracts/${ROUTER}`);
console.log("router", ROUTER.toString(), c.status ?? "found", c.evm_address ?? "");
for (const t of [WHBAR, TOKEN]) {
  const x = await get(`/api/v1/tokens/${t}`);
  console.log("token", t.toString(), x.status ?? "", x.name ?? "", x.symbol ?? "", x.decimals ?? "");
}
const w = (h: string) => h.padStart(64, "0");
const data = "0xd06ca61f" + w((10n ** 8n).toString(16)) + w("40") + w("2") + w(WHBAR.toSolidityAddress()) + w(TOKEN.toSolidityAddress());
const res = await fetch(`${MIRROR}/api/v1/contracts/call`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ data, to: "0x" + ROUTER.toSolidityAddress(), block: "latest" }),
});
const out = res.ok ? ((await res.json()) as { result?: string }).result ?? "" : "";
console.log("quote 1 HBAR ->", res.status, out ? BigInt("0x" + out.slice(-64)).toString() : "none", "token units");
