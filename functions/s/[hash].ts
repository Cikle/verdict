// Cloudflare Pages Function: GET /s/<hash> -> a tiny page with Open Graph tags for link previews, then on to /#/v/<hash>.
// No external calls, no keys: every value comes from the URL and is validated in parseShare.
import { parseShare, sharePage } from "../../src/share";

export function onRequestGet({ request, params }: { request: Request; params: { hash?: string | string[] } }): Response {
  const url = new URL(request.url);
  const f = parseShare(String(params.hash ?? "").toLowerCase(), url.searchParams);
  if (!f) return Response.redirect(`${url.origin}/`, 302);
  return new Response(sharePage(f, url.origin), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
