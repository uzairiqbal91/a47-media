# Handover — Add HappyHorse 1.1 video models (AI Videos + Story Studio)

Paste this to a fresh Claude Code session in the A47 repo.

---

You are implementing **HappyHorse 1.1** video models. Read the plan first, then
work it phase by phase.

**Plan:** `docs/plans/2026-06-24-feat-happyhorse-1-1-video-models-plan.md` (read it
in full before touching code).

## Non-negotiable rules (from CLAUDE.md + project memory)
- **No DDL via MCP.** Write migration `.sql` files, but DO NOT apply them. Ken runs
  every migration manually in the Supabase SQL Editor. Read-only `SELECT`s via the
  Supabase MCP are fine (use one to read the current CHECK constraint).
- **Commit, don't push.** Commit locally after each phase. Do NOT `git push` or open
  a PR until Ken explicitly says so.
- **Config-driven flags.** Never hardcode model-ID strings in `buildWanInput`,
  `VideoGeneratorForm`, or `route.ts`. The new models ride existing flag paths.
- **Surgical changes.** 1.1 has an identical request shape to 1.0 — copy the 1.0
  config blocks and bump the version. No refactors.

## Step 0 — Sync to latest code + new branch
The current working tree has uncommitted Story Studio work on
`feat/story-studio-flow-voiceover`. **Do not build on it.** Branch off the latest
upstream main:

```bash
# from repo root: /Users/kenooimh/Documents/AI tests/A47 b2b site/a47-newsroom-platform-andre
git stash -u                 # if any story-studio work is still uncommitted; otherwise skip
git fetch upstream
git checkout -b feat/happyhorse-1-1-video-models upstream/main
git log --oneline -3         # confirm you're on latest upstream/main
npm install                  # in case upstream added deps
```
> Remotes: `upstream` = `andreteow/...` (source of truth), `origin` = Ken's fork.
> Base the branch on `upstream/main` for the freshest code.

## Step 1 — Resolve the 3 open questions (plan §"Open questions")
Do this BEFORE writing config — answers change the file list:
1. **Endpoint host:** does `happyhorse-1.1-r2v` accept a job on
   `dashscope-intl.aliyuncs.com` (our existing `DASHSCOPE_BASE`) with the current
   `DASHSCOPE_API_KEY`? Write a throwaway test script (pattern:
   `scripts/test-dashscope-flf.mjs` or `scripts/test-happyhorse-extend.mjs`) that
   submits the curl payload from the plan and polls once. Report yes/no.
2. **Output video host:** capture the finished-video URL host from the test and
   confirm it matches `ALLOWED_VIDEO_HOSTS` in `src/lib/ai/ai-video-providers.ts`.
3. **First+last-frame:** does 1.1 i2v accept a `last_frame` media role? (Affects
   Story Studio `match_cut` only — note the answer, don't act on it here.)

Report all three answers to Ken and confirm the provider-change decision before
proceeding.

## Step 2 — Phase 1: AI Videos
Per plan §"Phase 1". Add `happyhorse-1.1-{t2v,i2v,r2v}` to
`src/lib/ai/ai-video-models.ts` (copy lines 160–257, bump version). Write the
migration file `supabase/migrations/20260624_add_happyhorse_1_1_models.sql` (extend
`ai_video_generations_model_check` — read the current constraint via MCP SELECT
first; preserve ALL existing values). Add a row to
`docs/reference/video-model-pricing.md`.

**Hand Ken the migration SQL to run, then verify** (tsc clean, one test submit per
mode through `/dashboard/ai-videos`, credits correct). Commit:
`feat(ai-videos): add HappyHorse 1.1 models (T2V, I2V, R2V)`.

## Step 3 — Phase 2: Story Studio routing
Only after Phase 1 verified. Flip the four references in
`src/lib/story-studio/model-routing.ts` from `happyhorse-1.0-r2v` →
`happyhorse-1.1-r2v` (lines 11, 14, 27, 75). Check whether
`story_shots.render_model` (added in `20260617_add_story_shot_render_model.sql`) has
a CHECK constraint that needs extending — write a migration only if it does. Update
`__tests__/lib/story-studio/model-routing.test.ts`. Verify a referenced shot routes
to 1.1 and renders; a no-reference shot stays on `seedance-2-0`. Commit:
`feat(story-studio): route R2V shots to HappyHorse 1.1`.

## Done when
- Both phases committed locally (NOT pushed).
- `npx tsc --noEmit` clean; routing test passes.
- One real render verified per mode in AI Videos + one referenced Story Studio shot.
- Open-question answers + any migration SQL handed to Ken.
- A short solution doc under `docs/solutions/integration-issues/` if anything
  non-obvious came up (e.g. the endpoint host turned out to differ).
