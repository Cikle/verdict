import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { onRequestGet } from "../functions/s/[hash]";
import { MAX_NAME, cleanName, parseShare, shareMeta, sharePage, shareUrl } from "../src/share";

const H = "2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846";
const q = (s: string) => new URLSearchParams(s);
const meta = (html: string, key: string) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`))?.[1];

describe("share links", () => {
  it("round-trips a verdict through the URL", () => {
    const u = new URL(shareUrl("https://verdict.example", H, "Golden cross & co", "PASS", 0.979));
    expect(u.pathname).toBe(`/s/${H}`);
    expect(parseShare(H, u.searchParams)).toEqual({ hash: H, name: "Golden cross & co", verdict: "PASS", pct: 97 });
    const none = new URL(shareUrl("https://x", H, "r", "NOT ENOUGH TRADES", 0.5));
    expect(none.searchParams.has("p")).toBe(false);
  });

  it("rejects bad hashes and drops bad facts", () => {
    expect(parseShare("abc", q(""))).toBeNull();
    expect(parseShare(H.toUpperCase(), q(""))).toBeNull();
    expect(parseShare(H + "0", q(""))).toBeNull();
    expect(parseShare(H, q("v=toString&p=50"))).toEqual({ hash: H, name: "", verdict: null, pct: null });
    for (const p of ["101", "-1", "5.5", "1e2", "", "0x10"]) expect(parseShare(H, q(`v=fail&p=${p}`))!.pct).toBeNull();
    expect(parseShare(H, q("v=fail&p=0"))!.pct).toBe(0);
    expect(parseShare(H, q("v=none&p=40"))!.pct).toBeNull();
  });

  it("cleans and caps names", () => {
    expect(cleanName("  a\n\tb\u0000c  ")).toBe("a b c");
    const long = cleanName("x".repeat(500));
    expect(long.length).toBe(MAX_NAME);
    expect(long.endsWith("…")).toBe(true);
  });

  it("writes the card text", () => {
    expect(shareMeta({ hash: H, name: "SMA", verdict: "PASS", pct: 97 })).toEqual({
      title: "SMA: PASS",
      description: "Beat 97% of random twins that traded just as often. 95% is the bar. Is this trading rule skill, or luck?",
    });
    expect(shareMeta({ hash: H, name: "", verdict: null, pct: null }).title).toBe("Rule 2b56d543 on Verdict");
  });

  it("escapes every value in the page", () => {
    const html = sharePage(parseShare(H, q(`v=luck&p=60&n=${encodeURIComponent('"><script>alert(1)</script>')}`))!, "https://v.example");
    expect(html).not.toContain("<script>");
    expect(meta(html, "og:title")).toBe("&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62;: INDISTINGUISHABLE FROM LUCK");
  });
});

// Link preview check: what a crawler (Twitterbot, Slackbot, Discordbot, TelegramBot) gets from the function.
describe("GET /s/<hash>", () => {
  const get = (path: string) =>
    onRequestGet({ request: new Request(`https://verdict.example${path}`, { headers: { "user-agent": "Twitterbot/1.0" } }), params: { hash: path.slice(3).split("?")[0] } });

  it("serves Open Graph tags and a redirect to the hash route", async () => {
    const res = get(`/s/${H}?v=pass&p=97&n=SMA%20cross`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(meta(html, "og:title")).toBe("SMA cross: PASS");
    expect(meta(html, "og:description")).toContain("Beat 97%");
    expect(meta(html, "og:image")).toBe("https://verdict.example/og-pass.png");
    expect(meta(html, "twitter:card")).toBe("summary_large_image");
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=/#/v/${H}">`);
    for (const v of ["pass", "fail", "luck", "none", "base"]) expect(existsSync(`public/og-${v}.png`)).toBe(true);
  });

  it("sends a bad hash home", () => {
    const res = get("/s/nothex?v=pass");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://verdict.example/");
  });
});
