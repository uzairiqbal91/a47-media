# Handover — Story Studio: state↔UI audit + open workflow fixes

> Paste this whole file as the opening message of the next session. It carries the
> full context of the prior session, the rules we committed to, what's already
> shipped, and the NEXT task (a per-state UI/interaction audit).

## 0 · Environment & process rules (READ FIRST)
- **Repo:** `/Users/kenooimh/Documents/AI tests/A47 b2b site/a47-newsroom-platform-andre`
- **Branch:** `feat/happyhorse-1-1-video-models` (based on fresh `upstream/main`).
- **Process rules (non-negotiable, from project memory):**
  - **DDL is manual-only.** NEVER run migrations via MCP. Write the `.sql`; Ken runs it in the Supabase SQL Editor. Read-only `SELECT`s via MCP are fine.
  - **Commit, don't push.** Commit locally after each unit of work; never push or open a PR until Ken explicitly asks.
  - **Config-driven model flags** — never hardcode model-ID strings in `buildWanInput` / `VideoGeneratorForm` / `route.ts`.
  - `Array.from(new Set())`, not `[...new Set()]` (TS config).
- **Supabase project (A47):** `cfsktcwxalknmohpuocg`. The active story episode used for testing all session: `908ec17c-3220-47de-85db-33eb179cd127` (publisher `f4331081-3aae-46c4-b03d-1601e1ea2299`).
- **Dev server:** `npm run dev` on :3000 (webpack + 8GB heap). Vercel **crons don't run locally** — `poll-dashscope` and `story-shot-queue` drains only fire on prod, so local render completion relies on the client status poll / the `ai-videos/[id]` poll.

## 1 · What shipped this session (14 commits, all local/unpushed)
```
42ae6299  enforce narration fits the scene; never speed audio or video
87d42f6d  size narration scripts to the video; never speed-change clips
3da9ba79  server-side heal of the failed-but-gen-completed render race
095bbd96  chunk long narration scripts so TTS doesn't fail
5462f73d  preview generated voiceover (per-scene players + play-all)
121bc418  downscale render refs + auto-retry transient gen failures   ← the big render fix
2bc72abb  unique per-shot motion-board bridge filename (fixes InvalidParameter)
6a9f16a0  motion-board staleness cascade + status-poll sync + bulk filter
56d47d80  disable per-shot motion-board button while bulk-generating
99dd7d07  pre-generate motion boards; decouple board gen from render
c6bfcf03  stop render orphaning — board gen exceeded 120s maxDuration
23db1e78  add "Generate all keyframes" button to storyboard
4eae5ef5  route Story Studio R2V shots to HappyHorse 1.1
8e0b36d6  add HappyHorse 1.1 models (T2V,I2V,R2V), soft-drop 1.0
```
**Migrations (ALL THREE already run by Ken in prod):**
`20260624_add_happyhorse_1_1_models.sql`, `20260624_add_story_motion_board_status.sql`, `20260624_add_gen_retry_count.sql`.

### The render saga (root causes, all fixed)
1. Renders failed "Render was interrupted before it started" → board gen ran **inline** after the CAS claim but before the gen row → orphan window; `maxDuration` was 120s < ~3-min board. Fixed by (a) bumping to 300s, (b) **decoupling** board gen from render (pre-generate via a Step-6 "Generate motion boards" button; render only consumes a ready board).
2. Renders then failed "Invalid generation settings" = DashScope `InvalidParameter` **"Field required: input.media"** — a GENERATION-time failure (read via `external_task_id`), not submit. Root cause: the bridged references were **2.5K PNGs (~20MB/render)** and DashScope (cross-region) intermittently couldn't download them. Fixed by **downscaling bridged refs to ~1280px JPEG** (`bucket-bridge.ts`, sharp) + a **bounded auto-retry** of transient gen failures (`reconcile-generation-failure.ts`, `gen_retry_count`).
3. Also fixed: shared `motion-board.png` filename collision (now per-shot), the failed↔gen-completed 409 race heal, long-narration TTS rejection (chunking), and the narration/video pacing.

## 2 · Rules / invariants we committed to (the contract)
1. **Never change speed — video OR audio.** No `setpts`, no `atempo`. Script is the only lever.
2. **Per-scene narration must fit the scene's video length.** Predicted at script time (~2.3 words/sec → target 1.7× seconds, hard cap 2.0×) AND **enforced** at voice time: `generate-narration.ts` measures the WAV; if it overruns the scene's shot-duration sum, it rewrites the script shorter (Haiku, meaning preserved) and re-voices (bounded). Shortened script is persisted (direct update — no cascade restale).
3. **Motion boards pre-generated, never inline at render.** Render consumes a ready board or none.
4. **A board is conditioned on prompt + keyframe + refs** — editing image/video prompt, regenerating the keyframe, or changing references resets `motion_board_status→none`.
5. **References downscaled before submit** (~1280px JPEG) for reliable provider download.
6. **Transient gen failures auto-retry** (`InvalidParameter`/`InternalError`, max 2, charge kept) before finalize+refund. Never retry moderation/copyright.
7. **Credits: deduct upfront, refund idempotently on terminal failure.**
8. **Render concurrency = 2 per user** (shared with AI Videos).
9. **aspect_ratio / genre / visual_style / language are creation-time locks** (not editable mid-project).
10. **Final stitch is an agent-handover** (local ffmpeg recipe: hard cuts, lead-in, held-frame tail), not a server render.

