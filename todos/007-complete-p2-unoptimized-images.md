---
status: pending
priority: p2
issue_id: "007"
tags: [code-review, performance]
dependencies: []
---

# next/image Uses unoptimized Prop on All External Images

## Problem Statement

4 components use `<Image unoptimized>`, bypassing Next.js image optimization entirely -- no resizing, no WebP/AVIF conversion, no CDN caching. With 9+ article cards on dashboard, initial loads require 20-50MB of raw scraped images.

## Findings

- **Source**: Performance Oracle (CRITICAL-2), Security Sentinel (LOW-03)
- **Files**: `DashboardArticleCard.tsx` (line 81), `DynamicHub.tsx` (line 154), `articles/page.tsx` (line 207), `library/page.tsx` (line 366)
- **Root cause**: `next.config.js` only allows `localhost` and `supabase.co` domains, but scraped images come from arbitrary domains

## Proposed Solutions

### Option A: Use remotePatterns wildcard + remove unoptimized
- Add `remotePatterns: [{ protocol: 'https', hostname: '**' }]` to `next.config.js`
- Remove all `unoptimized` props
- **Pros**: 60-80% image payload reduction via automatic WebP + responsive resizing
- **Effort**: Small (15 min)
- **Risk**: Low (accepts all HTTPS hosts; scraped content is inherently from arbitrary domains)

## Acceptance Criteria

- [ ] `remotePatterns` configured for external images
- [ ] `unoptimized` prop removed from all Image components
- [ ] Images render correctly with optimization enabled

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
