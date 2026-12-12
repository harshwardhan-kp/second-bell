// Deterministic core: eligibility + matching. No LLM in this file, ever.

export const toMin = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
export const fromMin = (min) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/**
 * Why can (or can't) volunteer v write for request r in session s?
 * Returns { ok, reasons[] }. Reasons are human-readable and shown in the UI.
 */
export function eligibility(v, r, s, ctx) {
  const reasons = [];
  if (ctx.cancelled.has(v.id)) reasons.push("cancelled today");
  if (!v.verified) reasons.push("verification expired");
  if (!v.languages.includes(r.language)) reasons.push(`doesn't write ${r.language}`);
  const [a0, a1] = v.available.map(toMin);
  // Scribe must arrive 15 min early and stay until the end of the exam.
  if (a0 > toMin(s.start) - 15 || a1 < toMin(s.end)) reasons.push(`available ${v.available[0]}–${v.available[1]} only`);
  if (v.exams.includes(s.course)) reasons.push(`is sitting ${s.course} themself`);
  const clash = v.exams
    .map((c) => ctx.timetable.find((t) => t.course === c))
    .find((t) => t && t.id !== s.id && overlaps(t, s));
  if (clash) reasons.push(`sitting ${clash.course} ${clash.start}–${clash.end}`);
  if (ctx.declined.has(`${r.id}:${v.id}`) || ctx.declinedAny.has(v.id)) reasons.push("already declined today");
  const lockedFor = ctx.locked.get(v.id);
  if (lockedFor && lockedFor !== r.id) reasons.push(`booked for ${lockedFor} (locked)`);
  return { ok: reasons.length === 0, reasons };
}

const overlaps = (a, b) => toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);

/**
 * Maximum bipartite matching (augmenting paths, Kuhn's algorithm).
 * - `open` requests are matched to free eligible volunteers.
 * - Locked volunteers (confirmed / pending offers) are never reassigned.
 * - Scarce requests go first; non-standby volunteers are preferred.
 * Returns { pairs: Map(reqId -> volId), uncovered: [reqId], candidates: Map(reqId -> [{v, ok, reasons}]) }
 */
export function bestAssignment(open, roster, session, ctx) {
  const candidates = new Map();
  for (const r of open) {
    candidates.set(
      r.id,
      roster.map((v) => ({ v, ...eligibility(v, r, session, ctx) }))
    );
  }
  const eligibleFor = (r) =>
    candidates
      .get(r.id)
      .filter((c) => c.ok)
      .map((c) => c.v)
      .sort((a, b) => Number(a.standby) - Number(b.standby) || a.languages.length - b.languages.length || a.id.localeCompare(b.id, "en", { numeric: true }));

  const order = [...open].sort((a, b) => eligibleFor(a).length - eligibleFor(b).length || a.id.localeCompare(b.id));
  const owner = new Map(); // volId -> reqId

  const tryAssign = (r, seen) => {
    for (const v of eligibleFor(r)) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      const cur = owner.get(v.id);
      if (!cur || tryAssign(open.find((x) => x.id === cur), seen)) {
        owner.set(v.id, r.id);
        return true;
      }
    }
    return false;
  };
  for (const r of order) tryAssign(r, new Set());

  const pairs = new Map([...owner].map(([vid, rid]) => [rid, vid]));
  const uncovered = open.filter((r) => !pairs.has(r.id)).map((r) => r.id);
  return { pairs, uncovered, candidates };
}

/** The naive approach we compare against: requests in arrival order, first eligible volunteer in roster order. */
export function firstCome(openInArrivalOrder, roster, session, ctx) {
  const used = new Set();
  const pairs = new Map();
  for (const r of openInArrivalOrder) {
    const v = roster.find((v) => !used.has(v.id) && eligibility(v, r, session, ctx).ok);
    if (v) {
      used.add(v.id);
      pairs.set(r.id, v.id);
    }
  }
  return { pairs, uncovered: openInArrivalOrder.filter((r) => !pairs.has(r.id)).map((r) => r.id) };
}

export function makeCtx({ timetable, cancelled = [], declined = [], declinedAny = [], locked = [] }) {
  return {
    timetable,
    cancelled: new Set(cancelled),
    declined: new Set(declined),
    declinedAny: new Set(declinedAny),
    locked: new Map(locked), // volId -> reqId
  };
}
