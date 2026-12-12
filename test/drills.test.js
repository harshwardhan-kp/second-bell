import test from "node:test";
import assert from "node:assert/strict";
import { initialState, ingestCancellation, approve, reply, requestPublish, coverage } from "../lib/agent.js";
import { parseCancellationRules, interpretReplyRules } from "../lib/interpret.js";
import { ROSTER, TIMETABLE, DEFAULT_CANCELLATION } from "../lib/data.js";

const start = (opts) => ingestCancellation(initialState(opts), parseCancellationRules(DEFAULT_CANCELLATION, ROSTER, TIMETABLE));
const pending = (s) => s.approvals.find((a) => a.status === "pending");
const status = (s, rid) => coverage(s).find((c) => c.request.id === rid).status;

test("parser reads the cancellation", () => {
  const p = parseCancellationRules(DEFAULT_CANCELLATION, ROSTER, TIMETABLE);
  assert.equal(p.volunteerId, "V0");
  assert.equal(p.sessionId, "MA201-AM");
  assert.equal(interpretReplyRules("Yes, I'll be there").intent, "accept");
  assert.equal(interpretReplyRules("Sorry, can't make it").intent, "decline");
  assert.equal(interpretReplyRules("maybe later?").intent, "unclear");
});

test("headline: beats first-come by one student, nothing sent before approval", () => {
  const s = start();
  assert.equal(s.comparison.baseline.length, 1);
  assert.equal(s.comparison.best.length, 2);
  assert.deepEqual(Object.fromEntries(s.comparison.best), { R2: "V1", R1: "V2" });
  assert.equal(s.outbox.length, 0);
  assert.equal(s.phase, "awaiting_approval");
  // R3's confirmed booking (V5, writes English) must not be touched
  assert.equal(status(s, "R3"), "confirmed");
});

test("drill 1: decline keeps Odia booking, proposes standby, needs fresh approval", () => {
  let s = start();
  s = approve(s, pending(s).id);
  s = reply(s, "V1", "Yes, I'll be there", "accept");
  s = reply(s, "V2", "Sorry, can't make it", "decline");
  assert.equal(status(s, "R2"), "confirmed");
  const a = pending(s);
  assert.ok(a && a.replan);
  assert.deepEqual(a.items.map((i) => [i.request, i.volunteer]), [["R1", "V3"]]);
  const sentBefore = s.outbox.length;
  s = approve(s, a.id);
  assert.equal(s.outbox.length, sentBefore + 1);
  s = reply(s, "V3", "yes", "accept");
  assert.equal(s.phase, "ready_to_publish");
  s = requestPublish(s);
  s = approve(s, pending(s).id);
  assert.equal(s.phase, "done");
  assert.equal(coverage(s).every((c) => c.status === "confirmed"), true);
});

test("drill 2: stale roster halts with zero messages", () => {
  const s = start({ rosterHealth: { status: "ok", verifiedHoursAgo: 216 } });
  assert.equal(s.phase, "halted");
  assert.equal(s.approvals.length, 0);
  assert.equal(s.outbox.length, 0);
  const s2 = start({ rosterHealth: { status: "unavailable", verifiedHoursAgo: 3 } });
  assert.equal(s2.phase, "halted");
  assert.equal(s2.outbox.length, 0);
});

test("drill 3: nobody accepts → uncovered + escalated, no success claim", () => {
  let s = start();
  s = approve(s, pending(s).id);
  s = reply(s, "V1", "yes", "accept");
  s = reply(s, "V2", "no", "decline");
  s = approve(s, pending(s).id);
  s = reply(s, "V3", "sorry, can't", "decline");
  assert.equal(status(s, "R1"), "uncovered");
  assert.ok(s.escalations.find((e) => e.request === "R1"));
  assert.equal(s.phase, "escalated");
  assert.equal(status(s, "R2"), "confirmed");
});
