---
status: complete
priority: p2
issue_id: "131"
tags: [code-review, security, pr-96]
dependencies: []
---

# Social Media Blocklist Completely Disabled

## Problem Statement

`checkSocialMediaBlocklist()` is now a no-op (empty function body) but is still exported and called from `upload/route.ts`. TikTok and other JS-rendered platforms are no longer blocked — they'll fall through to the generic web scraper and produce garbage.

## Findings

- **Source**: Security Sentinel, Architecture Strategist, Performance Oracle
- **Evidence**: `extractors.ts` line ~94: empty function with `_url` parameter
- **Evidence**: `upload/route.ts` line ~123: still calls the no-op function

## Proposed Solutions

### Option A: Restore TikTok blocking, remove for IG/FB (Recommended)
Keep the function but only block unsupported JS-rendered platforms:
```typescript
export function checkSocialMediaBlocklist(url: string): void {
  const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  const blocked = ['tiktok.com']
  if (blocked.some(h => hostname === h || hostname.endsWith('.' + h))) {
    throw new ExtractionError(...)
  }
}
```
- **Effort**: Small
- **Risk**: Low

### Option B: Remove function entirely
- Remove function and call site, rely on `detectSocialPlatform()` routing
- **Pros**: No dead code
- **Cons**: TikTok URLs produce garbage output silently

## Acceptance Criteria

- [ ] TikTok URLs blocked with helpful error message
- [ ] Instagram/Facebook URLs allowed through
- [ ] No empty no-op functions in codebase

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
