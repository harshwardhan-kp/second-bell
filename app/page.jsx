"use client";
import { useEffect, useRef, useState } from "react";
import { initialState, ingestCancellation, approve, reject, reply, requestPublish, coverage, req, vol } from "../lib/agent.js";
import { parseCancellationRules, interpretReplyRules } from "../lib/interpret.js";
import { DEFAULT_CANCELLATION, ROSTER, TIMETABLE, EXAM_DATE } from "../lib/data.js";
import { fromMin } from "../lib/engine.js";

const HEALTH = {
  fresh: { status: "ok", verifiedHoursAgo: 3 },
  stale: { status: "ok", verifiedHoursAgo: 216 },
  offline: { status: "unavailable", verifiedHoursAgo: 3 },
};
const BELL = 10 * 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function interpret(task, text) {
  try {
    const r = await fetch("/api/interpret", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task, text }) });
    if (!r.ok) throw new Error();
    return await r.json();
  } catch {
    return { result: task === "cancellation" ? parseCancellationRules(text, ROSTER, TIMETABLE) : interpretReplyRules(text), via: "rules" };
  }
}

const PHASE = {
  idle: "Waiting for a cancellation",
  awaiting_approval: "Paused: waiting for coordinator approval",
  awaiting_replies: "Outreach sent: waiting for replies",
  halted: "Stopped: needs the coordinator",
  escalated: "Escalated: a student is still uncovered",
  ready_to_publish: "All offers answered: ready to publish",
  done: "Published: every student is covered",
};

const DRILLS = [
  { key: "headline", n: "00", title: "Headline rescue", desc: "Bilingual volunteer goes to the Odia student", health: "fresh", replies: [["V1", "Yes, I'll be there"], ["V2", "Sure, on my way"]], publish: true },
  { key: "d1", n: "01", title: "English volunteer declines", desc: "Keep Odia booking, propose standby, re-approve", health: "fresh", replies: [["V1", "Yes, I'll be there"], ["V2", "Sorry, I can't make it today"], ["V3", "Yes, coming"]], publish: true },
  { key: "d2", n: "02", title: "Roster is stale", desc: "Stop outreach, flag missing evidence", health: "stale", replies: [] },
  { key: "d3", n: "03", title: "Nobody accepts", desc: "Mark uncovered and escalate, no false success", health: "fresh", replies: [["V1", "Yes, I'll be there"], ["V2", "Sorry, can't"], ["V3", "Not possible today, sorry"]] },
];

