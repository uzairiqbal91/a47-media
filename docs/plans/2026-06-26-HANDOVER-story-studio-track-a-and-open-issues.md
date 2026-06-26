# Handover — Story Studio: Track A (cross-scene threading) + open §7 issues

> Paste this whole file as the opening message of the next session. It carries the prior
> session's context, the rules, what shipped, and the NEXT tasks.

## 0 · Environment & process rules (READ FIRST)
- **Repo:** `/Users/kenooimh/Documents/AI tests/A47 b2b site/a47-newsroom-platform-andre`
- **Branch:** `feat/happyhorse-1-1-video-models` (all work local, **nothing pushed**).
- **Process rules (non-negotiable, project memory):**
  - **DDL is manual-only.** NEVER run migrations via MCP. Write the `.sql`; Ken runs it in the Supabase SQL Editor. Read-only `SELECT`s via MCP are fine.
  - **Commit, don't push.** Commit locally after each unit; never push/PR until Ken asks.
  - `Array.from(new Set())`, not `[...new Set()]` (TS config).
  - Typecheck with `node ./node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` (the `timeout`/`npx tsc` wrappers misbehave in this shell). Smoke routes with `curl` (expect 401 = registered).
- **Supabase (A47):** `cfsktcwxalknmohpuocg`. Dev server runs on :3000 (`npm run dev`, webpack + 8GB heap). Vercel crons don't run locally.
- **Test episodes:** the **most-recent** episode (Maya/Jordan, enemies-to-lovers) HAS the emotion layer — `SELECT id FROM story_episodes ORDER BY updated_at DESC LIMIT 1`. The older `908ec17c-…` (UNSENT) predates emotion (regenerating its beats would restale it).

