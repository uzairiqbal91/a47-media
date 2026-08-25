---
title: Video Analysis Ingest - Plan
type: feat
date: 2026-07-22
topic: video-analysis-ingest
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Video Analysis Ingest - Plan

## Goal Capsule

- **Objective:** Give the agent a tool to analyze/"watch" a YouTube or Instagram video — returning a transcript plus a structural/style breakdown into the conversation — so it can draft content "like this reel", and let a user promote representative frames into references.
- **This plan's scope:** Implements **R19–R21 and R22 (video tool)** of the on-brand-visual-generation epic — the video-analysis track carved out of plan 004 after document review found its core mechanism unverified and its worker infra non-existent in this repo.
- **Product authority:** Andre Teow (Linear ENG-38 video slice, ENG-41 inspiration slice).
- **Spike-gated:** U1 is a mandatory validation spike. **U2–U4 must not begin until U1 proves the mechanism** — every downstream unit rests on Gemini-video-via-OpenRouter, which has zero precedent in this repo.
- **Open blockers (resolve before shipping):**
  - **Gemini-video mechanism (U1)** — no `video_url` content type or provider-routing code exists in the repo today.
  - **Worker infra (U2)** — this repo has no Trigger.dev; the only Railway box (`stitch-worker`) is single-purpose. U2 stands up net-new worker capability.
  - **Instagram ToS/copyright/GDPR** — an internal legal read before the IG leg ships, explicitly covering U4's *durable repurposing* of third-party frames, not just transient analysis.
  - **YouTube frame-capture feasibility (R21/U4)** — supported, thumbnail-only, or deferred.

---

## Product Contract

### Summary

Add an agent tool that analyzes YouTube and Instagram videos — transcript plus a "watched" structural/style breakdown (hook, pacing, composition) — reusing Apify for acquisition and Gemini native video through OpenRouter for understanding. The analysis is ephemeral, feeding script/content generation; representative frames can be promoted into references.

### Problem Frame

The agent can't learn from a video a user points at, so "make a script like this reel" isn't possible. The value is a transcript *and* an understanding of what's on screen. The challenge is entirely in acquisition and mechanism: acquiring YouTube/Instagram media is a blocked, ToS-sensitive space, and the "watch the video" capability rests on Gemini native video reached through the OpenRouter gateway — a mechanism with no precedent in this codebase and an asynchronous, paid execution model the existing infrastructure was deliberately not built for.

### Key Decisions

