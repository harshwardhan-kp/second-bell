// The agent's tools. The same functions are exposed over MCP in mcp/server.js.
import { TIMETABLE, ROSTER, REQUESTS, STALE_AFTER_HOURS } from "./data.js";
import { toMin } from "./engine.js";

export class ToolError extends Error {}

export function timetableGetSession(sessionId) {
  const s = TIMETABLE.find((x) => x.id === sessionId);
  if (!s) throw new ToolError(`No session ${sessionId}`);
  return { session: s, requests: REQUESTS.filter((r) => r.session === sessionId) };
}

/**
 * Context-engineered roster query: returns only rows that write one of the needed
 * languages and overlap the session window, plus freshness metadata.
 */
export function rosterQuery({ languages, start, end }, health = { status: "ok", verifiedHoursAgo: 3 }) {
  if (health.status === "unavailable") throw new ToolError("Roster service unavailable (timeout after 5s)");
  const rows = ROSTER.filter(
    (v) => v.languages.some((l) => languages.includes(l)) && toMin(v.available[0]) < toMin(end) && toMin(v.available[1]) > toMin(start)
  );
  return {
    rows,
    total: ROSTER.length,
    lastVerifiedHoursAgo: health.verifiedHoursAgo,
    stale: health.verifiedHoursAgo > STALE_AFTER_HOURS,
  };
}

export function messagingSendMock({ to, text }) {
  const v = ROSTER.find((x) => x.id === to);
  if (!v) throw new ToolError(`Unknown volunteer ${to}`);
  return { id: `msg_${Math.random().toString(36).slice(2, 8)}`, to, toName: v.name, text, channel: "mock-sms", delivered: true };
}

export const TOOL_SPECS = [
  { name: "timetable.get_session", kind: "read", desc: "Exam session + its scribe requests" },
  { name: "roster.query", kind: "read", desc: "Filtered roster rows + last_verified_at" },
  { name: "messaging.send_mock", kind: "write · approval", desc: "Send outreach (mock, never real)" },
  { name: "messaging.read_replies", kind: "read", desc: "Volunteer replies" },
  { name: "assignments.publish", kind: "write · approval", desc: "Publish final assignment to exam cell" },
];