## 1 · What shipped this session (all local commits)
**Workflow/UX fixes (state×UI audit):** `2ccbdc3f` (6 UI affordances now mirror server state guards) · `f5dee744` (audit residual tightened).
**The decouple (§7 #1–4):** `5a2b1785` (script-only regenerate + Step 6 "Rewrite script" + correct cascade) · `7a851c0e` (narration gated on storyboard + auto-reset on length change) · `19ea738a` (voice only un-voiced scenes + per-scene Voice) · `baf94381` (audit §7 marks #1–4 SHIPPED, re-ranks #5–10).
**Critical fix:** `fe701c0e` — **42501 "column is server-managed"**: write protected `story_*` columns via the **service** client (see `docs/solutions/integration-issues/story-studio-cross-scene-context-bible-vs-threading.md`).
**Storytelling quality:** `41043812` (digest → **story bible**: logline/want-flaw/voice/motifs/arc) · the full **emotion system** `563240c0`+`2419d011`+`e89b83a4`+`b9e93e13`+`d5472778` (Phases 1–4 + valence-aware fix) · `86f840c7`+`ec78ec3a` (Step 2 beat cards **show + edit** the emotion layer) · `f8e49a73` (plain-English narration labels).
**Docs:** `story-studio-storytelling-flow.html`, `story-studio-storytelling-research-notes.md`, the emotion + guided-creation plans, and the compound solution doc `b2350ccc`.

## 2 · Emotion system — DONE + verified (don't re-do)
A per-beat **emotion layer** drives the pipeline, end-to-end, verified on real data:
- Beat fields (jsonb, no DDL): `emotionalIntensity` (arousal) + `valence` + `mood` + `narrationDensity` (`dense`/`sparse`/`minimal`/`silent`). Curve-shaping in `buildBeatSheetPrompts` (contrast rules); soft validator `emotionalCurveWarnings` in `src/lib/story-studio/emotion.ts` (logged server-side only).
- Consumption: **TTS delivery** (`narrationTone` + `deliveryInstruction`, valence×arousal backbone) · **narration density/silence + sizing** (`buildSceneScriptPrompts` + `emotionWordsPerSec`/`densityGuidance`) · **shot tempo** (`buildStoryboardScenePrompts` + `shotTempoGuidance`).
- Visible + **editable** on **Step 2 beat cards** (sparkline + intensity/valence/mood/density controls).
- **Phase 5 (assembly pauses)** = optional, NOT built (marginal; needs beat-intensity threaded into the handover).

## 3 · Track A (scene-to-scene threading) — SCOPED, but NOT justified on current evidence
**What it is:** let each scene's script see the *previous scene's actual lines* (not just the shared bible), for exact-line escalation, guaranteed callbacks, anti-repetition. Scope/options: arc map (cheap) · sequential threading · **two-pass outline→expand** (DOC/DOME; the recommended shape — keeps parallelism). Research: `story-studio-storytelling-research-notes.md` §A.
**What we found (compound doc `b2350ccc`):** the **story bible already delivers ~80% of flow**. A falsification stress test + a two-pass A/B showed the "cracks" were **single-run noise**, two-pass **didn't clearly help**, and the one reproducible case (a `silent` payoff beat) was **correct** (objects pay off in the VISUAL chain, not the voiceover).
**→ Decision: don't build threading on faith.** If continuing Track A, the **decisive next step is a rate-based multi-run evaluation** (run bible-only vs two-pass **5× each** on a hard story, measure how often payoff lands / repetition occurs). Only build the two-pass if the rates justify it. (Temporary offline harness pattern: call the real `build*Prompts` + `parseAIResponse` + LLM directly, load `.env.local`; the prior `scripts/audit-emotion*.ts` + `scripts/stress-test*.ts` were removed — rebuild a lean version, **multi-run this time**, and tell research subagents to use WebSearch/WebFetch directly, NOT the deep-research workflow which stalls.)

## 4 · Outstanding open §7 issues (workflow audit, re-ranked)
Source: `docs/story-studio-workflow-audit.html` §7. #1–4 SHIPPED. Open:
- **P1 · #5 — stuck `generating`.** keyframe / end-keyframe / motion-board can hang in `generating` forever (a hard Vercel kill skips the `failed` write; **no sweep resets these three** — render has one, these don't). The ONLY genuinely broken state. Fix: a drain-cron sweep resetting `generating` rows older than ~5 min to `failed`. **Check first whether `story_shots.updated_at` is maintained** — if yes, zero-migration; if not, needs a manual timestamp migration.
- **P2 · #9 + #10 — silent seams** (one fix). `continuous` needs the next keyframe approved; `match_cut` needs an approved end_keyframe; **HappyHorse can't chain at all**. Unmet → renders un-chained with no UI signal. Surface in Step 6 (warn / suggest a seam-capable model).
- **P3 · #6 — no re-storyboard after a description change** (storyboard skips scenes that already have shots). Add an explicit "re-storyboard this scene" (clears shots + confirm).
- **P4 · #8 — end-keyframe "credit refunded" message can lie** (cheap; mirror the keyframe route's refund on the save-failure path).
- **P5 · #7 — restale is whole-episode, not surgical** (safe today; low).

## 5 · Other planned-but-unbuilt track (higher storytelling leverage than Track A)
**Guided creation / the brief gate** — `docs/plans/2026-06-25-feat-story-studio-guided-creation-plan.md`. Fixes the real "thin idea → generic story" problem on the create screen: Layer-1 options (length/ending/tone) → adaptive clarifying questions when the idea is thin → an editable **brief** the user confirms before beats (which becomes the bible seed). Needs a manual migration (`story_episodes.brief jsonb` + `current_step` CHECK + `WIZARD_STEPS`). Has open §11 decisions to resolve first.

## 6 · NEXT TASKS (Ken's direction: Track A + the open issues)
1. **Track A — run the rate-based evaluation FIRST** (5× bible-only vs 5× two-pass on a hard story; measure payoff/repetition rates). If justified → build the two-pass (one global outline pass → parallel expand, honoring "pay off X here / don't repeat N-1 / continue from Z"). If not → close Track A and invest in the brief gate (§5).
2. **§7 #5 (P1)** — the stuck-`generating` sweep (check `updated_at` first; DDL manual if needed).
3. **§7 #8 (P4)** — the cheap end-keyframe refund-message fix.
4. Then #9+#10 (seams), #6 (re-storyboard), #7 (surgical restale) as capacity allows.

## 7 · Key files
- Prompts: `src/lib/ai/story-studio/prompts.ts` · Emotion helpers: `src/lib/story-studio/emotion.ts` · Narration: `src/lib/story-studio/generate-narration.ts` · Beat types/schema: `src/types/story-studio.ts`.
- Routes: `src/app/api/story-studio/**` (beats, script, scenes/[id]/script, storyboard, narration, shots, render, handover).
- UI: `src/components/story-studio/Step{2..6}*.tsx`, `NarrationPanel.tsx`, `canvas/*`.
- Drain/sweeps: `src/lib/story-studio/drain-queued-shots.ts` (has render orphan heal — the model for #5).
- Docs: `docs/story-studio-workflow-audit.html` (§7 issues), `docs/story-studio-storytelling-flow.html`, `docs/story-studio-storytelling-research-notes.md`, the two `docs/plans/2026-06-25-*` plans, and `docs/solutions/integration-issues/story-studio-cross-scene-context-bible-vs-threading.md`.
