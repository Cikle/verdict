// Screenshots of the main states at desktop and phone width (shot-*.png, git-ignored).
// Run with a preview server up: node scripts/shots.mjs http://localhost:4317/
import { chromium } from "playwright";

const url = process.argv[2] ?? "http://localhost:4317/";
const RULE_B = {
  v: 1, asset: "BTCUSDT", timeframe: "1d", window: { start: "2022-01-01T00:00:00Z", end: "2025-01-01T00:00:00Z" }, fee_bps: 10,
  entry: [{ type: "price_vs_sma", n: 20, side: "above" }], exit: [{ type: "price_vs_sma", n: 20, side: "below" }],
};
const browser = await chromium.launch();
const errors = [];

for (const [w, tag] of [[1440, "desk"], [390, "phone"]]) {
  const page = await browser.newPage({ viewport: { width: w, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  await page.goto(url);
  await page.waitForSelector("#try");
  await page.screenshot({ path: `shot-${tag}-landing.png` });

  await page.click("#try");
  await page.waitForSelector("#out .verdict");
  await page.waitForTimeout(1500);
  console.log(tag, "luck:", await page.textContent("#out .verdict"), "overflow", await over());
  await page.locator("#out").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `shot-${tag}-luck.png`, fullPage: true });

  await page.selectOption("#source", "saved");
  await page.fill("#rule", JSON.stringify(RULE_B, null, 2));
  await page.click("#run");
  await page.waitForFunction(() => document.querySelector("#out .verdict")?.textContent === "FAIL");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `shot-${tag}-fail.png`, fullPage: true });

  const t0 = Date.now();
  await page.goto(url + "#/registry");
  await page.waitForSelector("table.list tbody a");
  console.log(tag, "registry ms:", Date.now() - t0, "rows", await page.locator("table.list tbody tr").count(), "overflow", await over());
  await page.waitForSelector(".ens-live table, .ens-live .muted", { timeout: 20000 });
  console.log(tag, "verdict.eth live rows:", await page.locator(".ens-live tr").count(), "overflow", await over());
  await page.screenshot({ path: `shot-${tag}-registry.png`, fullPage: true });

  await page.click("table.list tbody tr a");
  await page.waitForSelector("#verify");
  await page.waitForTimeout(1500);
  console.log(tag, "verdict page:", await page.textContent("h1"), "overflow", await over());
  await page.screenshot({ path: `shot-${tag}-verdict.png`, fullPage: true });

  // Registered rule: its ENS name, read live from Sepolia
  await page.goto(url + "#/v/2b56d5431ba524de7fb9545b116f43a13543819e46bbd93f0b6197a34b9e7846");
  await page.waitForSelector("#ens-name table, #ens-name .muted", { timeout: 20000 });
  console.log(tag, "ens block:", (await page.textContent("#ens-name"))?.slice(0, 120), "overflow", await over());
  await page.locator("#ens-name").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `shot-${tag}-ens.png` });

  await page.goto(url + "#/agent");
  await page.waitForSelector("#log table, #log .err, #log p:not(.loading)");
  console.log(tag, "agent rows", await page.locator("#log table.list tbody tr").count(), "overflow", await over());
  await page.screenshot({ path: `shot-${tag}-agent.png`, fullPage: true });
  await page.close();
}
console.log("errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
