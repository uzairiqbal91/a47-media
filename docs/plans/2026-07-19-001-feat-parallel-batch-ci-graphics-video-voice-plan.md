---
title: Four-Track Parallel Batch (CI replay, Seedream infographics, agent-video hardening, voice re-key plan) - Plan
type: feat
date: 2026-07-19
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Four-Track Parallel Batch (CI replay, Seedream infographics, agent-video hardening, voice re-key plan) - Plan

## Goal Capsule

- **Objective:** Land four independent PRs, each built in its own git worktree: (1) restructure the migrations tree + `migrations-fresh-replay` CI job so the replay and REVOKE probe actually run (#315, reshaped — see KTD1); (2) native infographic generation on Seedream + brand reference images, Gemini retired at all three call sites (#346); (3) the four PR #386 agent-video follow-ups plus the stitch-failure-recovery prerequisite; (4) an implementation-ready plan document for the #343 workspace voice re-key (plan only, no code).
- **Authority:** This plan supersedes the literal text of issue #315 (research overturned its premise; the operator approved the full-restructure reshape). Operator decisions recorded in KTDs are settled — do not re-litigate during implementation.
- **Stop conditions:** Never apply DDL to prod (migrations are committed with `PENDING PROD APPLICATION` headers; the operator hand-runs them). Never deploy the Railway stitch worker (operator does it manually post-merge; the PR description carries the step). If a track's verification reveals a contradiction with this plan (not just a detail gap), surface it instead of improvising.
- **Execution profile:** Four worktrees off `main`, one PR per track, each through a code-review → fix → verify loop before merge. Tracks are file-disjoint by design (KTD15); do not edit shared docs (`CLAUDE.md`, the backlog) inside a track — capture learnings post-merge.
- **Tail ownership:** After all four PRs merge, the batch owner updates the backlog doc and captures solutions docs; that tail is outside the individual track PRs.

---

## Product Contract

### Summary

One batch plan governing four parallel tracks: make migration CI real by seeding the prod-verified baseline and replaying only post-baseline deltas; move infographics from Gemini to Seedream conditioned on brand reference images with a probe-gated overlay fallback; harden the agent-video pipeline (accept-partial-and-stitch on both UI and agent surfaces, stitch-failure recovery, worker heartbeat, per-scene status parity for the agent, refund-failure alerting into a staff-only ops-alerts surface); and produce the #343 voice re-key plan document.

### Problem Frame

The `migrations-fresh-replay` CI job and its REVOKE security probe have never executed — a filename gate self-skips and reports SUCCESS, and the premise of issue #315 (rename 7 legacy files) cannot fix it: no migration creates the foundational tables (`runs`, `publishers`, `content_outputs`, …); they exist only in the hand-built `supabase/baseline/` dump, and pre-baseline deltas cannot replay on top of that baseline either. Infographics still generate on `google/gemini-3-pro-image-preview` with no brand conditioning, in three drifting copies (wizard, pipeline inline, refine). The agent-video pipeline shipped with four acknowledged follow-ups: partial-terminal videos are held at `rendered` with no accept affordance (and `stitching → failed` is a dead-end with no recovery), the watchdog relies solely on a 10-minute timestamp, the agent cannot see per-scene render status the UI already shows, and refund failures are log-only — a failure class that has previously gone unnoticed for months (616 unrefunded generations). Finally, `resolveAutomationVoice` keys the cloned voice on `publisher_id`, leaking the staff triggerer's personal voice into client work; that fix needs its own plan before code.

### Requirements

**Track 1 — CI migration replay (#315, reshaped)**

- R1. On every migration-touching PR, CI builds a fresh database from `supabase/baseline/` plus the post-baseline migrations in `supabase/migrations/` and fails on any error.
- R2. The REVOKE probe (`scripts/compliance/revoke-probe.sql`) runs against that database and is proven both ways: a seeded violation turns the job red; the clean tree is green.
- R3. `supabase/migrations/` contains only replayable post-baseline deltas; pre-baseline files are archived (not deleted), and `PREPARED_set_workspace_id_not_null.sql` is relocated so no tooling can ever auto-apply it.
- R4. The false claims in the workflow and probe headers are corrected, and `docs/WORKSPACE-MODEL.md`'s pointer to the PREPARED file is updated.

**Track 2 — Native infographics on Seedream (#346)**

- R5. All three infographic call sites — wizard (`generate-infographic.ts`), agent/automation (`pipeline.ts` inline block), and refine route — generate via Seedream (`seedream-5-0-260128`) through one shared renderer; the Gemini infographic path is retired.
- R6. Reference images follow the existing `loadClientImageBranding` policy: uploads only when any exist, scraped fallback (YouTube-ranked last) otherwise, empty-safe when the run has no workspace or no assets.
- R7. When a brand kit exists, its palette directive takes precedence over the storyboard's AI-invented `design_specs.color_palette`.
- R8. The wizard billing contract is preserved (refund on every post-deduct failure), and Seedream moderation rejections surface as an actionable client error, not a generic 500.
- R9. A live probe (text legibility + size/ratio parameter support) runs before the build commits to an arm; if in-image text is clearly illegible, the build pivots to the overlay architecture (text-free Seedream field + sharp-drawn section text), per the operator's decision.
- R10. `infographic_image` metadata records the Seedream model id and which reference tier was used (`uploaded` / `scraped` / `none`).

**Track 3 — Agent-video follow-ups (PR #386 tail)**

- R11. A partial-terminal item (`video_status='rendered'` with ≥1 failed scene) can be accepted and stitched from its completed scenes, from both the SmartAssembly UI (with a confirmation stating the failed scenes are dropped for good) and agent chat.
- R12. Accepting partial records durable provenance (dropped scene indexes, actor, timestamp — and, when the actor is the agent, the triggering human message id from `agent_tasks`, so every agent-initiated accept/retry is auditable back to an identifiable human instruction) that the feed, SmartAssembly, and the agent tool can all surface.
- R13. Stitch failure is recoverable: an item that failed at stitch but still has completed clips returns to `rendered` with a retry-stitch affordance — accept-partial must not lead into a dead-end state.
- R14. `get_video_assembly` returns per-scene `renderStatus`/`error`/clip presence plus item-level aggregates and an explicit assembly state, produced by the same serializer the status route uses so the two surfaces cannot drift.
- R15. The stitch worker heartbeats while a job runs; the watchdog is two-mode — heartbeat-staleness once a heartbeat has been seen for a job, the existing `stitchStartedAt` 10-minute rule otherwise — so the app runs correctly against a heartbeat-less worker until the operator's manual Railway deploy.
- R16. Refund failures write deduplicated alerts to a new generic `ops_alerts` table (best-effort — the write can never mask or break the refund path) and surface staff-only in Mission Control with ack/resolve.

**Track 4 — Voice re-key plan (#343, plan only)**

- R17. Deliverable is `docs/plans/2026-07-19-002-feat-workspace-voice-rekey-plan.md`, implementation-ready, covering: the workspace-scoped voice migration, re-keying `resolveAutomationVoice`, folding voice into `loadBrandIdentity`, fixing the actor-keyed `created_by` filters in `resolveNarrationVoiceId` and avatar voice validation, both provider families (DashScope clones + ElevenLabs slugs), and sequencing ahead of #344. No implementation in this batch.

**Batch**

- R18. Tracks execute in separate worktrees with disjoint file sets and land as four independent PRs, each through a review → fix → verify loop.

### Scope Boundaries

**Deferred to Follow-Up Work**

- Publish-path *enforcement* of the partial-accept marker (this batch surfaces it; blocking or warning at publish is a follow-up).
- Auto-closing an ops alert when a later refund succeeds (v1 is manual ack/resolve; the dedupe upsert keeps a still-firing alert visibly fresh).
- Any workspace-visible "credits pending correction" state for an unresolved refund failure (customer-trust question, operator's call later).
- Heartbeats for queued-but-not-started worker jobs (the sequential queue can legitimately hold a job >10 min under backlog; the in-flight dedupe absorbs watchdog re-POSTs meanwhile).
- A stitch-completion push into the agent conversation (the agent's completion signal is polling `get_video_assembly` on a later turn).
- Wiring `reportRefundFailure()` into the two Track-2-owned refund sites (the content and refine routes' `ctx.refundCredits` failure paths) — a small follow-up after Tracks 2 and 3 both merge, excluded from U13 to preserve worktree file-disjointness.
- #345 (vision-scoring scraped assets) and #347 (graphics polish) — sequenced after the operator judges #346 with real uploads.

**Outside this batch's identity**

- Agent visibility into `ops_alerts` or Mission Control (cross-workspace staff data; the workspace-scoped agent gets failure context via per-scene `error` strings only).
- #343 implementation (this batch only plans it) and #344 (legacy brand-kit retirement).
- Any change to the wizard's video path (standing operator directive: untouched until #370's own dogfood).

---

## Planning Contract

### Key Technical Decisions

**Track 1**

- KTD1. **Full restructure, not renames.** Archive all pre-baseline migrations to `supabase/migrations-archive/` (git mv, history preserved); `supabase/migrations/` keeps only deltas whose effects post-date the baseline capture (starting point: `POST_BASELINE_MIGRATIONS` in `__tests__/integration/global-setup.ts` — the two sets diverge today, so U1 reconciles per file). The rewritten CI job mirrors the proven `integration.yml` harness: `pgvector/pgvector:pg17` service container, psql ≥ 17.6 (the baseline's `\restrict` meta-commands require it), seed `supabase/baseline/0000_supabase_prelude.sql` + `0001_public_schema.sql`, apply every remaining `supabase/migrations/*.sql` in filename order, run the REVOKE probe, fail on any returned row. The filename gate is deleted. Rationale: renames alone leave CI permanently red (no foundational DDL exists in migrations), and `supabase start`-based replay can't ingest the prelude/`\restrict`. This changes what the job certifies — "post-baseline deltas apply cleanly to the prod-verified baseline," not "migrations build the world" — which is the only honest guarantee available.
- KTD2. **`PREPARED_set_workspace_id_not_null.sql` moves to `supabase/prepared/`**, never renamed into the timestamp pattern — a timestamped copy would be *applied* on every fresh replay, enforcing NOT NULLs prod doesn't have. Its `docs/WORKSPACE-MODEL.md` pointer moves with it.
- KTD3. **Probe findings are fixed with new migrations only.** Editing an already-applied migration file is a silent no-op in prod (the camera-move trap). Each fix re-asserts the full `REVOKE ... FROM PUBLIC, anon, authenticated; GRANT ... TO service_role` footer. Before archiving, probe prod `supabase_migrations.schema_migrations` for the 7 legacy filenames (informational — hand-run-era files are expected untracked; nothing in this repo runs `db push`, so archiving is safe either way).

**Track 2**

- KTD4. **One shared renderer** (`src/lib/content/infographic-image.ts`) consumed by all three call sites. The wizard and pipeline implementations are already near-duplicates drifting apart; migrating only one site would ship brand refs to the path least able to use them (the wizard) while the agent path — the one with `client_workspace_id` — stayed on Gemini.
- KTD5. **Reuse `loadBrandIdentity(..., { withImageBranding: true })`** for refs + palette directive; do not rebuild selection. It already implements uploads-first/scraped-fallback/empty-safe with 1h signed URLs (≤4 refs) that pass Seedream's SSRF allowlist.
- KTD6. **Probe-gated arm selection (operator decision).** Arm A: Seedream renders the full infographic including text. Arm B (auto-fallback if the probe shows clearly illegible text): Seedream renders a text-free branded visual field and sharp draws the section text, mirroring `render-native-graphic.ts`'s `overlaySlideText` philosophy ("the words are drawn by the overlay, never by the model"). The probe also settles the size question — the repo's Seedream contract is the `'2K'` keyword + separate `ratio` field (never `aspect_ratio`, never pixel strings without verification); refs go in `image: [urls]` (BytePlus silently ignores unknown fields with HTTP 200, so only visual A/B proves consumption).
- KTD7. **`callOpenRouterImageGen` stays** — GPT Image 2 (AI Images) consumes it. Only the three infographic call sites migrate off it.

**Track 3**

- KTD8. **Accept-partial is a new lib chokepoint + sibling route, not a flag on `approve-render`.** `src/lib/agent/video/accept-partial.ts`: take the `agent-video-render:{id}` advisory lock, re-verify `review_status='approved'` + `video_status='rendered'` + ≥1 failed scene, stamp provenance into `runs.metadata.agent_video` (under the lock, via `patchAgentVideoMeta`), CAS `rendered → stitching` (today's `triggerStitch` marks `stitching` with a plain update — the user-facing accept needs the CAS), then dispatch the stitch POST. `reconcileAgentVideoScenes` cannot host this (its idempotency guard skips items not in `rendering`/`storyboarding`), and `approve-render`'s carefully-tested 409 matrix stays untouched. Lock-refused → 409 "render in progress" (the accept-during-retry case); CAS loser → idempotent no-op (double-click). The worker's `inFlight` set already dedupes the POST layer, and `triggerStitch` already filters to completed scenes with clips.
- KTD9. **One agent tool, `resolve_partial_video(content_output_id, action: 'retry_failed' | 'accept_partial', confirm)`**, calling the same lib functions as the routes. Rationale: the agent already commits paid renders via `review_content` approve (drain-cron pickup) yet has no verb on a partial — retry parity must ship with accept-partial or the agent's only action on a partial is the degrading one. `confirm: true` is required; the tool description instructs it may only be called when the human explicitly chose in chat; regulated workspaces refuse (consistent with `review_content`); not in `GATED_TOOLS` (accept spends nothing; retry spends exactly what the existing human-approved flow spends). Standard executor rules: `resolveWorkspaceActor` re-run per call with `requireOnboarded`, attribution to `agent_tasks.triggered_by`, `executeAgentTool` re-check.
- KTD10. **A shared scene-status serializer** (`src/lib/agent/video/scene-status.ts`) feeds both the status/assembly routes and `executeGetVideoAssembly` — key-set parity by construction, the same pattern as `allowedCameraKeys`. It reads the `runs.storyboard` jsonb (what stitch/retry act on; ≤60s stale vs gen rows), exposes an explicit `assemblyState` (`draft | rendering | partial_held | stitching | completed | failed`) so the model never infers "partial_held" from `rendered + failures`, preserves the reconciler's decision-grade error strings verbatim, and never presents transient heal states (`submitted` within the 5-min grace, a just-requeued `queued`) as terminal.
- KTD11. **Heartbeat is a dedicated column the worker already has the access pattern for.** `content_outputs.stitch_heartbeat_at` (nullable timestamptz, own migration): while a job runs, the worker PATCHes it every ~60s through the same service-role PostgREST path as its completion report, filtered `video_status=eq.stitching` — a single-column atomic write needing no advisory lock, no new endpoint, and no `runs.metadata` coupling (which the worker must never write; that read-modify-write is only safe under the app's advisory lock). The lifecycle has an explicit writer at every boundary: the worker's completion/failure PATCH nulls it; the app nulls it in the same update that stamps `stitchStartedAt` and flips to `stitching` (both `triggerStitch` and the accept-partial CAS), so a re-stitch can never inherit a stale heartbeat; watchdog reclaim also clears it. `reclaimStalledStitches` is two-mode per R15: column non-null → reclaim only when older than `STITCH_HEARTBEAT_STALE_MS` (~3 min); null → the existing `stitchStartedAt` > 10 min rule (covers both the heartbeat-less worker until the manual Railway deploy AND the pre-DDL window — the worker treats a failed heartbeat PATCH as best-effort and never fails the job on it). Clock note: the worker stamps its own clock; NTP drift between Railway and Postgres is seconds against a 3-minute threshold. This supersedes the earlier webhook-endpoint sketch — the endpoint added a bearer attack surface, lease contention, and a heartbeat-clearing lifecycle with no possible writer; the column design dissolves all three. Acceptance criterion: a slow-but-alive job is no longer reverted at 10 minutes (the silent duplicate-stitch cycle the CAS'd completion PATCH currently absorbs).
- KTD12. **`ops_alerts` is a generic staff table with dedupe-upsert, fed by one helper.** Schema: `kind text` (no CHECK — evolving vocabulary, the `camera_move` precedent), `dedupe_key text`, `message`, `context jsonb`, `occurrence_count`, `first_seen_at`/`last_seen_at`, `status ('open'|'acked'|'resolved')`, `resolved_by`/`resolved_at`, `UNIQUE (kind, dedupe_key)`. Posture per repo law: RLS `SELECT` to `authenticated` gated on `is_staff(auth.uid())` only; writes service-role; explicit REVOKEs trimming `anon` entirely and `authenticated` to SELECT (default privileges otherwise grant TRUNCATE, which RLS does not police); not in the realtime publication. A single `reportRefundFailure()` helper (best-effort, try/catch, preserves the existing `console.error` + `false` return) is wired into `refundVideoCredits`, `refundAvatarCredits`, and the four inline `rpc('refund_credits')` story-studio sites. Code tolerates a missing table so deploy-before-DDL is safe. Mission Control gets a separate ops-alerts panel (own loader in `src/lib/mission-control/ops-alerts.ts`), not a fourth exception lane — alerts are not all workspace-attributable.
- KTD13. **Stitch-failure recovery ships before/with accept-partial.** A reconcile-pass rule flips `video_status='failed'` back to `rendered` (`video_stage: 'stitch failed — retry available'`) when the failure was at stitch (worker-stamped `video_stage` prefix + ≥1 completed clip present), distinguishing it from all-scenes-render-failed items which stay `failed`. SmartAssembly gains a retry-stitch affordance on that state. Without this, the new accept button leads into a dead-end.

**Track 4 & batch**

- KTD14. Track 4 produces only the plan document, authored to this repo's plan conventions, grounded in the research already gathered (two voice systems, the `brand_kits` two-population reality, the Brand-RAG precedent framing: *the workspace is the tenancy boundary; `publisher_id` is an operator identity, never a brand identity*).
- KTD15. **Worktree file-disjointness:** Track 1 owns `supabase/` + `.github/workflows/` + `scripts/compliance/` + `__tests__/integration/global-setup.ts`; Track 2 owns `src/lib/content/` + `src/lib/automation/pipeline.ts` + the two runs routes + `scripts/probe-seedream-infographic.ts`; Track 3 owns `src/lib/agent/video/` + `src/lib/credits/` + `src/lib/ops/` + `stitch-worker/` + Mission Control + the workspace video routes + `src/lib/agent/{agent-tools,tool-definitions}.ts`; Track 4 owns one new doc. Known exception: Track 3 adds two new migration files under `supabase/migrations/` (add-only — no conflict with Track 1's moves; whichever of Tracks 1/3 merges second rebases before trusting its CI evidence). No track edits `CLAUDE.md` or the backlog.

### High-Level Technical Design

Batch shape — four worktrees, no cross-track dependencies:

```mermaid
flowchart TB
  M[main] --> W1[worktree: ci-315-fresh-replay<br/>PR 1]
  M --> W2[worktree: feat-346-seedream-infographic<br/>PR 2]
  M --> W3[worktree: feat-386-followups<br/>PR 3]
  M --> W4[worktree: plan-343-voice-rekey<br/>PR 4]
  W1 --> R[each: review → fix → verify → merge]
  W2 --> R
  W3 --> R
  W4 --> R
```

Rewritten fresh-replay pipeline (Track 1):

```mermaid
flowchart TB
  A[PR touches supabase/** or scripts/compliance/**] --> B[pgvector/pgvector:pg17 service]
  B --> C[psql >= 17.6: seed baseline 0000 prelude + 0001 public schema]
  C --> D[apply supabase/migrations/*.sql in filename order]
  D -->|any error| X[job RED]
  D --> E[psql -f scripts/compliance/revoke-probe.sql]
  E -->|any row returned| X
  E -->|empty| G[job GREEN]
```

Agent-video lifecycle after Track 3 (new transitions marked):

States are the real `video_status` values; the partial hold and the stitch-failure flavor are distinguished by `video_stage` and per-scene status, not separate states.

```mermaid
stateDiagram-v2
  state "rendered (video_stage: partial hold vs awaiting stitch)" as rendered
  state "failed (all scenes failed, or video_stage 'stitch failed:')" as failed
  storyboarding --> rendering: approve-render (human)
  rendering --> stitching: all scenes completed, none failed
  rendering --> rendered: settled, >=1 completed, >=1 failed (held)
  rendering --> failed: all scenes failed
  rendered --> rendering: retry failed scenes (route or agent tool)
  rendered --> stitching: NEW accept partial (CAS + provenance stamp)
  stitching --> completed: worker PATCH (CAS on stitching)
  stitching --> failed: worker reportFailure
  stitching --> rendering: watchdog reclaim (two-mode heartbeat-aware, else stitchStartedAt > 10min)
  failed --> rendered: NEW recovery rule (stitch-failed + clips exist)
```

---

## Implementation Units

Unit Index:

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Restructure the migrations tree | `supabase/migrations*`, `supabase/prepared/`, `docs/WORKSPACE-MODEL.md` | — |
| U2 | Rewrite the fresh-replay workflow | `.github/workflows/migrations-fresh-replay.yml`, `scripts/compliance/revoke-probe.sql` | U1 |
| U3 | Prove the probe both ways; fix findings | new `supabase/migrations/*.sql` as needed | U2 |
| U4 | Live Seedream infographic probe | `scripts/probe-seedream-infographic.ts` | — |
| U5 | Shared infographic renderer | `src/lib/content/infographic-image.ts` | U4 |
| U6 | Migrate the three call sites; retire Gemini | `generate-infographic.ts`, `pipeline.ts`, refine route | U5 |
| U7 | Track-2 tests | `__tests__/lib/content/infographic-image.test.ts` | U5, U6 |
| U8 | Stitch-failure recovery | `src/lib/agent/video/{render-scenes,stitch}.ts`, `SmartAssembly.tsx` | — |
| U9 | Accept-partial chokepoint + route + UI | `src/lib/agent/video/accept-partial.ts`, new route, `SmartAssembly.tsx` | U8 |
| U10 | Agent tool `resolve_partial_video` | `tool-definitions.ts`, `agent-tools.ts` | U9 |
| U11 | Shared scene-status serializer (context parity) | `src/lib/agent/video/scene-status.ts`, status/assembly routes, `agent-tools.ts` | U9 (partialAccept shape) |
| U12 | Stitch-worker heartbeat + two-mode watchdog | `stitch-worker/src/*`, heartbeat migration, `stitch.ts` | — |
| U13 | `ops_alerts` migration + refund-failure wiring | new migration, `src/lib/ops/report-refund-failure.ts`, refund helpers | — |
| U14 | Mission Control ops-alerts panel | `src/lib/mission-control/ops-alerts.ts`, panel component, ack route | U13 |
| U15 | Author the #343 voice re-key plan doc | `docs/plans/2026-07-19-002-feat-workspace-voice-rekey-plan.md` | — |

### Track 1 — worktree `ci-315-fresh-replay`

### U1. Restructure the migrations tree

- **Goal:** `supabase/migrations/` contains only post-baseline deltas; historical files are archived; the PREPARED cutover file can never auto-apply.
- **Requirements:** R3, R4 (partial).
- **Files:** `supabase/migrations/` → `supabase/migrations-archive/` (git mv all files that predate the 2026-07-14 baseline, including the 6 dash-dated files); `supabase/migrations/PREPARED_set_workspace_id_not_null.sql` → `supabase/prepared/` with a short `supabase/prepared/README.md`; `docs/WORKSPACE-MODEL.md` (pointer at line ~163); a `supabase/migrations-archive/README.md` explaining why the archive exists and pointing at `supabase/baseline/README.md`.
- **Approach:** The keep/archive split is decided **per file, not by date sort** — the naive "on/after `20260714_drop_document_chunks.sql`" rule is factually wrong: five files dated on/after that cutoff are absent from `POST_BASELINE_MIGRATIONS` (`20260714_social_connections_client_dimension.sql`, `20260714_workspace_cost_ledger.sql`, `20260715_add_text_post_format_spec.sql`, `20260718_add_runs_storyboard.sql`, `20260718_agent_video_block_client_writes.sql`), and `20260714_add_gemini_omni_flash.sql` sorts before it despite being hand-applied on the capture date. For each 20260714-dated and each divergent file, determine from prod evidence (file header, `information_schema` probe) and the baseline dump's contents whether its effect is already inside the baseline: keep only files whose effects post-date the dump; archive the rest. Known concrete case: `20260714_social_connections_client_dimension.sql` re-adds a constraint name the dump already contains (`social_connections_publisher_workspace_platform_key`) with no guard — replaying it errors 42710 under `ON_ERROR_STOP`, so it must be archived (or guarded) for U2 to go green. Update `POST_BASELINE_MIGRATIONS` to the final keep-set before U2 runs, and record the per-file adjudication in the PR description. Also run one informational probe against prod `supabase_migrations.schema_migrations` for the 7 legacy filenames (expected untracked).
- **Patterns to follow:** `supabase/baseline/README.md` is the authoritative statement of why replaying historical deltas is impossible; quote it in the archive README.
- **Test scenarios:** Test expectation: none — file moves with no behavioral surface; U2's CI run and the integration suite are the proof.
- **Verification:** `npm run test:integration` still passes locally (global-setup's curated list still resolves); `git log --follow` shows history preserved on a sampled moved file.

### U2. Rewrite the fresh-replay workflow

- **Goal:** The CI job actually replays baseline + deltas and runs the REVOKE probe on every relevant PR.
- **Requirements:** R1, R2 (mechanism), R4.
- **Files:** `.github/workflows/migrations-fresh-replay.yml` (rewrite); `.github/workflows/unit.yml` (new — the extracted unit-test job); `scripts/compliance/revoke-probe.sql` (header comment only); `__tests__/integration/global-setup.ts` (replace the hardcoded `POST_BASELINE_MIGRATIONS` list with a directory glob — **mandatory, not optional**, so the integration suite and the replay stay keyed to the same migration set and future migrations like U13's are picked up automatically).
- **Approach:** Mirror `integration.yml`'s proven harness (service container `pgvector/pgvector:pg17`, psql ≥ 17.6 install step for `\restrict`): seed `supabase/baseline/0000_supabase_prelude.sql` then `0001_public_schema.sql`, apply `supabase/migrations/*.sql` in sorted order with `ON_ERROR_STOP`, run `psql -At -f scripts/compliance/revoke-probe.sql` and fail on any output row. Delete the filename-gate step entirely. The current workflow also carries the repo's **only** unit-test CI job (the `vitest` job its header calls "the hard gate") — extract that job FIRST into `.github/workflows/unit.yml` triggered on `src/**` + `__tests__/**`, then narrow fresh-replay's `pull_request` paths filter to `supabase/**`, `scripts/compliance/**`, and the workflow file itself. The replay tax leaves app PRs and no PR loses its unit-test gate. Correct the workflow's false header claim (the dash-dated files never held the foundational tables) and the probe header's "does not currently run in CI" note.
- **Patterns to follow:** `.github/workflows/integration.yml` (the baseline-seeding steps and psql version pin).
- **Test scenarios:** Covered by U3's red/green proof — the workflow's behavior is only observable in Actions.
- **Verification:** The job runs (not skipped) on the PR and is green on the restructured tree.

### U3. Prove the probe both ways; fix what the first real run surfaces

- **Goal:** The probe demonstrably fails on a violation, and the clean tree is green — a green check must mean something.
- **Requirements:** R2.
- **Dependencies:** U2.
- **Files:** A temporary violation migration (pushed, observed red, then reverted — never merged); new `supabase/migrations/20260719_*.sql` files for any genuine findings.
- **Approach:** Push a commit adding a migration that creates a SECURITY DEFINER function without the REVOKE footer; confirm the job goes red; revert. Then triage genuine findings from the first clean-tree run: each fix is a NEW migration carrying the full `REVOKE ... FROM PUBLIC, anon, authenticated; GRANT ... TO service_role` footer (KTD3), committed with a `PENDING PROD APPLICATION` header for the operator. Expect default-privilege findings on functions created after `20260624_001_revoke_legacy_definer_grants.sql`.
- **Test scenarios:** The red/green Actions runs are the test. For each fix migration: the replay stays green with it applied.
- **Verification:** Links to both Actions runs (red proof, green final) in the PR description; any fix migrations listed for the operator to hand-run.

### Track 2 — worktree `feat-346-seedream-infographic`

### U4. Live Seedream infographic probe

- **Goal:** Settle the two empirical unknowns before building: in-image text legibility on a text-dense infographic prompt, and which size/ratio parameters `seedream-5-0-260128` accepts for the wizard's five ratios.
- **Requirements:** R9.
- **Files:** `scripts/probe-seedream-infographic.ts` (run with `npx tsx`, env keys from `.env.local`; outputs image URLs + notes, committed as a script, results pasted in the PR).
- **Approach:** At least THREE real `GENERATE_INFOGRAPHIC_PROMPT` renders at 9:16 spanning text densities (sparse-label, mid, stat-heavy), with the legibility pass/fail bar written into the script BEFORE any result is viewed — any clearly-illegible sample fails Arm A. A sample of one on a high-variance property (diffusion in-image text) would let a lucky render commit the build against the codebase's contrary prior (the carousel path categorically refused model-drawn words). Plus size-variant calls (via the `'2K'` + `ratio` contract from `docs/solutions/integration-issues/seedream-5-0-size-keyword-ratio-parameter-format.md`). Include a with-refs vs without-refs pair (BytePlus silently ignores unknown fields — only visual A/B proves the `image: [urls]` array is consumed). Record the arm decision (KTD6) in the PR description.
- **Test scenarios:** Test expectation: none — this is an evidence-gathering script, not product code.
- **Verification:** Probe images + the recorded Arm A/B decision attached to the PR.

### U5. Shared infographic renderer

- **Goal:** One `generateInfographicImage()` implementing prompt build, brand-ref conditioning, Seedream call, storage upload, and provenance metadata.
- **Requirements:** R5 (renderer), R6, R7, R8 (error mapping), R10.
- **Dependencies:** U4 (arm decision).
- **Files:** `src/lib/content/infographic-image.ts` (new); touches `src/lib/ai/infographic-prompts.ts` (palette-precedence + text-suppression additions); reuses `src/lib/ai/seedream.ts` (`generateSingleImage`, `downloadAndReupload`), `src/lib/brand/brand-identity.ts` (`loadBrandIdentity(..., { withImageBranding: true })`).
- **Approach:** Input: graphic structure, news title/summary, ratio, `clientWorkspaceId | null`, service client, style guidance. Refs + `paletteDirective` from `loadBrandIdentity` when a workspace is present (empty-safe; R6); palette precedence per R7 (brand directive replaces the storyboard palette block in the prompt when present). Positive-prompt suppression of *stray* text/captions (Seedream has no working `negative_prompt`). Seedream returns a CDN URL → `downloadAndReupload` into the existing `infographics` bucket path shape `{runId}/v{n}.{ext}` — decide the upload client deliberately (the wizard currently uses the user RLS client; the shared renderer takes a client parameter so the pipeline path can pass service-role). Map the moderation-error family from `generateSingleImage`'s thrown 400s to a typed result the routes can turn into an actionable 4xx (R8). Return `{ imageUrl, storagePath, model: SEEDREAM_MODEL, refTier: 'uploaded'|'scraped'|'none', promptUsed }`. Arm B (if U4 so decided): the prompt asks for a text-free branded visual field and a sharp compositing step draws section text — mirror `overlaySlideText` in `src/lib/content/render-native-graphic.ts`.
- **Patterns to follow:** `render-native-graphic.ts` (ref passing, sharp usage), `hero-image.ts` (Seedream size contract), `client-image-branding.ts` (never-throw branding).
- **Test scenarios:** workspace with uploads → refs are the uploads and `refTier: 'uploaded'`; workspace with only scraped → `refTier: 'scraped'`; no workspace / no assets → no refs, `refTier: 'none'`, generation proceeds; brand palette present → prompt contains the brand directive, not the storyboard palette; moderation 400 from Seedream → typed moderation result (no throw-through); upload failure → error propagates so callers refund.
- **Verification:** `npx vitest run __tests__/lib/content/infographic-image.test.ts` green.

### U6. Migrate the three call sites; retire Gemini

- **Goal:** Wizard, agent/automation, and refine all render infographics through the shared renderer; no infographic call site references the Gemini model.
- **Requirements:** R5, R8.
- **Dependencies:** U5.
- **Files:** `src/lib/content/generate-infographic.ts` (becomes a thin caller preserving `ctx.refundCredits` on every failure and the `infographic_image` jsonb shape); `src/lib/automation/pipeline.ts` (~lines 460–530 — delete the duplicated inline block, call the shared renderer; add `client_workspace_id` to the run select if absent); `src/app/api/runs/[id]/content/route.ts` (maxDuration only); `src/app/api/runs/[id]/content/refine/route.ts` (refine path calls the shared renderer; old Gemini-era `prompt_used` values flow through unchanged).
- **Approach:** `callOpenRouterImageGen` stays (GPT Image 2 consumer — KTD7); after migration, grep confirms zero infographic references to `google/gemini-3-pro-image-preview`. `infographic_image.model` now records the Seedream id; add `ref_tier`. Keep `intakeAfterGeneration` / compliance intake untouched. Set `maxDuration = 300` on both the wizard content route (currently 120) and the refine route (currently none) — Seedream's 90s-timeout×3-retries worst case exceeds 270s, and `/api/ai-images` sets the 300s precedent for Seedream-class latency; a killed function after `deduct_credits` is the documented deduct-first crash window.
- **Test scenarios:** wizard path: renderer failure → `ctx.refundCredits` called and 500 returned; refine on a legacy Gemini-era row → renders via Seedream without error; pipeline path: run with `client_workspace_id` passes it through to the renderer; moderation result → actionable 4xx with refund (wizard), graceful automation failure (pipeline).
- **Verification:** `npm run test:run` green; `grep -r "gemini-3-pro-image" src/` returns only non-infographic hits (or none).

### U7. Track-2 tests

- **Goal:** The renderer and call-site behaviors above are pinned by Vitest suites.
- **Requirements:** R5–R8, R10.
- **Dependencies:** U5, U6.
- **Files:** `__tests__/lib/content/infographic-image.test.ts` (new); extend `__tests__/lib/content/client-image-branding.test.ts` only if selection behavior changed (it should not).
- **Approach:** Mirror `client-image-branding.test.ts`'s hand-rolled chainable Supabase mock. The scenarios are enumerated in U5/U6; this unit exists so test authoring is not squeezed out of the feature units.
- **Test scenarios:** As listed in U5 and U6.
- **Verification:** `npm run test:run` green.

### Track 3 — worktree `feat-386-followups`

### U8. Stitch-failure recovery

- **Goal:** `stitching → failed` is no longer a dead-end when completed clips exist.
- **Requirements:** R13.
- **Files:** `src/lib/agent/video/render-scenes.ts` or `stitch.ts` (the recovery rule, in the reconcile/drain pass); `src/components/video-assembly/SmartAssembly.tsx` (retry-stitch affordance); `src/lib/agent/video/__tests__/{stitch,render-scenes}.test.ts` (updates — these pin current behavior and will need extending, not bypassing).
- **Approach:** Recovery condition: `video_status='failed'` AND `video_stage` carries the worker's `stitch failed:` prefix AND ≥1 section has `render_status='completed'` with a `clip_url` — distinguishes stitch failure from all-scenes-render-failed (which stays `failed`). Flip back to `rendered` with `video_stage: 'stitch failed — retry available'` under the advisory lock. The retry-stitch action re-enters the same accept/stitch chokepoint (U9) for partials, or plain `triggerStitch` for clean items.
- **Test scenarios:** stitch-failed item with clips → reverted to `rendered` on the next reconcile; all-scenes-failed item → stays `failed`; reverted item → stitch can be re-triggered and completes; the recovery rule is idempotent across ticks.
- **Verification:** `npx vitest run src/lib/agent/video/__tests__` green.

### U9. Accept-partial chokepoint + route + UI

- **Goal:** A held partial can be accepted and stitched from completed scenes, race-safe and provenance-stamped, from SmartAssembly.
- **Requirements:** R11 (UI arm), R12.
- **Dependencies:** U8.
- **Files:** `src/lib/agent/video/accept-partial.ts` (new lib chokepoint per KTD8); `src/app/api/w/[workspaceId]/video/[id]/accept-partial/route.ts` (new, mirroring `approve-render`'s auth shape incl. `requireOnboarded`); `src/components/video-assembly/SmartAssembly.tsx` (button beside "Retry N failed scenes", confirmation dialog: "the N failed scenes will be dropped for good"; distinguish the `rendered` vs `completed` top-bar badge); route test mirroring `approve-render/route.test.ts`'s mock pattern.
- **Approach:** Per KTD8. Provenance stamp: `runs.metadata.agent_video.partialAccept = { droppedIndexes, acceptedBy, acceptedAt }`; reflect in `video_stage` (e.g. `stitched (7/9 scenes)`) post-completion. Before repeating SmartAssembly's "any charge for it is refunded" copy in the dialog, verify it holds for both charge-failed and provider-failed scene variants.
- **Test scenarios:** accept on `rendered`+failures+approved → CAS to `stitching`, provenance stamped, stitch POSTed; accept on clean `rendered` (no failures) → 409; accept on `rendering`/`stitching`/`completed`/`published` → 409; concurrent retry (lock held by `renderApprovedScenes`) → 409 "render in progress"; double-click → second request loses the CAS, idempotent no-op; stitch failure after accept → recoverable via U8's rule; actor attribution recorded from the authenticated human.
- **Verification:** `npx vitest run src/app/api/w/**/accept-partial` green; manual: a real partial in a dev workspace accepts, stitches, and the feed shows the partial marker.

### U10. Agent tool `resolve_partial_video`

- **Goal:** The agent can retry failed scenes or accept-partial on the human's explicit instruction — action parity with the UI.
- **Requirements:** R11 (agent arm), R12.
- **Dependencies:** U9.
- **Files:** `src/lib/agent/tool-definitions.ts` (definition + name union + status label); `src/lib/agent/agent-tools.ts` (executor + dispatch); executor tests.
- **Approach:** Per KTD9. `action: 'retry_failed'` maps to the same requeue path the `approve-render` retry uses; `'accept_partial'` calls the U9 chokepoint. `confirm !== true` → refusal message telling the model to ask the human. Regulated workspace → refusal (mirror `review_content`'s check). When the actor is the agent, the provenance stamp additionally records the triggering human message id (from the `agent_tasks` context) — a model-asserted `confirm` flag is not consent evidence on its own, so every agent-initiated accept/retry must be auditable back to the human instruction that prompted it. Tool result messages state asynchrony ("stitch started — check the assembly later"); never block waiting.
- **Test scenarios:** missing/false `confirm` → refused, no side effect; regulated workspace → refused; retry action on a partial → requeues only failed scenes; accept action → same observable effects as the U9 route; disabled via `agent_config.enabledTools` allowlist → `executeAgentTool` blocks it; attribution is `agent_tasks.triggered_by`, never the workspace creator; the provenance stamp differs between route-actor and agent-actor paths (the agent path carries the triggering human message id).
- **Verification:** `npm run test:run` green on the executor suite.

### U11. Shared scene-status serializer (context parity)

- **Goal:** The agent sees exactly the per-scene truth the UI sees, from one serializer.
- **Requirements:** R14.
- **Dependencies:** U9 — the `partialAccept` marker this serializer exposes must mirror the `runs.metadata.agent_video.partialAccept` shape U9 defines, verbatim; build or review the two together.
- **Files:** `src/lib/agent/video/scene-status.ts` (new); `src/app/api/w/[workspaceId]/video/[id]/status/route.ts` and `assembly/route.ts` (consume it); `src/lib/agent/agent-tools.ts` (`executeGetVideoAssembly` consumes it); parity test.
- **Approach:** Per KTD10. Per-scene: `index, title, duration, renderStatus, error, clipReady (boolean), narrationReady`; item: `reviewStatus, videoStatus, videoStage, assemblyState, counts {completed, failed, pending}`, `partialAccept` marker when present. `assemblyState` derivation is the single place the `partial_held` semantics live.
- **Test scenarios:** key-set equality between the status-route payload and the tool payload (assert equality, not overlap); `rendered`+failures → `assemblyState: 'partial_held'`; a `submitted` section within the heal grace → not presented as failed; error strings pass through verbatim; legacy `graphic_structure.sections` fallback still works in the executor.
- **Verification:** `npx vitest run src/lib/agent/video` green; a chat turn calling `get_video_assembly` on a partial names the failed scenes and their errors.

### U12. Stitch-worker heartbeat + two-mode watchdog

- **Goal:** The watchdog can tell "worker still alive on a long job" from "worker restarted," without a flag-day deploy.
- **Requirements:** R15.
- **Files:** `stitch-worker/src/server.ts` + `stitch-worker/src/storage.ts` (heartbeat interval during `processJob`, cleared in `finally`; completion/failure PATCHes null the column); `supabase/migrations/20260719_add_stitch_heartbeat.sql` (new — nullable `content_outputs.stitch_heartbeat_at timestamptz`, `PENDING PROD APPLICATION` header); `src/lib/agent/video/stitch.ts` (`reclaimStalledStitches` two-mode logic + clear on reclaim; `triggerStitch` nulls the column when stamping `stitchStartedAt`; the U9 accept-partial CAS does the same); watchdog tests.
- **Approach:** Per KTD11. The worker PATCHes `content_outputs?id=eq.X&video_status=eq.stitching` with `{stitch_heartbeat_at: <now>}` every 60s only while a job is actively processing (queued jobs do not heartbeat — deferred); the PATCH is best-effort (a missing column pre-DDL or a transient error never affects the job). No app endpoint exists. PR description carries the operator's Railway deploy step AND the migration hand-run step, and notes the app is correct against the old worker and the pre-DDL database meanwhile.
- **Test scenarios:** fresh heartbeat + `stitchStartedAt` 15 min old → NOT reclaimed; stale heartbeat (> `STITCH_HEARTBEAT_STALE_MS`) → reclaimed AND heartbeat cleared; column null (no heartbeat ever seen) → legacy 10-min rule applies; re-stitch after a failure → column is nulled by the stamp-time reset, so the fresh job starts in legacy mode; worker heartbeat PATCH against a non-`stitching` row → matches zero rows, no-op; reclaim still CASes `stitching → rendering` under the advisory lock.
- **Verification:** `npx vitest run` on the new suites; worker builds (`stitch-worker` `npm run build` or its Docker build) — deploy itself is the operator's step.

### U13. `ops_alerts` migration + refund-failure wiring

- **Goal:** Every `refund_credits`/refund-helper call site (grep-derived, not hand-enumerated) writes a deduplicated, staff-visible alert — except the two Track-2-owned routes, deliberately excluded for file-disjointness and wired in a small post-merge follow-up; the money path is never affected.
- **Requirements:** R16 (table + wiring).
- **Files:** `supabase/migrations/20260719_create_ops_alerts.sql` (new, `PENDING PROD APPLICATION` header); `src/lib/ops/report-refund-failure.ts` (new); `src/lib/credits/refund-video-credits.ts`, `src/lib/credits/refund-avatar-credits.ts`; the inline `rpc('refund_credits')` sites — `src/lib/story-studio/generate-image.ts`, `src/lib/story-studio/generate-motion-board.ts`, `src/lib/story-studio/drain-queued-shots.ts` (×2), `src/app/api/ai-images/route.ts` (×2), `src/app/api/ai-videos/route.ts`, `src/app/api/story-studio/shots/[id]/keyframe/route.ts`, `src/app/api/story-studio/shots/[id]/end-keyframe/route.ts`. (The content + refine routes are Track-2-owned — excluded here, wired in the post-merge follow-up.)
- **Approach:** Schema + posture per KTD12; copy the grants/RLS/REVOKE shape from `supabase/migrations/20260714_workspace_cost_ledger.sql` plus the TRUNCATE-revoke lesson. Helper: service-role upsert on `(kind, dedupe_key)` — insert or `occurrence_count + 1` + `last_seen_at = now()`; `kind: 'refund_failure'`, `dedupe_key` = the generation/shot id; `context` carries amount, user, table, error text. Wrapped in try/catch that swallows everything (including a missing table pre-DDL) after `console.error`. Alert fires on RPC error and thrown error ONLY — `-1` is the helpers' documented benign already-refunded idempotent result (webhook+poll races produce it legitimately), so alerting on it would flood staff with false alarms that the dedupe-upsert keeps permanently "fresh"; the mismatched-table silent-no-op class is prevented structurally by using the table-appropriate helper, not by sentinel inspection. Derive the wiring list by grep (`rg "refund_credits"`), never by hand — the motivating incident (616 unrefunded generations) argues the unwired site is where the next silent failure lives.
- **Test scenarios:** refund RPC error → alert upserted AND the helper still returns `false` with the original `console.error`; second identical failure → `occurrence_count` incremented, no new row; alert-write failure (table missing) → refund path unaffected, no throw; `-1` already-refunded sentinel → NO alert (benign idempotent no-op); a successful refund → no alert.
- **Verification:** `npx vitest run __tests__/lib/ops` green; migration replays green under Track 1's rewritten CI once both merge (filename sorts after the baseline set). The integration-suite gate for this unit is only meaningful after Track 1 merges (its globbed `global-setup` is what puts new migrations into the scratch DB) — if Track 3 merges first, that leg of verification defers to the first post-Track-1 run.

### U14. Mission Control ops-alerts panel

- **Goal:** Staff see open alerts in Mission Control and can ack/resolve them.
- **Requirements:** R16 (surface).
- **Dependencies:** U13.
- **Files:** `src/lib/mission-control/ops-alerts.ts` (loader: staff re-check, open-first ordering, per-status cap + true total — mirror `exceptions.ts`); `src/components/mission-control/OpsAlertsPanel.tsx` (new client component); `src/app/mission-control/page.tsx` (fetch + prop); `src/app/api/mission-control/ops-alerts/[id]/route.ts` (PATCH ack/resolve, staff-gated, stamps `resolved_by`/`resolved_at`); loader/route tests.
- **Approach:** Separate panel below the exception queue (KTD12 — not a fourth lane). Manual-only resolution in v1; the dedupe upsert keeps a still-firing alert's `last_seen_at` fresh so staleness is visible.
- **Test scenarios:** non-staff caller → loader returns empty / route 403; ack flips `open → acked` with attribution; resolve stamps `resolved_by`/`resolved_at`; ordering is open-first, newest `last_seen_at` first; cap respected with true total reported.
- **Verification:** `npm run test:run` green; panel renders with a seeded alert in dev.

### Track 4 — worktree `plan-343-voice-rekey`

### U15. Author the #343 voice re-key plan document

- **Goal:** An implementation-ready plan for re-keying voice from publisher to workspace, ready for a later sprint.
- **Requirements:** R17.
- **Files:** `docs/plans/2026-07-19-002-feat-workspace-voice-rekey-plan.md` (new — the only file this track touches).
- **Approach:** Ground it in the research already gathered: `resolveAutomationVoice` (`src/lib/automation/pipeline.ts:1000`) reads `brand_kits.cloned_voice_id` via `.eq('publisher_id', triggerer)` — the leak; `loadBrandIdentity`'s own header documents voice as the missing piece; the Phase-1 `video_config.voiceSlug` pattern is the precedent shape. The plan must cover: (a) the workspace-scoped voice link migration (attachment point: the workspace's brand kit, which already carries both `cloned_voice_id` and `video_config`); (b) both provider families — DashScope `VoiceConfig` (automation audio) and ElevenLabs slugs (narration/avatars) — in one resolved shape or a per-format rule; (c) re-keying `resolveAutomationVoice` and folding voice into `loadBrandIdentity`; (d) the two secondary actor-keyed leaks (`created_by.eq.{actor}` filters in `resolveNarrationVoiceId` and avatar voice validation — a workspace-configured custom voice currently resolves differently per triggerer); (e) `elevenlabs_voice_id` stays server-only; (f) sequencing strictly before #344, without doing #344's work (the 15+ legacy `.eq('publisher_id', …)` brand-kit readers must keep working); (g) framing: the workspace is the tenancy boundary; `publisher_id` is an operator identity, never a brand identity (the Brand-RAG precedent).
- **Test scenarios:** Test expectation: none — documentation deliverable.
- **Verification:** The doc passes a `ce-doc-review` pass and is committed on its own PR.

---

## Verification Contract

| Gate | Command / evidence | Applies to |
|---|---|---|
| Unit tests | `npm run test:run` (single file: `npx vitest run <path>`) | U5–U14 |
| Integration suite | `npm run test:integration` (baseline-seeded Postgres) | U1, U2, U13 |
| CI red/green proof | GitHub Actions runs linked in the PR: seeded violation → red; clean tree → green | U2, U3 |
| Live probe evidence | Probe images + arm decision + with/without-refs A/B in the PR description | U4, U5 |
| Live smoke | Dev-workspace walkthrough: accept a real partial → stitched output + marker in feed; `get_video_assembly` names failed scenes | U9–U11 |
| Worker build | `stitch-worker` builds (its own `npm run build` / Docker build); Railway deploy is the operator's documented step | U12 |
| Migrations discipline | New SQL committed with `PENDING PROD APPLICATION` headers; nothing applied by the agent; code tolerates missing DDL | U3, U13 |
| Review loop | Each PR goes through code-review → fix → verify before merge | all tracks |

---

## Definition of Done

- Four PRs open against `main`, each from its own worktree, each green on CI and through its review-fix-verify loop.
- Track 1: the fresh-replay job runs (not skipped), is green, **and the probe step is enforcing** (no `continue-on-error`) — or the PR explicitly declares the exception, links its tracking issue, and commits to re-running the red proof when the exception lifts; the red proof run is linked; #315 is closable with a comment explaining the reshape.
- Track 2: all three call sites render via Seedream; the probe evidence and arm decision are in the PR; #346 closable; the operator's real-photo quality judgment is explicitly the post-merge gate for #345/#347.
- Track 3: accept-partial works end-to-end on both surfaces; stitch failure recovers; heartbeat code merged with the Railway deploy step documented; `ops_alerts` migration committed and its SQL handed to the operator; Mission Control panel renders.
- Track 4: the #343 plan doc merged.
- No track edited `CLAUDE.md`, the backlog doc, or another track's files; abandoned experimental code removed from every diff.
- Operator handoff list in each PR description: SQL to hand-run (U3 fixes, U13), the Railway deploy (U12), and the brand-photo upload + quality judgment (Track 2 gate).

---

## Risks & Dependencies

- **First-ever replay unknowns (Track 1).** The probe has never run; the first clean-tree run may surface several REVOKE gaps. U3 budgets for "a handful of fix migrations," but the count is unknowable until it runs. If findings are extensive, land the workflow with the probe step temporarily `continue-on-error` plus a tracking issue — never a silent skip.
- **Seedream text quality (Track 2).** The repo's own carousel path refused to let Seedream draw words. Arm B (overlay) is the codebase-proven mitigation and the operator has pre-authorized the pivot; the residual risk is Arm B's larger build if the probe fails.
- **Deploy-order windows (Track 3).** App merges before the Railway worker deploy (heartbeat-less worker: the two-mode watchdog's legacy arm covers it) and before the two Track-3 migrations are hand-run (the alert helper swallows a missing `ops_alerts` table; the worker treats a failed heartbeat PATCH on the missing column as best-effort). All windows are by design; all are covered by tests.
- **`pipeline.ts` is a hot file.** Track 2 edits `src/lib/automation/pipeline.ts`; if other work lands there first, rebase Track 2 early rather than resolving a large conflict late.
- **Parallel-PR doc conflicts.** All four PRs may want to touch `CLAUDE.md`/backlog; KTD15 forbids it in-track. The post-merge tail owns doc updates.

---

## Open Questions

All deferred — none block implementation:

- Should the publish path (HTTP + agent tool) *enforce* the partial-accept marker rather than surface it? (Deferred; touches the compliance chokepoint design.)
- Should a later successful refund auto-resolve its ops alert? (v1 is manual; revisit if alert volume is real.)
- Should an unresolved refund failure surface any workspace-visible "credits pending correction" state? (Customer-trust call for the operator.)
- `STITCH_HEARTBEAT_STALE_MS` tuning (~3 min initial) once real stitch traffic exists.
