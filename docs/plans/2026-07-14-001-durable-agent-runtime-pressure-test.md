---
artifact_contract: review/v1
artifact_readiness: review-complete
execution: none
date: 2026-07-14
reviews: docs/plans/2026-07-13-001-feat-durable-agent-runtime-graft-plan.md
tier: deep-product
---

# Pressure-Test — Durable Agent Runtime Graft

**Artifact under review:** [`2026-07-13-001-feat-durable-agent-runtime-graft-plan.md`](2026-07-13-001-feat-durable-agent-runtime-graft-plan.md)
**Method:** 8 independent agents (2 commissioned investigations, 5 adversarial lenses, 1 rival plan), 40 raw findings, each refuted-by-default by two diverse skeptics (factual-truth + materiality). 17 survived. A completeness critic then swept for what all six passes missed and found 5 more. 89 agents, 1,431 tool calls, zero DB queries (prod counts were taken as given).
**In bounds:** everything, including the 11 locked decisions.

---

## Verdict

**The plan's engineering is right and its diagnosis is wrong.**

Every architectural instinct in it survives scrutiny. The 15-iteration/300s loop genuinely cannot be tuned into the product — it doesn't just stop early, it *lies about finishing* (`agent-loop.ts:305` marks an iteration-exhausted run `completed`). Durable checkpointing, typed interrupts, tool idempotency, and "interrupts are the compliance gate's missing operator UI" are all correct and worth building.

But the plan's central diagnostic claim — *"the pipe from workspace → content was never laid"* — is false, and the number it rests on has a one-line cause the plan never names.

Three things follow, in descending order of how much they should change what you do:

1. **The pipe IS laid, end to end. One foreign key is never written.** (§1 — verified independently.)
2. **Seven blockers make phases of the plan impossible as written** — including one that would publish every client's agent conversation to the public anon key on day one of Phase 1, and one that makes Phase 5's success criterion architecturally unreachable. (§2.)
3. **Two of Phase 1's four advertised "free wins" are false**, and the plan's largest claimed savings — "port migrations 0011–0018" — is worth approximately zero hours. (§4.)

The plan is not wrong to want the runtime. It is wrong about what is standing between you and client #1.

---

## 1. The finding that re-causes the plan

> **`content_outputs.client_workspace_id` has zero writers in the entire codebase, and `prepareRun` silently drops the workspace on the automation path.**

I verified this myself rather than take it from an agent, because everything else moves if it's true:

- **Zero writers.** No insert site in `src/lib/content/`, `src/app/api/runs/`, or `src/app/api/social-post/` ever sets `content_outputs.client_workspace_id`.
- **The orchestrator supports it.** `src/lib/automation/orchestrator.ts:36, :91, :193` — `prepareRun` accepts `clientWorkspaceId` and writes `runInsert.client_workspace_id`.
- **The call site drops it.** `src/lib/automation/pipeline.ts:1175` passes `publisherId`, `lensId`, `formatSpecId`, `videoTypeId`, `automationId`, `selectionCriteria` — and not `clientWorkspaceId`.
- **The automation row has it.** `automations.client_workspace_id` is written at `src/app/api/automations/route.ts:206` and chosen in the automations wizard.

So the data is present, the plumbing accepts it, and one call site throws it away.

**This is the entire "0 of 1,773" statistic.** Not a missing runtime — a dropped parameter.

And every downstream surface the plan proposes to build already exists, is mounted, and filters on exactly those two columns:

| Surface | Filter | State |
|---|---|---|
| `/w/[workspaceId]` → `ContentFeed` | `GET /api/content-feed` `.eq('client_workspace_id', …)` | built, mounted, returns 0 rows *by construction* |
| approve / reject | `POST /api/content-feed/[id]/review` | built, wired |
| agent's own tools | `list_content_feed`, `review_content`, `publish_content` all `.eq('client_workspace_id', …)` | built |
| compliance chokepoint | `publish-guard.ts` `resolveWorkspace()` resolves jurisdiction *via* `runs.client_workspace_id` | built, enforced |

