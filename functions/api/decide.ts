// Cloudflare Pages Function: POST /api/decide -> the agent's answer for one set of facts (the live run panel on #/agent).
// Facts come from the browser, so this endpoint only asks Claude and runs guard(): it never touches Hedera, keys or money.
import Anthropic from "@anthropic-ai/sdk";
import { AGENT_PROMPT, DECISION_SCHEMA, checkFacts, factsMessage, guard, type DecideResponse } from "../../src/agent";

interface Env {
  ANTHROPIC_API_KEY?: string;
}

const json = (body: DecideResponse, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY) return json({ ok: false, error: "The agent is not set up on this server." }, 503);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Send the facts as JSON." }, 400);
  }
  const c = checkFacts(body);
  if (!c.ok) return json({ ok: false, error: c.error }, 400);

  // Cost guard: the facts are small and capped in checkFacts; the monthly spend limit sits on the API key's Console workspace.
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    // Same model and settings as decide() in scripts/agent.ts, so the page shows the call the hourly agent makes.
    const msg = await client.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 1000,
      output_config: { effort: "low", format: { type: "json_schema", schema: DECISION_SCHEMA } },
      system: AGENT_PROMPT,
      messages: [{ role: "user", content: factsMessage(c.facts) }],
    });
    if (msg.stop_reason === "refusal") return json({ ok: false, error: "The model declined to answer." }, 422);
    if (msg.stop_reason === "max_tokens") return json({ ok: false, error: "The model ran out of room. Try again." }, 422);
    const text = msg.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return json({ ok: false, error: "The model returned no answer. Try again." }, 502);
    const raw = JSON.parse(text.text) as unknown;
    return json({ ok: true, raw, decision: guard(raw, c.facts) });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ ok: false, error: "The agent is busy. Try again in a minute." }, 429);
    if (e instanceof Anthropic.APIError) return json({ ok: false, error: `The model call failed (${e.status ?? "network"}).` }, 502);
    return json({ ok: false, error: "The model returned something unreadable. Try again." }, 502);
  }
}
