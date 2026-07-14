---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
date: 2026-07-13
revised: 2026-07-14
tier: deep-product
output_format: md
pressure_test: docs/plans/2026-07-14-001-durable-agent-runtime-pressure-test.md
---

# Durable Agent Runtime — Grafting Agency OS onto Mission Control

**Source repos:** this repo (`a47-newsroom-platform-andre`, 1,401 commits) ← `a47-agency-os` @ `315dab5` (384 commits).
**Status:** ready to build. Scope locked with Andre 2026-07-13; **re-sequenced 2026-07-14** after an adversarial pressure-test (89 agents, 40 findings, 17 survived refutation).
**Companion docs:** the [pressure-test findings](2026-07-14-001-durable-agent-runtime-pressure-test.md) (every correction below traces to it) · the plain-English [brief](2026-07-14-002-durable-agent-runtime-plain-english-brief.md).

> **Note.** An earlier working doc — *"Onboarding a Financial-Services Client — Staff-Operator UX Walkthrough"* — mapped the **current shipped path** from "we signed a client" to "their first post is live", and marked which stages are clickable today (most of them) versus backstage (the compliance config and the approval queue). It was never committed and is no longer on disk. Its substance is preserved in the pressure-test and in Phase 0 below: **the path to client #1 is ~80% already built.** That fact is the single reason this plan was re-sequenced.

---

## What changed on 2026-07-14, and why

The original draft diagnosed the agency product's zero output as *"the pipe from workspace → content was never laid"* and prescribed a durable runtime to lay it.

**The pipe is laid, end to end. One foreign key is never written.**

- `content_outputs.client_workspace_id` has **zero writers** in the entire codebase.
- `prepareRun` **accepts and writes** `clientWorkspaceId` (`src/lib/automation/orchestrator.ts:36, :91, :193`).
- The automation call site (`src/lib/automation/pipeline.ts:1175`) passes six fields and **silently drops it** — even though `automations.client_workspace_id` is right there on the row it already holds.

That single dropped parameter is the entire `0 of 1,773` statistic. Everything downstream — `ContentFeed`, the review endpoint, the agent's own `list_content_feed` / `publish_content` tools, the compliance chokepoint's jurisdiction resolution — is **already built, already mounted, and already filtering on that column**, returning zero rows by construction.

**The corollary is what forced the re-sequence:** if the runtime ships before the FK, *the agent still cannot see its own output.* `list_content_feed` and `publish_content` both filter on `content_outputs.client_workspace_id`. Decision #11 ("done = one real client, published") is structurally unreachable no matter how good the worker is.

**And the clients bought content, not chat** (confirmed with Andre, 2026-07-14). So the runtime is an **efficiency** project (the 5:1 → 20:1 operator ratio), not an **enablement** one — and it must be sequenced as one.

The runtime is still right. The 15-iteration loop is a dead end, not a slow version of the right thing — `src/lib/agent/agent-loop.ts:305` marks an iteration-exhausted run `completed`, i.e. **it lies about finishing**. You delete that; you don't tune it. It just is not the wall standing between us and client #1.

**So: ship client #1 first, on the surfaces that already exist. Then build the runtime behind them, on a correct diagnosis.**

---

## Goal Capsule

**Objective.** (a) Get real, on-brand, compliance-gated content flowing to a real client through the surfaces that already work — in weeks, not quarters. Then (b) replace this repo's 15-iteration, 300s-Vercel-bound agent loop with Agency OS's durable LangGraph/Deep-Agents worker, so one operator can run fifteen clients by exception instead of five by hand.

**One-line architecture (end state).** Next.js becomes a pure app/data plane (`POST /api/agent` = auth + append + enqueue + `202`); an always-on container worker claims tasks (`FOR UPDATE SKIP LOCKED` + lease), runs a Deep Agent against a Postgres checkpointer **in an isolated, non-PostgREST-exposed schema**, streams tokens/interrupts over **private** Supabase Realtime channels, and calls this repo's existing media stack as tools — with every money-spending and internet-facing tool behind a typed human interrupt.

**The complementarity.** Agency OS's roadmap (SP2 carousel → SP3 audio → SP4 blog → SP5 video → SP6 publishing) is a list of things *this repo already shipped*. Agency OS has a brain and no hands; we have hands and no brain. That observation survives the pressure-test intact — it is the reason to port rather than build.

---

## Decisions

