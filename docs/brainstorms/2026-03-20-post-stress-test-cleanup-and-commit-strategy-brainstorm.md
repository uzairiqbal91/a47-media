# Post Stress Test: Cleanup & Commit Strategy

**Date:** 2026-03-20
**Status:** Resolved

## What We're Doing

Splitting mixed uncommitted work into two clean commits before pushing:

1. **Commit 1: Stress test revert** — Remove mock provider code, restore production guard
2. **Commit 2: AI Studio redesign** — New layout, VideoCard/Lightbox, topic search, video analysis

## Why This Approach

- Two streams of work are mixed in uncommitted changes on `feat/ai-video-queue-system`
- Stress test mock code is dead weight in production — should be reverted cleanly
- AI Studio redesign is ready to ship — should be its own commit for clear history
- Separating concerns makes future bisect/revert trivial

## Key Decisions

### Keep in production (from stress test work)
- **`completed_via` column + writes** — Free webhook/poll telemetry, zero cost
- **`MAX_DAILY_GENERATIONS` as env var** — Ops flexibility, defaults to 20 (unchanged behavior)

### Revert (stress test only)
- Mock provider conditionals in `ai-video-providers.ts`, `ai-images/route.ts`, `ai-videos/[id]/route.ts`
- `picsum.photos` in SSRF allowlist (`ai-image-models.ts`)
- Production guard removal in `stress-test-status/route.ts` (restore the guard)
- Mock test video domain in SSRF allowlist

### Keep permanently (already committed)
- Queue system (`drainPendingJobs`, cron, CAS guards)
- Multi-account key rotation (`byteplus-accounts.ts`, `account_index` column)
- All `scripts/stress-test/` infrastructure (k6 scripts, seed, cleanup, docs)
- `completed_via` DB column

## Re-running Tests Later

**For real BytePlus tests (Tier 3):** No code changes needed. Just:
1. `npx tsx scripts/stress-test/seed-test-users.ts`
2. Set env vars on preview deploy
3. `k6 run scenarios/video-generation.js --env SCENARIO=byteplus600`
4. Cleanup after

**For mock/infra tests (Tier 1-2):** Re-add mock conditionals from git history (~5 min, ~60 lines across 3 files). Or checkout the pre-revert commit.

## Risk Assessment

| Revert | Production Risk | Reason |
|---|---|---|
| Mock provider removal | **ZERO** | `USE_MOCK_PROVIDER` never set in prod |
| Restore stress-test-status guard | **Positive** | Closes unnecessary endpoint |
| Remove picsum.photos from allowlist | **ZERO** | Only added when mock enabled |
| Keep completed_via | **ZERO** | Nullable column, no constraints |
| Keep MAX_DAILY env var | **ZERO** | Defaults to same value (20) |

## Commit Plan

### Commit 1: `chore: revert stress test mock code, restore production guards`
Files touched:
- `src/lib/ai/ai-video-providers.ts` — remove mock conditionals + test domain from SSRF
- `src/app/api/ai-videos/[id]/route.ts` — remove mock shortcut block
- `src/app/api/ai-images/route.ts` — remove mock image provider
- `src/lib/ai/ai-image-models.ts` — remove picsum.photos from allowlist
- `src/app/api/stress-test-status/route.ts` — restore production guard

### Commit 2: `feat(ai-studio): visual redesign with gallery grid, lightbox, and topic-aware prompts`
Files touched:
- `src/components/ai-videos/AiVideoStudio.tsx` — new layout
- `src/components/ai-videos/VideoCard.tsx` — NEW
- `src/components/ai-videos/VideoLightbox.tsx` — NEW
- `src/components/ai-videos/VideoHistoryList.tsx` — grid + lightbox
- `src/components/ai-videos/VideoGeneratorForm.tsx` — 4MB check, UX improvements
- `src/components/ai-videos/VideoRefinementChat.tsx` — video analysis context
- `src/components/ai-videos/VideoRow.tsx` — DELETED
- `src/app/api/ai-videos/enhance-prompt/route.ts` — web search pre-pass
- `src/app/api/ai-videos/refine-prompt/route.ts` — video analysis field
- `src/lib/ai/openrouter.ts` — new model constants
- `src/lib/ai/topic-classifier.ts` — NEW
- `src/lib/ai/search-topic-context.ts` — NEW
- `src/components/ai-images/AiImageStudio.tsx` — UI updates
- `src/components/ai-images/ImageGrid.tsx` — minor fix

## Open Questions

None — all resolved during brainstorm.
