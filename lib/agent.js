// Second Bell agent loop as a pure state machine.
// Every state transition appends to `trace` so the UI (and judges) can see each step.
import { TIMETABLE, ROSTER, REQUESTS, INITIAL_BOOKINGS, STALE_AFTER_HOURS } from "./data.js";
import { bestAssignment, firstCome, makeCtx, fromMin, toMin } from "./engine.js";
import { timetableGetSession, rosterQuery, messagingSendMock, ToolError } from "./tools.js";

const START = 9 * 60 + 10;
const req = (id) => REQUESTS.find((r) => r.id === id);
const vol = (id) => ROSTER.find((v) => v.id === id);

export function initialState(opts = {}) {
  return {
    clock: START,
    phase: "idle", // idle | awaiting_approval | awaiting_replies | halted | escalated | ready_to_publish | done
    sessionId: null,
    rosterHealth: opts.rosterHealth || { status: "ok", verifiedHoursAgo: 3 },
    bookings: INITIAL_BOOKINGS.map((b) => ({ ...b })), // MEMORY: commitments
    declines: [], // MEMORY: { request, volunteer, at }
    cancelled: [],
    open: ["R2"], // arrival order; R2 was already waiting for a scribe
    approvals: [],
    outbox: [],
    inbox: [],
    escalations: [],
    plan: null, // { pairs:[[r,v]], uncovered:[], candidates:{}, baseline }
    comparison: null,
    trace: [],
    contextStats: null,
  };
}

const tick = (s, m = 1) => ({ ...s, clock: s.clock + m });
const log = (s, kind, title, detail) => ({ ...s, trace: [...s.trace, { at: fromMin(s.clock), kind, title, detail }] });

export function ingestCancellation(state, parsed, via = "rules") {
  let s = tick(state, 1);
  s = log(s, "llm", "Read cancellation", `${parsed.summary} · parsed by ${via === "llm" ? "LLM (TrueFoundry Gateway)" : "rule-based parser"}`);
  if (!parsed.volunteerId || !parsed.sessionId || !parsed.isCancellation) {
    s = log(s, "halt", "Could not understand the message", "Flagged to coordinator. No action taken.");
    return { ...s, phase: "halted", escalations: [...s.escalations, { request: null, at: fromMin(s.clock), reason: "Unparseable cancellation message", actions: ["Read the message and identify volunteer + exam manually"] }] };
  }
  const booking = s.bookings.find((b) => b.volunteer === parsed.volunteerId && req(b.request).session === parsed.sessionId);
  s = { ...s, sessionId: parsed.sessionId, cancelled: [...s.cancelled, parsed.volunteerId] };
  if (booking) {
    s = {
      ...s,
      bookings: s.bookings.filter((b) => b !== booking),
      open: [booking.request, ...s.open.filter((x) => x !== booking.request)],
    };
    s = log(s, "memory", "Booking released", `${vol(parsed.volunteerId).name} × ${req(booking.request).student} removed from commitments; ${req(booking.request).student} now needs a scribe`);
  }
  return plan(s, { first: true });
}