**The corollary is the sharp one:** if the durable runtime ships before the FK, **the agent still cannot see its own output.** `list_content_feed` and `publish_content` both filter on `content_outputs.client_workspace_id`. Phase 5's "Done" criterion is structurally unreachable no matter how good the worker is.

The plan reads an empty table as *"we need a new engine."* The table is empty because nobody connected the wire.

**Second false premise, same section.** The plan says: *"There is no middle: nothing turns a conversational request into a durable, previewable artifact without a news article. You cannot say 'make me a graphic about our new product.'"* That is not true. `POST /api/social-post/generate` takes a **free-text topic, no article** — and produces text variations, a Seedream image, a Seedance video, and a Figma carousel, writing `runs` + `content_outputs` (`route.ts:588–605`). It is live and mounted in wizard Step 1. The middle exists; it is simply not workspace-scoped and not in chat. Decision #8 (retire the wizard) would **delete the only topic→artifact path in the app**, and Phase 3 then rebuilds it by porting `save_artifact` + `generate_image` from Agency OS.

---

## 2. Blockers — phases that do not work as written

### B-1 · The checkpointer publishes every client's agent state to the public anon key
`worker/index.ts:23` is `PostgresSaver.fromConnString(cfg.databaseUrl)` — no options object. The `schema` option **defaults to `public`**, and `checkpointer.setup()` creates `checkpoints`, `checkpoint_blobs`, `checkpoint_writes` there with no RLS and no REVOKE. On this Supabase project, `public` is the PostgREST-exposed schema, and `ALTER DEFAULT PRIVILEGES` already grants `anon`/`authenticated` on freshly-created objects (this is the `supabase-secdef-default-privileges` scar). The checkpoint blob **is** the agent's entire serialized state — every message, every tool call's arguments, every brand doc it read.

Agency OS could afford this: it's a 10-person tool hard-locked to one email domain (`check (lower(email) like '%@a47.ae')`). This repo ships its anon key to the marketing site and 300+ self-serve Studio users.

R2 as written ("session mode, port 5432") is satisfied and **the leak still exists** — the plan's only checkpointer risk note does not cover it.

**Fix:** `create schema agent_runtime;` (not in Supabase's Exposed schemas), construct as `PostgresSaver.fromConnString(url, { schema: 'agent_runtime' })`. Phase-0 verify: with the anon key, `GET /rest/v1/checkpoints` must 404.

### B-2 · Porting Agency OS's RLS makes the task queue browser-writable
AOS grants authenticated users **full-row write** on `tasks`/`messages`/`interrupts` (`members update tasks` has no column restriction; `members manage messages` is `for all`). The service-role worker then reads those exact columns *as its instructions*: `model` (which LLM it calls), `mode` (which system prompt and tool set), `client_workspace_id` (whose Definitive lens it loads). A browser can PostgREST-UPDATE any of them.

The enqueue-only route's auth check stops being a gate — it becomes one of two doors, and the other is PostgREST. Under cross-staff, any staff user rewrites any client's task. If the AOS bootstrap policy shape (`for all to authenticated using (true)`) survives the port, all ~800 Studio customers can.

**Fix:** write new policies, do not adapt AOS's. SELECT-only for `authenticated` (gated on `is_staff(auth.uid())`, mirroring the Clients-section tables); zero INSERT/UPDATE/DELETE; all writes service-role behind a route check. Add a block-client-writes trigger on server-managed columns — the same pattern `story_studio_block_client_writes` already uses.

### B-3 · The migration "port" is worth ~zero hours and hides a schema-design task
`0011`, `0013`, `0014`, `0016`, `0017`, `0018` contain **no `CREATE TABLE`** — they are incremental `ALTER`s against `tasks`/`artifacts`/`brands`, tables this repo does not have. The base `0001_init.sql` that creates them (`tasks.brand_id references brands(id)`) **is not in the port list**. Running them here fails at statement 1.

The only file that *does* create a table (`0015_sp15_interrupts.sql`) hard-codes AOS's tenant model in its RLS: `public.is_workspace_member(tasks.brand_id)` — a SECURITY DEFINER function over a `workspace_memberships` table. This repo has **zero references** to `workspace_memberships` or `is_workspace_member` anywhere in `supabase/`, `src/`, or `docs/`; per `docs/WORKSPACE-MODEL.md:16`, `client_workspaces` carries *only* the `created_by` SELECT policy and cross-staff reads go through the service client after `is_staff()`.

`brand_id` → `client_workspace_id` is **not a rename**. It is a swap from row-level membership to a service-client-gated staff bypass, and every ported policy has to be re-derived.

Two more breakages the port list would hit: `claim_next_task` and `cancel_task` both write `turn_in_progress`, created by `0009_task_turn_lock.sql` — also not in the list. And `0017` ends with `alter table brands drop column if exists model;` — `IF EXISTS` guards the *column*, not the relation, so it errors where `brands` doesn't exist.

**Fix:** delete the migration line from the port list. Replace with an explicit "design the agent-runtime schema on the cross-staff model" work item (4 tables, `is_staff()` RLS, both RPCs, the partial indexes, the write-block trigger). Treat `0011`–`0018` as *reference reading* for the column set and the `claim_next_task` body. All of it needs hand-run DDL (CLAUDE.md: no DDL via MCP).

### B-4 · Prompt-injection → publish, with the blast-radius caps removed by design
Phase 1 keeps 14 tools unchanged. Those include `publish_content` (posts to the internet), `generate_full_pipeline`, `render_video`, `generate_avatar` (all spend real money). Phase 2 then feeds the same agent **raw text from arbitrary URLs** via Tavily `web_fetch`.

- AOS's `interruptOn` map gates only brand-doc/asset mutations. `generate_image`, `save_artifact`, `web_search`, `web_fetch` are ungated — and there is nothing to gate `publish_content` with, because AOS never had it.
- AOS's `webResearch.ts` returns provider `content`/`raw_content` **verbatim** into the model context — no delimiting, no "reference data only" instruction. This repo **already implements that defense** for retrieved text in `fetchBrandContext`, and the port drops it.
- R6 concedes `agent_config.enabledTools` is never read: **there is no switch that turns `publish_content` off.**
- Today, the 15-iteration/300s cap is the only thing bounding a runaway or injected loop. Phase 1 removes both by design; Phase 3 says "30-minute turns are safe now."
- Credit attribution makes it concrete: tools deduct with `publisherId: userId` — the prompting operator's *personal* Studio balance.

The plan does not mention prompt injection once.

**Fix:** `interruptOn` must cover every externally-visible or money-spending tool — a tool that spends credits or posts to a platform is reachable only through a typed interrupt a human resolves. Wrap all `web_search`/`web_fetch` output in the repo's existing `<document>` + reference-data-only wrapper. Add a per-task credit budget.

### B-5 · Tool replay double-bills, and R4 misdescribes the idempotency that exists
R4 says to "port Agency OS's idempotency rule: every side-effecting tool keyed on `(task_id, tool_call_id)`." **No such key exists.** `grep -rn tool_call_id worker/ supabase/migrations/` in AOS hits only message-rendering code — zero hits in any idempotency path or migration.

What actually exists is `findArtifactByHash(db, taskId, contentHash)` against a unique index on `artifacts(task_id, content_hash)`. The pattern is **check-hash → SPEND → record-hash** (`generateImage.ts:138–167`): the dedup key is persisted only *after* the money is spent. Fine for a 20-second image. Not fine for a 3-minute paid video submission.

And the ordinary deploy path defeats it: `loop.drain()` aborts with reason `"drain"`; `runSession`'s catch only special-cases `"cancel"`, so drain falls through to `release(db, task.id, "queued")` — the task re-queues and the next worker **resumes the LangGraph thread from the last checkpoint, re-executing the in-flight tool node.** There is also no fencing token: if a heartbeat is late, a second worker steals the task, `heartbeatTick`'s `.eq("claimed_by", workerId)` updates 0 rows, and **the code does nothing** — two workers, one task.

**Fix:** invert the pattern before the first paid tool ships. `agent_tool_calls(task_id, tool_call_id PK, status, external_id, result)`, CAS-claimed **before** the provider call — mirroring this repo's own `processing → downloading` CAS and `p_dedupe_id`. Add a fencing check to `heartbeatTick`: a 0-row update means the lease was stolen; abort.

### B-6 · Publishing for a client is unrepresentable — Phase 5 cannot complete
`social_connections` is `UNIQUE(publisher_id, platform)`. No `client_workspace_id` column, no workspace parameter anywhere in the connect or post flow. **One A47 operator can hold exactly one LinkedIn connection, forever.** Serving two clients requires two operator logins, or disconnect/reconnect between posts.

Publishing on behalf of a client is not "unproven" (R9's framing). It is **unrepresentable**. That, not neglect, is why there are 0 client-bound publishes ever. And the 5:1 → 20:1 operator-ratio goal assumes one operator publishes for many clients — the schema forbids it.

R9's mitigation ("retest early") will not catch this: a retest by the operator on their own LinkedIn **passes**, and the failure surfaces on client #2.

**Fix:** promote to a Phase-0 schema decision alongside R3. Add `client_workspace_id` to `social_connections` (nullable for existing self-serve publishers), thread a workspace through OAuth connect and `POST /api/social/post`, change the unique key to `(publisher_id, client_workspace_id, platform)`. Price it — it's about a week, and it's on the critical path to Decision #11.

### B-7 · "Keep `figma_templates`" and "retire the wizard" are mutually exclusive
The Figma carousel renderer's **only** trigger is browser code inside the component Decision #8 deletes. `POST /api/runs/[id]/render-figma-slides` — the route that resolves `figma_templates`, generates per-slide Seedream images, and composes the final PNG server-side — has exactly one caller in the repo: `src/components/wizard/Step6GenerateContent.tsx`, inside a `setTimeout(…, 1500)`. No server-side caller, no cron, no library function.

Meanwhile the agent's only carousel path is `routeByFormat` → n8n, which produces a **different artifact from a different template system**.

So the plan simultaneously promises "keep `figma_templates` — kill the surface, keep the backend" and deletes the only code that invokes it. Phase 3's verify ("the wizard can be deleted; chat has parity") is unachievable as written, and Phase 3's carousel tool has nothing to wrap.

**Fix:** before deleting the wizard, extract the carousel trigger from `Step6GenerateContent.tsx` into a server-callable library function. That extraction is the carousel tool.

---

## 3. The two commissioned decisions

### Decision A — Where the agent worker lives and runs

> **`agent-worker/` in this repo, deployed as a second Railway service against the same GitHub repo, with an overridden build command, connecting via the Supavisor *session-mode pooler host*.**

The reasoning, and the parts that aren't obvious:

- **There is no deploy pipeline to port — from either repo.** Agency OS has zero deploy artifacts (no Dockerfile, Procfile, `railway.*`, `fly.toml`, `render.yaml`). Its README claims Railway, but that sentence landed in the HEAD docs-only commit and its `.env.example` still omits `SUPABASE_DB_URL` — the one variable `worker/config.ts:48` throws without. **Phase 0 item 5 is greenfield infra, not a port.**
- **The coupling is to `src/`, not to Next.** Every `@/lib/*` module the AOS worker touches is Next-free, and the same holds here: `grep` for `next/headers|next/server|server-only|cookies()` across `src/lib/{ai,credits,automation,templates,agent,story-studio,reels,figma}` returns **nothing**. The "worker calls our hands as tools" premise is sound — the codebase is accidentally already shaped for it.
- **The container does not need `next build`.** `tsx agent-worker/index.ts` runs straight off `src/`, and `manifest-data.ts` is committed, so the `prebuild` GitHub fetch is unnecessary. This is what keeps the 8GB-heap webpack build out of the worker's life — but **you must override Railway's inferred `npm run build`**, or Nixpacks will run `prebuild` (which `process.exit(1)`s in CI without `GITHUB_TOKEN`) and then a full Next build.
- **Do NOT co-locate on the VPS.** Your own `worker/scale.md` says it's a Hostinger KVM2 (2 vCPU / 8GB), that Remotion's `renderMedia()` "uses ALL cores by default", and that a PM2 restart loses the in-memory queue. CPU starvation there → missed heartbeat → 60s lease expiry → task re-claimed → **duplicate side-effecting tool calls**. That's B-5, caused by our own infra. This is the option that looks free and isn't.
- **`SUPABASE_DB_URL` needs a host, not just a port.** The plan says "5432, not 6543." Necessary but not sufficient: the *direct* connection is also 5432 and is **IPv6-only** without the paid add-on, while Railway/Render egress is IPv4. Specify `aws-*.pooler.supabase.com:5432`.
- **Add `agent-worker` to root `tsconfig.json`'s `exclude`.** `include` is `["**/*.ts"]`, so without this a LangGraph type error **breaks the website's production deploy.** Give it its own `tsconfig.json` + a CI `tsc -p agent-worker --noEmit`.

**The finding that changes Phase 3's shape:** the two hands you need most **are not library-shaped**. `generate_image` and `generate_video` have no callable function — their orchestration (auth → `deduct_credits` → insert → provider → refund) is *inlined* in `src/app/api/ai-images/route.ts` (335 LOC) and `src/app/api/ai-videos/route.ts` (637 LOC). Phase 3 says "start with `generate_image`" — i.e. it starts on the one hand that must first be extracted, and that extraction is a refactor of the **live, revenue-generating Studio path**. Currently unpriced.

### Decision B — B1 vs the Security-Sentinel rule

> **CLAUDE.md's rule is wrong as stated. B1's proposed fix is also wrong as written. Both argue about which *client* to use, when both helpers return the identical omnipotent service-role client.**

`createWorkspaceScopedClient` and `createStaffWorkspaceSession` **both `return createServiceClient()`** — RLS fully bypassed. They differ only in a pre-flight predicate (`created_by = userId` vs `is_staff(userId)`). Swapping the gate widens the client's power by exactly zero. **There is no RLS-vs-service-role fork to protect.**

The original finding's rationale is *unfindable* — `git log --all --grep="sentinel" -i` returns three unrelated commits; nothing in `docs/solutions/`; "TRIAGE #288" resolves to nothing in-repo. All that survives is four assertions with no argument. And it landed in `a4e61814` — **two months before the cross-staff model existed** (PR #222). It could not have weighed cross-staff, because cross-staff did not exist. Worse, its literal instruction ("never pass raw service client to tool executors") **is not satisfied by the code that claims to satisfy it**.

The invariant that actually shipped — and is worth keeping — is *"check authorization before handing it over, and re-check per tool call."*

**The recommendation:**

1. **One helper, `resolveWorkspaceActor(workspaceId, actorUserId)`** — authorized iff `created_by = actor` **OR** `is_staff(actor)`. This is verbatim the OR the UI already implements at `src/app/w/[workspaceId]/layout.tsx:48–74`. Chat route, `workspace-context.ts`, and `executeAgentTool` all call it.
2. **`tasks.actor_user_id NOT NULL`** — actor identity is load-bearing and must ride the task row. Every actor-scoped write still uses it: `runs.publisher_id`, `compliance_pieces.created_by/last_editor_id`, `deduct_credits.p_user_id`, and the `news` privacy filter.
3. **Re-verify per side-effecting tool call**, in the worker as well as the route. Claim-time-only auth widens the revocation TOCTOU window from ~1 tool call to *30 minutes plus queue latency*.
4. **Reject binding executors to the workspace *creator*.** That is the only candidate that actually leaks, and it's where the port lands by default — AOS's worker has **zero reads of an actor** and writes `created_by: null` (`artifactStorage.ts:48`).

> **The compliance collision.** If the agent's work is attributed to the operator who prompted it, and that same operator resolves the approval interrupt, they are **both creator and approver** — silently defeating the separation of duties the compliance gate enforces *in the database*. The interrupt design must name a different approver.

**B2's fix is also imprecise.** The correct predicate is `lens_type = 'master' AND is_definitive = true`, `ORDER BY version_number DESC LIMIT 1`, as a **separate query**, failing loud if absent. **Not** `is_current` (`promote_master_to_definitive` never sets it — so `is_definitive AND is_current` matches **zero rows** for exactly the four workspaces B2 cites). And `.eq('is_definitive', true)` at the top level is a PostgREST 400 — that column is on `lens_versions`, not `client_workspaces`.

Nastier than the plan says: `create/page.tsx` requires `is_current AND is_definitive` on the same version — so if a staff member regenerates a Master Lens *after* promotion, the new draft takes `is_current` and **the client's lens vanishes from the wizard entirely.**

---

## 4. Two of Phase 1's four "free wins" are false

The plan says these die for free in Phase 1: the 15-iteration cap, the 300s ceiling, agent self-approval, and the "AI returned invalid JSON" failure class. The first two are real. The other two are not:

- **"AI returned invalid JSON" does not die.** Those failures live in `src/lib/automation/pipeline.ts`, which the plan explicitly **keeps**. Someone will close those 8 automation failures as "fixed by Phase 1" and they will keep firing on the cron. The actual fix is orthogonal and much cheaper: a shape-validated re-roll at the five `parseAIResponse` sites — the same pattern Story Studio already uses (`SCENE_GEN_ATTEMPTS`). One day, independent of the runtime, pays back immediately.
- **Self-approval does not die.** Phase 1 explicitly keeps the tool that does it, and the auto-approve path lives inside `confidence-scorer.ts` — the module the plan deletes as "theatre." That deletion **removes a live write path**, not just a fake badge.

---

## 5. The rival plan — and the one question that decides

An agent was given a blank sheet and the same constraint (*signed clients waiting*) and asked for the cheapest sufficient path to "one real client, published." It produced a ~5-day path:

1. **Write the FK** (§1) — the whole unlock.
2. **Bind compliance intake on the automation path** — *ordering is load-bearing*: fix #1 without this and automation content for a regulated workspace resolves a jurisdiction, finds no piece, and hits `publish-guard`'s fail-closed `no_compliance_piece`.
3. **Fix B1 + B2** — identical to the plan's Phase 0.
4. **Mount what's already built** — `ApprovalQueue.tsx` takes exactly one prop (`workspaceId`), is fully self-contained, and its API already authorizes staff-or-approver. Re-append the Editorial Guideline entry to `PIPELINE_STEPS`.
5. **Compliance config for client #1** — a staff-only form, or honestly a SQL snippet.
6. **Prove the publish chokepoint early**, on an internal workspace — R9 is right and its own phasing under-weights it.
7. **Human operator as the agent for client #1** — paste the deep research into the two boxes that already accept pasted prose.

It ships client #1 without a worker, a container, LangGraph, or a checkpointer.

**It also concedes, unprompted, exactly where it dies:**

> *"The wizard works today and the agent does not because **the wizard has a human as its scheduler.** `angles` → `storyboard` → `content` are separate API calls, each independently under 300s. The pipeline is ALREADY decomposed into durable, resumable steps. **The human is the checkpointer.** Remove the human — 'research this brand, then produce a LinkedIn post, a carousel, and a 30s video, and tell me when it's done' — and you need a real one. So the wall is real, and the original plan is right that the 15-iteration loop is a **dead end, not a slow version of the right thing**. It just is not the wall standing between you and client #1."*

And it names the question it cannot answer from the code:

> **Were the signed clients sold *conversational* production — is the chat the product?**
>
> If yes, the rival path fails at the demo and the original plan is right to build the runtime first.
> If they were sold *content*, the FK ships them content in a week and the runtime gets built behind them on a clean diagnosis.

**That one sentence from you decides the sequencing.** Nothing else in this document is as load-bearing.

---

## 6. Also material (majors, condensed)

- **The port surface is ~2× the plan's file list.** ~3,087 LOC of `worker/` + ~1,000 LOC of `@/lib` closure (16 modules the list never mentions, including an automations-lifecycle subsystem wired into the queue-claim path — `claim.ts` cannot be taken verbatim) + 4,304 LOC of worker tests ≈ **8,400 LOC**. And `brandTools.ts` (714 LOC) and `tracing.ts` are missing from the port list entirely.
- **Realtime is an unauthenticated public broadcast channel — the task UUID is the only secret.** Defensible in a domain-locked 10-person tool; not here. Porting `transport.ts` as-is **moves the chat off an authenticated SSE endpoint onto an unauthenticated one, in the name of a port.** Fix: `{ config: { private: true } }` on both ends + an RLS policy on `realtime.messages`. Also: the `postgres_changes` wake/cancel path forces `tasks` into `supabase_realtime`, which ships `tasks.error` to the browser — contradicting the plan's own rule that infra errors never reach the transcript.
- **R8's "preserve `cancel_task` as SECURITY INVOKER" imports AOS's threat model.** In this repo it forces a broad `authenticated` UPDATE grant on the queue table — a forgery vector for 300+ non-staff users. Port the atomic 3-state *body* (the valuable part); make it `SECURITY DEFINER`, service-role only, behind the route.
- **`model.ts` cannot be ported near-verbatim.** It's 21 lines of bare `ChatOpenAI`. It throws away `callOpenRouter`'s 562 LOC of hardening — including the **HTTP-200-with-error-body trap** CLAUDE.md names as a critical gotcha. Ported as-is, the agency runtime's LLM reliability regresses *below* the Studio's, and its failure mode (task failure → retry → checkpoint replay → re-executed paid tool) is precisely what R4 exists to prevent.
- **The checkpointer has no retention policy, anywhere.** Nothing ever deletes a checkpoint; one permanent thread per task, never GC'd; and it re-serializes **inline base64 image bytes** into state at every super-step — into the same production Postgres that serves the paid Studio. Every design decision in the plan (no iteration cap, 30-min turns, `web_fetch`, `generate_image`) monotonically increases its growth rate. R2 covers connection mode and nothing else.
- **`deepagents` is the one dependency you cannot rebuild.** Caret-ranged (`^1.10.5`), its contract **reverse-engineered** (AOS's own `API-NOTES.md`: *"Verified parameters accepted by `createDeepAgent` **at runtime**"*), and **mocked in every test**. After Agency OS retires there is no upstream to sync a fix from — and the deepagents contract *is* Phase 2's entire safety mechanism ("every write approval-gated"). Pin it exactly; write a real contract test.
- **"Stand up a container" reads ~30 environment variables**, two of which are Vercel-only (`VERCEL_URL` — producing a **silently empty provider-callback URL on Railway**, breaking every async media callback the agent submits) and one of which is the compliance audit HMAC key, *whose own source comment forbids co-locating it with the service-role key*.
- **Phases 1 and 2 ship the plan's two largest efforts with zero user-visible progress on the one thing the clients need** — and the plan says so itself: `save_artifact` + `generate_image` is "the single smallest change that closes the perceived gap," and it's in Phase 3.
- **The Brand RAG delete is not free.** Five live routes call `fetchBrandContext`, including the social-publishing path Phase 5 depends on. Deleting `src/lib/rag/*` alone breaks the build; deleting the surface alone leaves the leak armed.
- **The two screens that are the *only* real gaps** — the compliance config form and the approval queue — are ~1 day each and already built or already API'd. The plan defers both behind five phases of infrastructure. This came from a working doc (*"Onboarding a Financial-Services Client — Staff-Operator UX Walkthrough"*, since deleted, never committed) which mapped the **current shipped path** to client #1 and found it ~80% clickable today. The plan never cited it. Had it, the re-sequence in §9 would have been obvious from the start.

---

## 7. Refuted — do not re-raise

23 of 40 findings were killed by the skeptics. The ones most worth knowing died:

- *"LangChain deps will conflict with Next 16 / React 19 / the webpack build"* — no actual conflict found; the worker runs outside the bundler.
- *"The worker can't call `src/lib` because it's welded to Next request context"* — **false, and this is good news.** Only 2 files in all of `src/lib` touch the request-scoped Supabase client. The "hands as tools" premise holds.
- *"Agency OS's OpenRouter routing violates the single-gateway rule"* — it doesn't; `model.ts` throws on any non-OpenRouter model id. (It's weak for *other* reasons — see §6.)
- *"'Agency OS retires' hides a data migration"* — you confirmed it means frozen, not migrated.
- Several strategic challenges to "should we build this at all" — settled by *signed clients waiting*.

---

## 8. What the plan gets right

Stated plainly, because the critique above is long and the plan deserves this:

- **B1 is an excellent find**, and it is probably a large part of "the agent is unused." Confirmed at `chat/route.ts:58` and `workspace-context.ts:40`.
- **The 15-iteration loop is a dead end, not a slow version of the right thing.** `agent-loop.ts:305` marks an iteration-exhausted run `completed` — it lies about finishing. You delete that; you don't tune it.
- **"Typed interrupts are the compliance gate's missing operator UI"** is the plan's best insight. It survives every lens. A cross-client exception stream is strictly better than a queue-per-workspace screen past ~3 clients.
- **R4's instinct is right even though its details are wrong** — port idempotency *with* the runtime rather than retrofitting it.
- **R2** is exactly the kind of hard-won detail that justifies porting from a repo that already paid for it.
- **"Keep the Studio untouched"** — correct, and both plans agree.
- **B2 is real, and worse than described.**

---

## 9. Recommended re-sequence

Independent of which plan wins, this ordering is dominated by nothing:

**Phase 0 (unchanged in spirit, corrected in content)**
- Write the FK (§1) and bind compliance intake **together** — ordering is load-bearing.
- B1 via `resolveWorkspaceActor`; B2 via `lens_type='master' AND is_definitive`, failing loud.
- Mount `ApprovalQueue`; un-hide the Editorial Guideline step.
- `social_connections` workspace dimension (B-6) — decide the schema now, not at Phase 5.
- Credit attribution (R3) — Decision B makes the actor explicit at Phase 1, so R3 is **no longer deferrable to Phase 3**.
- The `parseAIResponse` re-roll (1 day, pays back on the live cron immediately).
- Prove the publish chokepoint on an internal workspace.

**Then, and only then**, the runtime — with `agent_runtime` schema isolation, new RLS, real idempotency, a bounded tool authority, and private Realtime channels.

**Phase 1 should include `save_artifact` + `generate_image`.** Synchronous, no async protocol, no publish-spine question — a demoable artifact in the chat, and it forces the credit and `deliverables`-vs-`content_outputs` decisions early, while they're still cheap.

---

## Appendix — provenance

Full agent transcripts: `.claude/projects/…/subagents/workflows/wf_2c14b3fb-f67/journal.jsonl`
Raw structured output (40 findings, 23 refutations with reasoning, both investigations, the rival plan): available on request.
