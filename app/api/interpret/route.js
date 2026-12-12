// Language understanding endpoint. Provider order:
//   1. TrueFoundry AI Gateway (TFY_BASE_URL / TFY_API_KEY / TFY_MODEL), OpenAI-compatible
//   2. OpenAI directly (OPENAI_API_KEY, optional OPENAI_MODEL, default gpt-5.4-mini)
//   3. Deterministic rules
// The model never decides who gets a scribe; it only reads messages.
import { parseCancellationRules, interpretReplyRules } from "../../../lib/interpret.js";
import { ROSTER, TIMETABLE } from "../../../lib/data.js";

const env = process.env;
const provider = () =>
  env.TFY_BASE_URL && env.TFY_API_KEY && env.TFY_MODEL
    ? { name: "TrueFoundry AI Gateway", base: env.TFY_BASE_URL, key: env.TFY_API_KEY, model: env.TFY_MODEL }
    : env.OPENAI_API_KEY
    ? { name: "OpenAI", base: "https://api.openai.com/v1", key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || "gpt-5.4-mini" }
    : null;
const llmOn = () => Boolean(provider());

async function llm(system, user) {
  const p = provider();
  const r = await fetch(`${p.base.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
    body: JSON.stringify({ model: p.model, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error(`gateway ${r.status}`);
  const j = await r.json();
  return JSON.parse(j.choices[0].message.content);
}

export async function GET() {
  const p = provider();
  return Response.json({ mode: p ? "llm" : "rules", provider: p?.name ?? null, model: p?.model ?? null });
}

export async function POST(req) {
  const { task, text } = await req.json();
  if (typeof text !== "string" || text.length > 1000) return Response.json({ error: "bad input" }, { status: 400 });
  if (llmOn()) {
    try {
      if (task === "cancellation") {
        const out = await llm(
          `You read messages sent to a college accessibility coordinator. Return JSON {"volunteerId": string|null, "sessionId": string|null, "isCancellation": boolean, "summary": string}. Volunteers: ${ROSTER.map((v) => `${v.id}=${v.name}`).join(", ")}. Sessions: ${TIMETABLE.map((s) => `${s.id}=${s.course} ${s.start}`).join(", ")}. Use null when unsure. Never invent IDs. "summary" must be at most 8 words in the form "<full name> cancels <course> <start time>", with no pronouns.`,
          text
        );
        const valid = (!out.volunteerId || ROSTER.some((v) => v.id === out.volunteerId)) && (!out.sessionId || TIMETABLE.some((s) => s.id === out.sessionId));
        if (valid) return Response.json({ result: out, via: "llm" });
      } else if (task === "reply") {
        const out = await llm(`Classify a volunteer's reply to a scribe request (may be English, Hindi, Odia or Hinglish). Return JSON {"intent": "accept"|"decline"|"unclear"}. If ambiguous, say unclear.`, text);
        if (["accept", "decline", "unclear"].includes(out.intent)) return Response.json({ result: out, via: "llm" });
      }
    } catch (e) {
      // fall through to rules
    }
  }
  const result = task === "cancellation" ? parseCancellationRules(text, ROSTER, TIMETABLE) : interpretReplyRules(text);
  return Response.json({ result, via: "rules" });
}