export function plan(state, { first = false } = {}) {
  let s = tick(state, 1);
  // 1. Timetable via tool (MCP)
  const { session, requests } = timetableGetSession(s.sessionId);
  s = log(s, "tool", "timetable.get_session", `${session.course} ${session.start}–${session.end}, ${session.block} · ${requests.length} scribe requests in this session`);
  const openReqs = s.open.map(req).filter((r) => r.session === s.sessionId);
  const languages = [...new Set(openReqs.map((r) => r.language))];

  // 2. Roster via tool, with freshness check
  let roster;
  try {
    roster = rosterQuery({ languages, start: fromMin(toMin(session.start) - 15), end: session.end }, s.rosterHealth);
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    s = log(s, "halt", "roster.query failed", `${e.message}. Outreach stopped. Nothing sent.`);
    return escalateHalt(s, "Roster unavailable", ["Open the verified roster sheet manually", "Call the exam cell for the standby list", "Retry Second Bell once the roster is back"]);
  }
  s = log(s, "tool", "roster.query", `${roster.rows.length} of ${roster.total} rows returned (languages: ${languages.join(", ")}; window ${fromMin(toMin(session.start) - 15)}–${session.end}) · last verified ${roster.lastVerifiedHoursAgo} h ago`);
  if (roster.stale) {
    s = log(s, "halt", "Roster is stale", `Last verified ${roster.lastVerifiedHoursAgo} h ago (limit ${STALE_AFTER_HOURS} h). Eligibility can't be trusted. Outreach stopped. Nothing sent.`);
    return escalateHalt(s, `Roster last verified ${Math.round(roster.lastVerifiedHoursAgo / 24)} days ago`, ["Re-verify volunteer roster (IDs, languages, availability)", "Then re-run Second Bell", "If time is short: assign a staff scribe from the exam cell"]);
  }
  s = { ...s, contextStats: { sessions: [1, TIMETABLE.length], rows: [roster.rows.length, roster.total], requests: [openReqs.length, REQUESTS.length] } };
  s = log(s, "context", "Context assembled", `Loaded 1 of ${TIMETABLE.length} sessions, ${roster.rows.length} of ${roster.total} roster rows, ${openReqs.length} open request(s). Nothing else enters the model context.`);

  // 3. Deterministic eligibility + matching
  const locked = s.bookings.filter((b) => b.status !== "released").map((b) => [b.volunteer, b.request]);
  const ctx = makeCtx({
    timetable: TIMETABLE,
    cancelled: s.cancelled,
    declined: s.declines.map((d) => `${d.request}:${d.volunteer}`),
    declinedAny: s.declines.map((d) => d.volunteer),
    locked,
  });
  const res = bestAssignment(openReqs, roster.rows, session, ctx);
  const candidates = Object.fromEntries(
    [...res.candidates].map(([rid, list]) => [rid, list.map((c) => ({ id: c.v.id, ok: c.ok, reasons: c.reasons }))])
  );
  if (first) {
    const base = firstCome(openReqs, roster.rows, session, ctx);
    s = {
      ...s,
      comparison: {
        requests: openReqs.map((r) => r.id),
        volunteers: [...new Set([...base.pairs.values(), ...res.pairs.values()])],
        baseline: [...base.pairs],
        best: [...res.pairs],
      },
    };
    s = log(s, "code", "Compared against first-come", `First-come covers ${base.pairs.size}/${openReqs.length}; max matching covers ${res.pairs.size}/${openReqs.length}`);
  }
  s = { ...s, plan: { pairs: [...res.pairs], uncovered: res.uncovered, candidates }, escalations: s.escalations.filter((e) => !res.pairs.has(e.request)) };
  s = log(
    s,
    "code",
    "Eligibility + matching",
    `${res.pairs.size} assignment(s) proposed${locked.length ? `; ${locked.length} existing booking(s) locked` : ""}${res.uncovered.length ? `; ${res.uncovered.length} with no eligible volunteer` : ""}`
  );

  // 4. Uncovered → escalate (never claim success)
  for (const rid of res.uncovered) {
    s = escalate(s, rid, candidates[rid]);
  }
  // 5. Draft outreach and pause for approval
  if (res.pairs.size) {
    const items = [...res.pairs].map(([rid, vid]) => ({ request: rid, volunteer: vid, message: draft(vol(vid), req(rid), session) }));
    const id = `A${s.approvals.length + 1}`;
    s = { ...s, approvals: [...s.approvals, { id, kind: "outreach", items, status: "pending", createdAt: fromMin(s.clock), replan: !first }] };
    s = log(s, "gate", "Paused for approval", `${items.length} outreach message(s) drafted. Nothing is sent until the coordinator approves${first ? "" : ". Fresh approval required after replan"}.`);
    return { ...s, phase: "awaiting_approval" };
  }
  return { ...s, phase: res.uncovered.length ? "escalated" : nextPhase(s) };
}

function escalate(s, rid, cands) {
  const r = req(rid);
  const why = (cands || []).filter((c) => !c.ok).slice(0, 4).map((c) => `${vol(c.id).name}: ${c.reasons[0]}`);
  s = log(s, "escalate", `No eligible scribe for ${r.student}`, `${r.language} · ${r.room}. Marked UNCOVERED and escalated.`);
  return {
    ...s,
    escalations: [
      ...s.escalations.filter((e) => e.request !== rid),
      { request: rid, at: fromMin(s.clock), reason: `No eligible ${r.language} scribe accepted or is available`, why, actions: [`Assign a staff scribe who writes ${r.language}`, "Phone the standby pool directly", "Ask the exam controller about a delayed start or alternate slot"] },
    ],
  };
}

function escalateHalt(s, reason, actions) {
  return { ...s, phase: "halted", escalations: [...s.escalations, { request: null, at: fromMin(s.clock), reason, actions }] };
}

export function draft(v, r, session) {
  return `Hi ${v.name.split(" ")[0]}, this is the Accessibility Cell. Can you be a scribe for ${r.student} (${r.language}) in ${session.course} today, ${session.start}–${session.end}, Room ${r.room}, ${session.block}? Please arrive by ${fromMin(toMin(session.start) - 15)}. Reply YES to accept or NO if you can't.`;
}