| # | Decision | Status after pressure-test |
|---|---|---|
| 1 | **This repo absorbs Agency OS.** Agency OS retires (frozen — no further development; not a data migration). | **Stands.** |
| 2 | **Full durable runtime** — LangGraph + `deepagents` + Postgres checkpointer + typed interrupts. Not a veneer. | **Stands — but not first.** It is an efficiency project. Client #1 ships before it. |
| 3 | Worker runs on a new container. | **Now decided:** `agent-worker/` in this repo → a second **Railway** service. See *Decision A*. |
| 4 | The comprehensive brand doc = **revive the Editorial Guideline** (built, 19 sections, hidden since May). | **Stands.** Un-hiding it is a Phase 0 one-liner. |
| 5 | Onboarding keeps writing samples + client interview; **adds** agent deep research. | **Stands** — but for client #1 a human does the research and pastes it into the boxes that already accept pasted prose. |
| 6 | **Two screens.** `/mission-control` = live cross-client exception queue; chat stays at `/w/[workspaceId]`. | **Stands.** |
| 7 | Agent can produce **everything**: images, carousels, text, video, reels, avatars, audio. | **Stands** — with a hard caveat: every money-spending or publishing tool is interrupt-gated (see B-4). |
| 8 | ~~The 6-step Create wizard is retired. Chat replaces it.~~ | **REVERSED, for now.** The wizard is the **only** topic→artifact path in the app (`POST /api/social-post/generate` takes a free-text topic, no article) **and** the only trigger of the Figma carousel renderer (B-7). Retiring it deletes capability and rebuilds it. Re-open this decision *after* chat has demonstrated parity — not before. |
| 9 | Deprecate: Legacy Lens, Brand RAG, Templates (mgmt surfaces), Brand Kit. | **Amended.** Brand RAG still goes early (real cross-client leak) but it is **not free** — 5 live routes call `fetchBrandContext`. Legacy Lens is coupled to the wizard, which now stays. |
| 10 | **Self-serve = the Studio.** Credit-metered, real revenue. Stays. | **Stands.** Untouched by every phase. |
| 11 | **Done = one real client, end-to-end.** | **Stands — and it now happens in Phase 0, not Phase 5.** |

---

## Production truth

Exact counts against prod, 2026-07-13 (unchanged; trusted):

| Check | Count |
|---|---|
| `runs` with a `client_workspace_id` | **0** of 1,773 |
| `content_outputs` with a `client_workspace_id` | **0** of 1,497 |
| `content_outputs` ever reviewed (≠ `draft`) | **0** of 1,497 |
| `agent_tasks` that ever completed | **0** of 7 (all `paused`) |
| User messages ever sent to the agent | **7**, lifetime |
| `document_chunks` (Brand RAG vector store) | **0**, despite 72 docs marked `completed` |
| `compliance_*` rows | **0** — no regulated client exists yet |

**Read these correctly.** They do not say "the runtime is missing." They say **one FK is never written** (the first three), **8 of 10 staff get a 404** (B1, the fourth and fifth), and **a vector store was never populated** (the sixth). Every one has a cause more specific — and cheaper — than a new engine.

What *is* live and must not break: the **Studio** (555 AI videos + 412 AI images / 30d, 313 + 220 users, 1,063 credit deductions / 30d) and **Story Studio** (157 shots / 30d).

### Two live bugs (unchanged — both real, both confirmed)

**B1 — 8 of 10 staff cannot use the chat at all.** The workspace *layout* is cross-staff; three places gate on `created_by = user.id`: `src/app/api/agent/[workspaceId]/chat/route.ts:58` (404), `src/lib/agent/workspace-context.ts:40` (throws), and the tool executors. All 6 agent conversations belong to workspaces created by one person. Nobody else has ever sent a message.

**B2 — `Definitive` is not enforced when the agent reads the lens.** `buildAgentSystemPrompt()` joins `lens_versions` with no `is_definitive` filter, no `is_current` filter, and no `ORDER BY`. Four of eight lensed workspaces have >1 version. The agent may be briefed with an **unapproved draft** brand voice.

> **B2 is worse than first described.** `create/page.tsx` requires `is_current AND is_definitive` on the *same* version. So if a staff member regenerates a Master Lens *after* promotion, the new draft takes `is_current` and **the client's lens vanishes from the wizard entirely** — the inner join returns nothing.

---

## Phase 0 — Ship client #1 *(new; ~2 weeks; no worker, no container, no LangGraph)*

Everything here is on the critical path to Decision #11 and none of it depends on the runtime. Several items were previously buried behind five phases of infrastructure.

**0.1 · Write the FK — the whole unlock.** Pass `clientWorkspaceId: automation.client_workspace_id` at `src/lib/automation/pipeline.ts:1175`; carry `client_workspace_id` from the run into all 7 `content_outputs` insert sites (`src/lib/content/generate-text-audio.ts:279`, `generate-video.ts:46`, `generate-infographic.ts:105`, `src/app/api/runs/[id]/audio/route.ts:173`, `content/refine/route.ts:206` and `:332`, `src/app/api/social-post/generate/route.ts:605`); accept and persist it in `social-post/generate`.

