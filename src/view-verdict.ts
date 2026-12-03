import { describe } from "./describe";
import { explain } from "./explain";
import { errorList, esc, pc, table } from "./format";
import { HASH_RE, loadRegistry, verifyRuleText, type RegistryEntry } from "./registry";
import { registeredText, windowText } from "./view-registry";

function entryHtml(e: RegistryEntry): string {
  const r = e.result;
  return (
    `<h1>${esc(e.name)}${e.example ? ' <span class="tag">example</span>' : ""}</h1>` +
    `<p class="verdict${r.verdict === "PASS" ? " pass" : ""}">${esc(r.verdict)}</p>` +
    `<p class="explain">${esc(explain(r.verdict, r.percentile, r.trades, r.twins))}</p>` +
    `<p class="sentence">${esc(describe(e.rule))}</p>` +
    table([
      ["Rule return", pc(r.total_return)],
      ["Buy and hold", pc(r.buy_hold)],
      ["Max drawdown", pc(-r.max_drawdown)],
      ["Trades", String(r.trades)],
      ["Twins", String(r.twins)],
      ["Window", windowText(e)],
      ["Registered", registeredText(e)],
    ]) +
    `<h2>Rule hash</h2><p class="hash">${e.hash}</p>` +
    `<h2>Rule JSON</h2><pre>${esc(JSON.stringify(e.rule, null, 2))}</pre>`
  );
}

export async function renderVerdict(app: HTMLElement, hash: string) {
  if (!HASH_RE.test(hash)) {
    app.innerHTML = `<h1>Verdict</h1>${errorList(["That is not a rule hash. A hash is 64 characters, 0-9 and a-f."])}`;
    return;
  }
  app.innerHTML = "Loading...";
  let head: string;
  try {
    const e = (await loadRegistry()).find((x) => x.hash === hash);
    head = e
      ? entryHtml(e)
      : `<h1>Verdict</h1><p>No rule with this hash is in the registry.</p><h2>Rule hash</h2><p class="hash">${hash}</p>`;
  } catch (err) {
    head = `<h1>Verdict</h1>${errorList([(err as Error).message])}<p class="hash">${hash}</p>`;
  }
  app.innerHTML =
    head +
    `<h2>Verify</h2><p class="lead">Paste a rule's JSON. Verdict hashes it again and says whether it is the rule behind this hash. Spacing and key order do not matter.</p>` +
    `<textarea id="verify-text" rows="10" spellcheck="false" aria-label="Rule JSON to verify"></textarea>` +
    `<button id="verify" type="button" class="primary">Verify</button>` +
    `<div id="verify-out" aria-live="polite"></div>`;
  document.getElementById("verify")!.addEventListener("click", async () => {
    const res = await verifyRuleText((document.getElementById("verify-text") as HTMLTextAreaElement).value, hash);
    const o = document.getElementById("verify-out")!;
    o.innerHTML =
      res.state === "invalid"
        ? errorList(res.errors)
        : res.state === "match"
          ? `<p class="verdict pass">Match</p><p class="explain">This JSON hashes to the hash above.</p>`
          : `<p class="verdict">No match</p><p class="explain">This JSON hashes to a different value:</p><p class="hash">${res.hash}</p>`;
  });
}
