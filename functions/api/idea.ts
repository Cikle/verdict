// Cloudflare Pages Function: POST /api/idea -> draft rule (+ questions). The API key lives only here.
import Anthropic from "@anthropic-ai/sdk";
import { ANSWER_SCHEMA, SYSTEM_PROMPT, checkRequest, toResponse, userMessage, type IdeaResponse } from "../../src/idea";

interface Env {
  ANTHROPIC_API_KEY?: string;
}

const json = (body: IdeaResponse, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: "The AI helper is not set up on this server." }, 503);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Send JSON: {idea, answers?}" }, 400);
  }
  const c = checkRequest(body);
  if (!c.ok) return json({ ok: false, error: c.error }, 400);

  // Cost guard: inputs are capped in checkRequest; the monthly spend limit sits on the API key's Console workspace.
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5",
      // On a policy decline the API re-runs the request on a fallback model inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      max_tokens: 4000, // a draft is under 1k tokens; the rest is room for thinking
      output_config: { effort: "low", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage(c.req, new Date().toISOString().slice(0, 10)) }],
    });
    if (msg.stop_reason === "refusal") return json({ ok: false, error: "The helper declined this idea." }, 422);
    if (msg.stop_reason === "max_tokens") return json({ ok: false, error: "The helper ran out of room. Shorten the idea." }, 422);
    const text = msg.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return json({ ok: false, error: "The helper returned no rule. Try again." }, 502);
    const out = toResponse(JSON.parse(text.text));
    return json(out, out.ok ? 200 : 502);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ ok: false, error: "The helper is busy. Try again in a minute." }, 429);
    if (e instanceof Anthropic.APIError) return json({ ok: false, error: `The helper failed (${e.status ?? "network"}).` }, 502);
    return json({ ok: false, error: "The helper returned something unreadable. Try again." }, 502);
  }
}
