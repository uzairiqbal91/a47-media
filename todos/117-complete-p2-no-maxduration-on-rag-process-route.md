---
status: pending
priority: p2
issue_id: "117"
tags: [code-review, performance, serverless]
dependencies: []
---

# No maxDuration on RAG process and YouTube analyze routes

## Problem Statement

`/api/rag/process` uses `after()` to run the full processing pipeline (download + extract + chunk + embed + vision + synthesis). Worst case with retries: 15+ minutes. Vercel's default timeout (60s Hobby, 300s Pro) will kill the function.

`/api/rag/youtube/analyze` runs vision + synthesis synchronously before responding, with up to 180s frame extraction + 120s vision + 180s synthesis.

Neither route exports `maxDuration`.

## Proposed Solutions

### Option A: Add maxDuration export (recommended)
- Add `export const maxDuration = 300` to both route files
- Pros: Quick fix, extends serverless timeout
- Cons: 300s may still not be enough for worst case with retries
- Effort: Small
- Risk: Low

### Option B: Move YouTube to async pattern
- Return 202 immediately like process route does, use after() for heavy work
- Pros: Client never waits for full analysis
- Cons: Frontend needs polling
- Effort: Medium
- Risk: Low

## Acceptance Criteria

- [ ] Both routes have explicit maxDuration export
- [ ] Processing does not get killed by default Vercel timeout

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |
