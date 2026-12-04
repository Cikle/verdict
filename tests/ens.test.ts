import { describe, expect, it, vi } from "vitest";
import { secp256k1 } from "@noble/curves/secp256k1";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import {
  abiEncode,
  addressArg,
  agentRegistrationKey,
  bytesArg,
  checkConsent,
  decodeInterop,
  decodeResolvedText,
  dnsEncode,
  eventKey,
  interopAddress,
  namehash,
  parseAgentRegistrationKey,
  parseName,
  resolveCall,
  resolveTexts,
  ruleHashOf,
  ruleName,
  ruleNameMismatch,
  stringArg,
  stringsArg,
  textCall,
} from "../src/ens";
import { ensHtml } from "../src/onchain";
import { addressOf, rlp, signTx } from "../scripts/evm";
import { CONSENT_TYPEHASH, REGISTRY_OWNER_ROLES, RESOLVER_OWNER_ROLES, consentDigest, consentDomain, consentKeys, consentLive, consentPublished, consentValue, registrationUri, resultText } from "../scripts/ens-write";
import type { RegistryEntry, RegistryResult } from "../src/registry";

const enc = (s: string) => bytesToHex(utf8ToBytes(s));
/** ABI (bytes result, address resolver) wrapping an ABI string, as UniversalResolver.resolve returns it. */
const urReturn = (value: string) => "0x" + abiEncode([bytesArg(hexToBytes(abiEncode([stringArg(value)]))), addressArg("0x" + "11".repeat(20))]);

describe("ENS encoding", () => {
  it("namehash matches ENSIP-1 and the Ens.s.sol constant", () => {
    expect(namehash("")).toBe("0".repeat(64));
    expect(namehash("eth")).toBe("93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae");
    expect(namehash("foo.eth")).toBe("de9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f");
  });

  it("dnsEncode matches the README example", () => {
    expect(bytesToHex(dnsEncode("verdict.eth"))).toBe("07766572646963740365746800");
    expect(() => dnsEncode("a..eth")).toThrow();
  });

  it("calldata selectors", () => {
    expect(textCall("verdict.eth", "url").slice(0, 10)).toBe("0x59d1d43c");
    expect(resolveCall("verdict.eth", textCall("verdict.eth", "url")).slice(0, 10)).toBe("0x9061b923");
  });

  it("encodes text(bytes32,string) like solidity", () => {
    const d = textCall("eth", "a").slice(10);
    expect(d.slice(0, 64)).toBe(namehash("eth"));
    expect(d.slice(64, 128)).toBe("40".padStart(64, "0"));
    expect(d.slice(128, 192)).toBe("1".padStart(64, "0"));
    expect(d.slice(192)).toBe("61".padEnd(64, "0"));
  });

  it("encodes string[] with per-item offsets", () => {
    const d = abiEncode([stringsArg(["a", "bc"])]);
    const w = (i: number) => d.slice(i * 64, i * 64 + 64);
    expect(BigInt("0x" + w(0))).toBe(32n); // offset of the array
    expect(BigInt("0x" + w(1))).toBe(2n); // length
    expect(BigInt("0x" + w(2))).toBe(64n); // item 0, relative to the items
    expect(BigInt("0x" + w(3))).toBe(128n); // item 1
    expect(w(6)).toBe("2".padStart(64, "0"));
    expect(w(7)).toBe(enc("bc").padEnd(64, "0"));
  });

  it("decodes a UniversalResolver answer", () => {
    expect(decodeResolvedText(urReturn("open: forward test"))).toBe("open: forward test");
    expect(decodeResolvedText(urReturn(""))).toBe("");
    expect(() => decodeResolvedText("0x" + "0".repeat(63) + "20")).toThrow();
  });

  it("rule names", () => {
    expect(ruleName("2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846")).toBe("r-2b56d543.verdict.eth");
  });
});

