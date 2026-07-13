---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
date: 2026-07-13
tier: deep-product
output_format: md
---

# Durable Agent Runtime — Grafting Agency OS onto Mission Control

**Source repos:** this repo (`a47-newsroom-platform-andre`, 1,401 commits) ← `a47-agency-os` @ `315dab5` (384 commits).
**Status:** ready to build. Scope locked with Andre, 2026-07-13. No code changed in producing this.
**Companion audit:** the production-data audit behind every claim here (exact `COUNT(*)`, not estimates).

---

## Goal Capsule

**Objective.** Replace this repo's 15-iteration, 300s-Vercel-bound agent loop with Agency OS's durable LangGraph/Deep-Agents worker, so that an operator can (a) onboard a client conversationally — agent researches the brand, drafts a comprehensive Editorial Guideline, human approves each write — and (b) instruct that client's agent in chat and receive **real artifacts** (text, image, carousel, video, audio) rather than prose it cannot act on.

**One-line architecture.** Next.js becomes a pure app/data plane (`POST /api/agent` = auth + append + enqueue + `202`); an always-on container worker claims tasks (`FOR UPDATE SKIP LOCKED` + lease), runs a Deep Agent against a Postgres checkpointer, streams tokens/interrupts over Supabase Realtime, and calls **this repo's existing media stack as tools**.

**The complementarity.** Agency OS's roadmap (SP2 carousel → SP3 audio → SP4 blog → SP5 video → SP6 publishing) is a list of things *this repo already shipped*. This repo's approved `PRODUCT-VISION-Q2Q3-2026.md` commits to "agentic mission control as the primary UX" but names its own blockers: *Vercel, 300s max, 15 iterations*. Agency OS exists to break exactly that wall. **Agency OS has a brain and no hands; we have hands and no brain.**

### Decisions locked (Andre, 2026-07-13)

| # | Decision |
|---|---|
| 1 | **This repo absorbs Agency OS.** Agency OS retires. |
| 2 | **Full durable runtime** — LangGraph + `deepagents` + Postgres checkpointer + typed interrupts. Not a veneer. |
| 3 | Worker runs on a **new container** (Railway / Render / Fly). |
| 4 | The comprehensive brand doc = **revive the Editorial Guideline** (built, 19 sections, hidden since May), fed by Tavily research. |
| 5 | Onboarding keeps **writing samples + client interview**; **adds** agent deep research (brand, audience, competitors, market). |
| 6 | **Two screens.** `/mission-control` becomes the live cross-client *exception queue*; the chat stays at `/w/[workspaceId]`. |
| 7 | Agent can produce **everything**: images, carousels, text, video, reels, avatars, **audio**. |
| 8 | The 6-step Create wizard is **retired**. Chat replaces it. |
| 9 | Deprecate: Legacy Lens, Brand RAG, Templates (management surfaces only), Brand Kit. |
| 10 | **Self-serve = the Studio** (AI Images, AI Videos, Story Studio, Reels, Avatars). Credit-metered, real revenue, **stays**. The wizard is *not* self-serve. |
| 11 | **Done = one real client, end-to-end.** Research → guideline → chat → artifacts → approval → published. |

---

## Production truth (why this plan is cheaper than it looks)

Exact counts against prod, 2026-07-13:

