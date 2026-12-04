// Link preview check on a running site: fetch a share URL like a crawler, read og:title/og:description/og:image,
// then fetch the image and check it is a 1200x630 PNG. Exits 1 on any miss.
// node scripts/og-check.mjs http://localhost:4313   (built site: npx wrangler pages dev dist --port 4313)
const base = (process.argv[2] ?? "http://localhost:4313").replace(/\/$/, "");
const H = "2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846";
const url = `${base}/s/${H}?v=pass&p=97&n=${encodeURIComponent("SMA <cross>")}`;
const bots = ["Twitterbot/1.0", "TelegramBot (like TwitterBot)", "Mozilla/5.0 (compatible; Discordbot/2.0)", "Slackbot-LinkExpanding 1.0"];
let bad = 0;
const need = (ok, what) => (ok ? console.log("ok  ", what) : (bad++, console.log("FAIL", what)));

for (const ua of bots) {
  const res = await fetch(url, { headers: { "user-agent": ua }, redirect: "manual" });
  const html = await res.text();
  const meta = (k) => html.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)">`))?.[1];
  need(res.status === 200, `${ua}: status ${res.status}`);
  need(meta("og:title") === "SMA &#60;cross&#62;: PASS", `og:title ${meta("og:title")}`);
  need(meta("og:description")?.startsWith("Beat 97%"), `og:description ${meta("og:description")}`);
  need(meta("twitter:card") === "summary_large_image", "twitter:card");
  const img = meta("og:image");
  need(img === `${base}/og-pass.png`, `og:image ${img}`);
  if (img) {
    const b = Buffer.from(await (await fetch(img, { headers: { "user-agent": ua } })).arrayBuffer());
    const png = b.subarray(1, 4).toString() === "PNG";
    need(png && b.readUInt32BE(16) === 1200 && b.readUInt32BE(20) === 630, `image PNG 1200x630 (${b.length} bytes)`);
  }
}
const old = await fetch(`${base}/#/v/${H}`);
need(old.status === 200, "old #/v/ link still serves the app");
const home = await fetch(`${base}/s/nothex`, { redirect: "manual" });
need(home.status === 302, `bad hash -> ${home.status} ${home.headers.get("location")}`);
process.exit(bad ? 1 : 0);
