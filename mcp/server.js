#!/usr/bin/env node
// Second Bell MCP server (stdio). Exposes the same tools the dashboard agent uses,
// so TrueForge or any MCP client can drive the workflow. Synthetic data, mock messaging.
//
// Write tools (messaging_send_mock, assignments_publish) are destructive and refuse to run
// unless the approval_id they carry is listed in the approvals file, which only the human
// coordinator writes (default: mcp/approvals.json). The model cannot approve itself.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { timetableGetSession, rosterQuery, messagingSendMock, ToolError } from "../lib/tools.js";
import { bestAssignment, makeCtx } from "../lib/engine.js";
import { TIMETABLE, REQUESTS, ROSTER, INITIAL_BOOKINGS } from "../lib/data.js";

const APPROVALS = process.env.SECOND_BELL_APPROVALS || join(dirname(fileURLToPath(import.meta.url)), "approvals.json");
const approved = (id) => {
  try {
    return JSON.parse(readFileSync(APPROVALS, "utf8")).approved?.includes(id);
  } catch {
    return false;
  }
};
const replies = []; // mock inbox
const text = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });
const fail = (msg) => ({ content: [{ type: "text", text: msg }], isError: true });

const server = new McpServer({ name: "second-bell", version: "0.1.0" });

server.registerTool(
  "timetable_get_session",
  { description: "Get one exam session and the scribe requests in it. Read-only.", inputSchema: { session_id: z.string() }, annotations: { readOnlyHint: true } },
  async ({ session_id }) => {
    try { return text(timetableGetSession(session_id)); } catch (e) { return fail(e.message); }
  }
);

server.registerTool(
  "roster_query",
  {
    description: "Context-engineered roster lookup: only volunteers who write one of `languages` and overlap the window. Returns last_verified_hours_ago; callers must stop if stale.",
    inputSchema: { languages: z.array(z.string()).min(1), start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) },
    annotations: { readOnlyHint: true },
  },
  async (args) => {
    try {
      const h = { status: process.env.ROSTER_STATUS || "ok", verifiedHoursAgo: Number(process.env.ROSTER_AGE_HOURS || 3) };
      return text(rosterQuery(args, h));
    } catch (e) {
      return fail(e instanceof ToolError ? `${e.message}. Do not contact anyone; escalate to the coordinator.` : String(e));
    }
  }
);

server.registerTool(
  "match_scribes",
  {
    description: "Deterministic eligibility + maximum bipartite matching for open requests in a session. Confirmed bookings are locked. The LLM must use this instead of choosing scribes itself.",
    inputSchema: { session_id: z.string(), open_request_ids: z.array(z.string()), cancelled_volunteer_ids: z.array(z.string()).default([]), declined: z.array(z.object({ request: z.string(), volunteer: z.string() })).default([]) },
    annotations: { readOnlyHint: true },
  },
  async ({ session_id, open_request_ids, cancelled_volunteer_ids, declined }) => {
    const session = TIMETABLE.find((s) => s.id === session_id);
    if (!session) return fail(`No session ${session_id}`);
    const open = REQUESTS.filter((r) => open_request_ids.includes(r.id));
    const locked = INITIAL_BOOKINGS.filter((b) => !open_request_ids.includes(b.request) && !cancelled_volunteer_ids.includes(b.volunteer)).map((b) => [b.volunteer, b.request]);
    const ctx = makeCtx({ timetable: TIMETABLE, cancelled: cancelled_volunteer_ids, declined: declined.map((d) => `${d.request}:${d.volunteer}`), declinedAny: declined.map((d) => d.volunteer), locked });
    const res = bestAssignment(open, ROSTER, session, ctx);
    return text({
      pairs: Object.fromEntries(res.pairs),
      uncovered: res.uncovered,
      reasons: Object.fromEntries([...res.candidates].map(([rid, list]) => [rid, list.filter((c) => !c.ok).map((c) => `${c.v.name}: ${c.reasons.join("; ")}`)])),
    });
  }
);

server.registerTool(
  "messaging_send_mock",
  {
    description: "Send a MOCK outreach message to a volunteer. Requires an approval_id the human coordinator has approved. Never sends real messages.",
    inputSchema: { approval_id: z.string(), volunteer_id: z.string(), text: z.string().max(600) },
    annotations: { destructiveHint: true, openWorldHint: false },
  },
  async ({ approval_id, volunteer_id, text: body }) => {
    if (!approved(approval_id)) return fail(`Approval ${approval_id} has not been granted by the coordinator. Nothing was sent. Ask for approval and wait.`);
    try { return text(messagingSendMock({ to: volunteer_id, text: body })); } catch (e) { return fail(e.message); }
  }
);

server.registerTool(
  "messaging_read_replies",
  { description: "Read mock replies from volunteers (for the demo, replies are injected via the dashboard or tests).", inputSchema: {}, annotations: { readOnlyHint: true } },
  async () => text({ replies })
);

server.registerTool(
  "assignments_publish",
  {
    description: "Publish the final confirmed scribe list to the exam cell (mock). Requires coordinator approval. Only include volunteers who ACCEPTED.",
    inputSchema: { approval_id: z.string(), assignments: z.array(z.object({ request: z.string(), volunteer: z.string() })) },
    annotations: { destructiveHint: true },
  },
  async ({ approval_id, assignments }) => {
    if (!approved(approval_id)) return fail(`Approval ${approval_id} not granted. Nothing published.`);
    return text({ published: assignments.length, channel: "mock-exam-cell" });
  }
);

await server.connect(new StdioServerTransport());
