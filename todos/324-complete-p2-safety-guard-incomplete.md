---
status: complete
priority: p2
issue_id: 324
tags: [code-review, security, pr-131]
dependencies: []
---

# Production Safety Guard Incomplete in safety.js

## Problem Statement

`scripts/stress-test/helpers/safety.js` BLOCKED_DOMAINS list is missing the main Vercel deployment URL and uses string `includes()` which can be bypassed.

## Findings

- **Security Sentinel**: `a47-newsroom-platform-andre.vercel.app` (production alias) is NOT blocked. String `includes()` check is fragile.
- Missing domains: any custom domain like `api.a47.com`, `staging.a47.com`

**Location**: `scripts/stress-test/helpers/safety.js`, lines 10-38

## Proposed Solutions

### Fix: Add missing domain + use URL hostname parsing
```javascript
const BLOCKED_DOMAINS = [
  'a47.com', 'www.a47.com',
  'a47.io', 'www.a47.io',
  'a47-newsroom.vercel.app',
  'a47-newsroom-platform-andre.vercel.app',  // ADD
]

export function enforceNonProduction() {
  // ... existing checks ...
  const hostname = new URL(baseUrl).hostname
  for (const blocked of BLOCKED_DOMAINS) {
    if (hostname === blocked || hostname.endsWith('.' + blocked)) {
      fail(`SAFETY BLOCK: ...`)
    }
  }
}
```

## Acceptance Criteria

- [ ] Main Vercel deployment URL added to BLOCKED_DOMAINS
- [ ] URL hostname parsing used instead of string `includes()`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | Same subdomain matching pattern used in SSRF allowlist |
