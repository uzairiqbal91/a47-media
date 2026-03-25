---
status: complete
priority: p1
issue_id: "348"
tags: [code-review, security, ssrf, pr-145]
dependencies: []
---

# Missing SSRF Validation in Cron Reupload Path

## Problem Statement

The cron handler at `/api/cron/ai-video-reupload` reads `provider_video_url` from the database and passes it directly to `downloadAndUploadVideo()` without SSRF validation. While `handleVideoCompletion()` validates the URL at write time, a defense-in-depth approach requires re-validating before server-side fetch. If the DB were compromised, the cron would fetch arbitrary internal URLs.

**Known Pattern:** Past solution `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` documents the SSRF allowlist requirement for BytePlus URLs.

## Findings

- **File:** `src/app/api/cron/ai-video-reupload/route.ts`, before line ~83
- **Gap:** `isAllowedVideoUrl()` is called in `handleVideoCompletion` (write path) but not in the cron (read+fetch path)
- **Agents flagged:** Security Sentinel (HIGH), Architecture Strategist (P1)
- **Also affects:** `scripts/emergency-reupload.ts` (lines 44, 65) — no SSRF check before fetch

## Proposed Solutions

### Option A: Add isAllowedVideoUrl check before downloadAndUploadVideo (Recommended)
```typescript
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

if (!isAllowedVideoUrl(row.provider_video_url)) {
  await serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: 'failed' })
    .eq('id', row.id)
  return NextResponse.json({ ok: true, processed: 0, reason: 'SSRF check failed' })
}
```
- **Pros:** 5 lines, matches existing pattern, defense-in-depth
- **Cons:** None
- **Effort:** Small

## Acceptance Criteria

- [ ] `isAllowedVideoUrl()` called before `downloadAndUploadVideo()` in cron route
- [ ] SSRF check added to `scripts/emergency-reupload.ts` before both fetch calls
- [ ] Failed SSRF check marks row as `'failed'` (not `'pending'` — no infinite retry)
