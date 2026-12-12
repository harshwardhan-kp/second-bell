// Language understanding. Rule-based fallback here; /api/interpret upgrades to an LLM
// via the TrueFoundry AI Gateway when it is configured. Output shape is identical.

export function parseCancellationRules(text, roster, timetable) {
  const t = text.toLowerCase();
  const vol = roster.find((v) => {
    const [first, last] = v.name.toLowerCase().split(" ");
    return new RegExp(`\\b${first}\\b`).test(t) || (last && new RegExp(`\\b${first} ${last}\\b`).test(t));
  });
  const code = (text.match(/\b([A-Z]{2,3})\s?-?(\d{3})\b/i) || []).slice(1).join("").toUpperCase();
  const timeM = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  let hhmm = null;
  if (timeM) {
    let h = Number(timeM[1]) % 12;
    if (timeM[3] === "pm") h += 12;
    hhmm = `${String(h).padStart(2, "0")}:${timeM[2] || "00"}`;
  }
  const session =
    timetable.find((s) => s.course === code && (!hhmm || s.start === hhmm)) ||
    timetable.find((s) => s.course === code) ||
    (hhmm ? timetable.find((s) => s.start === hhmm) : null);
  const isCancel = /(can'?t|cannot|won'?t|unable|not able|cancel|sick|fever|sorry)/.test(t);
  return {
    volunteerId: vol?.id ?? null,
    sessionId: session?.id ?? null,
    isCancellation: isCancel,
    summary: vol && session ? `${vol.name} cancels ${session.course} ${session.start}` : "Could not identify volunteer or session",
  };
}

export function interpretReplyRules(text) {
  const t = text.toLowerCase().trim();
  if (/^(y|yes|yep|yeah|sure|ok|okay|haan|ha|done|confirmed?)\b|i('|’)?ll be there|on my way|count me in|i can (do|make) it|coming/.test(t))
    return { intent: "accept" };
  if (/^(n|no|nope)\b|can'?t|cannot|unable|not possible|sorry|won'?t|busy/.test(t)) return { intent: "decline" };
  return { intent: "unclear" };
}
