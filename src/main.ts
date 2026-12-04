import "./style.css";
import { registryOnce } from "./registry";
import { renderAgent } from "./view-agent";
import { renderFamous } from "./view-famous";
import { renderRegistry } from "./view-registry";
import { renderTest } from "./view-test";
import { renderVerdict } from "./view-verdict";
import { renderVerify } from "./view-verify";

const app = document.getElementById("app")!;
const nav = document.querySelectorAll<HTMLAnchorElement>("nav a");

function route() {
  const path = location.hash.replace(/^#\/?/, "");
  const page = path.startsWith("v/") ? "v" : path === "registry" || path === "agent" || path === "verify" || path === "famous" ? path : "test";
  nav.forEach((a) => a.toggleAttribute("aria-current", a.dataset.page === page));
  if (page === "v") void renderVerdict(app, path.slice(2));
  else if (page === "registry") void renderRegistry(app);
  else if (page === "famous") void renderFamous(app);
  else if (page === "agent") void renderAgent(app);
  else if (page === "verify") void renderVerify(app);
  else renderTest(app);
  window.scrollTo(0, 0);
}

// Copy buttons on hash chips.
document.addEventListener("click", async (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>("button[data-copy]");
  if (!btn) return;
  const label = btn.dataset.label ?? (btn.dataset.label = btn.textContent ?? "Copy"); // first label, kept across fast double clicks
  try {
    await navigator.clipboard.writeText(btn.dataset.copy!);
    btn.textContent = "Copied";
  } catch {
    if (btn.dataset.copy!.startsWith("http")) window.prompt("Copy this link", btn.dataset.copy); // the link is not on the page to select
    else btn.textContent = "Select it";
  }
  setTimeout(() => (btn.textContent = label), 1500);
});

window.addEventListener("hashchange", route);
route();
registryOnce().catch(() => {}); // warm the registry so its page opens without a wait
