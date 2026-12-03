import { describe as suite, expect, it } from "vitest";
import { canonicalJson, ruleHash } from "../src/hash";
import { describe } from "../src/describe";
import { validateRule } from "../src/validate";
import { good } from "./helpers";

suite("canonical JSON + hash", () => {
  it("sorts keys and strips whitespace", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[1,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("key order does not change the hash", async () => {
    const reordered = {
      max_hold_bars: 30,
      exit: good.exit,
      entry: good.entry,
      window: { end: good.window.end, start: good.window.start },
      timeframe: "1d",
      asset: "BTCUSDT",
      v: 1,
    };
    expect(await ruleHash(reordered)).toBe(await ruleHash(good));
  });

  it("matches the known SHA-256 of an empty object", async () => {
    expect(await ruleHash({})).toBe("44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a");
  });

  it("changes when the rule changes", async () => {
    expect(await ruleHash({ ...good, max_hold_bars: 31 })).not.toBe(await ruleHash(good));
  });
});

suite("describe", () => {
  it("gives one plain sentence", () => {
    const v = validateRule(good);
    if (!v.ok) throw new Error("invalid");
    expect(describe(v.rule)).toBe(
      "Long-only on BTCUSDT 1d candles from 2022-01-01 to 2024-12-31: buy at the next open when " +
        "the close is above its 50-bar average and RSI(14) is below 40; sell at the next open when " +
        "the close is below the prior 10-bar low or 30 bars have passed; fee 10 bps per side.",
    );
  });
});
