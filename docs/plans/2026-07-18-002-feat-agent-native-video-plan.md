---
title: "feat: Agent-native video (Transformation Phase 1)"
date: 2026-07-18
type: feat
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
product_contract_source: ce-plan-bootstrap
depth: deep
tracker: docs/plans/2026-07-18-001-priority-backlog-v2.md
---

# feat: Agent-native video — Transformation Phase 1

**Living tracker:** `docs/plans/2026-07-18-001-priority-backlog-v2.md` (§ The Transformation → Phase 1). This plan carries the units of work; the backlog stays the progress tracker.

---

## Summary

Give the per-client workspace agent (`/w/[workspaceId]`) the ability to produce **video** natively from chat, by wrapping our **existing, already-merged media surfaces** — three of the four (AI Videos, Story Studio, AI Avatars; Reels deferred, see Scope Boundaries) — as agent tools instead of building a new generator or patching the legacy VPS presenter path. The agent routes between an **avatar-presenter** clip (HeyGen, via the already-shipped `generate_avatar` machinery) and a **scene-based narrated** video (Seedance + narration, via Story Studio's model/provider libraries). Output defaults to **9:16 vertical, narrated in the Brand Kit voice, multi-scene stitched**, all overridable. A new **Brand Kit "Video" config** section drives presenter/voice/style/model defaults; when unset, the agent falls back to native tooling defaults.

Two hard problems are solved here, not deferred:
1. **Scoping** — all media surfaces are `publisher_id`-scoped with no workspace boundary. We adopt the `generate_avatar` executor pattern (execute as the human actor's `userId` + service client, re-authorize per call) and bridge results into the workspace via `content_outputs` feed rows, populating `client_workspace_id` on the generation tables where the column exists.
2. **Final render** — Reels/Story Studio stitch the final multi-scene video with **local ffmpeg** (Vercel has none). We phase the work so the first shippable slice needs **no stitching** (avatar clip / single scene), then add **server-side stitching on the existing VPS worker** (which already runs ffmpeg) for multi-scene.

**Non-negotiable guardrail:** the wizard's VPS presenter video path (`src/lib/content/generate-video.ts`) is **not touched or deleted** by this plan. It stays live until agent video ships and works.

---

## Problem Frame

The workspace agent already generates text and native carousel graphics in-chat, but **video is broken as a one-shot**: `generate_full_pipeline(video)` produces storyboard structure only — `routeByFormat` has no video render leg — and `render_video` hits a divergent VPS-worker endpoint. Meanwhile this repo has **four mature, merged AI-media surfaces** (AI Videos, Story Studio, Reels, AI Avatars) that already produce video via modern models (Seedance/Wan/HappyHorse/HeyGen), but each is a standalone dashboard tool scoped to a single publisher, invisible to the agent and to the per-client workspace.

The transformation goal is for the agent to be the single content-creation surface. Phase 1 makes **video** agent-native by reusing what we already built, so the agent gains real video capability without a rewrite and without regressing the wizard.

**Who is affected:** account managers / staff operating client workspaces (new in-chat video capability); clients (branded video in their masthead voice); the platform (credit spend on paid video models routed through the agent).

---

## Requirements

- **R1** — The agent can produce a video from a chat request in a client workspace, routed automatically between avatar-presenter and scene-based based on the story and Brand Kit config, with explicit chat overrides honored.
- **R2** — Default deliverable is 9:16 vertical, narrated in the Brand Kit voice, multi-scene stitched; aspect ratio, length, narration, presenter, style, and model are overridable via Brand Kit config or chat.
- **R3** — A new Brand Kit "Video" config section lets the operator set: presenter/avatar identity, voice, visual style + aspect ratio, and preferred model / quality tier. The agent reads it via `loadBrandIdentity`; when unset, native tooling defaults apply.
- **R4** — Multi-scene video follows **storyboard → review-in-chat → approve → render**; the credit-expensive render never fires on an unreviewed first draft.
- **R5** — Every media generation the agent triggers is workspace-attributable: it executes as the human actor (`agent_tasks.triggered_by`), re-authorizes per call via `resolveWorkspaceActor`, and surfaces in the workspace `content_outputs` feed.
- **R6** — Credit billing reuses each surface's existing deduct/refund path; per-user rate caps and idempotency (CAS claim before paid provider call) are respected.
- **R7** — The wizard's VPS presenter video path is unchanged and undeleted; a regression guard proves it.
- **R8** — Video generation tools are subject to `agent_config.enabledTools` policy; `publish_content` stays gated (video generation does not auto-publish).

---

## Key Technical Decisions

### KTD-1 — Reuse existing surfaces as tools; do NOT patch the VPS path or build a new generator
The agent's video is built on **AI Avatars** (`submitAvatarGeneration`, already wrapped as `generate_avatar`) and **Story Studio's model/provider libraries** (`routeShot`, `generateStoryImage`, narration TTS, provider submit fns). Rationale: all four surfaces are on `main` and proven; reuse is faster and lower-risk than a rewrite; the VPS presenter path is legacy and stays wizard-only per R7.

### KTD-2 — Persist into the EXISTING `runs` + `content_outputs` model; reuse the existing `render_video` path (revised after doc-review)
> **Revised 2026-07-18 (doc-review, feasibility P1/P2 + adversarial F1):** the original "persist to a fresh model, avoid `runs`" framing is **not feasible** — `content_outputs` is `NOT NULL run_id` + `NOT NULL content` (schema baseline), i.e. FK-bound to a `runs` row. The workbench content model **already is** `runs` + `content_outputs`, and `executeRenderVideo` (`agent-tools.ts`) **already** POSTs to the worker's `/api/render` with `{runId, contentOutputId}` to render a multi-scene video from `runs.storyboard.sections`. So the low-risk path is to **participate in that existing model**, not build a parallel one and not adopt `story_*`.

The agent's scene-based video creates a lightweight **`runs` row** (source/format) whose `storyboard.sections` holds the scene array in the shape `get_video_assembly`/`reorder_video_scenes` already parse, plus its **`content_outputs`** feed row — then drives the **existing `render_video` → `/api/render`** path. This dissolves most of the "rebuild the orchestration" risk: we reuse Story Studio's **generation** libs (`routeShot`/`autoModel`, `generateStoryImage`, and the DashScope/Seedance provider submit fns) to produce the AI-model **clips**, but the run/feed/reorder/render orchestration is the workbench's own, already-built machinery.
- **Narration reuse boundary (corrected):** `generateEpisodeNarration` is `story_*`-coupled (keyed on `episodeId`, reads `story_episodes`/`story_scenes`/`story_shots`) — **not** reusable. The reusable substrate is one level down: `synthesizeSpeech` (`@/lib/ai/dashscope-tts`) + `chunkTextForTTS`/`concatenateWavBuffers` (`@/lib/ai/audio-utils`) + `narrationTone()`. Scene-narration orchestration is new code (same honest caveat that applies to `submitShotRender`, which is also `story_shots`-coupled and NOT directly reusable).
- **Why not "wholesale story_*"**: creating hidden `story_projects/episodes` per agent request gives two coexisting content models per client and drags in the `story_studio_block_client_writes` service-role trigger. Rejected.

### KTD-3 — Scoping bridge: the `generate_avatar` pattern + `content_outputs` linkage (recommended)
Execute every media tool as the **human actor's `userId`** (`agent_tasks.triggered_by`) with the **service client**, re-running `resolveWorkspaceActor(workspaceId, actorUserId)` on **every** side-effecting call (per CLAUDE.md's tool-executor rule). Generation rows stay `publisher_id`-scoped but carry `client_workspace_id` where the column exists (`ai_video_generations` has it, nullable; add it to `ai_avatar_generations`). *(Note: `PREPARED_set_workspace_id_not_null.sql` covers `runs`/`content_outputs`/`lenses`/`brand_kits`, NOT `ai_video_generations` — a NOT-NULL cutover for the generation tables would need its own prepared migration.)* The **`content_outputs` row is the feed's workspace-scoped source of truth** — the agent creates one per finished video so it appears in the client feed. This is exactly how `executeGenerateAvatar` already gates and calls a paid lib.

### KTD-4 — Final render: confirm the EXISTING `/api/render` path stitches before assuming a new one (revised after doc-review)
> **Revised 2026-07-18 (doc-review, feasibility P2 #4 + adversarial F2/F3):** the plan originally treated the VPS worker as a generic black box needing a new stitch endpoint (Q1), and made that unverified capability the flagship's critical path. But `executeRenderVideo` **already** drives the worker's `/api/render` to render multi-scene video from `runs.storyboard` — so server-side multi-scene assembly plausibly **already exists**. **The load-bearing unknown (worker contract) is retired FIRST via a pre-Phase-1 spike (U0), not deferred to U7's implementation.**
- **Phase 1a (no stitch, ships first):** avatar-presenter clip (HeyGen returns a complete video) and single narrated Seedance scene need **no concatenation** → fully server-side.
- **Phase 1b (multi-scene):** drive the **existing `/api/render`** path (feeding it AI-model-generated clips via `runs.storyboard`) if U0 confirms it stitches; only if it does not do we add a concat/mux job on the same worker. Either way the worker is used as assembly infra, **not** for its presenter-video *generation* (which stays wizard-only, R7). The local-ffmpeg handover remains a documented power-user fallback.
- **VPS worker lifespan (adversarial F3):** the worker is retired *as a presenter-video generator* but **retained as assembly/render infra** for the agent path — these are different roles on the same host. The plan depends only on the assembly role; if the transformation later decommissions the host entirely, multi-scene stitch moves to a cloud-render service (Alternatives).

### KTD-5 — Review surface: reuse workspace chat + content feed + `reorder_video_scenes` (recommended)
Multi-scene storyboards are surfaced as a reviewable `content_outputs` feed item in the existing workspace chat/feed; the operator reorders via the existing `reorder_video_scenes` tool and approves to trigger render. **No new scene canvas in Phase 1** — a richer canvas is a Phase 2+ enhancement. Rationale: stays in the one agentic surface, minimal new UI, and the approve-gate maps cleanly onto R4.

### KTD-6 — Brand Kit Video config lives on `brand_kits.video_config` (jsonb), read by `loadBrandIdentity`
A single jsonb column keeps it with the rest of the brand kit `loadBrandIdentity` already reads (colors/guidelines/avatar_url/visual_identity). Extend the `BrandIdentity` interface with a `video` field. Voice remains mis-keyed (#343) — the Video config's voice selection is the **workspace-scoped** voice we want; this plan sets the pattern #343 later generalizes.

---

## High-Level Technical Design

### Component + data flow

```mermaid
flowchart TD
  U[Operator in workspace chat] -->|"make a video about X"| AG[Agent loop]
  AG -->|reads| BI[loadBrandIdentity + video_config]
  AG -->|calls| GV[generate_video tool executor]
  GV -->|resolveWorkspaceActor per call| AUTH{authorized?}
  AUTH -- no --> ERR[403]
  AUTH -- yes --> RT[route: avatar vs scene]
  RT -->|avatar| AV[submitAvatarGeneration - HeyGen]
  RT -->|single scene| SC1[routeShot + Seedance provider]
  RT -->|multi-scene| SB[storyboard plan]
  SB --> REV[content_outputs feed item -> review-in-chat]
  REV -->|reorder_video_scenes + approve| REN[per-scene render: generateStoryImage + clip + narration]
  REN --> STITCH[VPS worker ffmpeg stitch]
  AV --> CO[content_outputs row - workspace-scoped feed]
  SC1 --> CO
  STITCH --> CO
  AV -.publisher-scoped.-> AAG[(ai_avatar_generations + client_workspace_id)]
  SC1 -.publisher-scoped.-> AVG[(ai_video_generations + client_workspace_id)]
  REN -.-> AVG
  CO --> FEED[Workspace content feed]
```

### Routing decision (avatar vs scene vs multi-scene)

```mermaid
flowchart TD
  START[generate_video called] --> HASAV{Brand Kit presenter/avatar set AND story suits a talking-head?}
  HASAV -- yes --> AVATAR[avatar-presenter path - HeyGen, single clip, no stitch]
  HASAV -- no --> LEN{requested/needed length > single-clip max ~10s OR multiple beats?}
  LEN -- no --> SINGLE[single Seedance scene - no stitch]
  LEN -- yes --> MULTI[multi-scene: storyboard -> review -> render -> VPS stitch]
```

### Render lifecycle (multi-scene)

```mermaid
stateDiagram-v2
  [*] --> storyboarding
  storyboarding --> awaiting_review: scenes proposed in feed
  awaiting_review --> rendering: operator approves (reorder optional)
  awaiting_review --> storyboarding: operator requests changes
  rendering --> stitching: all scene clips + narration complete
  stitching --> completed: VPS worker muxes 9:16, reuploaded, content_outputs updated
  rendering --> failed: scene/provider failure (keep prior on re-render)
  stitching --> failed: stitch error
  failed --> rendering: retry
```

---

## Implementation Units

Structured as: a de-risking **spike (U0)** first, then **Phase 1a (U1–U4)** — end-to-end agent video with no stitching, then **Phase 1b (U5–U7)** — multi-scene storyboard/review/render, and **U8** as the cross-cutting guardrail + verification unit.

### U0. Spike — inventory the VPS worker contract; retire the multi-scene-render unknown FIRST

**Goal:** Resolve Open Question Q1 before any Phase 1b investment: does the existing worker already assemble multi-scene video, and via which contract?
**Requirements:** de-risks R2, R4 (the flagship multi-scene deliverable).
**Dependencies:** none — runs before everything else.
**Files:** none (investigation); output is a short findings note appended to this plan + Q1 resolution.
**Approach:** Read the two in-repo callers — `executeRenderVideo` (`agent-tools.ts`, POSTs `${workerUrl}/api/render` with `{runId, contentOutputId, rerender}`) and `generate-video.ts` (POSTs `${workerUrl}/jobs`) — and the external worker repo, to determine: (a) does `/api/render` already stitch a multi-scene `runs.storyboard` into one video; (b) can it ingest AI-model-generated clip URLs (vs generating its own); (c) what its callback/auth contract is. **This is the load-bearing risk (adversarial F2) — retire it before U1–U4, not at U7.** If `/api/render` already stitches AI clips → U7 shrinks to "feed it clips"; if not → U7 adds a concat job or routes to a cloud-render fallback.
**Execution note:** Pure investigation/spike; output is a decision, not code. Blocks U6/U7 scope finalization.
**Test expectation:** none — spike. 
**Verification:** Q1 resolved with a written finding: multi-scene assembly is either (a) reuse `/api/render`, (b) extend the worker, or (c) cloud-render. U6/U7 file/test lists finalized against that answer.

> **U0 partial finding (2026-07-18, in-repo callers inspected):** the worker **already assembles multi-scene video server-side.** `executeRenderVideo` POSTs only `{runId, contentOutputId, rerender}` to `/api/render` — a *re-render* of an existing content output's video from its `runs.storyboard`, so the worker owns the storyboard→assembled-video step. `generate-video.ts` POSTs the full generation payload (`videoStructure`, `storyboard`, `presenterConfig`) to `/jobs` — the wizard's presenter-video generation. **So server-side stitching exists (Q1's core risk is retired).** The **only residual unknown** — resolvable solely by reading the external worker repo — is whether the worker can **ingest externally-generated (Seedance/HeyGen) clip URLs** to stitch, or whether it only assembles clips it generates itself. That narrows U7 to an ingestion-contract question, not a "does stitching exist at all" question.

### U1. Brand Kit Video config — schema + read layer

**Goal:** Persist a per-workspace video config and expose it to the agent + image/video generation via `loadBrandIdentity`.
**Requirements:** R3, R6 (model/quality tier feeds billing).
**Dependencies:** none.
**Files:**
- `supabase/migrations/20260718_add_brand_kit_video_config.sql` (new — `brand_kits.video_config jsonb default '{}'::jsonb`; hand-run per repo convention)
- `src/lib/brand/brand-identity.ts` (extend `BrandIdentity` with `video: VideoConfig | null`; SELECT `video_config`; map into return)
- `src/lib/brand/video-config.ts` (new — `VideoConfig` type + zod schema + `resolveVideoConfig(raw)` with native-default fallback)
- `src/lib/brand/__tests__/video-config.test.ts` (new)
**Approach:** `VideoConfig` fields: `presenterAvatarId?` (references an AI-avatar preset/generated id or `null`), `voice?` (VoiceConfig shape, workspace-scoped), `visualStyle?` (cinematic/anime/… from Story Studio's enum), `aspectRatio?` (`9:16`/`16:9`/`1:1`, default `9:16`), `preferredModel?` + `qualityTier?`. `loadBrandIdentity` returns `video: resolveVideoConfig(kit?.video_config)` — never throws (mirrors the existing null-safe contract). Unset fields resolve to native defaults at read time.
**Patterns to follow:** the existing `loadBrandIdentity` null-safe read + `emptyIdentity()`; Story Studio `visual_style`/`aspect_ratio` enums.
**Test scenarios:**
- Happy path: a `brand_kits.video_config` with all fields → `loadBrandIdentity().video` returns them parsed.
- Edge: `video_config = {}` or column null → `video` resolves to native defaults (aspect `9:16`, no presenter, style unset), never null-throws.
- Edge: partially-set config (only `voice`) → other fields fall back to defaults.
- Error: malformed jsonb (bad enum) → zod drops the bad field to default, logs, does not throw.
**Verification:** `loadBrandIdentity` for a workspace with a saved video config returns the parsed `video` block; unset workspace returns defaults.

### U2. Brand tab — Video config UI

**Goal:** Let the operator set the Video config in `/w/[workspaceId]/brand`.
**Requirements:** R3.
**Dependencies:** U1.
**Files:**
- `src/app/api/w/[workspaceId]/brand-doc/route.ts` (surface + PATCH `video_config`; service-role write, staff-gated via `resolveWorkspaceActor`)
- `src/components/workspace/brand/VideoConfigSection.tsx` (new — presenter/avatar picker, voice picker, style + aspect selectors, model/quality tier)
- `src/app/w/[workspaceId]/brand/page.tsx` (mount the new section)
- `src/components/workspace/brand/__tests__/VideoConfigSection.test.tsx` (new)
**Approach:** Reuse the existing brand-doc PATCH pattern (optimistic-concurrency where the sibling editors use it). Avatar picker reuses `list_avatars`/AI-Avatars preset list; voice picker reuses the `video_voices` slug→display pattern (server resolves the id; client holds slug + name only, per the voice-id security rule). Aspect/style are simple selects.
**Patterns to follow:** the canonical Brand tab editors shipped in #354; `GET /api/w/[id]/brand-doc`; voice-slug resolution security rule (CLAUDE.md).
**Test scenarios:**
- Happy path: setting presenter + voice + style + aspect + model → PATCH persists to `brand_kits.video_config`; reload shows saved values.
- Edge: clearing a field → persists as unset → agent falls back to native default (asserted via U1).
- Error: non-staff actor → PATCH 403 (`resolveWorkspaceActor`).
- Integration: saving here → `loadBrandIdentity().video` reflects it (crosses UI → DB → read layer).
**Verification:** operator can set and persist all five config fields; a non-staff user cannot PATCH.

### U3. Workspace scoping bridge for media generations

**Goal:** Make publisher-scoped generations workspace-attributable and feed-visible.
**Requirements:** R5, R6.
**Dependencies:** none (usable by U4+).
**Files:**
- `supabase/migrations/20260718_add_ai_avatar_workspace_id.sql` (new — `ai_avatar_generations.client_workspace_id uuid null references client_workspaces(id)`; index; hand-run)
- `src/lib/agent/media-bridge.ts` (new — `linkGenerationToWorkspace({ serviceClient, workspaceId, actorUserId, generationRef, modality })` creates/updates a `content_outputs` feed row and stamps `client_workspace_id` on the generation row)
- `src/lib/agent/agent-tools.ts` (extend `executeGenerateAvatar` to call the bridge; ensure per-call `resolveWorkspaceActor`)
- `src/lib/agent/__tests__/media-bridge.test.ts` (new)
**Approach:** The bridge is the single choke point that turns a publisher-scoped generation into a workspace feed item. `ai_video_generations.client_workspace_id` already exists — populate it. Add the column to `ai_avatar_generations`. The `content_outputs` row (workspace-scoped, and requiring a `run_id` + `content` per KTD-2 — create the lightweight `runs` row here) carries the display/feed state; generation tables carry the denorm workspace id for filtering.
- **MANDATORY cross-workspace read isolation (security P2 — the RAG-leak class):** every agent-reachable generation *read* must filter by `client_workspace_id = workspaceId`, not just `publisher_id`. Today `executeListAvatars`/`executeGetAvatarStatus` filter only by `publisher_id` (`agent-tools.ts`), so a multi-workspace **staff** actor calling `list_avatars` inside workspace A would see workspace B's generations. This unit **adds the workspace filter to `list_avatars`, `get_avatar_status`, and every new single/multi-scene status/list read.** This resolves **Open Question Q3 as: add the column AND require all reads to filter on it.**
- **`executeGenerateAvatar` signature (feasibility P3):** it currently takes `(args, userId, serviceClient)` with no `workspaceId`; thread `workspaceId` (and the resolved `scoped`) in so the bridge can stamp the workspace. Per-call re-auth is satisfied structurally at the `executeAgentTool` dispatch layer (`resolveWorkspaceActor` + `assertToolEnabled` run on every dispatch), not inside the avatar executor.
- Generation rows stay `publisher_id`-owned; the workspace column + the `content_outputs` row are the workspace boundary.
**Patterns to follow:** `executeGenerateAvatar` (`agent-tools.ts:864`); the content_outputs feed rows written elsewhere in `agent-tools.ts`; CLAUDE.md "re-verify per call, execute as the human."
**Test scenarios:**
- Happy path: bridge called for a completed avatar → `content_outputs` row created with `client_workspace_id` = workspace, `created_by` = actor; generation row stamped with workspace id.
- Edge: bridge called twice for the same generation (idempotent) → one feed row, not two.
- Error: actor not authorized for workspace at call time → bridge refuses, no feed row.
- Integration: `generate_avatar` end-to-end → avatar appears in the workspace content feed (not just the publisher's AI-Avatars dashboard).
- **Cross-workspace isolation (security P2):** a staff actor authorized for workspaces A and B, with generations in both → `list_avatars`/`get_avatar_status` inside A's agent returns ONLY A's rows, never B's.
- Edge: `content_outputs` insert requires `run_id` + `content` → the bridge creates the lightweight `runs` row first; a missing run must not 500.
**Verification:** an agent-triggered avatar shows in the target workspace's feed, is filterable by `client_workspace_id`, and is invisible to a sibling workspace's agent reads.

### U4. `generate_video` agent tool — routing + no-stitch paths

**Goal:** One agent tool that reads Brand Kit video config, routes avatar vs single-scene, executes as actor, and lands the result in the feed. (Multi-scene deferred to U5–U7.)
**Requirements:** R1, R2 (single-clip subset), R5, R8.
**Dependencies:** U1, U3.
**Files:**
- `src/lib/agent/tool-definitions.ts` (add `generate_video` schema + `AgentToolName` union member + `TOOL_LABELS` entry)
- `src/lib/agent/tool-policy.ts` (ensure `generate_video` is in the default set; NOT gated; `publish_content` stays gated)
- `src/lib/agent/agent-tools.ts` (new `executeGenerateVideo`: load video config, decide route, call `submitAvatarGeneration` or a single-scene Seedance submit via `routeShot`+provider, bridge to feed)
- `src/lib/agent/video/route-video.ts` (new — `decideVideoRoute({ videoConfig, requestedLength, storyHints })` → `'avatar' | 'single_scene' | 'multi_scene'`)
- `src/lib/agent/video/submit-single-scene.ts` (new — thin submit: keyframe optional, one Seedance clip, **plus narration via the `dashscope-tts` substrate (KTD-2)**, CAS-claim, deduct, `drainPendingJobs`, persist to `runs` + `content_outputs` + `ai_video_generations` + workspace id)
- `src/lib/agent/__tests__/route-video.test.ts`, `src/lib/agent/video/__tests__/submit-single-scene.test.ts` (new)
**Approach:** Single-scene is **narrated** (R2 says the default deliverable is narrated — a silent clip does not satisfy R2). Reuse `submitAvatarGeneration` unchanged (already gated for preset/generated only). Single-scene reuses `routeShot` for model selection + the Seedance provider submit + the `processing→downloading` CAS + `drainPendingJobs`, and synthesizes narration from the scene text.
- **Routing contract (adversarial F4):** `decideVideoRoute` runs BEFORE any storyboard, so it cannot key on "beats" (which only exist post-storyboard) — the circular dependency is resolved by routing on **explicit request signals only** (requested duration, an explicit "presenter/avatar" ask, or an explicit "just a quick clip") and treating `multi_scene` as the **default for anything non-trivial**, with single→multi a cheap promotion. The avatar gate needs a defined "suits a talking-head" contract (short, direct-address script + a configured presenter), not an open LLM judgment. Enforce the **HeyGen ~900-char script cap** (CLAUDE.md): a script over the cap cannot route to `avatar`. A misroute costs a full re-spend, so when ambiguous, prefer the storyboard-review path (cheap to review) over a paid avatar guess.
**Patterns to follow:** `executeGenerateAvatar`; Story Studio `routeShot`/provider submit; AI-Videos `ai_video_generations` pending-row + drain pattern; the model-aware credit cost + refund helpers.
**Test scenarios:**
- Happy path (avatar): Brand Kit has a preset avatar + short script → routes `avatar`, calls `submitAvatarGeneration`, feed row appears.
- Happy path (single scene): no presenter, short quick-clip request → routes `single_scene`, one Seedance clip **with narration**, feed row appears.
- Edge: non-trivial request → routes `multi_scene` → returns the "needs storyboard" signal (no spend yet).
- Edge: script over the HeyGen ~900-char cap → cannot route to `avatar` (falls to scene-based); no failed HeyGen spend.
- Edge: chat override ("landscape", "use avatar Y") beats Brand Kit defaults.
- Error: unauthorized actor → 403 before any provider call; no credit deducted.
- Error: provider failure after deduct → refund fires (reuse existing refund helper); feed shows failed.
- Integration: tool registered → appears in the model's tool list only when policy allows; a disabled `generate_video` is filtered out AND re-checked in the executor.
**Verification:** in a workspace with an avatar configured, "make a short video about X" produces an avatar clip in the feed; with no presenter, a single Seedance scene.

### U5. Multi-scene storyboard + review-in-chat

**Goal:** Generate a scene plan, surface it as a reviewable feed item, and gate render on approval.
**Requirements:** R4.
**Dependencies:** U4.
**Files:**
- `src/lib/agent/video/build-storyboard.ts` (new — reuse Story Studio storyboard prompt/model libs at the prompt layer; emit an ordered scene list: per-scene description, image prompt, narration text, duration)
- `src/lib/agent/agent-tools.ts` (extend `executeGenerateVideo` multi-scene branch to persist a storyboard-status `content_outputs` item and stop for review; wire existing `reorder_video_scenes` + an approve affordance)
- `src/lib/agent/video/__tests__/build-storyboard.test.ts` (new)
**Approach:** Storyboard persists into **`runs.storyboard.sections`** in the exact shape `get_video_assembly` already parses (`section.duration/script/narration/caption`), with the `content_outputs` row in an `awaiting_review` state — so the **existing `get_video_assembly` and `reorder_video_scenes` tools work unmodified** (feasibility P2; this is why KTD-2 uses the runs model). Narration text is written in the workspace `content_language`. No new canvas (KTD-5).
- **Per-scene edit in the review gate (adversarial F5):** reorder + whole-storyboard-regenerate alone is too coarse — an operator facing "reorder or re-roll everything" approves blind, defeating R4. The MVP review MUST allow **per-scene edit of the narration text and image prompt** (a targeted mutation on one `runs.storyboard.sections[i]`, not a full re-roll), so a single wrong scene is fixable without re-rolling the good ones. This is the minimum for the credit gate to earn its keep.
**Patterns to follow:** Story Studio `buildStoryboardScenePrompts` (prompt layer only); existing `get_video_assembly`/`reorder_video_scenes` tools (unmodified); the wizard's assembly-step review shape; the missing-scene retry pattern.
**Test scenarios:**
- Happy path: multi-scene request → ordered scenes with prompts + narration in `runs.storyboard.sections`, `content_outputs` `awaiting_review`; no render, no spend.
- Edge: reorder scenes via `reorder_video_scenes` (unmodified) → order persists; approve uses the new order.
- Edge: per-scene edit of scene 3's narration/prompt → only scene 3 changes; scenes 1–2 untouched (no re-roll).
- Edge: operator requests a full regenerate → storyboard re-rolls, still no render.
- Error: storyboard model returns malformed JSON → retry (mirror Story Studio's scene-gen retry), surface a clear failure, no spend.
- Integration: approve transitions the item to `rendering` and triggers U6.
**Verification:** a multi-scene request stops at a reviewable storyboard; render only fires after explicit approval.

### U6. Multi-scene render orchestration (libraries-only reuse)

**Goal:** Render each approved scene (keyframe + clip + narration) and persist to the workbench model.
**Requirements:** R2, R5, R6.
**Dependencies:** U5.
**Files:**
- `src/lib/agent/video/render-scenes.ts` (new — per-scene: `generateStoryImage` keyframe (optional) → `routeShot`+provider clip → narration via `dashscope-tts` substrate; CAS-claim per scene; **server-side approval re-check**; deduct; `drainPendingJobs`; persist to the `runs`/`content_outputs` + `ai_video_generations` model)
- `src/app/api/cron/agent-video-drain/route.ts` (new — reconcile closed-tab renders, mirror `story-shot-queue`/`ai-video-reupload` cron shape; re-sync CDN→permanent URLs; **enforce `CRON_SECRET`**)
- `src/lib/agent/video/__tests__/render-scenes.test.ts` (new)
**Approach:** Reuse Story Studio's **generation** libs (`generateStoryImage`, `routeShot`, providers) + the **`dashscope-tts` narration substrate** (`synthesizeSpeech`/`audio-utils`/`narrationTone` — NOT `generateEpisodeNarration`, which is `story_*`-coupled per KTD-2). Persist to the `runs`/`content_outputs` model, driving the existing `/api/render` per U0. Apply the CDN-expiry re-sync rule (denorm URLs must be re-synced after reupload). Respect per-user concurrency + hourly caps. Narration voice = Brand Kit voice (U1).
- **Server-side approval precondition (security P3 — R4 enforcement):** the render entrypoint MUST re-read the `content_outputs`/run item and refuse unless it is in the approved state — never trust a caller-supplied "approved" flag or let `render_video` target an un-approved storyboard directly (same rule as `publish_content`'s server-side `review_status === 'approved'` check).
- **Cron auth (security P3):** the new drain route enforces the repo's `CRON_SECRET` gate (an unauthenticated reconcile endpoint driving paid renders + reuploads is a work-amplification/DoS surface).
- **`generateStoryImage` client (feasibility P3):** it needs both an RLS client (concurrency check + insert) and a service client; the executor path has only the service client — decide which to pass and note the concurrency-cap implication.
**Patterns to follow:** Story Studio `submitShotRender` (as a *shape reference*, not a direct call — `story_shots`-coupled), `drainStoryShots`, the video-URL CDN-expiry re-sync solution doc; AI-Videos reupload cron; `publish_content`'s server-side review-status gate.
**Test scenarios:**
- Happy path: 3 approved scenes → 3 clips + 3 narration WAVs produced, each persisted with workspace id.
- Edge: one scene fails → others complete; failed scene retryable; prior good clip kept on re-render.
- Edge: CDN URL expiry → reupload cron swaps to permanent Supabase URL and re-syncs the denorm.
- Error: per-user concurrency cap hit → scenes queue rather than error.
- Error: provider charges then task dies → CAS claim taken before the paid call prevents double-charge on retry.
- **Security: render called on an un-approved (`awaiting_review`) item → refused server-side, no deduct** (R4).
- **Security: drain cron with missing/wrong `CRON_SECRET` → 401**, no state change.
- Integration: all scenes complete → transitions the item to `stitching` (U7).
**Verification:** every approved scene renders a clip + narration; render refuses un-approved items; the cron rejects unauthenticated calls; failures are isolated and retryable; no double-charge across a crash.

### U7. Server-side multi-scene stitch via the VPS worker

**Goal:** Concatenate scene clips + narration into the final 9:16 video server-side, without local ffmpeg.
**Requirements:** R2, R4.
**Dependencies:** U6.
**Files:**
- `src/lib/agent/video/stitch.ts` (new — POST a stitch job to `VIDEO_WORKER_URL` with ordered clip URLs + per-scene narration URLs + recipe (hard cuts, per-scene time-stretch to narration, lead-in/tail); poll/callback; reupload the final MP4; update `content_outputs`)
- `src/app/api/webhook/agent-video-stitch/route.ts` (new — worker callback → mark `completed`, store permanent URL)
- `docs/reference/agent-video-stitch-contract.md` (new — the worker stitch job contract)
- `src/lib/agent/video/__tests__/stitch.test.ts` (new)
**Approach:** **Scope contingent on U0.** If U0 finds the existing `/api/render` already stitches a multi-scene `runs.storyboard` from supplied clips → U7 shrinks to feeding it the AI-model clips + narration and reusing its existing callback. If not → add a concat/mux job on the same worker, recipe mirroring the proven `build-handover.ts` assembly rules (hard cuts, time-stretch each clip to its narration, lead-in + held-frame tail, audio fades) executed server-side. Local-ffmpeg handover stays a documented power-user fallback (not removed).
- **Webhook security (security P1):** the stitch callback is internet-facing and flips a `content_outputs` row to `completed` with a caller-supplied URL, and reuploads that URL server-side (an SSRF sink). It MUST: (a) verify a shared-secret/HMAC on the callback, (b) validate the `jobId`/generation id against a real pending stitch claimed for this workspace, and (c) route the reupload fetch through `src/lib/net/safe-fetch.ts` with a host allowlist. Reuse the existing `/api/render` callback auth if U0 shows one exists.
**Patterns to follow:** `build-handover.ts` recipe; the existing `/api/render` + `/jobs` worker contracts (per U0); `reels/from-url` SSRF handling via `safe-fetch.ts`; the n8n-webhook auth pattern; CDN→permanent reupload.
**Test scenarios:**
- Happy path: N clips + narration → one 9:16 MP4, hard cuts, each scene stretched to its narration, stored permanently, feed item `completed`.
- Edge: a scene with no narration (silent) → keeps natural length + held-frame tail (mirror the partial-narration rule).
- Edge: aspect override `16:9` → stitched output honors it.
- **Security: unauthenticated/forged stitch callback → rejected; a callback whose job id has no pending stitch for the workspace → rejected; reupload of a non-allowlisted host → refused.**
- Error: worker stitch fails → feed shows failed, retryable; no orphaned partial.
- Integration: authenticated worker callback → `content_outputs` flips to completed with the permanent URL playable in the feed.
**Verification:** a multi-scene approved storyboard yields one playable stitched 9:16 video in the feed, produced entirely server-side.

### U8. Guardrails, policy, and regression proof

**Goal:** Prove the wizard path is untouched, video tools obey policy, and billing/caps hold.
**Requirements:** R6, R7, R8.
**Dependencies:** U4 (and U7 where present).
**Files:**
- `src/lib/agent/__tests__/video-tool-policy.test.ts` (new — `generate_video` in default set, filtered when disabled, re-checked in executor; `publish_content` still gated)
- `src/lib/content/__tests__/wizard-video-untouched.test.ts` (new — structural guard: `generate-video.ts` still posts to `VIDEO_WORKER_URL/jobs`; agent path does not import/mutate it)
- `docs/plans/2026-07-18-001-priority-backlog-v2.md` (update the living tracker: Phase 1 progress)
**Approach:** Pure test/guard unit. The wizard-untouched guard is a structural test (mirror the repo's existing structural pipeline tests) asserting the legacy generator is unchanged and the agent video modules never import it. Confirm `deduct_credits`/refund reuse and per-user caps via the U4/U6 tests; this unit adds the policy + regression coverage.
**Test scenarios:**
- `generate_video` appears in the default tool set and is excluded when `enabledTools` is a non-empty allowlist omitting it.
- A model calling `generate_video` when disabled is rejected by the executor re-check.
- `publish_content` remains gated (off by default) regardless of the new tools.
- Structural: `generate-video.ts` unchanged signature + endpoint; no agent-video module imports it.
**Test expectation:** feature-bearing (policy + regression). 
**Verification:** all guards green; the wizard video path is provably unmodified.

---

## Scope Boundaries

**In scope:** agent-native video (avatar + scene), Brand Kit Video config, workspace scoping bridge, storyboard→review→render→stitch, credit/policy/guardrail wiring.

### Deferred to Follow-Up Work
- **Reels formats as agent tools** (UGC/faceless/paper-explainer) — Reels' hard blocker is the same local-ffmpeg final render; wrap after U7 proves the VPS-stitch pattern. (Tracked in the backlog's Phase 1 notes.)
- **`refine_content` tool** and **Figma templating retirement** — the other Phase 1 items; separate smaller plans (backlog § Phase 1).
- **Richer scene-review canvas** — Phase 2+ (KTD-5 keeps chat/feed review for now).
- **`ai_video_generations.client_workspace_id NOT NULL`** — needs its own prepared migration (the existing `PREPARED_set_workspace_id_not_null.sql` does NOT cover this table); enforce after backfill, once all writers populate it.
- **#343 voice re-key generalization** — this plan sets the workspace-scoped-voice pattern in the Video config; #343 generalizes it across formats.

### Out of scope / non-goals
- **Touching or deleting the wizard's VPS presenter video path** (R7) — explicitly forbidden until agent video ships and works.
- **Adopting the `story_*` schema as the agent's content model** (KTD-2).
- **New AI video providers/models** beyond what the four surfaces already support.

---

## Alternatives Considered

- **Reuse `story_*` pipeline wholesale** (drive hidden `story_projects/episodes` per agent request). Maximum reuse of the async machinery, least new orchestration code — rejected as the default because it creates two content models per client, duplicates the feed, and drags in the service-role write trigger. Kept as a fallback if U6's from-scratch orchestration proves heavier than expected.
- **Patch the VPS presenter path into the agent** (reuse `generate-video.ts`). Rejected per the operator's re-architect decision (2026-07-18) — the presenter worker is legacy; the future is AI-model video.
- **Cloud render service (HyperFrames cloud / Lambda / Cloud Run) for stitching.** Viable, but adds a new dependency when the VPS worker already runs ffmpeg server-side (KTD-4). Revisit if the worker cannot be extended for stitch (Open Question).

---

## Risks & Dependencies

- **Multi-scene assembly path (U7)** — **the load-bearing unknown is retired FIRST by the U0 spike**, not deferred to U7. The existing `/api/render` likely already stitches `runs.storyboard`; U0 confirms before Phase 1b is scoped. Fallbacks (extend the worker, or cloud-render) are known. Phase 1a (U1–U4) does not depend on this and still ships agent video.
- **"Reuse is lower-risk" honesty (adversarial F1)** — the *generation* libs are reused, but the run/feed/render orchestration is the workbench's own already-built machinery (KTD-2 revision), NOT a from-scratch rebuild against a new model — which is what makes the reuse claim hold after the revision. Narration + scene-orchestration are the genuinely new code, flagged honestly.
- **Credit spend through the agent** — paid video models now fire from chat. Mitigated by: review-gate before multi-scene render (R4), CAS-claim-before-charge idempotency (R6), per-user caps, and refund-on-failure reuse.
- **Cross-client leakage** — mitigated by per-call `resolveWorkspaceActor`, executing as the human actor, and `content_outputs` as the workspace-scoped feed truth (KTD-3).
- **DDL is hand-run** (repo convention) — all three migrations (U1, U3, and the deferred NOT-NULL) are applied by Ken in the Supabase SQL Editor, verified against prod, not via MCP apply in CI.
- **CI migration replay self-skips (#315)** — these migrations won't be CI-verified until #315 lands; verify by hand against prod.

---

## Open Questions (deferred to implementation)

- **Q1 (U0 — elevated to a spike, no longer deferred to U7):** Does the existing `/api/render` already stitch a multi-scene `runs.storyboard` from supplied clips, or must the worker be extended (or a cloud-render fallback added)? **Retired FIRST by U0** — it is load-bearing for the flagship deliverable, so it is resolved before Phase 1a investment, not at implementation start.
- **Q2 (U4/U5):** Exact route threshold and the single-clip max seconds by model. Resolve against `AI_VIDEO_MODELS` config at implementation. (Routing no longer keys on post-storyboard "beats" — see U4's routing contract.)
- **Q3 (U3) — RESOLVED:** add `client_workspace_id` to `ai_avatar_generations` AND require **every** agent-reachable generation read to filter on it (the cross-client-leak fix). Not open.

---

## Sources & Research

- **Wizard-parity audit** (this session) — the video gap: `generate_full_pipeline(video)` is structure-only, `routeByFormat` has no video leg, divergent `render_video` endpoint.
- **Media-surfaces capability inventory** (this session) — all four surfaces on `main`, `publisher_id`-scoped, reusable entry points (`submitAvatarGeneration`, `routeShot`, `generateStoryImage`, narration, `drainPendingJobs`), and the two blockers (scoping + local-ffmpeg stitch). `generate_avatar` is the working tool-wrap template.
- **CLAUDE.md** — tool-executor rules (re-verify per call, execute as the human), credit CAS/idempotency, Story Studio model-routing + CDN-expiry re-sync, voice-id security, DDL hand-run convention.
- **Backlog v2** — `docs/plans/2026-07-18-001-priority-backlog-v2.md` (§ The Transformation), the source of the scope decisions.
- **Doc-review pass (2026-07-18)** — four reviewers (coherence, feasibility, security, adversarial) verified against the schema + code. Load-bearing revisions integrated: KTD-2 pivoted onto the existing `runs`+`content_outputs` model (feasibility P1 — `content_outputs` is `NOT NULL run_id`); U0 spike added to retire the worker-contract unknown first (adversarial F2, feasibility #4 — `/api/render` may already stitch); U3 mandates cross-workspace read filtering (security P2 — the RAG-leak class); single-scene made narrated (adversarial F6); narration substrate corrected to `dashscope-tts` (feasibility #3); U5 gains per-scene edit (adversarial F5); U6/U7 gain server-side approval re-check, cron auth, and stitch-webhook HMAC/SSRF guards (security P1/P3).

**Product Contract preservation:** N/A — solo plan (`ce-plan-bootstrap`); scope sourced from this session's operator Q&A, recorded verbatim in the backlog tracker.
