---
status: pending
priority: p1
issue_id: "093"
tags: [security, ssrf, pexels, clip-acquirer, video-worker]
dependencies: []
---

# Fix Pexels Host Allowlist Subdomain Bypass

## Problem Statement
The Pexels download URL validation in `clip-acquirer.ts:194` uses `.endsWith()` for host matching:

```typescript
!PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host.endsWith(h))
```

This allows subdomain spoofing. An attacker-controlled host like `evil-videos.pexels.com` or `attackerplayer.vimeo.com` passes the check because it *ends with* the allowed string. If Pexels API responses were ever manipulated (compromised account, CDN redirect, MITM), the worker would download from attacker-controlled servers.

## Findings
- **Sources**: Security Sentinel (HIGH), TypeScript Reviewer (noted)
- `.endsWith()` is the wrong function for domain validation
- Zod validates the URL format but does NOT check the host
- **Impact**: SSRF to internal network, malicious file injection via FFmpeg

## Proposed Solution

**One-line fix** in `worker/pipeline/clip-acquirer.ts` line 194:

```typescript
// BEFORE (vulnerable)
!PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host.endsWith(h))

// AFTER (safe — exact match OR valid subdomain)
!PEXELS_ALLOWED_HOSTS.some((h) => downloadUrl.host === h || downloadUrl.host.endsWith('.' + h))
```

This allows `videos.pexels.com` and `cdn.videos.pexels.com` but blocks `evil-videos.pexels.com`.

## Acceptance Criteria
- [ ] Host validation uses exact match or dot-prefixed subdomain check
- [ ] `evil-videos.pexels.com` is correctly rejected
- [ ] `videos.pexels.com` still works
- [ ] Build passes on VPS

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From security sentinel review |
