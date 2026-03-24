---
status: pending
priority: p2
issue_id: "332"
tags: [code-review, performance, security]
dependencies: ["328"]
---

# extractKeyframes Downloads Entire Video into Memory (OOM Risk)

## Problem Statement

`extractKeyframes()` calls `Buffer.from(await res.arrayBuffer())` which loads the entire video (8-100MB) into memory, then writes to `/tmp`. Two concurrent requests could exhaust serverless function memory (1024MB default) or `/tmp` (512MB on Vercel). The `arrayBuffer()` + `Buffer.from()` pattern creates two full copies in memory simultaneously.

Additionally, `ffmpeg`/`ffprobe` may not be available on Vercel serverless functions, causing runtime `ENOENT` errors.

## Findings

- **Performance Oracle**: Rated CRITICAL. Recommended streaming download and size limit.
- **Architecture Strategist**: Flagged ffmpeg availability concern.

## Proposed Solutions

### Option A: Stream download + size limit (Recommended)
- Check `Content-Length` before download, reject >50MB
- Stream to `/tmp` via `Readable.fromWeb(res.body).pipe(createWriteStream(path))`
- **Effort**: Small (~30 min)

### Option B: Accept video ID, use stored Supabase URL
- Resolve URL server-side, combine with SSRF fix (todo #328)
- **Effort**: Medium (~45 min) — depends on #328

## Technical Details

- **File**: `src/lib/ai/extract-keyframes.ts:51`

## Acceptance Criteria

- [ ] Videos >50MB are rejected before download
- [ ] Download streams to disk instead of buffering in memory
- [ ] Clear error if ffmpeg is unavailable

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
