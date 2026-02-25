---
status: complete
priority: p1
issue_id: "082"
tags: [code-review, performance, security, video-worker, clip-acquirer]
dependencies: []
---

# Pexels Download Buffers Entire Video to Memory (OOM Risk)

## Problem Statement
`downloadPexels()` in `clip-acquirer.ts` collects the entire HTTP response body into memory via `Buffer.concat()` before writing to disk. Pexels SD video files can be 50-200MB. With `CONCURRENCY=3` parallel downloads, peak memory usage could reach 600MB+, risking OOM crashes on the VPS worker.

## Findings
- **Sources**: TypeScript Reviewer (BLOCKING-1), Performance Oracle (CRITICAL-2)
- `res.body` is consumed as an async iterator, collecting all chunks into an array, then `Buffer.concat(chunks)` before `writeFileSync()`
- VPS has limited memory; 3 concurrent large downloads will spike memory
- The worker processes one job at a time but downloads 3 clips in parallel

## Proposed Solutions

### Option A: Stream to disk with pipeline (Recommended)
Replace buffer collection with `node:stream/promises` pipeline:
```typescript
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';

const fileStream = createWriteStream(outPath);
await pipeline(Readable.fromWeb(res.body), fileStream);
```
- **Effort**: Small
- **Risk**: Low — standard Node.js streaming pattern

### Option B: Use fetch + arrayBuffer with size guard
Check `Content-Length` header first, reject if too large, then download:
```typescript
const contentLength = Number(res.headers.get('content-length') || 0);
if (contentLength > MAX_DOWNLOAD_SIZE) throw new Error('File too large');
```
- **Effort**: Small
- **Risk**: Low, but still buffers in memory (just with a cap)

## Acceptance Criteria
- [ ] Pexels video downloads stream directly to disk (no full-body buffering)
- [ ] Memory usage stays bounded during concurrent downloads
- [ ] Content-Length checked before download (reject >100MB)

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
