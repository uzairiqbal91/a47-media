---
status: complete
priority: p2
issue_id: "085"
tags: [code-review, security, video-worker, clip-acquirer]
dependencies: []
---

# Query Sanitization Uses Blocklist Instead of Allowlist

## Problem Statement
`sanitizeQuery()` in `clip-acquirer.ts` removes known-bad patterns (URLs, special characters) via a blocklist approach. This is inherently fragile — Unicode characters, zero-width joiners, control characters, and novel injection patterns can bypass a blocklist. An allowlist approach is more secure for search queries passed to external tools (yt-dlp, Pexels API).

## Findings
- **Source**: Security Sentinel (MEDIUM)
- Current implementation strips specific patterns but allows anything else through
- Search queries are passed as arguments to `yt-dlp` (via `execFile`, safe from injection) and as URL params to Pexels API
- While `execFile` prevents command injection, the query content still reaches external services

## Proposed Solutions

### Option A: Allowlist regex (Recommended)
```typescript
function sanitizeQuery(raw: string): string {
  // Keep only alphanumeric, spaces, hyphens, and basic punctuation
  return raw
    .replace(/[^a-zA-Z0-9\s\-.,!?']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}
```
- **Effort**: Small
- **Risk**: Low — may strip legitimate Unicode characters from non-English queries

### Option B: Allowlist with Unicode word chars
```typescript
return raw.replace(/[^\p{L}\p{N}\s\-.,!?']/gu, '').trim().slice(0, 200);
```
- **Effort**: Small
- **Risk**: Low — supports international characters via Unicode property escapes

## Acceptance Criteria
- [ ] sanitizeQuery uses allowlist approach
- [ ] Only known-safe characters pass through
- [ ] Query length capped
- [ ] Non-English search queries still work

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
