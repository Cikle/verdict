// Regenerates public/famous.json from the saved candle files. Run: npx vite-node scripts/make-famous.ts
import { readFileSync, writeFileSync } from "node:fs";
import { famousEntries } from "../src/famous-run";

const entries = await famousEntries((f) => JSON.parse(readFileSync(`fixtures/${f}.json`, "utf8")));
writeFileSync("public/famous.json", JSON.stringify(entries, null, 2) + "\n");
console.log(entries.map((e) => `${e.name}: ${e.result!.verdict} p${e.result!.percentile} ${e.result!.trades} trades ${e.hash.slice(0, 8)}`).join("\n"));
