// Renders the share cards once: scripts/og-card.html -> public/og-<verdict>.png (1200x630). Commit the PNGs.
// Run from the repo folder: node scripts/og-cards.mjs
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";

const tpl = pathToFileURL("scripts/og-card.html").href;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const v of ["pass", "fail", "luck", "none", "base"]) {
  await page.goto(`${tpl}?v=${v}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `public/og-${v}.png` });
  console.log("public/og-" + v + ".png");
}
await browser.close();
