# A47 Workbench — Priority Backlog v2

*Snapshot: 2026-07-18. Supersedes `2026-07-17-001-priority-backlog.md`. Verified against `main` (code + prod) this session. Every item is a live GitHub issue unless marked otherwise.*

*Refreshed 2026-07-18 (later, this session): **Transformation Phase 1 — agent-native video — is DONE and live in prod** (code + migrations verified). The near-term queue now leads with the Phase-1 debt tail (#383/#380/#381/#382), not the P0 security block (all three P0s cleared earlier today).*

*Refreshed 2026-07-18 (evening): **the Phase-1 debt tail is CLOSED.** PR #385 (deduct-first, #383) and PR #386 (#380/#381/#382/#369/#361/#350) are **MERGED to `main`**, each through a full multi-agent review → fix → verify loop (review fixes landed as `cbadb354` on #385 and `5d102993` on #386; details in `docs/plans/2026-07-18-003-fix-agent-video-phase1-closeout-plan.md`). The next build work is the P2 graphics gate / Phase 2 brand model — plus closing the now-fixed GitHub issues themselves (#383/#380/#381/#382/#369/#350/#361) if the merges didn't auto-close them.*

*Refreshed 2026-07-19: **the four-track parallel batch is SHIPPED — PRs #387/#388/#389/#390 all MERGED to `main`** (plan: `2026-07-19-001-feat-parallel-batch-ci-graphics-video-voice-plan.md`), each through THREE review→fix→verify rounds (round 3 was a merge-blocking-only gate). **#315 CLOSED** — `migrations-fresh-replay` is now real (baseline-seeded replay + enforcing REVOKE probe; the tree split into `supabase/migrations/` deltas-only + `migrations-archive/` + `prepared/`). **#346 CLOSED** — infographics render natively on Seedream (Arm B: text-free field + sharp typesetting; Gemini retired at all 3 sites). Agent-video hardening (the #386 tail) shipped: accept-partial on both surfaces + `resolve_partial_video` tool, stitch-failure recovery, heartbeat + two-mode watchdog + `stitch_job_id` zombie fence, `ops_alerts` + Mission Control panel. **Both #390 migrations applied to prod + verified both ways; the Railway stitch worker is redeployed and healthy.** **#343 remains OPEN** — its implementation-ready plan doc merged (#387), implementation is a later sprint. Deferred code follow-ups: wire `reportRefundFailure()` into the content+refine refund sites, and close the assembly route's `resolveWorkspaceActor` gap (pre-existing, found in review).*

*Refreshed 2026-07-19 (dogfooding, `xyz` workspace): **a live dogfooding run surfaced two blockers + one feature — jumped the queue as TOP priority. ALL THREE NOW SHIPPED (PRs #394/#395/#396, merged 2026-07-19) — see the 2026-07-20 refresh below.** Plan: `docs/plans/2026-07-19-003-feat-carousel-video-fixes-staff-mission-control-plan.md`.*
> - *(1) **Carousel text = `□□□` tofu.** `overlay-slide-text.ts` names system fonts absent from Vercel's serverless runtime → librsvg renders `.notdef` boxes; the AI art itself is correctly text-free. This is **#347 re-scoped from P2 polish → live blocker** (comment added). Fix: embed a bundled font in the overlay SVG + mirror in `compose-slide-server.ts`. **Latin scripts only** this round.*
> - *(2) **Agent video is unreachable via chat.** The agent's system prompt routes video to `generate_full_pipeline(video)` (text-only, no render leg), NOT the shipped `generate_video` pipeline — so despite Phase 1 being DONE + verified in berita ks, a normal chat "make a video" yields a script, not an MP4, and the agent falsely reports success. New issue **#392**. Fix: route chat video → `generate_video`, keep the Approve gate, verify the Railway stitch worker is live.*
> - *(3) **Staff-wide Mission Control.** Full-rights cross-workspace access already exists (`resolveWorkspaceActor`); the gap is chat attribution — `agent_messages` has no sender and `agent_conversations` has no owner, so messages can't be name-labelled and staff can post into anyone's chat. New issue **#393**. Decisions: staff get full write incl. approve/publish (separation-of-duties kept on regulated workspaces); all chats visible to all, labelled by sender; staff post only in their own/new conversations.*
> - ***STATUS: #347/#392/#393 all SHIPPED & largely verified (PRs #394/#395/#396); residual tails + formal issue-closes tracked in the 2026-07-20 refresh below.***

*Refreshed 2026-07-20: **the dogfooding batch (plan 003) is SHIPPED — PRs #394/#395/#396 MERGED — plus a net-new hardening PR #397. All four merged 2026-07-19.** The three dogfood blockers are fixed and agent video is now reachable via chat; the issues stay OPEN only for small verification tails + formal closing.*
> - *(1) **#394 — carousel tofu killed.** Overlay text now renders from a **bundled Montserrat** (base64 `@font-face` via `next/og`/satori) instead of librsvg + absent system fonts. **Verified live on Vercel serverless** — crisp headline/body/credit, zero □. **Latin only** this round. #347's ORIGINAL scope (transient-failure telemetry / per-slide retry) is NOT in this PR → #347 stays open, back at P2. NEW residual: the Seedream **background still bakes garbled ghost-text** ("MALAYSIA SOLIC FARM") — the R4 faux-text leak is REDUCED, not eliminated → a deferred R4 follow-up (down-rank text-bearing refs / different image backend) is warranted, and it sharpens #345.*
> - *(2) **#395 — agent video now reachable via chat.** `modality:'video'` removed from `generate_full_pipeline`; chat "make a video" now routes to the real `generate_video` pipeline + an honesty rule. **Verified live** ("make a 30s video" → `generate_video`, storyboard `pending_review`, honest "nothing rendered/charged" message). This retires the #392 chat-reachability gap — Phase 1 is now **operator-reachable**, not just built. #392 stays open pending the last tail: confirm the Railway stitch worker `/health` (U6 env IS set in Vercel prod + project exists → no silent-no-op).*
> - *(3) **#396 — staff Mission Control shipped.** `agent_conversations.started_by` + `agent_messages.sender_id` + NULL-aware service-managed block triggers + staff post-guardrail + sender labels + read-only composer + regulated-block on the review route. **Both migrations (U7/U8) APPLIED to prod, backfill 100% (34 convs owned, 63 msgs labelled, 0 NULL), U8 verified via forged-owner probe.** Live QA partial — staff-non-owner paths not testable as the sole workspace owner; covered by tests. #393 stays open pending that broader live QA.*
> - *(4) **#397 (net-new) — video moderation auto-fallback.** Seedance 2.0 blocks photoreal real-person keyframes (`InputImageSensitiveContentDetected`) — in the dogfood this stranded a 5-scene agent video at 4/5. Now a face-block re-routes the SAME `ai_video_generations` row Seedance→**HappyHorse** (doesn't moderate faces = the real fix)→Gemini-Omni backstop, back to `pending`. **Cost is resolution-only → the row keeps its charge, no refund/recharge** (this is what let it be automatic, unlike Story Studio's manual fallback). Migration `20260719_*` (`fallback_stage`) APPLIED to prod. **Validated live** — recovered the stranded dogfood video through render→stitch.*
> - *NEW P3 review follow-ups (all non-blocking): **#398** (poll-time HappyHorse failures don't escalate to Omni — submit-time IS covered), **#399** (regulated workspaces 403 on HTTP review — confirm the UI hides the button), **#400** (Figma text-layer opacity now fades the background pill too — keep-or-revert product call). **#347/#392/#393 still need formal closing** once their tails clear.*

*Refreshed 2026-07-20 (later, this session): **the entire 2026-07-20 master plan shipped — Workstreams A/B/C/D all merged to `main` (PRs #401–#407) and their DDL is applied + verified on prod.** This is a milestone: **Transformation Phases 1.5 and 2 are now DONE**, which **unblocks Phase 4 (#370 — retire the create wizard)** — its last gate (Phases 1, 1.5, 2 landing) is met.*
> - *(A) **#401 — Workstream A loose-ends.** Refund-failure alerting wired into all three content/refine refund sites (writes deduped `ops_alerts` rows) + `resolveWorkspaceActor` added to the video-assembly route. Closes the two pre-existing gaps flagged in the #385/#386 review.*
> - *(B) **#402 — Workstream B graphics.** **#345** (vision-score brand refs at ingest + `is_usable`/`text_density` read-gate that kills Seedream "ghost text"), **#347** (classify transient-vs-moderation slide failures, retry only transients, `ops_alerts` telemetry), **#399** (feed returns a `regulated` flag → UI shows a "Compliance gate" hint instead of a dead Approve button). DDL `20260720_brand_kit_asset_text_density.sql` applied + verified. **#345/#347/#399 CLOSED.***
> - *(C) **Transformation Phase 2 (unified brand model) — DONE.** **#343** (voice re-key, PR #403 — client audio resolves the workspace's voice, not the triggerer's; falls to a stock voice until an operator links one per workspace) + **#344** (retire legacy per-user `brand_kits`, PR #405 — code + the staged Stage-2/Stage-3 DDL now fully applied to prod: all 8 kits migrated to personal workspaces, `publisher_id` nulled, 4 old RLS policies collapsed to one `brand_kits_staff_select`, an anon/authenticated grant footgun closed). **Both #343 + #344 CLOSED.***
> - *(D) **Transformation Phase 1.5 (ad-hoc creation now has a workspace home) — DONE.** **PR #404** (D1 — personal-workspace provisioner: every user gets one `is_personal` workspace, onboarded-by-default, via `resolveWorkspaceActor`'s owner arm — no #357 re-open; DDL applied + verified) + **PR #406/#407** (D2 — staff "Create" entry points now land in their personal `/w/` agentic chat; non-staff keep the `/dashboard/create` wizard, which stays fully live — repoint only, wizard + `generate-video.ts` untouched).*
> - ***Net effect on the Transformation:** Phases 1, 1.5, and 2 are all DONE and live. **Phase 3 (#316 durable runtime) and Phase 4 (#370 retire wizard) are the only phases left** — #370 is now unblocked and is the natural next big track (flag-flip → dogfood → delete). Remaining small open tails: **#398** (poll-time moderation fallback), plus the pre-existing polish/quality backlog (#348/#349/#352/#360/#362/#364).**

**How to use:** this is "what to work on next." The strategic north star has shifted — see **§ The Transformation** — the P0 security block and Phase 1 (native video) are done; what remains is Phase 1's correctness/billing tail, then the graphics/brand/runtime phases and finally wizard retirement. Read alongside `2026-07-15-002-run1-resume-state.md` (canonical handoff detail).

---

## What changed (this session, 2026-07-18 — later refresh)

**Transformation Phase 1 (agent-native video) shipped:**
- **PR #378 (U1–U4, Phase 1a) + PR #379 (U5/U6/U7/U8, Phase 1b) — MERGED to `main`.** Brand-Kit Video config, workspace-scoping bridge, `generate_video` routing (avatar + scene), multi-scene storyboard → review-in-chat → per-scene render → **server-side stitch** (self-contained ffmpeg worker on Railway) → workspace feed, with a `CRON_SECRET`-gated `agent-video-drain` reconcile cron. PR #384 captured the SET-ROLE guard-verification caveat.
- **All Phase-1 migrations applied to prod (probed live this session):** `runs.storyboard`, `content_outputs.video_status` (123 rows live), `brand_kits` video config, `ai_avatar_generations.client_workspace_id`, and the `agent_video_block_client_writes` trigger. **Verified live end-to-end in berita ks** (storyboard → 2-scene render + Malay ElevenLabs voiceover → auto-stitch → one 14s 9:16 MP4).
- **#369 (free-form format intent) — DONE in code** (PR #373 merged; `generate_full_pipeline` now takes a `modality` selector + a free-form `format` string, so "long form post" reaches `Blog Post Long`). **Issue still open → verify & close.**

**New debt the queue must absorb** — all deferred follow-ups from the PR #379 review (the Phase-1 tail):
- **#383** — billing free-render window (row inserted `pending` before `deduct_credits`; the 60s drain can pick up an uncharged render). Systemic: agent video + Story Studio `submitShotRender`. **Money bug — top of the new work.**
- **#380** — no `stitching` staleness watchdog → a stitch-worker restart strands a `content_outputs` row at `stitching` forever.
- **#381** — no failed-scene retry affordance (the stall itself was fixed in review; a genuine retry is not built).
- **#382** — the new agent-video routes (approve-render, cron, scene edit, reorder) have **zero tests**.
- **#370** — retire `/dashboard/create` wizard **entirely** — now a concrete, data-backed issue (17 runs / 60d, only 1 non-staff). This is the Transformation's Phase 4.

**Earlier this session (still current):**
- **#357 — FIXED (PR #375).** `client_workspaces.owner_all` gates on `is_staff()` both ways; applied to prod; all 14 rows had staff creators. **Unblocks #362.**
- **PR #310 — CLOSED** (superseded by #316; its one live-critical fix shipped as #311). **#359 — CLOSED.** **#354 / #356 — MERGED.** **#322 — CLOSED.**

**Triage result:** no other open issue is secretly already solved — #350, #346, #349, #364 re-confirmed present in code. Only #369 is done-but-open.

**Evening close-out (PRs #385 + #386, both MERGED to `main`):**
- **#383 ✅ (PR #385)** — deduct-first at all three render sites (`submit-single-scene`, Story Studio `submitShotRender`, multi-scene `render-scenes`): `deduct_credits(p_dedupe_id=genId)` strictly precedes the drain-visible `pending` insert (prod `deduct_credits` verified live: dedupe on the FK-free `credit_transactions.dedupe_id`, replay → no-op). Review hardening on top: the shot site got a **pre-charge link + a dedupe-transaction-checked crash-heal in `drainStoryShots`** (refunds the exact landed amount for a charge whose gen row never got inserted), the reconcile heal distinguishes gen-row **read errors** from missing rows (a blip can no longer refund/requeue a live render), the KTD2 pre-link write is checked before charging, and the shared `_charge-order` harness is **per-id paired** (a multi-scene interleaving can't false-pass) with its own self-test.
- **#380 ✅ (PR #386)** — `stitching` staleness watchdog: `stitchStartedAt` stamped in `runs.metadata.agent_video`, `reclaimStalledStitches` (advisory-locked per row, CAS-checked) reverts stale items to `rendering`; the Railway stitch worker also dedupes in-flight jobs by `contentOutputId` so a watchdog re-POST under backlog can't run a duplicate ffmpeg job.
- **#381 ✅ (PR #386)** — failed-scene retry: re-approving a `rendered` item with ≥1 failed scene requeues ONLY the failed scenes under the render lock (completed scenes never re-charge); "Retry N failed scenes" button in SmartAssembly. Review hardening: the retry writes nothing pre-lock, a lock-refused retry 409s instead of falsely succeeding, `published` items can't retry-wedge, and a **partial terminal item is held at `rendered` (never auto-stitched)** so the retry stays reachable once the stitch worker goes live — "accept partial & stitch anyway" is a follow-up affordance.
- **#382 ✅ (PR #386)** — route tests landed for approve-render (incl. the retry gate), the `agent-video-drain` cron (CRON_SECRET auth + watchdog leg), scene, and reorder.
- **#369 ✅ verified (PR #386)** — `generate-pipeline-format-intent.test.ts` proves the free-form `format_description` + `modality` schema and that a long-form request reaches the Custom Text spec with words honored. **Close the GitHub issue with a pointer to PR #373.**
- **#350 ✅ (PR #386)** — dead publish fallback deleted; independently verified against prod before merge: 0 of 1,519 workspace-less `content_outputs` are approved/published, so the explicit 403 cuts off nothing.
- **#361 ✅ (PR #386)** — onboarding gate folded into `resolveWorkspaceActor({ requireOnboarded: true })`; chat, automations, social-post migrated, and the review extended it to approve-render/scene/reorder (defence-in-depth). The publish route deliberately keeps the standalone two-call form — folding it would collapse the onboarding 403 into its anti-enumeration 403.
- **Review-surfaced follow-ups (small, not blocking):** an "accept partial & stitch anyway" affordance; a worker heartbeat (or tuned `STITCH_STALE_MS`) before heavy stitch traffic; `get_video_assembly` doesn't expose per-scene `render_status` to the agent (context-parity gap); the deduct-first core is triplicated across the three sites (extract-worthy in a calm follow-up); refund failures are log-only (no alerting).

---

## Near-term ordered queue

### P0 — Security (all cleared 2026-07-18)
- **#357 ✅** (PR #375, prod) · **#351 ✅** (both leaked secrets neutralized) · **#365 ✅** (PR #376, prod, proven both ways). Left here for the record; nothing outstanding.

### P1 — Close out Phase 1 (agent-native video) — ✅ ALL DONE (PRs #385 + #386, merged 2026-07-18 evening)
> The full tail shipped through review-fix-verify loops. See "Evening close-out" above for what each fix actually contains (the reviews added real hardening beyond the issue scopes).
1. **#383 ✅** — deduct-first at all three sites + shot-site crash-heal + per-id charge-order harness (PR #385).
2. **#380 ✅** — `stitching` watchdog (advisory-locked, CAS-checked) + worker in-flight dedupe (PR #386).
3. **#382 ✅** — the four route-test suites landed (PR #386).
4. **#381 ✅** — failed-scene retry, race-hardened; partial items held at `rendered` so retry survives worker enablement (PR #386).
5. **#369 ✅ verified** — format-intent test landed (PR #386); **the GitHub issue still needs closing** (pointer: PR #373).

### P1 — Correctness & hardening (pre-existing)
6. **#350 ✅ DONE** (PR #386) — dead publish fallback deleted (prod-verified safe).
7. **#361 ✅ DONE** (PR #386) — onboarding gate folded into the resolver; extended to the video routes in review.
8. **#343 — voice re-key.** `resolveAutomationVoice` keys the cloned voice on `publisher_id` → a client run uses the triggerer's personal voice. Needs a workspace-scoped voice link (migration) → then fold `voice` into `loadBrandIdentity`. **Now doubly-motivated:** Phase 1's scene narration already uses the Brand-Kit ElevenLabs voice, so this is the last leak of publisher voice into client work. **Plan the migration first** (Transformation Phase 2).
9. **#349 — robust article search + lens-version filter.** Literal `.ilike('title','%kw%')` is brittle; the lens query has no `is_current`/`is_definitive` filter → arbitrary version. Lower urgency now the agent prefers `research_topic`. Own PR (changes the prompt).
10. **#364 — [Story Studio, IN SCOPE] `motion_board_status` not covered by `story_studio_block_client_writes`.** Client could forge it on own rows; RLS confines it (no cross-user leak, no billing impact). Low, but in scope.

### P2 — Product
- **▶ GATE — validate native graphics with REAL uploaded brand photos** before #345. Live A/B showed brand refs only weakly steer Seedream and scraped assets are poor style refs; **reference QUALITY is the lever.** Upload clean photos (Brand Sources upload shipped in #338) and judge the match first. **CONFIRMED by the 2026-07-19 dogfood:** with the overlay tofu fixed (#394), the residual defect is Seedream **baking garbled faux-text** ("ghost text") into the background from **text-bearing refs** — so the concrete #345 target is to down-rank/filter text-heavy refs (or switch image backend). *(Decision gate, not an issue.)*
- **#346 ✅ DONE (closed 2026-07-19, PR #389)** — native infographic generation on Seedream + brand refs; the Gemini path is retired at all 3 sites. Left for the record.
- **#345 — vision-score scraped brand assets at ingest** (busy Instagram posts slip past #340).
- **#347 — native graphics polish [tofu part FIXED 2026-07-19, back to P2].** The live-blocker part — the `□□□` tofu — shipped in **PR #394** (overlay text now renders from a **bundled Montserrat** via `next/og`/satori, Latin-only), **verified live on Vercel serverless**. Remaining open scope: transient-failure telemetry / stronger per-slide retry (the original P2 intent). Sibling follow-up: the Seedream **background ghost-text** (R4 faux-text, reduced not eliminated) → down-rank/filter text-bearing refs (ties to #345) or a different image backend. **Close #347** once telemetry/retry lands, or split R4 into its own issue.
- **#348 — feed realtime for automation/cron content** (feed refresh is chat-driven; add a `content_outputs` realtime publication).
- **#360 — chat polish:** citation dates · reconcile-MERGE-not-replace · "Thinking…" auto-clear · resumable mid-stream retry (today's retry is pre-token only).
- **#362 — client-reviewer tier** (a client approves their own guideline). `canApprove` already exists; **now UNBLOCKED** (#357 fixed). Approvals stay server-verified, never a client-held token. *(Also listed in sequencing #4 — small client-facing win.)*
- **#315 ✅ DONE (closed 2026-07-19, PR #388)** — `migrations-fresh-replay` is now real (baseline-seeded replay + enforcing REVOKE probe; migrations tree split live/archive/prepared). Left for the record.

### P3 — Review follow-ups from the #394–#397 batch (all non-blocking, code-review-surfaced)
- **#398 — ai-video moderation fallback, poll-time gap.** `attemptModerationFallback` (`src/lib/ai/moderation-fallback.ts`) is wired only into submit-failure paths → a stage-1 HappyHorse row that submits OK but then fails at poll time is failed+refunded with NO Omni escalation (`poll-dashscope`). Submit-time (the common face-block moment) IS covered, so this is the rare tail. Fix: call the helper in the poll-dashscope terminal-failure branch for `fallback_stage ≥ 1` before fail+refund.
- **#399 — regulated review-button UX.** The HTTP review route now (correctly) 403s approve/reject on regulated workspaces — closing a real shadow-approval hole. Confirm the content-feed UI hides/disables the review button so operators don't click a dead 403; close if already hidden.
- **#400 — Figma text-layer opacity fades the pill.** A Figma text layer with both a background pill and `opacity < 1` now fades the pill too (whole-layer opacity — arguably more Figma-faithful). Product call: keep, or revert to text-only fade. Agent/Figma-composited slides only; visual-only, no functional impact.

### P3 — Big (plan-first) & optional
- **#344 — retire the legacy per-user `brand_kits` path** + RLS rewrite (~15 `.eq('publisher_id', user.id).single()` readers). Big, risky (self-serve implications). **Own plan.** *This is a prerequisite for a clean agentic-native brand model — see Transformation Phase 2.*
- **#316 — durable agent runtime (Slice 6).** Split the closed PR #310 into landable slices on the isolated Trigger project `proj_wmimxjbhngdsmpegozmx`. See memories `pr310-agent-runtime-not-mergeable` + `trigger-project-collision`. **Own plan. Foundational to the Transformation (Phase 3).**
- **#352 — [optional] berita ks video-style profile** from real Reels/YouTube (by-hand).

---

## § The Transformation — retire the create wizard → agentic-native content

**North star:** the per-client agentic workspace (`/w/[workspaceId]`) becomes the **single** content-creation surface. The user describes what they want in chat; the agent generates **text, graphic, audio, and video** natively by calling tools and connecting to external APIs/MCPs (Canva, HeyGen, ElevenLabs, Seedream/Seedance, etc.). The legacy step-based create wizard (`/dashboard/create` → `ContentWizard`) is retired.

**Scope (confirmed):** the create wizard only. Story Studio, AI Videos, AI Images, and Reels remain standalone tools this round (they may later become agent-invokable backends, but that's out of scope now).

**Guiding rule:** *retirement must not lose capability.* The wizard exposes structured, deterministic controls (format specs, per-slide edits, lens selection) that the agent must reach parity on before we delete it.

### Phase 0 — Wizard-parity audit *(the first task — DONE this session)*

> **⚠️ The single most important finding: the two surfaces are NOT one data model in two skins.** The
> wizard is **publisher-scoped** — it writes `runs` with `publisher_id` and the publisher's own lens,
> **no `client_workspace_id`**. The agent is **client-workspace-scoped** (`client_workspace_id`,
> workspace lens, per-client feed). **Retiring the wizard is therefore a data-model migration, not just
> a feature port** — publisher-level ad-hoc "just make me one" creation currently has no home in the
> workspace model. This reframes the whole effort: Phase 1 closes *feature* gaps; a new **Phase 1.5**
> must give ad-hoc creation a workspace home (or an "internal/scratch" workspace).

**Format-by-format gap (agent vs wizard):**

| Format | Agent today | Gap to close before retiring the wizard |
|---|---|---|
| **Text** | `generate_full_pipeline(modality:'text')` — fully free-form `FormatIntent`, arguably *richer* than the wizard. | **Closest to parity.** Missing only UI-conveniences: no refine loop (`/content/refine` presets), no version compare, no in-chat download. |
| **Graphic** | `generate_full_pipeline(carousel/image)` → native Seedream render; slide-count via `target_slides`; per-slide regenerate is a workspace UI surface. | **Figma custom templates = RETIRE, not close** (operator confirmed 2026-07-18: no longer used). Delete `TemplateAssigner` + `render-figma-slides` + the wizard's per-slide template path — it is NOT a parity requirement. Remaining real gaps: no Quote-Card-as-distinct-product, no refine presets, no ZIP export. |
| **Audio** | `generate_full_pipeline(audio)` → TTS via **hardcoded** host/guest voices. | **NOT a parity gap.** Operator confirmed (2026-07-18) there are no plans for per-piece voice selection; the hardcoded default is the intended model for now. Future voice choice will live in the **Brand Kit tab** (user sets the voice once; all audio content follows that Brand-Kit voice) — a Brand Kit feature, tracked with #343's workspace-scoped voice, not a wizard-retirement blocker. The wizard's host/guest picker can be dropped on retirement. |
| **Video** | **Split & broken as one-shot:** `generate_full_pipeline(video)` produces storyboard/scene **structure only — `routeByFormat` has no video leg, so it does NOT render**; agent must then separately call `render_video`. `generate_avatar` is a *separate* HeyGen product. | **Largest gap — addressed by re-architecture, not by patching the VPS path.** Phase 1 wraps our existing AI-media surfaces (AI Videos / Story Studio / Reels / AI Avatars) as agent tools and routes between avatar-presenter and scene-based video. The wizard's VPS-worker `generate-video.ts` is left as legacy until retirement. |

**Orphaned-code risk:** the wizard content route (`src/app/api/runs/[id]/content/route.ts`) calls its **own** generators `generateCarousel` / `generateVideo` (`src/lib/content/generate-{carousel,video}.ts`), NOT the orchestrator's `generateContentForRun`. `generateVideo` is the **only** full-video (VPS-worker) generator — deleting the wizard orphans it unless the agent's video path is repointed at it first.

**Entry points to repoint (11 links to `/dashboard/create`):** main nav ("Create" in `NavSheetContent.tsx`), `not-found.tsx`, `OnboardingChecklist`, `ContentPipeline`, `TrendingSources`, `DashboardHeader`, `DashboardArticleCard`, article/history/lens detail pages, `useBackgroundJobPoller`. All must land on a workspace/agentic-create entry so retirement leaves no dead links.

### Phase 1 — Agent-native video ✅ DONE (shipped & live in prod, 2026-07-18)

> **Status:** MERGED (PR #378 + #379) and verified live in berita ks. Migrations all applied to prod. **The debt tail (#383/#380/#381/#382 + #369 verification, plus filler #350/#361) is CLOSED — PRs #385 + #386 merged 2026-07-18 evening.** The refine/iterate loop below (`refine_content`) is the one un-started sub-item.
>
> **✅ Chat-reachability gap CLOSED (#392, PR #395, merged 2026-07-19):** the agent's system prompt no longer routes video to the render-less `generate_full_pipeline(video)` — chat "make a video" now reaches the real `generate_video` pipeline (**live-verified:** storyboard `pending_review` + an honest "nothing rendered/charged yet" message). Phase 1 is now **operator-reachable via chat**, not just built. Last tail before formally closing #392: confirm the Railway stitch worker `/health` for the full in-chat render→stitch (env IS set in Vercel prod; project exists → no silent-no-op). **Robustness (#397, merged):** a Seedance real-person face-block now auto-falls-back Seedance→HappyHorse→Omni on the SAME charged row (no refund/recharge — cost is resolution-only), so a photoreal scene no longer strands a multi-scene video (recovered a stranded 5-scene dogfood video live). **New P3 tail #398:** the fallback covers submit-time only, not poll-time.

> **Detailed implementation plan:** `docs/plans/2026-07-18-002-*` (created via /ce-plan). This backlog stays the living tracker; the plan carries the units of work.

> **Progress (2026-07-18):**
> - **U0 spike — DONE.** Worker already stitches multi-scene `runs.storyboard` server-side; only the external-clip ingestion contract is the residual U7 unknown.
> - **U1–U4 (Phase 1a) — DONE.** PR #378, branch `feat/agent-native-video-phase1a`. Brand Kit Video config + UI, the workspace scoping bridge, and `generate_video` routing (avatar + single narrated scene, no-stitch). U1/U3 migrations applied to prod.
> - **U5, U6, U8 (Phase 1b, minus U7) — BUILT,** branch `feat/agent-native-video-phase1b`. Multi-scene storyboard → review-in-chat (per-scene edit + reorder + approve) → per-scene render (keyframe + Seedance clip + DashScope narration) landing workspace-scoped in the feed; `agent-video-drain` cron (CRON_SECRET-gated) resumes + reconciles with CDN→permanent re-sync; server-side approval re-check before render; policy + wizard-untouched guards. Ends at `video_status='rendered'` (awaiting stitch). **New migration `20260718_add_runs_storyboard.sql` (adds `runs.storyboard jsonb`) — the column was absent in prod and the existing `get_video_assembly`/`reorder_video_scenes` tools already read it; operator-apply pending.**
> - **U7 (server-side stitch) — DONE** (2026-07-18), branch `feat/agent-native-video-phase1b`. Clip-ingestion turned out NOT to need the legacy VPS worker: a new self-contained ffmpeg **stitch worker** (`stitch-worker/`) deployed to **Railway** (managed, ~$5/mo) ingests the ordered clip + narration URLs, combines them matching the `build-handover` recipe (hard cuts, narration mixed over ducked ambient, lead-in/tail), uploads the final 9:16 MP4, and PATCHes `content_outputs` → `completed` (feed polls it; no callback). App side: `src/lib/agent/video/stitch.ts` triggered from the reconcile pass when all approved scenes are rendered+permanent (`rendering → stitching → completed`), idempotency-guarded. **Scene narration switched to the Brand Kit ElevenLabs voice** (R2), default `video_voices` fallback. Vercel env `VIDEO_STITCH_WORKER_URL`/`_SECRET` set. **Verified live end-to-end** in berita ks: storyboard → render (2 scenes + Malay ElevenLabs voiceover) → auto-stitch → one 14s 9:16 MP4 with voiceover. Local-ffmpeg handover (`build-handover.ts`) remains the documented power-user fallback.

**Scope decisions (operator, 2026-07-18):**
- **Re-architect onto AI video models — NOT the VPS presenter worker.** The agent's video is built on our existing AI-media surfaces, wrapped as **agent tools**: **AI Videos** (single-clip Seedance/Wan/HappyHorse), **Story Studio** (multi-scene narrated episodes + seam-stitching), **Reels** (UGC/faceless/paper-explainer), **AI Avatars** (HeyGen talking-avatar). **All four are confirmed on `main`** (CLAUDE.md's "branch-only" notes are stale — they've merged). The VPS-worker path stays wizard-only, legacy, until retirement.
- **Both avatar-presenter AND scene-based, agent-routed** per story + Brand Kit config.
- **Default deliverable: 9:16 vertical, narrated (Brand Kit voice), multi-scene stitched** — overridable in chat/Brand Kit.
- **New Brand Kit "Video" config section** — presenter/avatar identity · voice (same as audio) · visual style + aspect ratio · preferred model/quality tier. Agent reads it via `loadBrandIdentity`; chat overrides; **if unset → agent's native tooling defaults.**
- **Render fires after review:** agent generates the storyboard/scenes → user reviews/reorders in workspace chat → approves → render. Protects render credits.
- **Open design calls for the plan to recommend:** (a) the Story-Studio reuse boundary — libraries-only (persist to workbench `runs`/`content_outputs`) vs the `story_*` pipeline wholesale; (b) the review surface — reuse the workspace chat + content feed + `reorder_video_scenes` vs a richer scene canvas.
- **The wizard's video path is NOT touched or deleted until this ships and works** (hard directive).

**Also in Phase 1 (smaller, separate plans):**
- **Refine/iterate loop, all formats.** Add a `refine_content` agent tool mirroring the wizard's `POST /api/runs/[id]/content/refine` (see definition below). The workspace has only carousel `regenerate-slide`; the agent can regenerate from scratch but can't *iterate* an existing output.

**Retired outright (no build needed):**
- **Figma custom-template graphics** — confirmed unused; delete the whole `TemplateAssigner` + `render-figma-slides` path rather than porting it.
- **Audio host/guest voice picker** — no per-piece voice plans; future selection lives in the Brand Kit tab (folds into #343), so the wizard's picker is simply dropped on retirement, not replaced.

> **What the wizard's refine/iterate loop actually is** (answering the open question): a set of **one-tap "tweak this output" preset buttons** that re-run generation on the *existing* output (not from scratch), producing a new version, via `POST /api/runs/[id]/content/refine` with an `instruction` string. Presets are per-format (`src/lib/wizard/format-config.ts`): **text** → Shorter · Longer · More Casual · More Formal · Add Data · More Story; **graphics** → Bolder Colors · Simpler Layout · More Detail. The route is format-aware (`getFormatConstraints` preserves the JSON structure + re-enforces word/char limits per spec — Blog/LinkedIn/Newsletter/Tweet-thread/Audio/Podcast) and charges credits per refine. It's iterative editing, distinct from the agent's "generate a new one."

### Phase 1.5 — Give ad-hoc creation a workspace home ✅ DONE (2026-07-20, PRs #404 + #406/#407)
Solved: every user now gets one `is_personal` workspace (provisioner, PR #404, DDL applied), and **staff** "Create" entry points repoint to their personal `/w/` agentic chat (PR #406/#407) while **non-staff** keep the live `/dashboard/create` wizard. Ad-hoc/publisher-scoped creation now has a home — the Phase 4 gate is cleared.

### Phase 2 — Unify the brand/data model ✅ DONE (2026-07-20, PRs #403 + #405)
Done: legacy per-user `brand_kits` retired (**#344**, PR #405 — staged DDL applied on prod: all kits migrated to workspaces, `publisher_id` nulled, RLS collapsed to one staff-select policy) and **voice** (**#343**, PR #403) folded into `loadBrandIdentity`. The agent now reads one canonical, workspace-scoped brand identity for every format; the last publisher-level leaks into client work are closed.

### Phase 3 — Durable runtime as the backbone *(NOT started — own plan, parallel track)*
- Land **#316** (durable Trigger.dev v4 runtime) so a full multi-format agentic turn can run for 30 min and suspend on a human approval unbilled — the Vercel-async agent can't hold that. Human-in-the-loop interrupts on `publish_content` are the safety spine of an agent that generates *and* publishes. Independent of Phase 4.

### Phase 4 — Flip the default, then retire *(#370 — now UNBLOCKED, next big track)*
- **Gate cleared** (Phases 1, 1.5, 2 all landed). Make the agent the default create surface (wizard behind a flag), dogfood, then delete `/dashboard/create` + `src/components/wizard/**` and any orphaned wizard-only backend (`generate-video.ts`/`TemplateAssigner`/`render-figma-slides`), cleaning up entry-point links. Keep the wizard live as fallback until this issue's own dogfood clears. **Needs its own plan.**

> **🚫 HARD OPERATOR DIRECTIVE (2026-07-18): do NOT deprecate or delete the wizard — especially its
> video path — until the agent's video creation (Phase 1 item 1) is built AND working.** The wizard
> stays fully live as the fallback until then. `src/lib/content/generate-video.ts` (the only VPS-worker
> full-video generator) must not be deleted until the agent path is repointed at it and verified.

**Dependency shape (2026-07-20):** Phases 0, **1, 1.5, and 2 are all DONE and live in prod.** The only phases left are **Phase 4 (#370 — retire the wizard, now UNBLOCKED)** and **Phase 3 (#316 — durable runtime, independent parallel track)**. #370 now gates only on its own flag-flip + dogfood; #316 gates on nothing here. Both need their own plans.

---

## Recommended sequencing (this + next sprint)

Both the P0 security block **and** Transformation Phase 1 (agent-native video) are done and live — and as of the 2026-07-19 dogfood batch (PRs #394/#395/#396) the three surfaced blockers are fixed, so **agent video is now reachable via chat** (#392) and **carousels render crisp text** (#347 tofu), plus a net-new moderation auto-fallback (#397) keeps photoreal scenes from stranding a video. The through-line now: **clear the small verification tails → sharpen the graphics lever (#345 ref-quality) → unify the brand model → then retire the wizard.**

**Workstreams A/B/C/D — ALL DONE & MERGED (2026-07-20, PRs #401–#407):** the master plan (`2026-07-20-001-…`) is fully executed.
- ✅ **A (#401)** — refund-failure alerting on all three content/refine sites + assembly-route auth. Its earlier tails **#392/#393/#400 CLOSED**.
- ✅ **B (#402)** — graphics: **#345** (vision-score refs, CLOSED), **#347** (slide-failure telemetry, CLOSED), **#399** (hide regulated review button, CLOSED). DDL applied + verified.
- ✅ **C (Phase 2 brand model)** — **#343** (voice re-key, PR #403, CLOSED) + **#344** (retire legacy `brand_kits`, PR #405, CLOSED — **staged DDL now fully applied + verified on prod**: 8/8 kits migrated, `publisher_id` nulled, policies collapsed to `brand_kits_staff_select`).
- ✅ **D (Phase 1.5 ad-hoc home)** — **PR #404** (personal-workspace provisioner, DDL applied) + **PR #406/#407** (staff Create entry points → agentic `/w/` home; non-staff keep the live wizard).

**Only remaining open tails:** **#398** (poll-time moderation fallback — rare), and the pre-existing quality/polish backlog (#348/#349/#352/#360/#362/#364). Everything the master plan scoped is shipped.

**▶ Master plan (executed):** `docs/plans/2026-07-20-001-feat-close-tails-graphics-phase15-phase2-plan.md` — covered the tails + graphics **#345** + Phase 1.5 (full) + Phase 2 (**#343→#344**). All done. **Phase 3 (#316) + Phase 4 (#370) were explicitly out of that plan's scope; CI #315 already done.** With Phases 1/1.5/2 all landed, **#370 (retire the wizard) is now unblocked and is the next big track**, alongside #316 as a parallel foundation.

1. **Close out Phase 1 first (this sprint). ✅ DONE** — shipped as PRs **#385** (#383) and **#386** (#380/#381/#382/#369/#350/#361), both merged 2026-07-18 evening after full review-fix-verify loops. Remaining bookkeeping: close the GitHub issues (#383/#380/#381/#382/#369/#350/#361) if not auto-closed.
2. **P1 quick wins in parallel: ✅ DONE** — #350 and #361 rode in PR #386.
3. **Graphics — ✅ DONE.** #346 (native Seedream infographics), #347 (tofu + telemetry), and **#345 (vision-score / filter scraped brand refs, PR #402)** all shipped. The ghost-text lever is now handled by the `text_density` read-gate.
4. **#362** — client-reviewer tier — unblocked (#357 fixed); small, high-visibility client win. Still open. Slot it whenever a client-facing surface is wanted.
5. **Transformation Phase 2 (brand/data model) — ✅ DONE.** **#343** (voice re-key, PR #403) + **#344** (retire per-user `brand_kits`, PR #405, DDL applied). One canonical workspace-scoped brand identity now feeds every format.
6. **Transformation Phase 1.5 (ad-hoc workspace home) — ✅ DONE.** PR #404 (provisioner) + PR #406/#407 (staff repoint). Ad-hoc creation now has a home, which was the wizard-retirement gate.
7. **✅ Transformation Phase 4 — #370 (retire the wizard) — EXECUTED 2026-07-20** (branch `feat/retire-create-wizard`, plan `docs/plans/2026-07-20-002-…`). Operator combined the two stages into one PR (safe: 100% internal, no DDL, git-revertable). Deleted the `src/components/wizard/**` tree (54 files) + the whole `src/app/api/runs/[id]/**` route tree (10 wizard-only routes) + the 4 wizard-only generators + the bg-job poller + 2 obsolete tests; `/dashboard/create` is now a redirect stub (staff → agent home, non-staff → `/dashboard`); all entry-point fallbacks + `not-found.tsx` repointed. Kept every shared file (`src/lib/figma/**`, `format-config.ts`, `types/wizard.ts`, `wizard-accordion.tsx`, `render-native-graphic`, automation pipeline). **`next build` green (no `/api/runs` routes remain), full `vitest` green.** Decisions locked: non-staff → Studio tools only; `refine_content` agent tool is a tracked fast-follow. **Remaining:** open the fast-follow issue for `refine_content`; the wizard's `?run=`/lens deep-links are dropped (non-staff land on `/dashboard`).
8. **Transformation Phase 3 — #316 (durable runtime):** own plan, parallel track, on the isolated Trigger project. Foundational to a full multi-format turn + human-in-the-loop `publish_content`. Independent of #370.
9. **Small open tails, any time:** **#398** (poll-time moderation fallback — rare), **#348** (feed realtime), **#349** (robust article search), **#360** (chat polish), **#364** (Story Studio motion_board_status guard), **#352** (optional berita ks video-style profile). *(CI #315 already ✅ DONE — PR #388.)*
