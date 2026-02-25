---
status: pending
priority: p2
issue_id: "097"
tags: [security, pexels, ssrf, clip-acquirer, video-worker]
dependencies: ["093"]
---

# Add Pexels Download Streaming Byte Limit + Disable Redirect Following

## Problem Statement
Two related Pexels download safety gaps in `clip-acquirer.ts`:

### 1. No streaming byte limit (lines 205-213)
Content-Length is checked pre-download, but the header is advisory/optional. A server using chunked transfer encoding omits Content-Length, bypassing the `> PEXELS_MAX_FILE_BYTES` check. The entire body streams to disk with no size limit.

### 2. Fetch follows redirects (line 198)
The download URL is validated against the host allowlist, but `fetch()` follows up to 20 redirects by default. If the validated URL redirects to an internal address (e.g., `http://169.254.169.254/latest/meta-data/`), the host validation is bypassed.

## Findings
- **Sources**: Security Sentinel (MEDIUM #2, MEDIUM #3)
- `AbortSignal.timeout(30s)` partially mitigates the byte limit issue but 100MB+ can still be written in 30s
- The Pexels CDN is unlikely to have open redirects, but this is a defense-in-depth gap

## Proposed Solution

### Fix 1: Byte-counting transform stream
```typescript
import { Transform } from 'node:stream';

let bytesWritten = 0;
const limiter = new Transform({
  transform(chunk, _encoding, callback) {
    bytesWritten += chunk.length;
    if (bytesWritten > PEXELS_MAX_FILE_BYTES) {
      callback(new Error('Download exceeded max file size'));
    } else {
      callback(null, chunk);
    }
  }
});
await pipeline(Readable.fromWeb(videoRes.body as ReadableStream<Uint8Array>), limiter, fileStream);
```

### Fix 2: Disable redirect following
```typescript
const videoRes = await fetch(file.link, {
  signal: AbortSignal.timeout(timeoutMs),
  redirect: 'manual',
});
if (videoRes.status >= 300 && videoRes.status < 400) {
  return { ok: false, error: 'Unexpected redirect from Pexels CDN' };
}
```

## Acceptance Criteria
- [ ] Downloads exceeding `PEXELS_MAX_FILE_BYTES` are aborted mid-stream
- [ ] HTTP redirects are not followed (or re-validated)
- [ ] Pexels SD video downloads still work normally
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From security sentinel review |