| Check | Count |
|---|---|
| `runs` with a `client_workspace_id` | **0** of 1,773 |
| `content_outputs` with a `client_workspace_id` | **0** of 1,497 |
| `content_outputs` ever reviewed (≠ `draft`) | **0** of 1,497 |
| `agent_tasks` that ever completed | **0** of 7 (all `paused`) |
| User messages ever sent to the agent | **7**, lifetime |
| `workspace_content_stats` rows | **0** (Mission Control's stat cards are structurally empty) |
| `document_chunks` (Brand RAG vector store) | **0**, despite 72 docs marked `completed` |
| `compliance_*` rows | **0** — no regulated client exists yet |

**The agency product has never produced a single piece of content.** Onboarding works (10 workspaces, 9 Definitive lenses, 9 interviews); the pipe from *workspace* → *content* was never laid. **There is no production traffic on the agency side to protect** — so we build the runtime *cleanly*, not *compatibly*. No migration, no back-compat, no users to break.

What *is* live and must not break: the **Studio** (555 AI videos + 412 AI images / 30d, 313 + 220 users, 1,063 credit deductions / 30d) and **Story Studio** (157 shots / 30d).

### Two live bugs, discovered while tracing the chat path

**B1 — 8 of 10 staff cannot use the chat at all.** The workspace *layout* is cross-staff (owner query → service-client fallback on `is_staff`). But three places gate on `created_by = user.id`:

- `src/app/api/agent/[workspaceId]/chat/route.ts` → **404 "Workspace not found"**
- `src/lib/agent/workspace-context.ts` → **throws "Workspace not found"**
- `src/lib/agent/agent-tools.ts` → `createWorkspaceScopedClient(workspaceId, userId)`, owner-bound

Prod confirms: 10 staff users; 9 workspaces created by **2** people; **all 6 agent conversations belong to workspaces created by one of them.** Nobody else has ever sent a message. This is the exact trap `docs/WORKSPACE-MODEL.md` warns about (*list surface and detail surface must use the same model*), and it is very likely a large part of "the agent is unused."

**B2 — `Definitive` is not enforced when the agent reads the lens.** `buildAgentSystemPrompt()` joins `lens_versions` with **no `is_definitive` filter, no `is_current` filter, and no `ORDER BY`** — it takes `firstOrSelf(...)`. Four of eight lensed workspaces have >1 version:

| Workspace | Versions | Definitive | Drafts |
|---|---|---|---|
| south asian desk | 4 | 1 | 3 |
| South Era Network | 3 | 1 | 2 |
| **Myco Sports** | 2 | 1 | 1 |
| berita ks | 2 | 1 | 1 |

The agent may be briefed with an **unapproved draft** brand voice. The whole promotion ceremony (AM gate, confirm dialog, `promote_master_to_definitive` `SECURITY DEFINER` RPC, audit-log row) is bypassed at the one point it is meant to bind — and this plan treats `Definitive` as *the* human lock on agent behaviour.

**Both are Phase 0. Neither should wait for a runtime.**

---

## Why today's chat feels text-only

Content leaves the chat by two doors, and only one produces a thing:

| | Path A — chat prose | Path B — the pipeline |
|---|---|---|
| Trigger | model returns text, no tool call | `generate_full_pipeline` tool |
| Lands in | `agent_messages` row (`role: agent`, `type: text`) | `content_outputs` row |
| Where you see it | in the chat | the **Content Feed panel**, never the chat |
| Reviewable / publishable | **No.** No format, no version, no status. | Yes |
| Needs a news article | No | **Yes** — `prepareRun()` selects one |

There is **no middle**: nothing turns a conversational request into a durable, previewable artifact without a news article and a five-stage pipeline. You cannot say *"make me a graphic about our new product."*

Agency OS's `save_artifact` + `generate_image` **are** that middle. Porting them is the single smallest change that closes the perceived gap.

---

## What exists vs. net-new

| Piece | Exists? | Where | Net-new |
|---|---|---|---|
| Durable queue (`claim_next_task`, SKIP LOCKED, leases) | ✗ here / ✅ there | AOS `supabase/migrations/0011,0013` | **port** |
| Always-on worker (claim · loop · heartbeat · wake · drain) | ✗ here / ✅ there | AOS `worker/{index,loop,claim,heartbeat,wake,config}.ts` | **port** |
| LangGraph Deep Agent + Postgres checkpointer | ✗ here / ✅ there | AOS `worker/{agent,runSession,model}.ts` | **port** |
| Reliable cancellation (atomic RPC + Realtime + 2s poll + tool-level abort) | ✗ here / ✅ there | AOS `worker/cancellation.ts`, `20260713150000_reliable_task_cancellation.sql` | **port** (landed 2026-07-13) |
| Typed approval interrupts (rows, not stream prose) | ✗ here / ✅ there | AOS `0015_sp15_interrupts.sql`, `api/interrupts/[id]`, `ApprovalRequestCard` | **port** |
| Realtime token transport (batched, one channel/task) | ✗ here / ✅ there | AOS `worker/transport.ts` | **port** |
| Tool idempotency (`content_hash`, `(task_id, tool_call_id)`) | ✗ here / ✅ there | AOS `worker/tools/artifactStorage.ts`, `0014` | **port** — *load-bearing here; our tools cost money* |
| Tavily `web_search` / `web_fetch` | ✗ here / ✅ there | AOS `worker/tools/webResearch.ts` | **port** |
| `generate_image` → artifact in chat | ✗ here / ✅ there | AOS `worker/tools/generateImage.ts` | **port + rewire** to our image stack |
| `SKILL.md` skills | ✗ here / ✅ there | AOS `worker/skills/*/SKILL.md` | **port** |
| Agent chat UI (SSE) | ✅ | `src/components/workspace/ChatPanel*`, `ChatPanelWrapper` | **rewrite transport** SSE → Realtime |
| Agent loop (15 iter, 300s, raw fetch) | ✅ | `src/lib/agent/agent-loop.ts` | **delete** — replaced by worker |
| 14 agent tools | ✅ | `src/lib/agent/agent-tools.ts` | **re-home** as LangChain `tool()` + zod |
| House Lens (samples → QA → Master → Definitive) | ✅ | `src/lib/clients/*-lens-generator.ts` | **keep**; agent authors *into* it |
| Editorial Guideline (19 sections, versioned, approvable) | ✅ **hidden** | `src/lib/clients/editorial-guideline-schema.ts`, `EditorialGuidelineStep.tsx` | **un-hide + extend** (competitors, market, audience) |
| Cross-staff session helper | ✅ | `src/lib/workspace/staff-workspace-client.ts` | **use it** in the chat path (fixes B1) |
| Media stack (video / carousel / reels / avatars / TTS) | ✅ | `worker/` (VPS), `src/lib/ai/*`, ComfyUI, Figma, Remotion | **wrap as tools** |
| Compliance gate + publish chokepoint | ✅ dormant | `src/lib/compliance/{gate,publish-guard}.ts` | **keep**; interrupts become its missing operator UI |
| Credits (deduct → refund on failure) | ✅ | `src/lib/credits/*`, `credit_transactions` | **extend** — agent-run attribution is unsolved (R3) |

---

## Architecture

```
Browser
  │  chat at /w/[workspaceId] · approval cards · artifact rail
  │  /mission-control — live exception queue across all clients
  ▼  POST /api/agent
Next.js (Vercel) — app + data plane ONLY
  │  auth · append message · enqueue · 202, no body
  │  (no agent code, no model calls, no 300s ceiling)
  ▼  status = 'queued'
Supabase Postgres
  │  tasks · messages · interrupts · deliverables
  │  + LangGraph checkpointer keyed by thread_id
  │  Realtime broadcast on  task:{id}
  ▼  Realtime wake
Worker — always-on container (Railway / Render / Fly)
  │  claim_next_task()  — FOR UPDATE SKIP LOCKED, 60s lease
  │  LangGraph Deep Agent  ⇄  Postgres checkpointer (resume from any super-step)
  │  heartbeat 20s · cancel: Realtime + 2s poll + heartbeat · AbortController
  │
  ├─ tools ──▶ THIS REPO'S HANDS
  │            Tavily research · generate_image · save_artifact
  │            Seedance/Wan/HappyHorse · HeyGen · ComfyUI
  │            Figma+Konva carousel · Remotion · TTS · social publishing
  │            brand docs — APPROVAL-GATED WRITES ONLY
  │
  └─ broadcast ──▶ Supabase Realtime ──▶ Browser (tokens · interrupts · status)
```

The shape is Agency OS's, unchanged. What differs is the tool layer: instead of two content tools, it reaches a media stack that took 1,401 commits to build.

---

## Data contract

### New tables (port from Agency OS, adapted)

| Table | Purpose | Notes |
|---|---|---|
| `tasks` | one chat/work session **+ the job-queue row** | `status: queued\|running\|waiting_for_input\|done\|failed`, `mode: task\|setup\|brand_edit`, `thread_id`, `claimed_by`, `lease_expires_at`, `cancel_requested`, `error`, `attempts`, `not_before`. **Scope on `client_workspace_id`, not `brand_id`.** |
| `messages` | derived render log for the chat | checkpointer is canonical for agent context. Infra errors go to `tasks.error`, **never** into the transcript. `content.stopped: true` marks a cancelled turn. |
| `interrupts` | persisted approval / question requests | `kind: approval\|question`, `status: pending\|resolved\|consumed`, `decision: approve\|reject\|edit`. Partial index: one open interrupt per task. |
| `deliverables` | **finished artifacts** — text / image / (later) video, carousel, audio | ⚠️ **NOT `artifacts`** — see R1. Content-hash unique on `(task_id, content_hash)` for replay safety. |

### Tables dropped at Phase 0

`agent_conversations` (6 rows) · `agent_messages` (41) · `agent_tasks` (7, none completed). **54 rows total, nothing completed — throw them away.** No migration path needed.

### Tables kept, load-bearing

`client_workspaces` (the tenant boundary) · `lenses` / `lens_versions` (+ the `Definitive` lock, the `/api/v1/.../master-lens.md` Bearer export, `client_workspace_audit_log`) · `client_interviews` · `editorial_guidelines` / `editorial_guideline_versions` · `compliance_*` · `credits` / `credit_transactions` · `ai_video_generations` / `ai_image_generations` / `ai_avatar_generations` / `ugc_reels` / `story_*` · `figma_templates` (**live — the carousel renderer resolves them**).

---

## File-by-file

**Port from `a47-agency-os` (near-verbatim):**
`worker/{index,loop,claim,heartbeat,wake,cancellation,runSession,agent,model,transport,errors,config,logger,multimodalMessages}.ts` · `worker/tools/{artifactStorage,saveArtifact,generateImage,webResearch,assetSources}.ts` · `worker/skills/*/SKILL.md` · `src/lib/tasks/cancel.ts` · `src/lib/chat/{messageContent,history}.ts` · `src/lib/repos/{tasks,messages,interrupts,artifacts}.ts` · `src/app/api/interrupts/[interruptId]/route.ts` · `src/app/api/tasks/[taskId]/cancel/route.ts` · migrations `0011,0013,0014,0015,0016,0017,0018` + `20260713150000_reliable_task_cancellation.sql`.

⚠️ **`worker/` name collision.** This repo's `worker/` is the **VPS media render service** (`server.ts`, Express, Remotion, ComfyUI). The agent worker must land elsewhere — propose **`agent-worker/`** — and get its own `npm run agent-worker` script and its own container.

**Rewrite in this repo:**
`src/app/api/agent/[workspaceId]/chat/route.ts` → enqueue-only, returns `202` (delete the SSE stream and the inline loop) · `src/lib/agent/agent-loop.ts` → **delete** · `src/lib/agent/agent-tools.ts` → re-home as LangChain `tool()` + zod schemas · `src/lib/agent/workspace-context.ts` → becomes the Deep Agent system prompt; fix B1 + B2 here · `src/components/workspace/ChatPanel*` → Realtime subscription instead of SSE; add `InterruptCard` / `ApprovalRequestCard` / artifact rail · `src/components/mission-control/MissionControlDashboard.tsx` → live exception queue.

**Delete (per phase):**
`src/lib/agent/confidence-scorer.ts` (hardcoded 92/45, rendered as a % badge — theatre) · `src/app/dashboard/brand-rag/*` + `src/app/api/rag/*` + `src/lib/rag/*` · `src/app/dashboard/brand-kit/*` · `src/app/dashboard/lens/*` + `src/app/dashboard/create/*` (**together — coupled**) · `src/app/dashboard/templates` management surfaces · `src/app/dashboard/podcasts`.

---

## Phases (each shippable, with verify)

### Phase 0 — Groundwork + two bug fixes

1. **Fix B1** — chat is owner-only, list is cross-staff. Route `chat/route.ts`, `workspace-context.ts`, and the tool executors through `createStaffWorkspaceSession` (already exists, `src/lib/workspace/staff-workspace-client.ts`). *Note: `agent-tools.ts` deliberately keeps an owner-bound client per a prior Security-Sentinel finding — that decision needs revisiting, not blind patching.*
2. **Fix B2** — add `.eq('is_definitive', true)` (or `is_current`) + an explicit `ORDER BY` to the lens join in `buildAgentSystemPrompt`. Make `Definitive` actually bind.
3. Provision **`SUPABASE_DB_URL`** — **session mode, port 5432**. Not 6543 (see R2).
4. Resolve the **`artifacts` name collision**: new table is `deliverables` (R1).
5. Stand up the **agent worker container** (Railway / Render / Fly). One small always-on instance.
6. Drop `agent_conversations` / `agent_messages` / `agent_tasks`.
7. **Cheap, unrelated, stops the bleeding:** add the `lens_id` validation guard on automation creation (72 of 405 automation failures are one automation with no lens, retried forever), and clear the 7 runs stuck in `generating` (2 since 24 Feb).

> **Verify.** A second staff member opens a colleague's client workspace and successfully sends a chat message. Today: 404. Myco Sports' agent is provably briefed with the Definitive lens, not a draft.

### Phase 1 — The durable runtime

Port the worker. `/api/agent` becomes enqueue-only. Realtime replaces SSE. Add the typed interrupt contract, the approval card, and the stop button. **Keep the existing 14 tools unchanged** — this phase proves the engine, not new capability.

Dies here for free: the 15-iteration cap; the 300s ceiling; the agent's ability to approve its own content (`todos/303`); and the "AI returned invalid JSON" class of failure (zod tool schemas replace parsing JSON out of prose — 8 of the diagnosed automation failures).

> **Verify.** Kill the worker mid-turn. The task resumes from its checkpoint on another worker and finishes. Press stop; the run aborts in under a second and the partial response is preserved with a `stopped` marker. Neither is possible today at any price.

### Phase 2 — Agentic brand onboarding

Add Tavily (`web_search`, `web_fetch`) and a **brand-research skill** covering brand, audience, **competitors**, **market**. Un-hide the Editorial Guideline step in `PipelineStepper.tsx` and extend its 19-section schema with the three sections it lacks. Add `read_client_doc` / `update_client_doc` tools — **every write approval-gated** — writing into `editorial_guideline_versions`.

Keep writing samples and the client interview exactly as they are: they are the human-owned inputs, and the Master Lens prompt's *"samples win on conflict"* rule is load-bearing. What changes is that the agent **researches before it asks**. `Definitive`, the audit log, and the Bearer export API are untouched — a human still ticks the box.

> **Verify.** Onboard a client by talking to the agent: it researches the brand, drafts the guideline, asks only what it could not find, and you approve section by section.

### Phase 3 — Artifacts in the chat

Start with `save_artifact` + `generate_image`: ask, receive an on-brand image **in the conversation**. Then wrap the hands as tools in usage order: **AI Images → AI Videos → carousel → audio → Reels → Story Studio** (last — it has its own data model, no `run_id`; a real integration, not a wrapper).

Every Studio surface **keeps its manual UI and keeps metering credits** — that is the paid self-serve product. We are adding a second way in, not replacing the first.

**Settle credit attribution before the first tool ships (R3).** Build the brand-asset library here (logos, fonts, references) — it absorbs Brand Kit, and `generate_image` needs it to be on-brand at all. 30-minute turns are safe now; they were not before Phase 1.

> **Verify.** The wizard and the legacy lens can be deleted, together. Chat has parity. The Studio is untouched.

### Phase 4 — Mission Control becomes the exception queue

Go live over Realtime. Primary content = every pending approval, every question, every running task, every compliance gate — **across all clients, in one stream**. This is the mechanism behind the 5:1 → 20:1 operator-ratio goal; "manage by exception" only means something if there is a place the exceptions appear. Repair or replace `workspace_content_stats` (empty by construction today).

> **Verify.** An operator opens one screen and knows which of fifteen clients needs them, without opening any of them.

### Phase 5 — Close the loop

Approval → publish, through the existing chokepoint `assertPublishAllowed()` (`src/lib/compliance/publish-guard.ts`), which already enforces separation of duties and a hash-chained audit trail. **The Phase-4 interrupt queue *is* the operator UI the compliance gate was always missing.**

> **Done.** One real client: researched, onboarded, briefed by chat, produced across formats, approved through cards, published. The first content that has ever flowed through a client workspace.

### Deprecations — alongside, never ahead

Nothing is deleted until its replacement carries weight. **Exception: Brand RAG goes immediately** — it does nothing today (0 chunks), and deleting it removes the cross-client leak (`fetchBrandContext` is keyed on `user_id`, not `client_workspace_id`) for free.

- **After Phase 2:** Brand Kit (6 rows, 0 workspace-linked) — once the Editorial Guideline holds Visual Identity.
- **After Phase 3:** Create wizard **+ Legacy Lens together** (coupled — the wizard requires a lens); template *management* surfaces; Podcasts (3 episodes, dead since 9 Mar); the fake confidence scorer; the never-used `content_outputs.review_status` columns.
- **Keep, do not touch:** `figma_templates` (51 rows, live — the carousel renderer resolves them). Kill the surface, keep the backend.
- **Investigate, don't assume:** the Feed / "Pulse" crons — scheduled, running, and have produced **0 rows, ever**.
- **Never:** the Studio. It is the paid self-serve product and the only thing here anyone has bought.

---

## Risks / open

| # | Risk | Handling |
|---|---|---|
| R1 | **`artifacts` name collision.** Here it means wizard intermediates (`run_id`, `angles\|storyboard\|styles`, 3,221 rows). In Agency OS it means finished deliverables. Same name, unrelated meanings; they must coexist until the wizard dies. | New table is **`deliverables`**. |
| R2 | **No `SUPABASE_DB_URL` exists in this repo.** LangGraph's `PostgresSaver` needs a direct connection and **silently breaks under transaction-mode pooling**. | **Session mode, port 5432.** Not 6543. Already cost the Agency OS team a cycle. |
| R3 | **Whose credits does the agent spend?** The Studio meters per `publisher_id`. An agent generating a video *for a client workspace* has no publisher to bill; the naive path silently charges the logged-in operator. A retainer client shouldn't be metered per-operator at all. | **Decide before Phase 3.** Options: per-workspace credit pool · agency/staff bypass · cost ledger keyed on `client_workspace_id`. Retrofitting billing is miserable. |
| R4 | **Tool replays double-bill.** A resumed LangGraph run re-executes the in-flight node. Harmless for text; a replayed `generate_video` spends money and uploads twice. | Port Agency OS's idempotency rule *with* the runtime: every side-effecting tool keyed on `(task_id, tool_call_id)`, content-hash unique index, cancellation aborts **before** the write. Their 2026-07-13 cancellation work is the reference implementation. |
| R5 | **`supabase/migrations/` is not the source of truth.** `runs`, `client_workspaces`, `agent_tasks`, `agent_conversations`, `agent_messages` have **no `CREATE TABLE` migration anywhere** — applied straight to Supabase. | Read the live schema, not the repo. (Agency OS just adopted the same posture in its rewritten `AGENTS.md`: *"a dependency name or an older document is not enough to establish the current architecture."*) |
| R6 | **`agent_config.enabledTools` / `preferredFormats` are cosmetic** — persisted, rendered as toggles, **never read**. Turning a tool "off" does not turn it off. | Wire them into the Deep Agent or delete the controls. Don't ship a lie. |
| R7 | **Story Studio has no `run_id`** and its own data model (projects → episodes → scenes → shots). Alive (157 shots/30d) and paid. | Genuine integration work, not a wrapper. Budget it explicitly. Schedule last in Phase 3. |
| R8 | **Compliance gate is dormant but real** (0 rows; no regulated client yet) — separation of duties, hash-chained audit, publish chokepoint, all enforced in-DB. | Design around it. Its RPCs are `SECURITY DEFINER` and needed careful `REVOKE … FROM authenticated` (see `CLAUDE.md`, `sec-new-01`). **Agency OS's `cancel_task` is `SECURITY INVOKER` — preserve that choice when porting, don't "fix" it.** |
| R9 | **Social publishing is unproven** — 0 posts in 30d, 33 lifetime, last 19 Apr. It is Phase 5's final step. | Unproven, not unwanted. Retest early; don't discover it's broken at the finish line. |
| — | **Open:** does anything besides the carousel renderer read `figma_templates`? Why has the Feed pipeline never produced a row? Why did credit purchases stop on 24 May (last purchase; usage continues on existing balances)? |

---

## Reuses (verbatim)

- **`createStaffWorkspaceSession(workspaceId, staffUserId)`** — `src/lib/workspace/staff-workspace-client.ts`. Already exists for exactly the cross-staff problem B1 describes.
- **`prepareRun()` / `routeByFormat()`** — `src/lib/automation/orchestrator.ts`. The single source of truth shared by the cron and the agent; keep that seam when tools are re-homed.
- **`assertPublishAllowed()`** — `src/lib/compliance/publish-guard.ts`. The one publish chokepoint. Every publish path already routes through it; the agent's must too.
- **`promote_master_to_definitive()`** — the `Definitive` lock. `SECURITY DEFINER`, service-role only. Unchanged; a human still ticks the box.
- **`withAdvisoryLock()`** — `src/lib/api/advisory-lock.ts`. Row-lease, **not** `pg_advisory_lock` (session-scoped, leaks under PgBouncer). Do not reintroduce session-scoped locks.
- **Editorial Guideline schema + seeder** — `src/lib/clients/editorial-guideline-schema.ts`, `editorial-guideline-seeder.ts`. 19 sections, per-field `StatusMarker` (`INFERRED`, `NEEDS_INTERVIEW`, `confirmed by AM`…), versioned, approvable. Built and working — only the stepper UI array was trimmed (`docs/plans/2026-05-13-001-feat-clients-house-lens-workflow-streamline-plan.md`).
- **Agency OS cancellation** (`315dab5`, 2026-07-13) — atomic 3-state `cancel_task` RPC; Realtime + 2s poll + heartbeat delivery; AbortSignal threaded through every tool; honest `stopped: true` partial persistence. Port as-is.
