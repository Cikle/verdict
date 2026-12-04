// Cloudflare Pages Function: POST /api/decide -> the agent's answer for one set of facts (the live run panel on #/agent).
// Facts come from the browser, so this endpoint only asks Claude and runs guard(): it never touches Hedera, keys or money.
// Errors before the model answers come back as JSON with a status; after that the answer streams as text/event-stream:
// `data: {"text": ...}` per text delta, then one final `data: DecideResponse` ({ok, raw, decision} or {ok: false, error}).
import Anthropic from "@anthropic-ai/sdk";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { AGENT_PROMPT, DECISION_SCHEMA, checkFacts, factsMessage, guard, type DecideResponse, type Facts } from "../../src/agent";

interface Env {
  ANTHROPIC_API_KEY?: string;
}

const json = (body: DecideResponse, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function failure(e: unknown): [string, number] {
  if (e instanceof Anthropic.RateLimitError) return ["The agent is busy. Try again in a minute.", 429];
  if (e instanceof Anthropic.APIError) return [`The model call failed (${e.status ?? "network"}).`, 502];
  return ["The model returned something unreadable. Try again.", 502];
}

/** The final event: the parsed answer and guard()'s result, or why there is none. Throws on unreadable JSON. */
function answer(msg: Message, facts: Facts): DecideResponse {
  if (msg.stop_reason === "refusal") return { ok: false, error: "The model declined to answer." };
  if (msg.stop_reason === "max_tokens") return { ok: false, error: "The model ran out of room. Try again." };
  const text = msg.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") return { ok: false, error: "The model returned no answer. Try again." };
  const raw = JSON.parse(text.text) as unknown;
  return { ok: true, raw, decision: guard(raw, facts) };
}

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
  // Same model and settings as decide() in scripts/agent.ts, so the page shows the call the hourly agent makes.
  const stream = client.messages.stream({
    model: "claude-sonnet-5-5",
    max_tokens: 1000,
    output_config: { effort: "low", format: { type: "json_schema", schema: DECISION_SCHEMA } },
    system: AGENT_PROMPT,
    messages: [{ role: "user", content: factsMessage(c.facts) }],
  });
  const events = stream[Symbol.asyncIterator]();
  let first: IteratorResult<Anthropic.MessageStreamEvent>;
  try {
    first = await events.next(); // the HTTP call is made here: rate limits and API errors keep their status
  } catch (e) {
    const [error, status] = failure(e);
    return json({ ok: false, error }, status);
  }

  const enc = new TextEncoder();
  let open = true;
  const out = new ReadableStream<Uint8Array>({
    async start(ctl) {
      const send = (o: unknown) => open && ctl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      try {
        for (let ev = first; !ev.done; ev = await events.next()) {
          const x = ev.value;
          if (x.type === "content_block_delta" && x.delta.type === "text_delta") send({ text: x.delta.text });
        }
        send(answer(await stream.finalMessage(), c.facts));
      } catch (e) {
        send({ ok: false, error: failure(e)[0] });
      }
      if (open) ctl.close();
    },
    cancel() {
      open = false; // the browser left: stop paying for tokens nobody reads
      stream.abort();
    },
  });
  return new Response(out, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}