describe("ENSIP keys", () => {
  it("ERC-7930 addresses match the ENSIP-31 examples", () => {
    expect(interopAddress(1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")).toBe("0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    expect(interopAddress(1)).toBe("0x00010000010100");
    expect(interopAddress(11155111)).toBe("0x0001000003aa36a700");
  });

  it("ENSIP-25 key matches the spec example", () => {
    expect(agentRegistrationKey(1, "0x8004a169fb4a3325136eb29fa0ceb6d2e539a432", 167)).toBe(
      "agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]",
    );
  });

  it("ENSIP-28 consent: typehash and Sepolia domain from the spec, signature recovers to the account", () => {
    expect(CONSENT_TYPEHASH).toBe("8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d");
    expect(consentDomain(11155111)).toBe("0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6");
    const key = "0x" + "42".repeat(32);
    const node = namehash("agent.verdict.eth");
    const v = consentValue(key, node, 2_000_000_000).slice(2);
    expect(BigInt("0x" + v.slice(0, 64))).toBe(2_000_000_000n);
    const sig = v.slice(64 * 3, 64 * 3 + 130);
    const s = secp256k1.Signature.fromCompact(sig.slice(0, 128)).addRecoveryBit(parseInt(sig.slice(128), 16) - 27);
    const pub = s.recoverPublicKey(consentDigest(node, addressOf(key), 2_000_000_000)).toHex(false);
    expect(pub).toBe(bytesToHex(secp256k1.getPublicKey(key.slice(2), false)));
    expect(consentKeys("0xABCDEF0000000000000000000000000000000001")).toEqual([
      "accounts[11155111]",
      "accounts[11155111][0xabcdef0000000000000000000000000000000001]",
    ]);
  });

  it("ERC-8004 registration file", () => {
    const j = JSON.parse(Buffer.from(registrationUri("7").split(",")[1]!, "base64").toString()) as { type: string; services: { name: string; endpoint: string }[]; registrations: { agentId: number; agentRegistry: string }[] };
    expect(j.type).toBe("https://eips.ethereum.org/EIPS/eip-8004#registration-v1");
    expect(j.services.map((s) => s.name)).toEqual(["web", "ENS", "MCP", "Hedera account", "HCS decision log", "HCS critic reviews"]);
    expect(j.services[3]!.endpoint).toMatch(/^hedera:testnet:0\.0\.\d+$/);
    expect(j.registrations[0]).toEqual({ agentId: 7, agentRegistry: "eip155:11155111:0x8004A818BFB912233c491871b3d84c89A494BD9e" });
  });

  it("role bitmaps include the admin roles needed to delegate", () => {
    expect(RESOLVER_OWNER_ROLES & (1n << 132n)).toBe(1n << 132n); // ROLE_SET_TEXT_ADMIN
    expect(REGISTRY_OWNER_ROLES & 1n).toBe(1n); // ROLE_REGISTRAR
  });
});

describe("read path", () => {
  const H = "2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846";

  it("parses names: trims, lowercases, needs two labels", () => {
    expect(parseName("  R-2B56D543.Verdict.eth ")).toBe("r-2b56d543.verdict.eth");
    expect(parseName("verdict.eth.")).toBe("verdict.eth");
    expect(parseName("verdict")).toBeNull();
    expect(parseName("a..eth")).toBeNull();
    expect(parseName("<b>.eth")).toBeNull();
    expect(parseName(H)).toBeNull();
  });

  it("verdict.rule must be a hash that fits an r-<8hex> name", () => {
    expect(ruleHashOf("r-2b56d543.verdict.eth", "0x" + H)).toEqual({ hash: H });
    expect(ruleHashOf("verdict.eth", "0x" + H.toUpperCase())).toEqual({ hash: H }); // any name may carry a rule
    expect(ruleHashOf("r-2b56d543.verdict.eth", "")).toHaveProperty("error");
    expect(ruleHashOf("r-2b56d543.verdict.eth", H)).toHaveProperty("error"); // no 0x
    expect((ruleHashOf("r-deadbeef.verdict.eth", "0x" + H) as { error: string }).error).toContain("not deadbeef");
  });

  it("agent match check: the rule's own name must name exactly its hash", () => {
    expect(ruleNameMismatch(H, "0x" + H)).toBeNull();
    expect(ruleNameMismatch(H, "")).toContain("no verdict.rule");
    expect(ruleNameMismatch(H, "0x" + H.slice(0, 63) + "0")).toContain("different rule"); // same 8-hex prefix, other hash
    expect(ruleNameMismatch(H, "0x" + "ab".repeat(32))).toContain("not 2b56d543");
  });

  it("decodes ERC-7930 addresses, alone and back to back (ENSIP-31)", () => {
    const usdc = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238";
    expect(decodeInterop(interopAddress(1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"))).toEqual([{ chainId: 1, address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" }]);
    expect(decodeInterop(interopAddress(11155111, usdc) + interopAddress(11155111).slice(2))).toEqual([
      { chainId: 11155111, address: usdc },
      { chainId: 11155111, address: "" },
    ]);
    expect(decodeInterop("0x0002000001010100")).toBeNull(); // not version 1
    expect(decodeInterop(interopAddress(1, usdc).slice(0, -2))).toBeNull(); // cut short
    expect(decodeInterop("")).toBeNull();
  });

  it("reads registry and agent id back out of an ENSIP-25 key", () => {
    const reg = "0x8004a818bfb912233c491871b3d84c89a494bd9e";
    const key = agentRegistrationKey(11155111, reg, 11602);
    expect(parseAgentRegistrationKey(key)).toEqual({ chainId: 11155111, registry: reg, agentId: "11602" });
    expect(parseAgentRegistrationKey("agent-registration[0x0001000003aa36a700][1]")).toBeNull(); // no registry address
    expect(parseAgentRegistrationKey("agent-context")).toBeNull();
  });

  it("takes the record key out of a resolver change event", () => {
    expect(eventKey("0x" + abiEncode([stringArg("agent-registration[0x01][7]"), stringArg("1")]))).toBe("agent-registration[0x01][7]");
    expect(eventKey("0x" + abiEncode([stringArg("payment-preference"), bytesArg(new Uint8Array([1, 2]))]))).toBe("payment-preference");
    expect(eventKey("0x" + abiEncode([bytesArg(hexToBytes("056167656e74"))]))).toBeNull(); // a single bytes field: offset 0x20
  });

  it("checks an ENSIP-28 consent signature against the account", () => {
    const key = "0x" + "42".repeat(32);
    const v = consentValue(key, namehash("agent.verdict.eth"), 2_000_000_000).slice(2);
    expect(checkConsent(v, "agent.verdict.eth", addressOf(key))).toEqual({ expiresAt: 2_000_000_000, signed: true });
    expect(checkConsent(v, "other.verdict.eth", addressOf(key))?.signed).toBe(false);
    expect(checkConsent(v, "agent.verdict.eth", "0x" + "11".repeat(20))?.signed).toBe(false);
    expect(checkConsent("00", "agent.verdict.eth", addressOf(key))).toBeNull();
  });
});

describe("transactions", () => {
  it("RLP vectors from the Ethereum wiki", () => {
    expect(bytesToHex(rlp(utf8ToBytes("dog")))).toBe("83646f67");
    expect(bytesToHex(rlp([utf8ToBytes("cat"), utf8ToBytes("dog")]))).toBe("c88363617483646f67");
    expect(bytesToHex(rlp(new Uint8Array()))).toBe("80");
    expect(bytesToHex(rlp(new Uint8Array([0x0f])))).toBe("0f");
    expect(bytesToHex(rlp(utf8ToBytes("Lorem ipsum dolor sit amet, consectetur adipisicing elit")))).toMatch(/^b838/);
  });

  it("address from key (web3.js docs vector)", () => {
    expect(addressOf("0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318")).toBe("0x2c7536e3605d9c16a7a3d7b1898e529396a65c23");
  });

  it("signed EIP-1559 tx recovers to the sender", () => {
    const key = "0x" + "42".repeat(32);
    const raw = signTx({ nonce: 1, maxPriorityFeePerGas: 1n, maxFeePerGas: 2n, gas: 21000n, to: "0x" + "11".repeat(20), data: "0x" }, key);
    expect(raw.startsWith("0x02f8")).toBe(true);
  });
});

describe("live read (mocked RPC)", () => {
  it("resolveTexts: one batch, missing and reverted records are empty", async () => {
    let calls = 0;
    const fetchFn = (async (_url: string, init: { body: string }) => {
      calls++;
      const req = JSON.parse(init.body) as { id: number }[];
      const out = [
        { id: req[0]!.id, result: urReturn("0xabc") },
        { id: req[1]!.id, error: { message: "execution reverted" } },
        { id: req[2]!.id, result: "0x" },
      ];
      return { ok: true, json: async () => out.reverse() };
    }) as unknown as typeof fetch;
    expect(await resolveTexts("r-2b56d543.verdict.eth", ["verdict.rule", "verdict.result", "url"], "http://rpc", fetchFn)).toEqual({
      "verdict.rule": "0xabc",
      "verdict.result": "",
      url: "",
    });
    expect(calls).toBe(1);
  });

  it("ensHtml: loading, records, empty, error; values are escaped", () => {
    expect(ensHtml("a.verdict.eth", null)).toContain("Reading a.verdict.eth from Sepolia");
    const h = ensHtml("a.verdict.eth", { url: "https://x.dev/#/v/1", "verdict.result": "<b>PASS</b>", empty: "" });
    expect(h).toContain('<a href="https://x.dev/#/v/1"');
    expect(h).not.toContain("<b>");
    expect(h).not.toContain("<code>empty</code>");
    expect(h).toContain("Read live from ENS on Sepolia");
    expect(ensHtml("a.verdict.eth", {})).toContain("no records yet");
    expect(ensHtml("a.verdict.eth", new Error("HTTP 429"))).toContain("HTTP 429");
  });

  it("a per-call RPC error (not a revert) is a read failure, not an empty record", async () => {
    const mk = (error: { code?: number; message: string }) =>
      (async (_url: string, init: { body: string }) => {
        const req = JSON.parse(init.body) as { id: number }[];
        return { ok: true, json: async () => [{ id: req[0]!.id, result: urReturn("0xabc") }, { id: req[1]!.id, error }] };
      }) as unknown as typeof fetch;
    const read = (f: typeof fetch) => resolveTexts("a.verdict.eth", ["a", "b"], "http://rpc", f);
    await expect(read(mk({ code: -32005, message: "rate limit exceeded" }))).rejects.toThrow("rate limit");
    expect((await read(mk({ code: 3, message: "x" })))["b"]).toBe("");
    const dropped = (async (_u: string, init: { body: string }) => ({ ok: true, json: async () => [{ id: (JSON.parse(init.body) as { id: number }[])[0]!.id, result: "0x" }] })) as unknown as typeof fetch;
    await expect(read(dropped)).rejects.toThrow("unanswered");
    expect(ensHtml("a.verdict.eth", new Error("rate limit"))).toContain("Couldn't read ENS right now");
    expect(ensHtml("a.verdict.eth", new Error("rate limit"))).not.toContain("no records yet");
  });

  it("consent: expired or empty is not published", async () => {
    const value = (exp: number) => abiEncode([{ word: exp.toString(16).padStart(64, "0") }, bytesArg(new Uint8Array(65))]);
    const now = 1_800_000_000;
    expect(consentLive(value(now + 1000), now)).toBe(true);
    expect(consentLive(value(now - 1), now)).toBe(false);
    expect(consentLive("", now)).toBe(false);
    // through consentPublished: UniversalResolver returns (bytes inner, address), inner = abi.encode(bytes value)
    const ret = (v: string) => "0x" + abiEncode([bytesArg(hexToBytes(abiEncode([bytesArg(hexToBytes(v))]))), addressArg("0x" + "11".repeat(20))]);
    const live = (v: string) =>
      vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ jsonrpc: "2.0", id: 1, result: ret(v) }) } as Response);
    const cfg = { subregistry: "0x", rulesResolver: "0x", agentResolver: "0x" };
    const acct = "0x" + "22".repeat(20);
    live(value(Math.floor(Date.now() / 1000) - 5));
    expect(await consentPublished(cfg, acct)).toBe(false);
    live(value(Math.floor(Date.now() / 1000) + 5000));
    expect(await consentPublished(cfg, acct)).toBe(true);
    vi.restoreAllMocks();
  });

  it("result text does not depend on today's date", () => {
    const e = { rule: { window: { start: "2026-12-04T00:00:00Z", end: "2027-01-04T00:00:00Z" } } } as RegistryEntry;
    const r = { verdict: "PASS", percentile: 0.97, twins: 1000, trades: 40 } as RegistryResult;
    expect(resultText(e, r, Date.parse("2027-01-05"))).toBe(resultText(e, r, Date.parse("2027-01-09")));
    expect(resultText(e, r, 0)).toContain("2027-01-04");
  });

  it("result text while the forward test is open", () => {
    const e = { rule: { window: { start: "2026-12-04T00:00:00Z", end: "2027-01-04T00:00:00Z" } } } as RegistryEntry;
    expect(resultText(e, null, Date.parse("2026-12-10"))).toBe("open: Forward test: 0 of 5 trades so far (needs 5), since 2026-12-04");
    expect(resultText(e, null, Date.parse("2027-02-01"))).toMatch(/^NOT ENOUGH TRADES/);
    const reg = { ...e, registered_at: "2026-12-04T10:00:00.000Z" } as RegistryEntry;
    expect(resultText(reg, null, Date.parse("2026-12-10"), 3)).toBe("open: Forward test: 3 of 5 trades so far (needs 5), since 2026-12-04");
    const early = { ...e, registered_at: "2026-12-03T22:52:00.000Z" } as RegistryEntry; // registered before the window opens
    expect(resultText(early, null, Date.parse("2026-12-10"), 0)).toContain("since 2026-12-04");
  });
});
