// Cloudflare Pages Function: /api/mcp, an MCP server over Streamable HTTP (stateless, JSON answers, no SSE).
// POST one JSON-RPC request -> JSON answer (202 for a notification). OPTIONS is the CORS preflight; anything else is 405.
// Read-only and keyless: the tools live in src/mcp.ts.
import { handleMcp, MAX_BODY_BYTES, rpcError } from "../../src/mcp";

interface Env {
  ASSETS: { fetch: (req: Request | string) => Promise<Response> };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id",
  "access-control-max-age": "86400",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" } });

export async function onRequest({ request, env }: { request: Request; env: Env }): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return new Response("Method Not Allowed: POST JSON-RPC to this MCP endpoint.\n", { status: 405, headers: { ...CORS, allow: "POST, OPTIONS" } });

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(rpcError(null, -32600, "request too large"), 413);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json(rpcError(null, -32600, "request too large"), 413);
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return json(rpcError(null, -32700, "parse error: send JSON"), 400);
  }

  const url = new URL(request.url);
  // "./registry.json" and the other site files come from this deployment's static assets; everything else goes out.
  const fetchFn = ((input: RequestInfo | URL, init?: RequestInit) =>
    typeof input === "string" && input.startsWith("./") ? env.ASSETS.fetch(new URL(input.slice(1), url.origin).toString()) : fetch(input, init)) as typeof fetch;
  const out = await handleMcp(msg, { fetchFn, origin: url.origin });
  return out ? json(out) : new Response(null, { status: 202, headers: CORS });
}