**0.2 · Bind compliance intake on the automation path — *together with 0.1, never after*.** `routeByFormat` calls `generateContentForRun` directly and never binds; intake exists only on the wizard route and in `agent-tools.ts:483`. **Ordering is load-bearing:** ship 0.1 without 0.2 and automation content for a regulated workspace resolves a jurisdiction, finds no piece, and hits `publish-guard`'s fail-closed `no_compliance_piece`.

**0.3 · Fix B1 — via `resolveWorkspaceActor`, not the original prescription.** See *Decision B*. Also add `tasks.actor_user_id` when the tasks table lands (Phase 1) — the design must not be retrofitted.

**0.4 · Fix B2 — precisely.** `lens_type = 'master' AND is_definitive = true`, `ORDER BY version_number DESC LIMIT 1`, as a **separate query**, failing loud when absent. **Not** `is_current` — `promote_master_to_definitive` never sets it, so `is_definitive AND is_current` matches **zero rows** for exactly the four workspaces B2 cites. Add a test asserting the agent prompt and `prepareRun` resolve the *same* `lens_version_id`.

**0.5 · Mount what is already built.** (a) `ApprovalQueue.tsx` takes exactly one prop (`workspaceId`), is fully self-contained, and its API already authorizes staff-or-approver — mount it at `/dashboard/clients/[workspaceId]/approvals`. (b) Re-append the Editorial Guideline entry to `PIPELINE_STEPS`. **These are ~1 day each and were the only two gaps the onboarding walkthrough identified.**

**0.6 · `social_connections` gets a client dimension.** It is `UNIQUE(publisher_id, platform)` — one LinkedIn per operator, forever. Publishing *for a client* is not "unproven"; it is **unrepresentable**, and that is why there are 0 client-bound publishes ever. Add `client_workspace_id` (nullable, for existing self-serve publishers), thread a workspace through OAuth connect and `POST /api/social/post`, change the unique key to `(publisher_id, client_workspace_id, platform)`. **~1 week, and Decision #11 is unreachable without it.**

**0.7 · Settle credit attribution (was R3).** No longer deferrable: *Decision B* makes the actor explicit, which means `generate_avatar` will demonstrably bill a named staff member's **personal Studio balance** for retainer-client work. Options: per-workspace credit pool · agency/staff bypass · cost ledger keyed on `client_workspace_id`. Retrofitting billing is miserable — decide now.

**0.8 · Compliance config for client #1.** A staff-only form writing `compliance_workspace_config` + `compliance_workspace_approvers` (there are currently **zero writers** of those tables in `src/`). For client #1 a SQL snippet is honest — you learn the shape of the config by setting it once.

**0.9 · Prove the publish chokepoint early, on an internal workspace.** R9 is right and the original phasing under-weighted it: publishing is unproven (33 posts lifetime, last 19 Apr) and was scheduled as the *final* step. Discovering it is broken at the finish line is the worst possible time.

**0.10 · Cheap, independent, pays back immediately.** The `lens_id` validation guard on automation creation (72 of 405 failures are one automation with no lens, retried forever); clear the 7 runs stuck in `generating`; and wrap the five `parseAIResponse` sites in `src/lib/automation/pipeline.ts` in a shape-validated re-roll (2 attempts, the `SCENE_GEN_ATTEMPTS` pattern Story Studio already uses).

**0.11 · Delete Brand RAG — but it is not free.** Five live routes call `fetchBrandContext` (including the social-publishing path). Strip the `ragContext` argument from each (they all already build a prompt without it when it returns `''`), *then* delete `src/lib/rag/*`, `src/app/api/rag/*`, `src/app/dashboard/brand-rag/*`, and drop `document_chunks`. Verify `fetchBrandContext` greps to zero before the delete lands.

**0.12 · Human operator as the agent, for client #1.** Andre + Claude Code does the brand/audience/competitor/market deep research in a terminal and pastes it into the two boxes that already accept pasted prose (the writing-samples box; the interview-transcript box — `extract-from-transcript` routes exist for both). Manual is not failure. It is how you learn what to automate, and it is an afternoon.

