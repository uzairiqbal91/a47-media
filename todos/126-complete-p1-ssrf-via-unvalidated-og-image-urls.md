---
status: complete
priority: p1
issue_id: "126"
tags: [code-review, security, ssrf, pr-96]
dependencies: []
---

# SSRF via Unvalidated OG Image URL Fetches

## Problem Statement

`extractInstagramPost()` and `extractFacebookPost()` in `src/lib/rag/extractors.ts` extract `og:image` URLs from scraped HTML and fetch them directly without passing through `validateExternalURL()`. An attacker who controls the HTML (or the imginn mirror content) can set `og:image` to internal IPs like `http://169.254.169.254/latest/meta-data/`, bypassing SSRF protection.

## Findings

- **Source**: Security Sentinel agent, PR #96 review
- **Evidence**: `extractInstagramPost()` line ~356: `const imgRes = await fetch(imageUrl, ...)` with no URL validation
- **Evidence**: `extractFacebookPost()` line ~416: Same pattern — OG image URL fetched without validation
- **Past pattern**: `docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md` (PR #48) documented the original SSRF fix that added `validateExternalURL()` — this new code bypasses it

## Proposed Solutions

### Option A: Validate image URLs before fetch (Recommended)
- Call `validateExternalURL(imageUrl)` before every image download
- Also validate protocol is `https:` only
- **Pros**: Simple, consistent with existing pattern
- **Cons**: None
- **Effort**: Small
- **Risk**: Low

### Option B: Create shared `downloadImageAsBase64(url, maxBytes)` helper
- Centralizes validation + size-limited download in one place
- Both extractors call the helper instead of raw fetch
- **Pros**: Also fixes unbounded download size (todo #127), reduces duplication
- **Cons**: Slightly more work
- **Effort**: Small-Medium
- **Risk**: Low

## Recommended Action

Option B — fixes SSRF and unbounded download in one helper.

## Technical Details

**Affected files:**
- `src/lib/rag/extractors.ts` — `extractInstagramPost()`, `extractFacebookPost()`

## Acceptance Criteria

- [ ] All image URL fetches pass through `validateExternalURL()` first
- [ ] Only `https:` protocol allowed for image downloads
- [ ] Internal/private IPs blocked for image URLs
- [ ] `postCode` is URL-encoded when constructing imginn URL

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | SSRF via OG tag image URLs is a known attack vector |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
- Past SSRF fix: `docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md`
