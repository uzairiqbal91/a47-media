---
status: pending
priority: p2
issue_id: "012"
tags: [code-review, typescript, security]
dependencies: []
---

# No Validation of AI Extraction Output Before Caching

## Problem Statement

The article extraction API calls `parseAIResponse()` which returns raw parsed JSON with no shape validation. If the AI returns malformed or unexpected data, garbage is cached permanently in `article_detail_json`. There is no check that the result conforms to the expected schema.

## Findings

- **Source**: TypeScript Reviewer (CRITICAL-4)
- **File**: `src/app/api/articles/[id]/extract/route.ts` (line 66)
- **Evidence**: `parseAIResponse` uses regex fallback to extract JSON -- no schema validation

## Proposed Solutions

### Option A: Add runtime shape validation
- Verify required top-level keys exist before persisting
- Validate `verified_sources` is an array of `{name, url}` objects
- Return partial/fallback data if validation fails instead of caching garbage
- **Effort**: Small (30 min)

## Acceptance Criteria

- [ ] AI extraction output validated for required fields before caching
- [ ] Malformed responses handled gracefully (return partial data, don't cache)
- [ ] `verified_sources` URLs validated for protocol

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | parseAIResponse has regex fallback that could extract partial JSON |
