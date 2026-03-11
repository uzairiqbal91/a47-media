---
status: complete
priority: p3
issue_id: "100"
tags: [code-quality, yagni, clip-acquirer, video-worker]
dependencies: []
---

# Remove Dead DownloadResult Fields (videoUrl, videoId)

## Problem Statement
The `DownloadResult` success branch in `clip-acquirer.ts:71` carries `videoUrl` and `videoId` fields:

```typescript
| { ok: true; videoUrl: string; videoId: string }
```

These are constructed at lines 146 and 215 but **never read by any caller**. The sole consumer (`acquireClip`) only checks `.ok` and `.error`. These are write-only data — a YAGNI violation.

## Findings
- **Sources**: Simplicity Reviewer (#1)
- ~6 LOC saved
- Removes "why is this here?" confusion for future readers

## Proposed Solution

Simplify the type:
```typescript
// BEFORE
type DownloadResult = { ok: false; error: string } | { ok: true; videoUrl: string; videoId: string };

// AFTER
type DownloadResult = { ok: false; error: string } | { ok: true };
```

Remove the `videoUrl` and `videoId` values from return statements at lines 146 and 215.

## Acceptance Criteria
- [ ] DownloadResult success branch has no unused fields
- [ ] Build passes
- [ ] No functional change

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From simplicity reviewer |
