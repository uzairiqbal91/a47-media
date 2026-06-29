---
title: HappyHorse 1.1 Video Models — AI Videos + Story Studio
date: 2026-06-24
status: ready (open questions resolved by live probe 2026-06-24)
tags: [ai-videos, story-studio, dashscope, happyhorse, model-registry]
components:
  - src/lib/ai/ai-video-models.ts
  - src/lib/ai/dashscope-video-provider.ts
  - src/lib/story-studio/model-routing.ts
  - supabase/migrations
related_features: [ai-videos, story-studio]
supersedes_context: docs/plans/2026-04-29-feat-add-happyhorse-1-0-video-models-plan.md
---

# HappyHorse 1.1 Video Models

## Goal

Add Alibaba's **HappyHorse 1.1** (`happyhorse-1.1-{t2v,i2v,r2v}`) to the AI Videos
section, then point Story Studio's auto-routing at `happyhorse-1.1-r2v`. 1.1 is a
version bump with an **identical request shape** to 1.0 (`reference_image` media[]
+ `parameters{resolution,ratio,duration}`), so the design is settled — this is a
config + migration change, not new architecture.

**Why 1.1:** stronger identity preservation / character consistency and better
motion than 1.0 — which directly targets the documented soft-lock drift problem in
Story Studio's R2V routing (see CLAUDE.md → Story Studio → "Visual style is the
art-direction LOCK").

