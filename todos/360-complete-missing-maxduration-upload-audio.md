---
status: complete
priority: p2
issue_id: "360"
tags: [code-review, performance, pr-177]
dependencies: []
---

# Missing maxDuration export on upload-audio route

## Problem Statement
`/api/ai-videos/upload-audio` accepts up to 15MB files but has no `maxDuration` export. Vercel default timeout (10-15s) may kill the function mid-upload for large files on slow connections. Flagged by 4 review agents.

## Proposed Solutions
### Option A: Add maxDuration = 30 (Recommended)
Add `export const maxDuration = 30` to the route file.
- **Effort**: Small (1 min, one line)

## Acceptance Criteria
- [ ] `export const maxDuration = 30` present in `src/app/api/ai-videos/upload-audio/route.ts`