export function approve(state, id) {
  let s = tick(state, 1);
  const a = s.approvals.find((x) => x.id === id);
  if (!a || a.status !== "pending") return state;
  s = { ...s, approvals: s.approvals.map((x) => (x.id === id ? { ...x, status: "approved", decidedAt: fromMin(s.clock) } : x)) };
  s = log(s, "gate", `Coordinator approved ${id}`, a.kind === "outreach" ? `${a.items.length} message(s) released` : "Assignment publication released");
  if (a.kind === "outreach") {
    for (const it of a.items) {
      const m = messagingSendMock({ to: it.volunteer, text: it.message });
      s = { ...s, outbox: [...s.outbox, { ...m, at: fromMin(s.clock), request: it.request, approval: id }] };
      s = { ...s, bookings: [...s.bookings, { request: it.request, volunteer: it.volunteer, status: "pending" }], open: s.open.filter((x) => x !== it.request) };
      s = log(s, "tool", "messaging.send_mock", `→ ${m.toName} (offer for ${req(it.request).student}). A match isn't a booking until they accept.`);
    }
    return { ...s, phase: "awaiting_replies" };
  }
  // publish
  s = { ...s, bookings: s.bookings.map((b) => (b.status === "confirmed" && req(b.request).session === s.sessionId ? { ...b, published: true } : b)) };
  s = log(s, "tool", "assignments.publish", "Final scribe list sent to exam cell and invigilators (mock)");
  return { ...s, phase: s.escalations.some((e) => e.request) ? "escalated" : "done" };
}

export function reject(state, id) {
  let s = tick(state, 1);
  s = { ...s, approvals: s.approvals.map((x) => (x.id === id ? { ...x, status: "rejected", decidedAt: fromMin(s.clock) } : x)) };
  s = log(s, "gate", `Coordinator rejected ${id}`, "Nothing sent. Coordinator is handling this manually.");
  return { ...s, phase: "halted", escalations: [...s.escalations, { request: null, at: fromMin(s.clock), reason: "Coordinator rejected the proposed outreach", actions: ["Contact volunteers manually", "Re-run Second Bell after editing the roster"] }] };
}

export function reply(state, volunteerId, text, intent, via = "rules") {
  let s = tick(state, 2);
  const booking = s.bookings.find((b) => b.volunteer === volunteerId && b.status === "pending");
  if (!booking) return state;
  const v = vol(volunteerId);
  s = { ...s, inbox: [...s.inbox, { from: volunteerId, fromName: v.name, text, intent, at: fromMin(s.clock) }] };
  s = log(s, "llm", "messaging.read_replies → interpret", `${v.name}: "${text}" → ${intent.toUpperCase()} (${via === "llm" ? "LLM" : "rules"})`);
  if (intent === "accept") {
    s = { ...s, bookings: s.bookings.map((b) => (b === booking ? { ...b, status: "confirmed" } : b)) };
    s = log(s, "memory", "Commitment stored", `${v.name} × ${req(booking.request).student} CONFIRMED and locked`);
    return { ...s, phase: nextPhase(s) };
  }
  if (intent === "decline") {
    s = {
      ...s,
      bookings: s.bookings.filter((b) => b !== booking),
      declines: [...s.declines, { request: booking.request, volunteer: volunteerId, at: fromMin(s.clock) }],
      open: [...s.open, booking.request],
    };
    s = log(s, "memory", "Decline stored", `${v.name} won't be asked again today. Confirmed bookings untouched. Replanning ${req(booking.request).student}`);
    return plan(s);
  }
  s = log(s, "escalate", "Unclear reply", `Couldn't tell if ${v.name} accepted. Flagged for the coordinator to call.`);
  return { ...s, escalations: [...s.escalations, { request: booking.request, at: fromMin(s.clock), reason: `Unclear reply from ${v.name}: "${text}"`, actions: [`Call ${v.name} to confirm`] }] };
}

function nextPhase(s) {
  const sessionBookings = s.bookings.filter((b) => req(b.request).session === s.sessionId);
  if (sessionBookings.some((b) => b.status === "pending")) return "awaiting_replies";
  if (s.approvals.some((a) => a.status === "pending")) return "awaiting_approval";
  return "ready_to_publish";
}

export function requestPublish(state) {
  let s = tick(state, 1);
  const confirmed = s.bookings.filter((b) => b.status === "confirmed" && req(b.request).session === s.sessionId);
  const id = `A${s.approvals.length + 1}`;
  s = {
    ...s,
    approvals: [...s.approvals, { id, kind: "publish", items: confirmed.map((b) => ({ request: b.request, volunteer: b.volunteer })), status: "pending", createdAt: fromMin(s.clock) }],
  };
  s = log(s, "gate", "Paused for approval", `Publish final list (${confirmed.length} confirmed) to exam cell?`);
  return { ...s, phase: "awaiting_approval" };
}

/** Coverage summary for the affected session. */
export function coverage(s) {
  const sid = s.sessionId || "MA201-AM";
  const reqs = REQUESTS.filter((r) => r.session === sid);
  return reqs.map((r) => {
    const b = s.bookings.find((x) => x.request === r.id);
    const esc = s.escalations.find((e) => e.request === r.id);
    let status = "uncovered";
    if (b?.status === "confirmed") status = "confirmed";
    else if (b?.status === "pending") status = "pending";
    else if (!esc && s.approvals.some((a) => a.status === "pending" && a.items.some((i) => i.request === r.id))) status = "proposed";
    return { request: r, booking: b, volunteer: b ? vol(b.volunteer) : null, status, escalation: esc, locked: b?.status === "confirmed" && !s.open.includes(r.id) };
  });
}

export { req, vol };
