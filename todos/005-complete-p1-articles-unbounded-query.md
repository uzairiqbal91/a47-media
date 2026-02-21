---
status: pending
priority: p1
issue_id: "005"
tags: [code-review, performance]
dependencies: []
---

# Articles Page Unbounded select('*') With No Limit

## Problem Statement

The articles list page (`/dashboard/articles`) uses `select('*')` with no `.limit()`, fetching every editorial and user-search article with all columns. With 1,000+ articles, this could pull 10-50MB of JSON per load, causing multi-second load times and high Supabase egress costs.

The dashboard page also uses `select('*')` but at least has `.limit(50)`.

## Findings

- **Source**: Performance Oracle (CRITICAL-1)
- **Files**:
  - `src/app/dashboard/articles/page.tsx` (line 53) -- `select('*')` with NO `.limit()`
  - `src/app/dashboard/page.tsx` (line 68) -- `select('*')` with `.limit(50)`
  - `src/app/dashboard/library/page.tsx` -- deep join query
- **Evidence**: `news` table contains heavy text columns (summary, body_text, json_extraction, etc.)

## Proposed Solutions

### Option A: Add column selection + limit
- Replace `select('*')` with explicit columns needed by the UI
- Add `.limit(100)` to articles page
- Apply same column restriction to dashboard and library pages
- **Pros**: 80-95% payload reduction, trivial change
- **Effort**: Small (30 min)
- **Risk**: Low

## Recommended Action

Option A

## Technical Details

- **Affected files**:
  - `src/app/dashboard/articles/page.tsx`
  - `src/app/dashboard/page.tsx`
  - `src/app/dashboard/library/page.tsx`
- **Columns needed by cards**: `news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", sonar_vs_grok`

## Acceptance Criteria

- [ ] Articles page uses explicit column selection
- [ ] Articles page has `.limit(100)` or similar
- [ ] Dashboard page uses explicit column selection
- [ ] All pages still render correctly with reduced columns

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | At 5,000 articles, unbounded select('*') would cause timeouts |

## Resources

- PR: #24