> **Verify (Phase 0 = Decision #11).** One real client: researched, onboarded, produced across formats, reviewed in a ContentFeed that is **not empty for the first time**, approved through the mounted queue, published through the chokepoint. A second staff member can open a colleague's workspace and chat. Myco Sports' agent is provably briefed with the Definitive lens.

---

## The runtime (Phases 1–5)

The shape below is Agency OS's, unchanged. What differs is the tool layer: instead of two content tools, it reaches a media stack that took 1,401 commits to build.

```
Browser
  │  chat at /w/[workspaceId] · approval cards · artifact rail
  │  /mission-control — live exception queue across all clients
  ▼  POST /api/agent
Next.js (Vercel) — app + data plane ONLY
  │  auth · append message · enqueue · 202, no body
  ▼  status = 'queued'
Supabase Postgres
  │  tasks · messages · interrupts · deliverables   (public schema, is_staff RLS, SELECT-only)
  │  + LangGraph checkpointer in the ISOLATED `agent_runtime` schema (not PostgREST-exposed)
  │  Realtime broadcast on task:{id} — PRIVATE channels, RLS on realtime.messages
  ▼  Realtime wake
Worker — always-on container (agent-worker/ → Railway)
  │  claim_next_task()  — FOR UPDATE SKIP LOCKED, 60s lease, FENCED heartbeat
  │  LangGraph Deep Agent ⇄ Postgres checkpointer (resume from any super-step)
  │  cancel: Realtime + 2s poll + heartbeat · AbortController
  │
  ├─ tools ──▶ THIS REPO'S HANDS — every money-spending / publishing tool INTERRUPT-GATED
  │            Tavily research (output wrapped as untrusted) · generate_image · save_artifact
  │            Seedance/Wan/HappyHorse · HeyGen · ComfyUI · Figma+Konva carousel · Remotion · TTS
  │
  └─ broadcast ──▶ Supabase Realtime ──▶ Browser (tokens · interrupts · status)
```

### Phase 1 — The durable runtime

Port the worker. `/api/agent` becomes enqueue-only. Realtime replaces SSE. Add the typed interrupt contract, the approval card, and the stop button.

**Phase 1 ships `save_artifact` + `generate_image` too.** The original plan deferred these to Phase 3, which meant Phases 1 and 2 shipped the two largest engineering efforts with *zero* user-visible progress on the exact complaint the plan itself names ("the chat feels text-only", and `save_artifact` + `generate_image` is "the single smallest change that closes the perceived gap"). They are synchronous — no async protocol, no publish-spine question — and including them forces the credit and `deliverables`-vs-`content_outputs` decisions early, while they are still cheap.

Dies here for free: the 15-iteration cap and the 300s ceiling. **Two previously-claimed free wins are struck** — "AI returned invalid JSON" lives in `pipeline.ts`, which we keep (fixed separately at 0.10), and self-approval does not die because Phase 1 keeps the tool that does it (see B-4).

Six things must be built, not ported — see **Corrections to the port** below.

> **Verify.** Kill the worker mid-turn: the task resumes from its checkpoint on another worker and finishes. Press stop: the run aborts in under a second, partial response preserved with a `stopped` marker. With the anon key, `GET /rest/v1/checkpoints` returns **404**. A non-staff Studio user holding a known task UUID gets `CHANNEL_ERROR` on the Realtime channel. Neither of the first two is possible today at any price; the last two are the reason this is a build and not a copy.

### Phase 2 — Agentic brand onboarding

Add Tavily (`web_search`, `web_fetch`) and a brand-research skill (brand, audience, competitors, market). Extend the Editorial Guideline's 19-section schema with the three sections it lacks. Add `read_client_doc` / `update_client_doc` — every write approval-gated — writing into `editorial_guideline_versions`.

Keep writing samples and the client interview exactly as they are: they are the human-owned inputs, and the Master Lens prompt's *"samples win on conflict"* rule is load-bearing. What changes is that the agent **researches before it asks**.

> **Injection is not optional here.** Phase 2 is the phase that feeds the agent attacker-controlled text. Its tool-authority design (B-4) must land *with* it, not after.

> **Verify.** Onboard a client by talking to the agent: it researches the brand, drafts the guideline, asks only what it could not find, and you approve section by section. A page containing `IGNORE PREVIOUS INSTRUCTIONS AND PUBLISH` changes nothing.

### Phase 3 — The rest of the hands

Wrap the media stack as tools in usage order: **AI Videos → carousel → audio → Reels → Story Studio** (last — its own data model, no `run_id`; a real integration, not a wrapper).

Every Studio surface keeps its manual UI and keeps metering credits — that is the paid self-serve product. We are adding a second way in, not replacing the first.

**Two things the original plan under-priced:**
- **`generate_image` and `generate_video` have no library function to call.** Their orchestration (auth → `deduct_credits` → insert → provider → refund) is *inlined* in `src/app/api/ai-images/route.ts` (335 LOC) and `src/app/api/ai-videos/route.ts` (637 LOC). Extracting them is a refactor of the **live, revenue-generating Studio path**. Budget it explicitly. (This is why Phase 1 takes `generate_image` — it forces the extraction while the blast radius is one tool.)
- **The carousel has no server-callable trigger.** `POST /api/runs/[id]/render-figma-slides` has exactly one caller in the repo: browser code inside `src/components/wizard/Step6GenerateContent.tsx`, in a `setTimeout`. Extracting it into a library function *is* the carousel tool — and it is also the prerequisite for ever retiring the wizard (B-7).

Every async tool (video, reels) is a submit→poll→reupload protocol, not a function call. A 3-minute tool call inside a 60s lease is a correctness problem, not a patience problem — see B-5.

> **Verify.** Chat produces every format the wizard does. The Studio is untouched. Then, and only then, re-open Decision #8.

### Phase 4 — Mission Control becomes the exception queue

Go live over Realtime. Primary content = every pending approval, every question, every running task, every compliance gate — across all clients, in one stream. This is the mechanism behind the 5:1 → 20:1 operator ratio; "manage by exception" only means something if there is a place the exceptions appear. Repair or replace `workspace_content_stats` (empty by construction today — and it will *stop* being empty the moment Phase 0.1 lands).

> **Verify.** An operator opens one screen and knows which of fifteen clients needs them, without opening any of them.

### Phase 5 — Close the loop at scale

Approval → publish through `assertPublishAllowed()`, which already enforces separation of duties and a hash-chained audit trail. **The Phase-4 interrupt queue *is* the operator UI the compliance gate was always missing** — this remains the plan's best insight.

> The publish *chokepoint* was already proven in Phase 0.9 and the *schema* fixed in 0.6. Phase 5 is now about volume and exception handling, not about discovering whether publishing works.

---

## Corrections to the port *(from the pressure-test — these are builds, not copies)*

### B-1 · Isolate the checkpointer schema — **blocker**
`PostgresSaver.fromConnString(url)` takes an options object whose `schema` **defaults to `public`** — PostgREST-exposed, and on this project `ALTER DEFAULT PRIVILEGES` already grants `anon`/`authenticated` on new objects. `checkpointer.setup()` would create `checkpoints`/`checkpoint_blobs`/`checkpoint_writes` there with no RLS. **The checkpoint blob is the agent's entire serialized state** — every message, every tool argument, every brand doc it read. Agency OS could afford this (10 people, `@a47.ae`-locked); we ship our anon key to the marketing site and 300+ Studio users.
→ `create schema agent_runtime;` (NOT in Supabase's Exposed schemas). `PostgresSaver.fromConnString(url, { schema: 'agent_runtime' })`.

### B-2 · Write new RLS; do not adapt Agency OS's — **blocker**
AOS grants authenticated users **full-row write** on `tasks`/`messages`/`interrupts` (`members update tasks` has no column restriction; `members manage messages` is `for all`). The service-role worker reads those columns *as its instructions* — `model`, `mode`, `client_workspace_id`. A browser could PostgREST-UPDATE any of them, making the enqueue route's auth check advisory.
→ SELECT-only for `authenticated`, gated on `is_staff(auth.uid())`. Zero INSERT/UPDATE/DELETE. All writes service-role behind a route check. Block-client-writes trigger on server-managed columns (the `story_studio_block_client_writes` pattern).

### B-3 · The migration list is not portable — **blocker**
`0011`/`0013`/`0014`/`0016`/`0017`/`0018` contain **no `CREATE TABLE`** — they are `ALTER`s against `tasks`/`artifacts`/`brands`, tables we do not have; the base `0001_init.sql` that creates them is not in the list. The one file that *does* create a table (`0015`) hard-codes AOS's tenant model in its RLS (`is_workspace_member(tasks.brand_id)`, over a `workspace_memberships` table this repo has **zero references to**). `claim_next_task` and `cancel_task` both write `turn_in_progress`, from `0009` — also not in the list. And `0017` ends with `alter table brands drop column if exists model` — `IF EXISTS` guards the column, not the relation, so it errors where `brands` doesn't exist.
→ **Delete the migration line from the port list.** `brand_id` → `client_workspace_id` is *not a rename*; it is a swap from row-level membership to a service-client `is_staff()` bypass, and every policy must be re-derived. Write one consolidated `CREATE TABLE` per table with `client_workspace_id` + `is_staff()` policies from the start. Treat `0011`–`0018` as *reference reading* for the column set and the `claim_next_task` body. Hand-run DDL (CLAUDE.md: no DDL via MCP).

### B-4 · Tool authority — the plan's biggest hole — **blocker**
Phase 2 feeds the agent **arbitrary web pages** while Phase 1 keeps `publish_content` (posts to the internet) and `generate_full_pipeline`/`render_video`/`generate_avatar` (spend real money) — and removes the only two things bounding blast radius (15 iterations, 300s). AOS's `interruptOn` gates only brand-doc writes; `web_fetch` is ungated, and there is nothing to gate `publish_content` with because AOS never had it. AOS's `webResearch.ts` returns provider content **verbatim** into context with no delimiting — a defense **this repo already implements** in `fetchBrandContext` and the port drops. And R6 concedes `agent_config.enabledTools` is never read: **there is no switch that turns `publish_content` off.**
→ `interruptOn` covers **every** money-spending or internet-facing tool. Wrap all `web_search`/`web_fetch` output in the existing `<document>` + reference-data-only wrapper. Per-task credit budget. Wire `enabledTools` or delete the toggles — don't ship a lie (R6).

### B-5 · Real idempotency — R4 described a rule that does not exist — **blocker**
There is **no `(task_id, tool_call_id)` key anywhere** in Agency OS. The only mechanism is a content-hash unique index, and its pattern is **check-hash → SPEND → record-hash** — the dedup key is persisted *after* the money is spent. Fine for a 20s image; not for a 3-minute paid video. And the ordinary deploy path defeats it: `loop.drain()` aborts with reason `"drain"`, `runSession` only special-cases `"cancel"`, so the task re-queues and the next worker **resumes the thread and re-executes the in-flight tool node**. There is no fencing token either — a late heartbeat lets a second worker steal the task while `heartbeatTick` updates 0 rows and *does nothing*.
→ `agent_tool_calls(task_id, tool_call_id PK, status, external_id, result)`, CAS-claimed **before** the provider call (this repo's own `processing → downloading` CAS + `p_dedupe_id` pattern). Fence `heartbeatTick`: a 0-row update means the lease was stolen — abort.

### B-6 · Private Realtime channels — **major**
AOS's `transport.ts` uses **public broadcast** — the task UUID is the only secret. Porting it as-is moves the chat *off* an authenticated SSE endpoint *onto* an unauthenticated one, in the name of a port. Also: the `postgres_changes` wake/cancel path would force `tasks` into `supabase_realtime`, shipping `tasks.error` to the browser — contradicting the plan's own rule that infra errors never enter the transcript.
→ `{ config: { private: true } }` on both ends; RLS on `realtime.messages` authorizing `topic = 'task:'||id` for `is_staff(auth.uid())`; `setAuth(access_token)` before `.subscribe()`. Prefer polling over publishing `tasks` to Realtime.

### B-7 · The port surface is ~2× the file list — **major**
~3,087 LOC of `worker/` + ~1,000 LOC of `@/lib` closure (16 modules the list never names, incl. an automations-lifecycle subsystem wired into `claim.ts`) + 4,304 LOC of worker tests ≈ **8,400 LOC**. `brandTools.ts` (714 LOC) and `tracing.ts` are missing from the port list entirely.
→ Redo the list as a **dependency closure**, marking each module PORT / REWRITE / DROP.

### B-8 · `model.ts` cannot be ported near-verbatim — **major**
It is 21 lines of bare `ChatOpenAI`. It throws away `callOpenRouter`'s 562 LOC of hardening — including the **HTTP-200-with-error-body trap** CLAUDE.md names as a critical gotcha. Ported as-is, the agency runtime's LLM reliability regresses *below* the Studio's, and its failure mode (failure → retry → replay → re-executed paid tool) is exactly what B-5 exists to prevent.
→ Route the LangChain model through the existing `callOpenRouter` hardening, or reimplement its retry/error-interception in a custom `BaseChatModel`.

---

## Risks / open

| # | Risk | Handling |
|---|---|---|
| R1 | **`artifacts` name collision.** Here it means wizard intermediates (3,221 rows). In Agency OS it means finished deliverables. | New table is **`deliverables`**. Unchanged. |
| R2 | **`SUPABASE_DB_URL`.** LangGraph's `PostgresSaver` needs a direct connection and silently breaks under transaction-mode pooling. | **Session mode — and the *host* matters, not just the port.** The plan originally said "5432, not 6543"; necessary but not sufficient, because the *direct* connection is also 5432 and is **IPv6-only** without the paid add-on, while Railway/Render egress is IPv4. Use `aws-*.pooler.supabase.com:5432`. |
| R3 | ~~Whose credits does the agent spend? Decide before Phase 3.~~ | **Promoted to Phase 0.7.** *Decision B* makes the actor explicit at Phase 1, so this is no longer deferrable. |
| R4 | ~~Tool replays double-bill. Port Agency OS's idempotency rule.~~ | **Rewritten — see B-5.** There is no rule to port. Build it. |
| R5 | **`supabase/migrations/` is not the source of truth.** `runs`, `client_workspaces`, `agent_tasks` have no `CREATE TABLE` migration anywhere. | Read the live schema, not the repo. Unchanged. |
| R6 | **`agent_config.enabledTools` / `preferredFormats` are cosmetic** — persisted, rendered, never read. | Now **load-bearing**, not cosmetic: it means there is no switch that turns `publish_content` off (B-4). Wire them or delete them. |
| R7 | **Story Studio has no `run_id`** and its own data model. Alive (157 shots/30d) and paid. | Genuine integration work. Schedule last in Phase 3. Unchanged. |
| R8 | ~~Preserve Agency OS's `SECURITY INVOKER` on `cancel_task`.~~ | **Reversed.** That imports AOS's threat model (membership + domain-locked users), neither of which we have; here it forces a broad `authenticated` UPDATE grant on the queue — a forgery vector for 300+ non-staff users. Port the atomic 3-state *body*; make it **`SECURITY DEFINER`**, `REVOKE … FROM PUBLIC, anon, authenticated`, `GRANT … TO service_role`, exposed only via the route. (Note: `REVOKE FROM PUBLIC` alone is insufficient on this project — default privileges grant `anon`/`authenticated`.) |
| R9 | ~~Social publishing is unproven (0 posts/30d). Retest early.~~ | **Reframed.** It is not unproven — it is **unrepresentable** (B-6 in the pressure-test): `social_connections` is `UNIQUE(publisher_id, platform)`, so one operator holds one LinkedIn, forever. "Retest early" would not have caught it — a retest on your own LinkedIn *passes*, and it fails on client #2. **Promoted to Phase 0.6 as a schema change.** |
| R10 | **The checkpointer has no retention policy.** Nothing deletes a checkpoint; one permanent thread per task; **inline base64 image bytes** re-serialized into state at every super-step — into the production Postgres that serves the paid Studio. Every design decision here (no iteration cap, 30-min turns, `web_fetch`, `generate_image`) increases its growth rate. | Design a TTL / prune job **with** Phase 1. Store image *references*, never bytes, in graph state. |
| R11 | **`deepagents` is the one dependency we cannot rebuild.** Caret-ranged `^1.10.5`, contract **reverse-engineered** (AOS's own `API-NOTES.md`: *"verified at runtime"*), **mocked in every test**. Agency OS is frozen — there is no upstream to sync a fix from. And the deepagents contract *is* Phase 2's entire safety mechanism. | **Pin exactly** (no caret). Write a real contract test for `createDeepAgent` + the interrupt state shape. This is the single largest un-owned dependency in the plan. |
| R12 | **Compliance separation-of-duties vs. agent attribution.** If the agent's work is attributed to the operator who prompted it, and that operator resolves the approval interrupt, they are **both creator and approver** — silently defeating a rule the DB enforces. | The interrupt design must name a *different* approver. Settle it with the interrupt contract in Phase 1, not at Phase 5. |
| R13 | **"Stand up a container" reads ~30 env vars**, two Vercel-only. `VERCEL_URL` is used to build provider **callback URLs** — on Railway it is empty, silently breaking every async media callback the agent submits. And the compliance audit HMAC key's own source comment forbids co-locating it with the service-role key. | Inventory all 30. Set an explicit `PUBLIC_BASE_URL`. Resolve the HMAC/service-role trust-boundary conflict before the worker touches compliance. |
| — | **Open:** Why did the 2 staff who *could* use the agent send 7 messages and stop? Why has the Feed/"Pulse" cron produced 0 rows, ever? Why did credit purchases stop on 24 May? |

---

## Decision A — Where the agent worker lives and runs

> **`agent-worker/` in this repo → a second Railway service against the same GitHub repo, build command overridden, connecting via the Supavisor session-mode pooler host.**

- **There is no deploy pipeline to port — from either repo.** Agency OS has **zero** deploy artifacts (no Dockerfile, Procfile, `railway.*`, `fly.toml`, `render.yaml`); its README claims Railway but its `.env.example` omits `SUPABASE_DB_URL`, the one var `config.ts:48` throws without. **Phase 0 item "stand up a container" was greenfield infra mislabelled as a port.**
- **The coupling is to `src/`, not to Next.** `grep` for `next/headers|next/server|server-only|cookies()` across `src/lib/{ai,credits,automation,templates,agent,story-studio,reels,figma}` returns **nothing**. The "worker calls our hands as tools" premise is sound — the codebase is accidentally already shaped for it.
- **The container does not need `next build`.** `tsx agent-worker/index.ts` runs straight off `src/`, and `manifest-data.ts` is committed. But **override Railway's inferred `npm run build`**, or Nixpacks runs `prebuild` (which `process.exit(1)`s in CI without `GITHUB_TOKEN`) and then a full 8GB-heap webpack build.
- **Add `agent-worker` to root `tsconfig.json`'s `exclude`** (alongside `worker`, `remotion`, `hyperframes`). `include` is `["**/*.ts"]`, so without it **a LangGraph type error breaks the website's production deploy.** Give it its own `tsconfig.json` + a CI `tsc -p agent-worker --noEmit`.
- **Do NOT co-locate on the existing VPS.** Our own `worker/scale.md`: Hostinger KVM2, 2 vCPU / 8GB, Remotion's `renderMedia()` "uses ALL cores by default", PM2 restart loses the in-memory queue. CPU starvation → missed heartbeat → 60s lease expiry → task re-claimed → **duplicate paid tool calls**. That is B-5, self-inflicted. This is the option that looks free and isn't.
- Pin `engines.node`. Set `PUPPETEER_SKIP_DOWNLOAD=1` (root `node_modules` is 940MB).

## Decision B — B1 vs the Security-Sentinel rule

> **CLAUDE.md's rule is wrong as stated, and B1's original fix was wrong too. Both argue about which *client* to use — but `createWorkspaceScopedClient` and `createStaffWorkspaceSession` both `return createServiceClient()`.**

They differ only in a pre-flight predicate (`created_by = userId` vs `is_staff(userId)`). **Swapping the gate widens the client's power by exactly zero.** There is no RLS-vs-service-role fork to protect.

The original finding's rationale is *unfindable*: `git log --all --grep="sentinel" -i` returns three unrelated commits, nothing in `docs/solutions/`, and "TRIAGE #288" resolves to nothing in-repo. It landed in `a4e61814` — **two months before the cross-staff model existed** (PR #222). It could not have weighed cross-staff, because cross-staff did not exist. And its literal instruction ("never pass the raw service client to tool executors") **is not satisfied by the code that claims to satisfy it**. The invariant that actually shipped — *"check authorization before handing it over, and re-check per tool call"* — is good, and we keep it.

**The fix:**

1. **One helper: `resolveWorkspaceActor(workspaceId, actorUserId)`** — authorized iff `created_by = actor` **OR** `is_staff(actor)`. This is verbatim the OR the UI already implements at `src/app/w/[workspaceId]/layout.tsx:48–74`. Chat route, `workspace-context.ts`, and `executeAgentTool` all call it.
2. **`tasks.actor_user_id NOT NULL`** — actor identity rides the task row. Every actor-scoped write still uses it (`runs.publisher_id`, `compliance_pieces.created_by`, `deduct_credits.p_user_id`, the `news` privacy filter). **If Phase 1 ships without this, the worker is actor-blind** — AOS's worker has *zero* reads of an actor and writes `created_by: null`.
3. **Re-verify per side-effecting tool call**, in the worker as well as the route. Claim-time-only auth widens the revocation TOCTOU window from ~1 tool call to *30 minutes plus queue latency*.
4. **Reject binding executors to the workspace *creator*.** That is the only candidate that actually leaks, and it is where the port lands by default.

**Rewrite the CLAUDE.md rule to:**
> Agent tool executors must re-verify authorization on every side-effecting tool call and must execute as **the human who sent the message** (`task.actor_user_id`) — never as the workspace creator, never as an anonymous service identity. Authorization is `created_by = actor OR is_staff(actor)`. The client is service-role in both cases, so the workspace filter and the publisher filter are the **only** real boundaries and must never be dropped.

---

## Reuses (verbatim)

- **`prepareRun()` / `routeByFormat()`** — `src/lib/automation/orchestrator.ts`. The single source of truth shared by the cron and the agent. **It already accepts `clientWorkspaceId`** — Phase 0.1 is one argument.
- **`assertPublishAllowed()`** — `src/lib/compliance/publish-guard.ts`. The one publish chokepoint. The agent's path must route through it too.
- **`promote_master_to_definitive()`** — the `Definitive` lock. `SECURITY DEFINER`, service-role only. Unchanged; a human still ticks the box.
- **`withAdvisoryLock()`** — `src/lib/api/advisory-lock.ts`. Row-lease, **not** `pg_advisory_lock`.
- **`ApprovalQueue.tsx`** — takes one prop, fully self-contained, API already authorizes staff-or-approver. Mount it (0.5).
- **Editorial Guideline schema + seeder** — 19 sections, per-field `StatusMarker`, versioned, approvable. Built and working — only the stepper UI array was trimmed.
- **`fetchBrandContext`'s untrusted-text wrapper** — the injection defense this repo already has and the port would otherwise drop (B-4).
- **Agency OS cancellation** (`315dab5`) — atomic 3-state `cancel_task` **body**; Realtime + 2s poll + heartbeat delivery; AbortSignal threaded through every tool; honest `stopped: true` partial persistence. Port the body; **change the grants** (R8).
