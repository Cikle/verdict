import "./style.css";
import { renderRegistry } from "./view-registry";
import { renderTest } from "./view-test";
import { renderVerdict } from "./view-verdict";

const app = document.getElementById("app")!;
const nav = document.querySelectorAll<HTMLAnchorElement>("nav a");

function route() {
  const path = location.hash.replace(/^#\/?/, "");
  const page = path.startsWith("v/") ? "v" : path === "registry" ? "registry" : "test";
  nav.forEach((a) => a.toggleAttribute("aria-current", a.dataset.page === page));
  if (page === "v") void renderVerdict(app, path.slice(2));
  else if (page === "registry") void renderRegistry(app);
  else renderTest(app);
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);
route();
