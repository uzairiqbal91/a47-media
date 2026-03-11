---
status: pending
priority: p1
issue_id: "162"
tags: [code-review, performance, podcast-merge]
---

# Missing `maxDuration` on content generation route

## Problem Statement

`src/app/api/runs/[id]/content/route.ts` does not export `maxDuration`. With the new News Roundup multi-article branch, the content route now makes multiple AI calls (topic extraction + multi-article prompt) which can easily exceed Vercel's default 10s timeout. This is a **guaranteed production failure** for News Roundup content generation.

## Findings

- **Location**: `src/app/api/runs/[id]/content/route.ts` — no `export const maxDuration` at top of file
- The sibling routes (`discover-articles`, `audio`) correctly export `maxDuration = 120`
- The content route was already flagged as a P2 timeout risk in CLAUDE.md Active Issues
- News Roundup adds even more latency: fetching run_articles + news rows + longer multi-article prompt

## Proposed Solutions

### Option A: Add maxDuration export (Recommended)
Add `export const maxDuration = 120` at line 1.

- **Effort**: Small (1 line)
- **Risk**: None
- **Pros**: Immediate fix, matches sibling route pattern

## Acceptance Criteria

- [ ] `export const maxDuration = 120` present at top of content route
- [ ] Vercel build succeeds
