---
title: "chore: Git cleanup and push strategy for feat/ai-studio-redesign"
type: chore
status: active
date: 2026-03-20
---

# Git Cleanup & Push Strategy

## Situation

Branch `feat/ai-studio-redesign` has ~30 modified/new files spanning multiple features built over several sessions. Needs cleanup before pushing to origin and creating PR to Andre's upstream.

## Step 1: Revert stress test artifacts

Remove test-only code that shouldn't ship to production:

- [x] `src/lib/ai/ai-video-providers.ts` — Remove `MOCK_ENABLED`, `mockJobTimestamps`, `mockSubmitJob()`, `mockPollJob()`, mock conditionals in submit/poll, production guard, `test-videos.co.uk` from SSRF allowlist
- [x] `src/app/api/ai-videos/[id]/route.ts` — No mock code found (already clean; `completed_via: 'poll'` kept)
- [x] `src/app/api/ai-images/route.ts` — Remove `USE_MOCK`, `MOCK_DELAY_MS`, `MOCK_IMAGE_URL` constants + `if (USE_MOCK)` block in `generateSingleImage()`
- [x] `src/lib/ai/ai-image-models.ts` — Remove `picsum.photos` from `ALLOWED_IMAGE_HOSTS` spread
- [x] `src/app/api/stress-test-status/route.ts` — Restore production guard: `if (process.env.VERCEL_ENV === 'production') return 404`

**Keep**: `completed_via` telemetry writes (webhook/poll), `MAX_DAILY_GENERATIONS` env var.

## Step 2: Exclude debug/test files from commits

These should NOT be committed:

- `test-videos/` — test video files (add to .gitignore)
- `worker/scene-processor-backup.ts` — backup file
- `worker/scripts/test-openrouter-video.mjs` — test script
- `supabase/.temp/cli-latest` — temp file
- `figmatic_handover.md` — unrelated handover doc

## Step 3: Selective commits (logical grouping)

| # | Message | Key files |
|---|---------|-----------|
| 1 | `feat(enhance-prompt): add web search context via Perplexity Sonar` | `openrouter.ts`, `topic-classifier.ts`, `search-topic-context.ts`, `enhance-prompt/route.ts`, `refine-prompt/route.ts` |
| 2 | `refactor(ai-videos): replace VideoRow with VideoCard + VideoLightbox` | `VideoRow.tsx` (deleted), `VideoCard.tsx`, `VideoLightbox.tsx`, `VideoHistoryList.tsx`, `AiVideoStudio.tsx`, `VideoGeneratorForm.tsx`, `VideoRefinementChat.tsx` |
| 3 | `feat(ai-videos): add Gemini video analysis + queue drain on cancel` | `analyze-video/route.ts`, `extract-keyframes.ts`, `[id]/route.ts` |
| 4 | `fix(ai-images): image studio + account tweaks` | `ai-images/route.ts`, `AiImageStudio.tsx`, `ImageGrid.tsx`, `ai-image-models.ts`, `byteplus-accounts.ts` |
| 5 | `docs: plans, brainstorms, solutions, and CLAUDE.md updates` | All docs + CLAUDE.md |

## Step 4: Push and create PR

```bash
git push origin feat/ai-studio-redesign
gh pr create --repo andreteow/a47-newsroom-platform-andre --base main --head kenooimh:feat/ai-studio-redesign
```

## Step 5: Verify

- [x] No `USE_MOCK_PROVIDER` references in production code (only in `scripts/stress-test/`)
- [x] `stress-test-status` returns 404 in production
- [x] No secrets or .env files
- [x] No test-videos or backup files
- [ ] TypeScript compiles clean — pre-existing TS errors in stress-test-status (test-only, prod-guarded)
- [ ] PR description summarizes all features

## Step 6: DB Cleanup (Supabase)

Clean up 599 test users + artifacts from the Mar 19 stress test.

### 6a. Fix cleanup script pagination bug

`scripts/stress-test/cleanup-test-users.ts` calls `listUsers({ perPage: 1000 })` which fails with 300+ users. Fix: paginate at 100/page with loop (same fix as `stress-test-status/route.ts`).

See: `docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md`

### 6b. Run cleanup

```bash
npx tsx scripts/stress-test/cleanup-test-users.ts --dry-run   # Preview
npx tsx scripts/stress-test/cleanup-test-users.ts              # Execute
```

### 6c. Verify zero artifacts

```sql
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local';
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-signup-%@a47-test.local';
SELECT count(*) FROM ai_video_generations WHERE publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-%@a47-test.local'
);
-- All should return 0
```

## Risk Assessment

| Action | Risk | Reason |
|---|---|---|
| Mock code removal | ZERO | `USE_MOCK_PROVIDER` never set in production |
| VideoRow deletion | LOW | Replaced by VideoCard/Lightbox (tested locally) |
| New topic search files | LOW | Silent degradation on error (returns null) |
| DB cleanup | LOW | Pattern-matched emails only, dry-run first |
| Cleanup script bug | MEDIUM | Must fix pagination before running |

## References

- Brainstorm: `docs/brainstorms/2026-03-20-post-stress-test-cleanup-and-commit-strategy-brainstorm.md`
- Revert checklist: `scripts/stress-test/CHANGES-TO-REVERT.md`
- Contamination audit: `docs/solutions/integration-issues/stress-test-production-contamination-audit-and-cleanup.md`
- Redesign plan: `docs/plans/2026-03-20-feat-ai-studio-visual-redesign-plan.md`
- Pagination fix: `docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md`