**Pricing:** unchanged. Credit billing is already model-agnostic (1 cr/s 720p,
2 cr/s 1080p — `calculateVideoCreditCost`), so "same cost as 1.0" needs **zero
code**. (Reference: 1.1 list price is $0.14/s 720p, $0.18/s 1080p — our 1080p
*cost* actually drops vs 1.0's ~$0.24/s, improving margin. No user-facing change.)

## Coexistence — SOFT DROP of 1.0 (decided 2026-06-24)

Both 1.0 and 1.1 are live on Model Studio. We **add** the three `1.1-*` models and
**soft-drop** 1.0 — a definite step now, not "optional":

- **Set `hidden: true` on all three `happyhorse-1.0-*` configs** in `ai-video-models.ts`
  → removed from the AI Videos `ModelTabSelector` dropdown.
- **KEEP** the 1.0 config blocks, the DB CHECK values, AND the
  `STORY_RENDER_MODELS` type union (+ its 1.0 label + guide-url) so every existing
  `happyhorse-1.0-*` row in `ai_video_generations` and `story_shots.render_model`
  still resolves, renders in history, and plays back. Reversible.
- Story Studio stops *defaulting* to 1.0 (auto-route + Step6 default → 1.1, Phase 2),
  but 1.0 stays selectable as a manual override (harmless — backend still accepts it).

This is the established Seedance 1.5 → Wan precedent. **Do NOT hard-delete 1.0** —
removing the configs / union / CHECK values orphans all historical 1.0 output.

> Out of scope (different repo): the video-template pipeline's `--video-model`
> dropdown still offers `happyhorse-1.0-i2v` (generated from the plugin manifest in
> `S-W-Leong/a47-10x-team-plugins`, surfaced via `manifest-data.ts`). Dropping 1.0
> *there* is a separate manifest PR, not part of this work.

## Open questions — RESOLVED by live probe (2026-06-24)

Verified by submitting `happyhorse-1.1-r2v` (exact body shape our provider emits,
public ref images from Ken's curl) against the shared host with our existing
`DASHSCOPE_API_KEY`. The `ws-…maas` host in Ken's curl was just the console's
dedicated-endpoint *example* — same protocol, same key, same body; only the host
string differed.

1. **Endpoint host → RESOLVED: pure config, no provider change.** Submit to
   `https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis`
   returned HTTP 200 + `task_id` (PENDING→RUNNING), and the task **polls fine on
   the same shared host** (`GET …/tasks/{id}` → 200). So `dashscope-video-provider.ts`
   is UNTOUCHED — no `baseUrl` override needed.
2. **Output video host → RESOLVED: already allowlisted.** Finished `video_url` host =
   `dashscope-463f.oss-accelerate.aliyuncs.com`, which matches
   `oss-accelerate.aliyuncs.com` in `ALLOWED_VIDEO_HOSTS`. No SSRF/reupload change.
3. **First+last-frame (`match_cut`) → still out of scope.** Not probed (the probe was
   R2V). 1.0 i2v is `first_frame`-only; 1.1's `last_frame` capability is a deferred
   follow-up, no change to continuation logic here.

## Phase 1 — AI Videos (own branch, independently shippable)

### Files
| File | Change |
|------|--------|
| `src/lib/ai/ai-video-models.ts` | Add 3 configs `happyhorse-1.1-{t2v,i2v,r2v}` — copy the 1.0 blocks (lines 160–257), bump key + `modelId` + `label`/`description`. Same flags: t2v `requiresImage:false/requiresReferences:false`, i2v `requiresImage:true`, r2v `requiresReferences:true`. **Soft-drop: set `hidden:true` on the three `1.0-*` blocks** (keep the blocks themselves). |
| `src/lib/ai/dashscope-video-provider.ts` | **Untouched** (open-question #1 resolved — 1.1 runs on the shared host). Optional: update the header/comment refs "Wan 2.7 + HappyHorse 1.0" → "…1.0/1.1". |
| `supabase/migrations/20260624_add_happyhorse_1_1_models.sql` | Extend `ai_video_generations_model_check` to include the 3 new IDs. **Ken runs the SQL manually** (no `apply_migration`). Pattern: `20260429_add_happyhorse_models.sql`. |
| `docs/reference/video-model-pricing.md` | Add a 1.1 row; note yuan/USD source-of-truth + that credit rate is unchanged. |

### Migration SQL (template — Ken runs in Supabase SQL Editor)
```sql
-- 20260624_add_happyhorse_1_1_models.sql
ALTER TABLE ai_video_generations DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;
ALTER TABLE ai_video_generations ADD CONSTRAINT ai_video_generations_model_check
  CHECK (model IN (
    -- ... existing values (copy from current constraint — do NOT drop any) ...
    'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v'
  ));
```
> Before writing the final list, run `SELECT DISTINCT model FROM ai_video_generations;`
> and read the current constraint — there may be legacy values to preserve.

### Verify (Phase 1)
- [ ] `npx tsc --noEmit` clean.
- [ ] Test submit each of t2v / i2v / r2v from `/dashboard/ai-videos` → reaches
      `processing`, polls, downloads, reuploads to Supabase, plays back.
- [ ] Credit deduct/refund correct (1 cr/s 720p).
- [ ] 1.0 models still resolve for any existing rows.

## Phase 2 — Story Studio routing (stacks on Phase 1)

Only start once Phase 1 models exist + verified.

### Files
| File | Change |
|------|--------|
| `src/lib/story-studio/model-routing.ts` | **ADD `happyhorse-1.1-r2v`, do NOT replace 1.0.** `STORY_RENDER_MODELS` (line 11) is the `StoryRenderModel` *type union* validated by `isStoryRenderModel()` — dropping 1.0 breaks every existing `story_shots.render_model='happyhorse-1.0-r2v'` row. So: add `'happyhorse-1.1-r2v'` to the union + a label (line 14) + a guide-url (line 27), KEEP the three 1.0 entries, and change **only `autoModel()` (line 75)** to return `'happyhorse-1.1-r2v'` for the refs branch. Update the line-4/131 comments. No-reference I2V path stays on `seedance-2-0`. |
| `src/components/story-studio/Step6Shots.tsx` | **(gap — was missing)** Line 44: change the manual-picker default `useState<StoryRenderModel>('happyhorse-1.0-r2v')` → `'happyhorse-1.1-r2v'`. |
| `src/lib/story-studio/render-eta.ts` | **(gap — was missing)** Add `'happyhorse-1.1-r2v': 180` to the per-shot ETA map (else 1.1 falls to the 150s default → wrong "~X min left"). |
| `src/lib/story-studio/render-prompt-guides.ts` | **(gap — was missing)** Add `'happyhorse-1.1-r2v': 'happyhorse-1.0-prompt-guide.md'` (reuse the 1.0 guide file — request shape is identical; no separate 1.1 guide exists). |
| `supabase/migrations/20260624_story_shot_render_model_1_1.sql` | **Check first:** `story_shots.render_model` was added in `20260617_add_story_shot_render_model.sql` — if it has a CHECK constraint listing `happyhorse-1.0-r2v`, extend it to include `happyhorse-1.1-r2v` (keep 1.0). If no CHECK (free text), no migration. Ken runs if needed. |
| `__tests__/lib/story-studio/model-routing.test.ts` | Update the auto-route expectation to `happyhorse-1.1-r2v`. |
| `__tests__/lib/story-studio/render-eta.test.ts` | **(gap — was missing)** Add a `perShotRenderSeconds('happyhorse-1.1-r2v') === 180` case. |

### Verify (Phase 2)
- [ ] Story Studio shot WITH references → routes to `happyhorse-1.1-r2v`, renders.
- [ ] Shot WITHOUT references → still `seedance-2-0` I2V.
- [ ] Step6 manual picker now **defaults** to HappyHorse 1.1; 1.0 still selectable.
- [ ] Render-ETA shows 180s/shot for 1.1 (not the 150s default).
- [ ] Existing in-flight / historical `1.0-r2v` shots still resolve + play (union kept).
- [ ] `npx tsc --noEmit` + routing test + render-eta test pass.

## Constraints (per CLAUDE.md + project memory)
- **No DDL via MCP** — every migration is hand-run by Ken in the Supabase SQL
  Editor. Read-only `SELECT`s via MCP are fine.
- **Commit, don't push** — commit locally after each phase; do NOT push or open a
  PR until Ken explicitly asks.
- **Config-driven flags** — never hardcode model-ID strings in `buildWanInput` /
  `VideoGeneratorForm` / `route.ts`; the new models ride the existing flag paths.

## Rollback
- Phase 1: set `hidden:true` on `1.1-*` and flip 1.0 back to `hidden:false`. DB CHECK
  values are additive — harmless to leave.
- Phase 2: revert `autoModel()` + Step6 default to `happyhorse-1.0-r2v` (the 1.0
  union/label/guide/eta entries were never removed, so nothing else to undo).

## Out of scope
- `happyhorse-1.1-video-edit` (no V2V surface today).
- HappyHorse last-frame / `match_cut` chain upgrade (pending open-question #3).
- Re-pricing / new credit tiers.