## 3 · The visual audit doc (open it)
`docs/story-studio-workflow-audit.html` — self-contained (Mermaid via SRI-pinned CDN). Sections: pipeline node graph, **render routing & options** (model/transition/seam decision tree, continuous vs match_cut, provider seam matrix), state machines, **backflow/cascade table**, edge cases, the rules above, and an **Issues-to-fix table (10 items)**. Open with `open docs/story-studio-workflow-audit.html`.

## 4 · Open issues already identified (NOT yet built)
From the audit's Issues table — the script/description decoupling is the one Ken explicitly approved building:
- **#1 Decouple description vs script_text** — generated/overwritten together; no "regenerate spoken script only". Add a script-only regen path (leaves `description` intact).
- **#2 Fix the restale levers** — editing `script_text` wrongly restales ALL visual shots (`scenes/[id]/route.ts:64` runs unconditionally); a description edit should restale shots, a script edit should restale **narration** only.
- **#3 Auto-stale narration on script change** — a script edit/regelerate leaves the old WAV "ready" with no signal.
- **#4 Regenerate route under-invalidates** — `POST /script` rewrites descriptions but restales nothing (opposite of the edit route). Make regen+edit symmetric.
- **#5** Motion board can hang `generating` on a hard timeout (add a stale-board sweep ~5min).
- **#6** No re-storyboard path after a description change (storyboard skips scenes that already have shots).
- **#9** Identity-vs-continuity silent either/or (ref shots auto-route to HappyHorse, which can't seam) — surface in Step 6.
- **#10** Seam preconditions fail silently (continuous needs next keyframe approved; match_cut needs approved end_keyframe).

## 5 · NEXT TASK — per-state UI / interaction audit
**Goal:** for every entity state, audit what the UI exposes/enables, verify it matches the state machine, and find/fix bugs where the UI lets the user do something illegal, hides a needed action, or shows a stale/contradictory affordance.

Entities & their statuses (state machines are in §3 State machines of the HTML):
- `keyframe_status`: none / generating / ready / approved / failed
- `end_keyframe_status` (match_cut only): same set
- `motion_board_status`: none / generating / ready / failed
- `video_status` (shot): none / queued / rendering / completed / failed
- `ai_video_generations.status` (gen): pending / processing / downloading / completed / failed / cancelled
- `narration_status` (scene): none / generating / ready / failed
- `story_shots.stale`, `story_scenes.stale`

**For each (entity × state), produce:**
1. **Allowed actions in that state** (what SHOULD be possible) vs **what the UI actually exposes/enables** (buttons enabled/disabled/hidden) — in both surfaces: the **Wizard** (Step2Beats / Step3Script / Step4References / Step5Storyboard / Step6Shots / NarrationPanel) AND the **Canvas** (StoryCanvas / inspector).
2. **Mismatches** → bug class: (a) UI permits an illegal action for that state, (b) UI hides/disables a legal action, (c) UI shows a stale/contradictory label (e.g. the "stale spinner" we already hit), (d) agent-native gap (an action the agent can do but the UI can't, or vice-versa).
3. Cross-check against the **already-known issues** in §4 and the HTML edge-case cards — confirm each is real (repro), or already handled.

**Key UI files:** `src/components/story-studio/Step{2..6}*.tsx`, `NarrationPanel.tsx`, `MotionBoard.tsx`, `StoryCanvas*`, `StoryStudioWorkspace.tsx`, `useEpisodeStatus.ts`. **Key server truth:** the route handlers under `src/app/api/story-studio/**` (each enforces preconditions — e.g. `submit-shot-render.ts` blocks stale/un-approved; keyframe route CAS; etc.). The UI should mirror those preconditions so a user never gets a surprise 409/400.

**Method:** spawn parallel Explore agents per surface (Wizard steps, Canvas, status/poll wiring) to map "in state X, button Y is {shown/enabled} and calls route Z", cross-reference route preconditions, then synthesize a state×action matrix with verdicts. Fix the high-confidence bugs (disable illegal actions, surface missing ones, kill stale labels). Update `docs/story-studio-workflow-audit.html` with a new "State × allowed UI action" section.

**Suggested deliverable:** (1) a state×action×surface matrix (correct / illegal-allowed / missing / stale-label), (2) fixes for the clear bugs, (3) the HTML updated. Keep DDL manual + commit-don't-push.

## 6 · Verification still owed by Ken
- **Re-generate scripts then voiceover** on episode `908ec17c…` to confirm the new short scripts + fit-enforcement land narration ≤ video for all scenes (was +34% over).
