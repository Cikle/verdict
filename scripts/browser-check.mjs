// Drives the built site in a real browser: live Binance fetch, registry, verdict page.
// Run with a preview server up: node scripts/browser-check.mjs http://localhost:4317/
import { chromium } from "playwright";

const url = process.argv[2] ?? "http://localhost:4317/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

await page.goto(url);
await page.click("#run");
await page.waitForSelector(".verdict", { timeout: 60000 });
console.log("live:", (await page.textContent(".verdict")) + " | " + (await page.textContent(".explain")));
await page.screenshot({ path: "shot-live.png", fullPage: true });

await page.goto(url + "#/registry");
await page.waitForSelector("table.list");
console.log("registry rows:", await page.locator("table.list tbody tr").count());
await page.screenshot({ path: "shot-registry.png", fullPage: true });

await page.click("table.list tbody tr a");
await page.waitForSelector("#verify");
console.log("verdict page:", await page.textContent("h1"));
await page.fill("#verify-text", await page.textContent("pre"));
await page.click("#verify");
await page.waitForSelector("#verify-out .verdict");
console.log("verify:", await page.textContent("#verify-out .verdict"));
await page.screenshot({ path: "shot-verdict.png", fullPage: true });

console.log("errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
