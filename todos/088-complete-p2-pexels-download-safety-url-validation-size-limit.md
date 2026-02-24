---
status: complete
priority: p2
issue_id: "088"
tags: [code-review, security, video-worker, clip-acquirer]
dependencies: []
---

# Pexels Download Safety: No URL Validation or File Size Limit

## Problem Statement
`downloadPexels()` trusts URLs from the Pexels API response without validation and imposes no file size limit. While Pexels is a trusted source, defense-in-depth requires: (1) validating that download URLs point to expected Pexels domains (not redirected to internal services), and (2) rejecting files larger than a reasonable threshold to prevent disk exhaustion.

## Findings
- **Source**: Security Sentinel (LOW x2)
- Download URL is used directly from API response without scheme/host check
- No `Content-Length` check before streaming download
- SSRF risk is low (Pexels is trusted) but possible if API is compromised or MITM'd

## Proposed Solutions

### Option A: URL allowlist + size cap (Recommended)
```typescript
const ALLOWED_HOSTS = ['videos.pexels.com', 'player.vimeo.com'];
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100MB

function validateDownloadUrl(url: string): boolean {
  const parsed = new URL(url);
  return parsed.protocol === 'https:' && ALLOWED_HOSTS.some(h => parsed.host.endsWith(h));
}

// Before download:
const contentLength = Number(res.headers.get('content-length') || 0);
if (contentLength > MAX_FILE_SIZE) throw new Error('File too large');
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Download URLs validated against expected Pexels domains
- [ ] File size checked before download begins
- [ ] Clear error message when URL or size check fails

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
