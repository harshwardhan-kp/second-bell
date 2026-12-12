# Second Bell: exam-day scribe rescue agent (prototype)

Team Spark · Code Relay 5.0 · Web2 Agentic AI & Automation × TrueFoundry · Internal Operations & Workforce Automation

**Live demo:** https://second-bell-pi.vercel.app · **Video:** https://second-bell-pi.vercel.app/video · **Repo:** https://github.com/harshwardhan-kp/second-bell

> **All data is synthetic. Messaging is mocked. No real students, volunteers or messages.**

At 9:10 a.m. a scribe cancels before a 10 a.m. exam. Two students need scribes, one in English and one in Odia. First-come assignment gives the bilingual volunteer to the English student and leaves the Odia student uncovered. Second Bell runs maximum bipartite matching over every overlapping request: same volunteers, one more student covered. It pauses for coordinator approval before any outreach, and a match isn't a booking until the volunteer accepts.

![Dashboard paused at the approval gate](docs/screens/01-approval-full.png)

Snapshot URLs: `/?demo=1` (approval gate), `/?demo=decline`, `/?demo=stale`, `/?demo=uncovered`, `/?demo=done`.

## What's built (and tested)
| Piece | File | Status |
|---|---|---|
| Deterministic eligibility + max matching (Kuhn), first-come baseline | `lib/engine.js` | built, tested |
| Agent loop: parse → retrieve → filter → match → **approval gate** → mock send → replies → replan / escalate → publish | `lib/agent.js` | built, tested |
| Memory: commitments (locked), declines (never re-asked), audit trace | `lib/agent.js` state | built, tested (in-browser session; Postgres persistence is planned) |
| Context engineering: 1/3 sessions, 9/12 roster rows loaded | `lib/tools.js#rosterQuery` | built |
| Roster freshness guard (>24 h or offline → halt, zero sends) | `lib/agent.js#plan` | built, tested |
| LLM language understanding (OpenAI live; TrueFoundry Gateway supported), rule-based fallback | `app/api/interpret/route.js` | built, live in production |
| MCP server (stdio): 6 tools, write tools need a human-granted approval id | `mcp/server.js` | built, tested |
| Coordinator dashboard + guided drills | `app/page.jsx` | built, manually tested in browser |

The LLM never selects a scribe. It only reads cancellations and replies; code decides.

## Run
```bash
npm install
npm run dev        # http://localhost:3210
npm test           # 5 drill tests + MCP server test
npm run mcp        # stdio MCP server
```

### LLM configuration
The live deployment uses OpenAI (`OPENAI_API_KEY`, model `gpt-5.4-mini`, override with `OPENAI_MODEL`). To route through the TrueFoundry AI Gateway instead (it takes priority when set):
```
TFY_BASE_URL=https://<your-gateway>/api/llm/api/inference/openai
TFY_API_KEY=...
TFY_MODEL=<provider-account/model-name>
```
With no key at all, the footer shows "rule-based fallback" and everything still works.

### MCP tools
`timetable_get_session`, `roster_query` (with `last_verified_hours_ago`), `match_scribes`, `messaging_send_mock` (approval), `messaging_read_replies`, `assignments_publish` (approval). Approved IDs live in `mcp/approvals.json`, which only the coordinator edits. Simulate a stale or offline roster with `ROSTER_AGE_HOURS=216` or `ROSTER_STATUS=unavailable`.

## Drills (dashboard → Guided drills; approvals stay manual)
- **00 Headline**: 2/2 covered vs first-come 1/2.
- **01 Decline**: English-only volunteer declines → Odia booking stays locked → standby proposed → fresh approval.
- **02 Stale roster**: outreach halts, missing evidence flagged, zero messages.
- **03 Nobody accepts**: student marked UNCOVERED and escalated with next actions; no success claimed.

## Not built yet (proposed for the 30-hour round)
Postgres (Neon) persistence, real TrueForge orchestration over the MCP server, multi-session / multi-campus, real reply ingestion.