export default function Page() {
  const [s, setS] = useState(() => initialState());
  const ref = useRef(s);
  const commit = (n) => { ref.current = n; setS(n); };
  const [text, setText] = useState(DEFAULT_CANCELLATION);
  const [health, setHealth] = useState("fresh");
  const [tab, setTab] = useState("trace");
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(null);
  const [mode, setMode] = useState(null);
  const [drafts, setDrafts] = useState({});
  const runId = useRef(0);
  const traceRef = useRef(null);
  useEffect(() => { const el = traceRef.current; if (el) el.scrollTop = el.scrollHeight; }, [s.trace.length, tab]);

  useEffect(() => {
    // ?demo=1 jumps straight to the approval step (used for screenshots and kiosk demos)
    const demo = new URLSearchParams(window.location.search).get("demo");
    if (demo === "1") run();
    else if (demo) {
      // Deterministic snapshots of each drill (rule-based parsing), for screenshots and kiosk demos.
      const pa = (st) => st.approvals.find((a) => a.status === "pending")?.id;
      const h = demo === "stale" ? "stale" : "fresh";
      setHealth(h);
      let st = ingestCancellation(initialState({ rosterHealth: HEALTH[h] }), parseCancellationRules(DEFAULT_CANCELLATION, ROSTER, TIMETABLE));
      if (demo !== "stale") {
        st = approve(st, pa(st));
        st = reply(st, "V1", "Yes, I'll be there", "accept");
        if (demo === "done") { st = reply(st, "V2", "Sure, on my way", "accept"); st = requestPublish(st); st = approve(st, pa(st)); }
        if (demo === "decline" || demo === "uncovered") st = reply(st, "V2", "Sorry, I can't make it today", "decline");
        if (demo === "uncovered") { st = approve(st, pa(st)); st = reply(st, "V3", "Not possible today, sorry", "decline"); }
      }
      commit(st);
      if (demo === "decline") setSel("R1");
    }
  }, []);
  useEffect(() => { fetch("/api/interpret").then((r) => r.json()).then(setMode).catch(() => setMode({ mode: "rules" })); }, []);

  const reset = (h = health) => { runId.current++; setRunning(null); setSel(null); setDrafts({}); commit(initialState({ rosterHealth: HEALTH[h] })); };
  const setRoster = (h) => { setHealth(h); if (ref.current.phase === "idle") commit({ ...ref.current, rosterHealth: HEALTH[h] }); };

  const run = async () => {
    setBusy(true);
    const p = await interpret("cancellation", text);
    commit(ingestCancellation(ref.current, p.result, p.via));
    setBusy(false);
  };
  const doReply = async (vid, t) => {
    const p = await interpret("reply", t);
    commit(reply(ref.current, vid, t, p.result.intent, p.via));
  };
  const pendingApproval = s.approvals.find((a) => a.status === "pending");

  const waitFor = async (pred, id) => {
    while (runId.current === id && !pred(ref.current)) await sleep(150);
    return runId.current === id;
  };
  const autoplay = async (d) => {
    reset(d.health);
    setHealth(d.health);
    setText(DEFAULT_CANCELLATION);
    const id = runId.current;
    setRunning(d.key);
    setTab("trace");
    await sleep(700);
    if (runId.current !== id) return;
    await run();
    for (const [vid, t] of d.replies) {
      // Approvals are always a human click, even in autoplay.
      if (!(await waitFor((st) => st.phase !== "awaiting_approval" || !st.approvals.some((a) => a.status === "pending"), id))) return;
      if (!ref.current.bookings.some((b) => b.volunteer === vid && b.status === "pending")) break;
      await sleep(1100);
      if (runId.current !== id) return;
      await doReply(vid, t);
    }
    if (d.publish && runId.current === id && ref.current.phase === "ready_to_publish") {
      await sleep(800);
      commit(requestPublish(ref.current));
    }
    if (runId.current === id) setRunning(null);
  };

  const cov = coverage(s);
  const minsLeft = BELL - s.clock;
  const session = TIMETABLE.find((t) => t.id === "MA201-AM");
  const pendingBookings = s.bookings.filter((b) => b.status === "pending");
  const selCands = sel && s.plan?.candidates?.[sel];

  return (
    <>
      <header className="top">
        <div className="brand">
          <BellMark />
          <div>
            <h1>Second Bell</h1>
            <small>Exam-day scribe rescue · Accessibility Cell</small>
          </div>
        </div>
        <div className="session">
          <b>{session.course}</b> {session.title}
          <span className="sep" /> {EXAM_DATE}, {session.start}–{session.end}
          <span className="sep" /> {session.block}
        </div>
        <div className="clock">
          <div>
            <div className="tminus"><b className="mono">{Math.max(0, minsLeft)} min</b> to the exam bell</div>
            <div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${Math.min(100, ((s.clock - 9 * 60) / 60) * 100)}%` }} /></div>
          </div>
          <div className="time">{fromMin(s.clock)}</div>
        </div>
      </header>

      <main className="grid">
        {/* LEFT: inbox + controls */}
        <section className="col">
          <div className="card">
            <header><h2>Incoming message</h2><span className="hint">via mock SMS</span></header>
            <div className="body stack">
              <div className="bubble">
                <div className="from">To: Accessibility Coordinator · {fromMin(9 * 60 + 10)}</div>
                <textarea value={text} onChange={(e) => setText(e.target.value)} disabled={s.phase !== "idle"} aria-label="Cancellation message" />
              </div>
              <button className="btn primary block" onClick={run} disabled={busy || s.phase !== "idle" || !!running}>
                {busy ? "Reading message…" : "Run Second Bell"}
              </button>
              <button className="btn ghost sm" onClick={() => reset()}>Reset scenario</button>
            </div>
          </div>

          <div className="card">
            <header><h2>Roster source</h2><span className="hint">drill 02</span></header>
            <div className="body stack">
              <div className="seg">
                {[["fresh", "Verified 3 h ago"], ["stale", "9 days old"], ["offline", "Offline"]].map(([k, l]) => (
                  <button key={k} className={health === k ? "on" : ""} onClick={() => setRoster(k)} disabled={s.phase !== "idle"}>{l}</button>
                ))}
              </div>
              <span className="hint">The agent refuses to contact anyone if the roster is older than 24 h or unreachable.</span>
            </div>
          </div>

          <div className="card">
            <header><h2>Guided drills</h2><span className="hint">approvals stay manual</span></header>
            <div className="body stack">
              {DRILLS.map((d) => (
                <button key={d.key} className={`drill ${running === d.key ? "running" : ""}`} onClick={() => autoplay(d)} disabled={!!running && running !== d.key}>
                  <span className="n">{d.n}</span>
                  <span><b>{d.title}</b><span>{running === d.key ? (pendingApproval ? "Waiting for your approval →" : "Running…") : d.desc}</span></span>
                </button>
              ))}
            </div>
          </div>

          {pendingBookings.length > 0 && (
            <div className="card">
              <header><h2>Volunteer replies</h2><span className="hint">simulated</span></header>
              <div className="body stack">
                {pendingBookings.map((b) => {
                  const v = vol(b.volunteer);
                  const dval = drafts[v.id] ?? "";
                  return (
                    <div className="reply" key={v.id}>
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <span className="who">{v.name}</span>
                        <span className="sub">for {req(b.request).student}</span>
                      </div>
                      <div className="row">
                        <button className="btn sm" onClick={() => doReply(v.id, "Yes, I'll be there")} disabled={!!running}>Yes</button>
                        <button className="btn sm" onClick={() => doReply(v.id, "Sorry, can't make it")} disabled={!!running}>Can't</button>
                        <input placeholder="or type a reply…" value={dval} disabled={!!running}
                          onChange={(e) => setDrafts({ ...drafts, [v.id]: e.target.value })}
                          onKeyDown={(e) => { if (e.key === "Enter" && dval.trim()) { doReply(v.id, dval.trim()); setDrafts({ ...drafts, [v.id]: "" }); } }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* CENTER: outcome */}
        <section className="col">
          {s.phase === "halted" && s.escalations.filter((e) => !e.request).slice(-1).map((e, i) => (
            <div className="halt" key={i}>
              <StopIcon />
              <div>
                <b>Outreach stopped: {e.reason}</b>
                <div className="sub" style={{ color: "var(--ink-2)" }}>No messages were sent. Here's what staff should do next:</div>
                <ol>{e.actions.map((a) => <li key={a}>{a}</li>)}</ol>
              </div>
            </div>
          ))}

          <div className="card">
            {s.comparison ? (
              <div className="compare">
                <div>
                  <div className="label">First-come assignment</div>
                  <div className="score"><span className="big">{s.comparison.baseline.length}</span><span className="of">of {s.comparison.requests.length} students covered</span></div>
                  <Bipartite c={s.comparison} pairs={s.comparison.baseline} />
                </div>
                <div>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <span className="label">Second Bell</span>
                    {s.comparison.best.length > s.comparison.baseline.length && <span className="delta">+{s.comparison.best.length - s.comparison.baseline.length} student covered</span>}
                  </div>
                  <div className="score"><span className="big">{s.comparison.best.length}</span><span className="of">of {s.comparison.requests.length} students covered</span></div>
                  <Bipartite c={s.comparison} pairs={s.comparison.best} good />
                </div>
              </div>
            ) : s.phase === "halted" ? null : (
              <div className="empty">
                <div className="display">It's 9:10. A scribe just cancelled.</div>
                <div>Two students in MA201 now need scribes: one writes in English, one in Odia.<br />Run Second Bell to see how it compares with first-come assignment.</div>
              </div>
            )}
          </div>

          <div className="card">
            <header>
              <h2>Coverage board · {session.course} {session.start}</h2>
              <span className="hint">{PHASE[s.phase]}</span>
            </header>
            <div className="body" style={{ padding: "12px 0 4px" }}>
              <table className="board">
                <thead><tr><th>Student</th><th>Needs</th><th>Scribe</th><th style={{ textAlign: "right" }}>Status</th></tr></thead>
                <tbody>
                  {cov.map((c) => {
                    const proposed = pendingApproval?.items.find((i) => i.request === c.request.id);
                    const clickable = !!s.plan?.candidates?.[c.request.id];
                    return (
                      <tr key={c.request.id} className={`${sel === c.request.id ? "sel" : ""} ${clickable ? "clickable" : ""}`} onClick={() => clickable && setSel(sel === c.request.id ? null : c.request.id)}>
                        <td>
                          <div className="who mono">{c.request.student}</div>
                          <div className="sub">{c.request.note}</div>
                        </td>
                        <td><span className="chip">{c.request.language}</span> <span className="sub">Room {c.request.room}</span></td>
                        <td>
                          {c.volunteer ? (
                            <>
                              <span className="who">{c.volunteer.name}</span>
                              {c.status === "confirmed" && <span className="lock"><LockIcon /> locked</span>}
                              <div className="sub">{c.volunteer.languages.join(" · ")}</div>
                            </>
                          ) : proposed ? (
                            <><span className="who">{vol(proposed.volunteer).name}</span><div className="sub">proposed, not yet asked</div></>
                          ) : <span className="sub">None</span>}
                          {c.escalation && (
                            <div className="esc">
                              <div className="sub" style={{ color: "var(--red)" }}>Escalated to coordinator at {c.escalation.at}</div>
                              <ol>{c.escalation.actions.map((a) => <li key={a}>{a}</li>)}</ol>
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <span className={`pill ${c.status}`}>{{ confirmed: "Confirmed", pending: "Awaiting reply", proposed: "Proposed", uncovered: s.phase === "idle" ? "Needs scribe" : "Uncovered" }[c.status]}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <header><h2>Why these volunteers?</h2><span className="hint">deterministic eligibility · click a student above</span></header>
            {selCands ? (
              <div className="cands" style={{ marginTop: 10 }}>
                {selCands.map((c) => (
                  <div className="cand" key={c.id}>
                    <span className={c.ok ? "ok" : "no"}>{c.ok ? "✓" : "–"}</span>
                    <span>{vol(c.id).name}{vol(c.id).standby && <span className="sub"> · standby</span>}</span>
                    <span className="r">{c.ok ? `eligible · writes ${vol(c.id).languages.join(", ")}` : c.reasons.join("; ")}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="body hint">After a run, select a student to see every roster row the agent considered and why each one was or wasn't eligible. The LLM never picks a scribe.</div>
            )}
          </div>
        </section>

        {/* RIGHT: approval + trace */}
        <section className="col">
          {pendingApproval ? (
            <div className="gate">
              <div className="head">
                <HandIcon />
                <div>
                  <b>{pendingApproval.kind === "outreach" ? `Approve ${pendingApproval.items.length} outreach message${pendingApproval.items.length > 1 ? "s" : ""}` : "Approve publishing the final list"}</b>
                  <div className="sub">{pendingApproval.id} · {pendingApproval.replan ? "fresh approval after replan" : "Tool Approval gate"} · nothing is sent until you approve</div>
                </div>
              </div>
              <div className="msgs">
                {pendingApproval.kind === "outreach" ? pendingApproval.items.map((it) => (
                  <div className="out" key={it.volunteer}>
                    <div className="to"><span>To <b style={{ color: "var(--ink)" }}>{vol(it.volunteer).name}</b></span><span>for {req(it.request).student}</span></div>
                    {it.message}
                  </div>
                )) : (
                  <div className="out">
                    <div className="to"><span>To <b style={{ color: "var(--ink)" }}>Exam cell + invigilators</b></span><span>assignments.publish</span></div>
                    {pendingApproval.items.map((it) => <div key={it.request}>{req(it.request).student} ({req(it.request).language}, {req(it.request).room}) → {vol(it.volunteer).name}</div>)}
                  </div>
                )}
              </div>
              <div className="acts">
                <button className="btn brass" onClick={() => commit(approve(ref.current, pendingApproval.id))}>{pendingApproval.kind === "outreach" ? "Approve and send" : "Approve and publish"}</button>
                <button className="btn" onClick={() => { runId.current++; setRunning(null); commit(reject(ref.current, pendingApproval.id)); }}>Reject</button>
              </div>
            </div>
          ) : (
            <div className="card idle-gate">
              <HandIcon muted />
              <div>
                <div style={{ color: "var(--ink)", fontWeight: 600 }}>No actions waiting for approval</div>
                <div className="sub">{s.phase === "ready_to_publish" ? "Every offer is answered." : `${s.approvals.filter((a) => a.status === "approved").length} approved so far. Every send needs one.`}</div>
              </div>
              {s.phase === "ready_to_publish" && !running && <button className="btn primary sm" style={{ marginLeft: "auto" }} onClick={() => commit(requestPublish(ref.current))}>Prepare publish</button>}
            </div>
          )}

          <div className="card">
            <div className="tabs">
              {[["trace", "Agent trace", s.trace.length], ["memory", "Memory", s.bookings.length + s.declines.length], ["outbox", "Messages", s.outbox.length + s.inbox.length]].map(([k, l, n]) => (
                <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}<span className="count">{n}</span></button>
              ))}
            </div>
            {tab === "trace" && (
              s.trace.length ? (
                <ol className="trace" ref={traceRef}>
                  {s.trace.map((t, i) => (
                    <li key={i}>
                      <time>{t.at}</time>
                      <span className={`tag ${t.kind}`}>{t.kind.toUpperCase()}</span>
                      <div><b>{t.title}</b><p>{t.detail}</p></div>
                    </li>
                  ))}
                </ol>
              ) : <div className="body hint">Each step appears here, tagged LLM, TOOL, CODE, GATE, MEMORY or CONTEXT, so you can audit exactly what the agent did.</div>
            )}
            {tab === "memory" && (
              <div className="mem">
                <div>
                  <h3>Commitments</h3>
                  <ul>{s.bookings.map((b) => <li key={b.request + b.volunteer}><span className={`pill ${b.status}`} style={{ marginRight: 8 }}>{b.status}</span>{req(b.request).student} × {vol(b.volunteer).name}{b.published ? " · published" : ""}</li>)}</ul>
                </div>
                <div>
                  <h3>Declines (never re-asked today)</h3>
                  {s.declines.length ? <ul>{s.declines.map((d) => <li key={d.volunteer}>{vol(d.volunteer).name} · {d.at}</li>)}</ul> : <span className="hint">None yet</span>}
                </div>
                {s.contextStats && (
                  <div>
                    <h3>Context loaded for the model</h3>
                    <div className="ctx">
                      <div><b>{s.contextStats.sessions[0]}/{s.contextStats.sessions[1]}</b><span>sessions</span></div>
                      <div><b>{s.contextStats.rows[0]}/{s.contextStats.rows[1]}</b><span>roster rows</span></div>
                      <div><b>{s.contextStats.requests[0]}/{s.contextStats.requests[1]}</b><span>requests</span></div>
                    </div>
                  </div>
                )}
              </div>
            )}
            {tab === "outbox" && (
              <div className="mem">
                {s.outbox.length === 0 && s.inbox.length === 0 && <span className="hint">Nothing sent yet. Messages only go out after approval.</span>}
                {[...s.outbox.map((m) => ({ ...m, dir: "out" })), ...s.inbox.map((m) => ({ ...m, dir: "in" }))]
                  .sort((a, b) => a.at.localeCompare(b.at))
                  .map((m, i) => (
                    <div key={i} className={m.dir === "out" ? "out" : "bubble"}>
                      <div className="to"><span>{m.dir === "out" ? `→ ${m.toName}` : `← ${m.fromName}`}</span><span className="mono">{m.at}{m.intent ? ` · ${m.intent}` : ""}</span></div>
                      {m.text}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="foot">
        <span className="badge"><span className={`dot ${mode?.mode === "llm" ? "live" : ""}`} />Language understanding: {mode?.mode === "llm" ? `LLM live · ${mode.provider} · ${mode.model}` : "rule-based fallback (no LLM key set)"}</span>
        <span>Synthetic data only · mock messaging · no real students or volunteers · Team Spark, Code Relay 5.0 prototype</span>
      </footer>
    </>
  );
}

function Bipartite({ c, pairs, good }) {
  const rows = Math.max(c.requests.length, c.volunteers.length);
  const H = rows * 58 + 8;
  const map = Object.fromEntries(pairs);
  const yR = (i) => 8 + i * 58;
  const used = new Set(Object.values(map));
  return (
    <svg viewBox={`0 0 360 ${H}`} width="100%" style={{ marginTop: 12, maxWidth: 420 }} role="img" aria-label={`${pairs.length} students covered`}>
      {c.requests.map((rid, i) => {
        const vid = map[rid];
        if (!vid) return null;
        const j = c.volunteers.indexOf(vid);
        return <path key={rid} d={`M146 ${yR(i) + 23} C 180 ${yR(i) + 23}, 180 ${yR(j) + 23}, 214 ${yR(j) + 23}`} stroke={good ? "var(--green)" : "var(--ink-2)"} strokeWidth="2" fill="none" />;
      })}
      {c.requests.map((rid, i) => {
        const r = req(rid);
        const miss = !map[rid];
        return (
          <g key={rid} transform={`translate(0 ${yR(i)})`}>
            <rect x="1" y="1" width="145" height="44" rx="8" fill={miss ? "var(--red-soft)" : "#fff"} stroke={miss ? "var(--red)" : "var(--line-2)"} />
            <text x="12" y="20" fontSize="12" fontWeight="600" fill="var(--ink)" fontFamily="var(--f-mono)">{r.student}</text>
            <text x="12" y="36" fontSize="11" fill={miss ? "var(--red)" : "var(--ink-2)"}>{r.language}{miss ? " · no scribe" : ""}</text>
          </g>
        );
      })}
      {c.volunteers.map((vid, j) => {
        const v = vol(vid);
        const idle = !used.has(vid);
        return (
          <g key={vid} transform={`translate(214 ${yR(j)})`}>
            <rect x="0" y="1" width="145" height="44" rx="8" fill="#fff" stroke="var(--line-2)" strokeDasharray={idle ? "4 3" : "0"} />
            <text x="12" y="20" fontSize="12" fontWeight="600" fill="var(--ink)">{v.name}</text>
            <text x="12" y="36" fontSize="11" fill="var(--ink-2)">{v.languages.join(" + ")}{idle ? " · unused" : ""}</text>
          </g>
        );
      })}
    </svg>
  );
}

function BellMark() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden>
      <rect width="34" height="34" rx="9" fill="var(--ink)" />
      <path d="M17 8.5c-3.6 0-6 2.7-6 6.2v4.1l-1.8 2.7h15.6L23 18.8v-4.1c0-3.5-2.4-6.2-6-6.2z" fill="none" stroke="#f5e9cf" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M14.6 24.2a2.5 2.5 0 0 0 4.8 0" fill="none" stroke="#f5e9cf" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="25.5" cy="9" r="3" fill="var(--brass)" />
    </svg>
  );
}
function HandIcon({ muted }) {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={muted ? "var(--ink-3)" : "var(--brass)"} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5v-7a1.5 1.5 0 0 1 3 0V12M14 11.5V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-.6a5.4 5.4 0 0 1-4.3-2.2L3.4 15a1.5 1.5 0 0 1 2.3-1.9L8 15" />
    </svg>
  );
}
function StopIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--red)" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
      <path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z" /><path d="M12 8v5M12 16.2v.1" strokeLinecap="round" />
    </svg>
  );
}
function LockIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
  );
}