- **Apify + Gemini native video via OpenRouter** — YouTube by URL (AI-Studio provider), Instagram by Apify-download → base64 (Vertex provider). No self-hosted yt-dlp/Whisper (YouTube blocks datacenter IPs); no Supadata (duplicates Apify). **This mechanism is unproven here and is validated in U1 before anything is built on it.**
- **Asynchronous execution with a wait/resume bridge.** The Apify client is deliberately fire-and-forget (`.start()` + webhook + reconciler — a synchronous `.call()` orphans paid runs against a 7-day actor default on Vercel's 300s ceiling). The tool kicks off a worker job and the agent turn waits on completion (token/poll), then returns the analysis — it is not a synchronous "reuse the client" call.
- **Per-platform primary + fallback actor, and a video-sized cost cap.** A community actor breaking must not silently take the leg down; the image-scrape `MAX_CHARGE_USD` cap is wrong-sized for per-minute/per-MB video billing.
- **Analysis is ephemeral; frames are promotable.** The analysis lives in the conversation; frames can become ad-hoc or brand-kit references (reusing plan 004's storage + guard).
- **Metered, and gated by input validation.** Paid per call; deduct credits/quota before the vendor call. The YouTube URL is host-validated (youtube.com/youtu.be) before being forwarded to Gemini so the tool can't drive Gemini to fetch arbitrary URLs.

### Requirements

- R19. An agent tool can analyze a YouTube or Instagram video — transcript plus structural/style breakdown — via Apify + Gemini native video through OpenRouter.
- R20. The video analysis is ephemeral (returned into the conversation/task, workspace-scoped) and feeds script/content generation; signed URLs to private media are not persisted into the transcript.
- R21. A user can promote representative frames from an analyzed video into references — ad-hoc, or saved to the brand kit (reusing plan 004's storage/guard).
- R22. The tool registers in the agent tool registry, joins the default set, and is metered.

### Key Flows

- F1. Analyze a reel — user gives a video URL; the tool acquires + "watches" it (async), returns transcript + structure into the conversation; the agent drafts a script "like this". **Covers R19, R20.**
- F2. Reuse a frame — the user promotes a representative frame into references. **Covers R21.**

### Acceptance Examples

- AE1. **Covers R19, R20 (spike).** Given the U1 spike, a `video_url` call through OpenRouter with an explicit provider pin returns a description for a YouTube URL (AI-Studio) and for a base64 clip (Vertex).
- AE2. **Covers R19, R20.** Given a YouTube URL, when analyzed, then a transcript + structural breakdown is returned into the conversation; no private signed URL is written into the transcript.
- AE3. **Covers R19.** Given an Instagram reel URL, when analyzed, then acquisition runs async on the worker (no orphaned paid run) and the analysis returns after completion.
- AE4. **Covers R21.** Given an analyzed Instagram reel, when a frame is promoted, then it becomes a workspace-scoped reference passing plan 004's guard.
- AE5. **Covers R22.** Given a non-youtube host in a "YouTube" call, the tool rejects it before forwarding to Gemini.

### Scope Boundaries

- **References/upload/delete/image-URL vision (R7–R18)** — sibling plan 004.
- **Profile/channel-wide auto-analysis** — a given video/reel URL only.
- **Self-hosted yt-dlp+Whisper / Supadata** — rejected.
- **YouTube frame promotion** — in scope only per the U4 open-question resolution (may be thumbnail-only or deferred).

### Dependencies / Assumptions

- **Gemini-video-via-OpenRouter is unverified in the repo.** Only `image_url` content parts exist (`src/lib/ai/openrouter.ts`); `callOpenRouterVision` is image-only; `gemini-video-provider.ts` calls Google *directly* for video *generation*, not OpenRouter analysis; the OpenRouter client sets no `provider` routing field. U1 proves the mechanism and extends the client with provider routing.
- **No Trigger.dev in this repo; `stitch-worker` is single-purpose** (POST /stitch, express+tsx). ffmpeg + ffprobe *are* in its Docker image and it holds Supabase service-role creds. U2 adds a new authenticated ingest endpoint + `apify-client` + APIFY/OpenRouter secrets on the worker.
- **The Apify client is `.start()`-only** (webhook + reconciler); `MAX_CHARGE_USD = 0.5` is sized for image scrapes. U3 adds the async bridge, per-platform fallback actors, and a video-sized cost cap.
- **Instagram reel base64 vs OpenRouter transport limit** is unverified (Gemini inline ≤100MB; OpenRouter's base64 request cap unknown) — a long/high-bitrate reel may exceed transport limits.
- **Plan 004 provides the reference storage + workspace guard** that U4 promotes frames into.

### Open Questions

**Resolve Before Planning the downstream units (gate on U1)**

- Does OpenRouter broker `video_url` to `google/gemini-2.0-flash` with an enforceable AI-Studio-vs-Vertex `provider` pin? A live 2026-07 probe is required (U1). If it fails, R19 degrades to transcript-only (Apify) and U2–U4 are re-scoped.

**Resolve during implementation**

- Where the agent tool executor runs (Vercel vs worker) and the wait/resume primitive (token vs poll) for the async bridge (U3).
- Instagram ToS/copyright/GDPR read covering durable frame repurposing (U4).
- YouTube frame-capture feasibility (U4) — supported/thumbnail-only/deferred.

### Sources / Research

- `src/lib/ai/openrouter.ts` (image_url only; no `video_url`, no `provider` routing), `gemini-video-provider.ts` (direct Google call, video generation), the proven-probe precedent `scripts/test-gemini-omni.mjs`.
- The Apify client (`.start()`-only, webhook + reconciler, `MAX_CHARGE_USD = 0.5`) and `/api/webhook/apify`.
- `stitch-worker/` (single POST /stitch; ffmpeg/ffprobe in the Docker image; Supabase service-role creds).
- Research dossier `/tmp/compound-engineering/ce-brainstorm/sprint3-multimodal/video-analysis-research.md` (Apify actors incl. per-platform fallbacks; Gemini-video provider split; ToS analysis).
- Plan 004 (`docs/plans/2026-07-22-004-feat-references-and-ingest-plan.md`) — the reference storage + workspace guard U4 reuses.

---

## Planning Contract

### Key Technical Decisions

- **KTD1 — Prove before build.** U1 is a spike that must pass (a `video_url` call through OpenRouter with a provider pin for both legs) before U2–U4 start. It also extends the OpenRouter client with a `provider` routing field.
- **KTD2 — Net-new worker ingest endpoint.** U2 adds an authenticated endpoint (on `stitch-worker` or a new worker) that runs the Apify download + ffmpeg + the Gemini/OpenRouter call, with its own APIFY/OpenRouter secrets — because a base64 reel can't round-trip Vercel's 4.5MB API cap.
- **KTD3 — Async wait/resume, not synchronous.** The tool starts the job and the agent turn waits on completion (token/poll); never a synchronous `.call()`.
- **KTD4 — Reliability + cost.** Per-platform primary+fallback actor; a video-sized `maxTotalChargeUsd`; credit/quota metering; YouTube host validation before forwarding to Gemini; no persisting of signed URLs into the transcript.

### High-Level Technical Design

```mermaid
flowchart TB
  SP[U1 spike: prove video_url + provider pin] -->|pass| BUILD[U2-U4]
  SP -->|fail| DEG[degrade to transcript-only; re-scope]
  U[video URL] --> P{platform?}
  P -->|YouTube host-validated| Y[Gemini video_url = URL, AI-Studio provider]
  P -->|Instagram| W[worker: Apify start -> download MP4 -> base64]
  W --> Vx[Gemini base64, Vertex provider]
  Y --> AN[transcript + structure/style]
  Vx --> AN
  W -. async wait/resume .-> AN
  AN --> CONV[ephemeral into conversation; no signed URLs persisted]
  W --> FR[worker: extract frames] --> PR[promote to plan-004 references]
```

### Sequencing

U1 gates everything. U2 (worker endpoint) precedes U3 (the tool that calls it). U3 delivers R19/R20. U4 (frame promotion) depends on U3 + plan 004's storage.

---

## Implementation Units

### U1. Validation spike: Gemini-video via OpenRouter + provider routing

- **Goal:** Prove the mechanism before any build; extend the OpenRouter client with provider routing (R19/R20 foundation).
- **Requirements:** R19, R20 (mechanism).
- **Dependencies:** none.
- **Files:** a probe script under `scripts/`, `src/lib/ai/openrouter.ts` (add a `provider` routing field + a `video_url` content part), tests alongside.
- **Approach:** Probe a `video_url` call through OpenRouter to `google/gemini-2.0-flash` with an explicit `provider` pin for both legs (a public YouTube URL → AI-Studio; a small base64 clip → Vertex). Confirm the split is enforceable. If it fails, stop and re-scope to transcript-only (Apify) — do not build U2–U4 on an unproven mechanism.
- **Execution note:** Mirror the existing proven-probe pattern (`scripts/test-gemini-omni.mjs`). This unit's output is a go/no-go plus the client extension.
- **Test scenarios:**
  - `Covers AE1.` A YouTube-URL `video_url` call with the AI-Studio pin returns a description; a base64 clip with the Vertex pin returns a description.
  - A request with the wrong provider pin fails predictably (documents the constraint).
- **Verification:** The probe passes for both legs, or the plan degrades to transcript-only with U2–U4 re-scoped.

### U2. Worker video-ingest endpoint

- **Goal:** A net-new authenticated worker endpoint that downloads the reel (Apify), extracts frames (ffmpeg), and runs the Gemini/OpenRouter call (R19 acquisition).
- **Requirements:** R19.
- **Dependencies:** U1.
- **Files:** a new endpoint under `stitch-worker/` (or a new worker), its `apify-client` dependency + APIFY/OpenRouter secrets, tests alongside.
- **Approach:** Add an authenticated endpoint that, given a reel URL, runs the Apify actor to obtain the MP4, extracts frames with the already-installed ffmpeg, base64-encodes for Gemini (mindful of transport size), and returns analysis + frame references. Runs off-Vercel because the base64 reel exceeds the 4.5MB API cap.
- **Execution note:** Verify the base64 reel size against OpenRouter's request limit early; chunk or cap analyzable length if needed.
- **Test scenarios:**
  - The endpoint authenticates and rejects unauthenticated callers.
  - Given a reel URL, it returns analysis + frame references without leaving an orphaned Apify run.
  - An oversized reel is handled (capped/chunked), not silently truncated.
- **Verification:** The worker can acquire + analyze an Instagram reel end to end.

### U3. Video-analysis agent tool with async wait/resume

> **Split for delivery (2026-07-23).** U3 was carved into two independently-shippable legs. The **YouTube leg shipped** as its own PR (`feat/watch-video-youtube`): the `watch_video` tool, host-validated (AE5), metered 3 credits (deduct→refund, R22), pinned to `google-ai-studio`, returning transcript + a Hook/Pacing/On-screen-text/Composition/Overall breakdown (AE2). It is **fully synchronous** — the agent chat route is `maxDuration=300` and the single Gemini call fits, so no worker, async bridge, or token/poll is involved; that machinery below belongs only to the **Instagram leg**, which stays deferred with U2 (worker + Apify base64) pending the legal read and worker infra. Live-proven: `docs/probes/2026-07-23-watch-video-youtube/`.

- **Goal:** The agent tool that analyzes a video and returns the result inline, async and metered (R19, R20, R22).
- **Requirements:** R19, R20, R22.
- **Dependencies:** U1, U2.
- **Files:** `src/lib/agent/tool-definitions.ts` + `agent-tools.ts` (new tool), the async wait/resume wiring, tests alongside.
- **Approach:** YouTube → host-validate then Gemini `video_url` (AI-Studio) directly. Instagram → call U2's worker endpoint. Use an async bridge (token/poll) so the agent turn waits on completion; never a synchronous `.call()`. Meter (deduct credits/quota) before the vendor call. Configure a per-platform primary+fallback actor and a video-sized cost cap. Return transcript + structure into the conversation; do not persist signed URLs into the transcript. Register in the default set.
- **Test scenarios:**
  - `Covers AE2.` A YouTube URL returns transcript + structure; no signed URL is written into the transcript.
  - `Covers AE3.` An Instagram URL runs async (no orphaned run) and returns after completion.
  - `Covers AE5.` A non-youtube host in a YouTube call is rejected before Gemini.
  - The primary actor failing falls back to the configured secondary; the cost cap refuses an over-budget run; an over-quota call is metered-refused.
  - A private/unavailable video returns a handled error.
- **Verification:** The agent analyzes a YouTube and an Instagram video, async and metered.

### U4. Promote video frames to references

- **Goal:** Promote representative frames into references — ad-hoc or brand-kit (R21).
- **Requirements:** R21.
- **Dependencies:** U2, U3, plan 004 (reference storage + guard).
- **Files:** frame-selection surfacing in the tool-result, the promote path reusing plan 004's storage + workspace guard, tests alongside.
- **Approach:** For Instagram, surface candidate frames (from U2's extraction) and let the user promote one into an ad-hoc reference or the brand kit (plan 004's guard applies). For YouTube, behave per the resolved open question (supported/thumbnail-only/deferred). Ensure the legal read covers durable repurposing before this ships.
- **Test scenarios:**
  - `Covers AE4.` A promoted Instagram frame becomes a workspace-scoped reference passing plan 004's guard.
  - YouTube frame promotion behaves per the resolved decision without erroring.
- **Verification:** A frame from an analyzed reel can condition a generation or join the brand kit.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Spike | run the U1 probe script | U1 (go/no-go before U2–U4) |
| Unit tests | `npx vitest run <file>` per new test file | U2–U4 |
| Full test run | `npm run test:run` | all |
| Live smoke | Analyze a YouTube URL + an Instagram reel; promote an Instagram frame | U3, U4 |

---

## Definition of Done

- The U1 spike passed (or the plan was re-scoped to transcript-only) and the OpenRouter client supports provider routing (R19/R20 mechanism).
- The agent analyzes a YouTube and an Instagram video — transcript + structural breakdown, async with no orphaned paid runs, metered, host-validated, with no signed URLs persisted (R19, R20, R22).
- A user can promote an Instagram frame into a plan-004 reference; YouTube frame behavior matches the resolved open question (R21).
- The Instagram ToS/copyright/GDPR read (covering durable repurposing) is complete before the IG leg ships.
- `npm run test:run` and `npm run build` are green.
