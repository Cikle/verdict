import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/examples";
import { checkOnChain, consensusToIso, decodeMessage, encodeMessage, forwardCheck, registerCheck, type HederaInfo } from "../src/hedera";
import { loadRegistry, type RegistryEntry } from "../src/registry";
import { validateRule } from "../src/validate";
import { forwardProgressText } from "../src/explain";
import { pendingHtml } from "../src/view-verdict";

const HASH = "a".repeat(64);
const TOPIC = "0.0.1234";
const hedera: HederaInfo = { topic_id: TOPIC, seq: 7, consensus_timestamp: "1767225600.123456789" };
const entry = { hash: HASH, hedera };
const b64 = (s: string) => Buffer.from(s).toString("base64");
const reply = (status: number, body: unknown) => (async () => ({ ok: status < 400, status, json: async () => body }) as Response) as typeof fetch;
const msg = (hash: string, topic = TOPIC) => reply(200, { message: b64(encodeMessage(hash)), topic_id: topic, consensus_timestamp: hedera.consensus_timestamp });

describe("message codec", () => {
  it("round trips and stays small", () => {
    expect(encodeMessage(HASH)).toBe(`{"v":1,"hash":"${HASH}"}`);
    expect(decodeMessage(encodeMessage(HASH))).toBe(HASH);
  });
  it("rejects junk", () => {
    expect(decodeMessage("nope")).toBeNull();
    expect(decodeMessage('{"v":2,"hash":"' + HASH + '"}')).toBeNull();
    expect(decodeMessage('{"v":1,"hash":"short"}')).toBeNull();
  });
  it("turns a consensus timestamp into ISO", () => {
    expect(consensusToIso("1767225600.123456789")).toBe("2026-01-01T00:00:00.123Z");
  });
});

describe("checkOnChain", () => {
  it("matches", async () => {
    expect((await checkOnChain(entry, TOPIC, msg(HASH))).state).toBe("match");
  });
  it("flags a wrong hash", async () => {
    expect((await checkOnChain(entry, TOPIC, msg("b".repeat(64)))).state).toBe("mismatch");
  });
  it("flags a wrong topic", async () => {
    expect((await checkOnChain(entry, TOPIC, msg(HASH, "0.0.999"))).state).toBe("mismatch");
    expect((await checkOnChain(entry, "0.0.999", msg(HASH))).state).toBe("mismatch");
  });
  it("flags a different consensus timestamp", async () => {
    const other = reply(200, { message: b64(encodeMessage(HASH)), topic_id: TOPIC, consensus_timestamp: "1767225601.000000000" });
    expect((await checkOnChain(entry, TOPIC, other)).state).toBe("mismatch");
    const noTs = reply(200, { message: b64(encodeMessage(HASH)), topic_id: TOPIC });
    expect((await checkOnChain(entry, TOPIC, noTs)).state).toBe("mismatch");
    const bad = { hash: HASH, hedera: { ...hedera, consensus_timestamp: "junk" } };
    expect((await checkOnChain(bad, TOPIC, reply(200, { message: b64(encodeMessage(HASH)), topic_id: TOPIC, consensus_timestamp: "junk" }))).state).toBe("mismatch");
  });
  it("reports 404 and failures", async () => {
    expect((await checkOnChain(entry, TOPIC, reply(404, {}))).state).toBe("not_found");
    expect((await checkOnChain(entry, TOPIC, reply(500, {}))).state).toBe("error");
    const boom = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect((await checkOnChain(entry, TOPIC, boom)).state).toBe("error");
  });
});

describe("registry loading with the hedera field", () => {
  const example = JSON.parse(readFileSync("public/registry.json", "utf8"))[0] as RegistryEntry;
  const rule = validateRule({ ...EXAMPLES.btc1d, window: { start: "2027-01-01T00:00:00Z", end: "2027-07-01T00:00:00Z" } });
  if (!rule.ok) throw new Error("bad test rule");
  const reg: RegistryEntry = { name: "r", hash: HASH, registered_at: consensusToIso(hedera.consensus_timestamp), example: false, hedera, rule: rule.rule };
  const load = (list: unknown[]) => loadRegistry((async () => ({ ok: true, status: 200, json: async () => list }) as Response) as typeof fetch);

  it("accepts a registered entry without a stored result", async () => {
    expect(await load([reg, example])).toEqual([reg, example]);
  });
  it("drops malformed hedera fields", async () => {
    const bad = [
      { ...reg, hedera: { ...hedera, topic_id: "<img>" } },
      { ...reg, hedera: { ...hedera, seq: 0 } },
      { ...reg, hedera: { topic_id: TOPIC } },
      { ...reg, registered_at: null },
      { ...reg, registered_at: "2026-12-04T10:00:00.000Z" },
    ];
    expect(await load(bad)).toEqual([]);
  });
});

describe("registerCheck", () => {
  const v = validateRule({ ...EXAMPLES.btc1d, window: { start: "2026-12-05T00:00:00Z", end: "2030-01-01T00:00:00Z" } });
  if (!v.ok) throw new Error("bad test rule");
  it("refuses a hash already registered", () => {
    expect(registerCheck(v.rule, HASH, [{ hash: HASH }], 0)).toMatch(/already/);
    expect(registerCheck(v.rule, HASH, [], 0)).toBeNull();
  });
  it("refuses when consensus came after window.start", () => {
    expect(registerCheck(v.rule, HASH, [], Date.parse("2026-12-05T00:00:01Z"))).toMatch(/forward test/);
  });
});

describe("pendingHtml", () => {
  const r = validateRule({ ...EXAMPLES.btc1d, window: { start: "2026-12-05T00:00:00Z", end: "2027-01-01T00:00:00Z" } });
  if (!r.ok) throw new Error("bad test rule");
  const e: RegistryEntry = { name: "r", hash: HASH, registered_at: "2026-12-04T10:00:00.000Z", hedera, rule: r.rule };
  it("shows trade progress before the window ends", () => {
    expect(pendingHtml(e, Date.parse("2026-12-10T00:00:00Z"), 2)).toContain("Forward test: 2 of 5 trades so far (needs 5), since 2026-12-05"); // window starts after registration: the later date is the real start
  });
  it("forwardProgressText", () => {
    expect(forwardProgressText(0, "2026-12-04T10:00:00.000Z")).toBe("Forward test: 0 of 5 trades so far (needs 5), since 2026-12-04");
  });
  it("says NOT ENOUGH TRADES after the window ends", () => {
    expect(pendingHtml(e, Date.parse("2027-01-02T00:00:00Z"))).toMatch(/NOT ENOUGH TRADES/);
  });
});

describe("forward test check", () => {
  const rule = (start: string) => {
    const v = validateRule({ ...EXAMPLES.btc1d, window: { start, end: "2030-01-01T00:00:00Z" } });
    if (!v.ok) throw new Error("bad test rule");
    return v.rule;
  };
  const now = Date.parse("2026-12-04T00:00:00Z");
  it("refuses a window that already started", () => {
    expect(forwardCheck(rule("2026-01-01T00:00:00Z"), now)).toBe("window.start must be after the registration time (forward test)");
    expect(forwardCheck(rule("2026-12-04T00:00:00Z"), now)).not.toBeNull();
  });
  it("accepts a future window", () => {
    expect(forwardCheck(rule("2026-12-05T00:00:00Z"), now)).toBeNull();
  });
});
