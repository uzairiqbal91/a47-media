---
name: isAllowedReferenceUrl accepts any Supabase subdomain
description: SSRF — attacker can create own Supabase project and pass that URL as reference image
type: code-review
status: pending
priority: p1
issue_id: "275"
tags: [code-review, security, ssrf, pr-121]
dependencies: []
---

## Problem Statement

`isAllowedReferenceUrl()` in `route.ts` accepts ANY `*.supabase.co` or `*.supabase.in` hostname. An attacker with a valid auth token could create their own free Supabase project (e.g., `attacker-project.supabase.co`), host content there, and pass that URL as `reference_image_url` — which the server forwards to BytePlus.

## Findings

- **Source**: Security Sentinel
- **File**: `src/app/api/ai-images/route.ts:27-34`
- Current check: `hostname.endsWith('.supabase.co') || hostname.endsWith('.supabase.in')`
- Should pin to the project's specific Supabase hostname via `NEXT_PUBLIC_SUPABASE_URL`

## Proposed Solutions

### Solution 1: Pin to project Supabase hostname (Recommended)

```typescript
function isAllowedReferenceUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (!supabaseUrl) return false
    const expectedHost = new URL(supabaseUrl).hostname
    return hostname === expectedHost
  } catch {
    return false
  }
}
```

**Pros**: Precise, no false positives
**Cons**: Requires env var to be set (it always is in this project)
**Effort**: Small (5 min)
**Risk**: Low

## Acceptance Criteria

- [ ] `isAllowedReferenceUrl` only accepts URLs from this project's Supabase instance
- [ ] URLs from other `*.supabase.co` subdomains are rejected with 400

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from PR #121 security review | Supabase subdomains are free to create — wildcard matching is insufficient |

## Resources

- PR: #121
- Similar pattern: `isValidFrameUrl()` in ai-video code validates against Supabase origin
