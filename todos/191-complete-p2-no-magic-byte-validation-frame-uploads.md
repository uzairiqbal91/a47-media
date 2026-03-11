---
status: pending
priority: p2
issue_id: "191"
tags: [code-review, security, ai-videos, pr-105]
dependencies: []
---

# No Magic Byte Validation on Frame Uploads

## Problem Statement

`upload-frame/route.ts` validates file type via `file.type` (client-provided MIME type), which is trivially spoofable. An attacker can upload HTML/SVG with embedded JavaScript by setting `Content-Type: image/jpeg`. Since the `ai_videos` bucket is public, the uploaded file is directly accessible, enabling stored XSS.

## Findings

- **File**: `src/app/api/ai-videos/upload-frame/route.ts`, lines 23-29
- Only checks `ALLOWED_TYPES.includes(file.type)` — no content inspection
- Flagged by: security-sentinel (P2)

## Proposed Solutions

### Option A: Magic byte validation (Recommended)
```typescript
function detectImageType(buf: Uint8Array): string | null {
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp'
  return null
}
```
Use `detectedType` for contentType and extension instead of `file.type`.

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] File content bytes validated against known image magic bytes
- [ ] Non-image content rejected even with correct MIME type header

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |
