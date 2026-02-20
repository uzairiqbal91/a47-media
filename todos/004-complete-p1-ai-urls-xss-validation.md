---
status: pending
priority: p1
issue_id: "004"
tags: [code-review, security]
dependencies: []
---

# AI-Generated URLs Rendered Without Validation (XSS Risk)

## Problem Statement

The article detail page renders AI-generated "verified_sources" URLs as clickable `<a href>` elements without validating the URL protocol. The AI could produce `javascript:`, `data:`, or other dangerous URI schemes, enabling XSS attacks.

## Findings

- **Source**: Security Sentinel (HIGH-03)
- **Files**:
  - `src/components/articles/ArticleDetailClient.tsx` (lines 204-215) -- `source.url` from AI output
  - `src/app/dashboard/articles/[id]/page.tsx` (line 317) -- `article.original_url`
- **Evidence**: URLs come from `parseAIResponse()` output cached in `article_detail_json`, no protocol validation

## Proposed Solutions

### Option A: URL protocol whitelist
- Create a `isValidUrl()` utility that only allows `https:` and `http:` protocols
- Apply to all AI-generated URLs and `original_url` before rendering
- **Pros**: Simple, effective, prevents all protocol-based XSS
- **Effort**: Small (15 min)
- **Risk**: Low

```typescript
const isValidUrl = (url: string) => {
  try {
    const parsed = new URL(url)
    return ['https:', 'http:'].includes(parsed.protocol)
  } catch { return false }
}
```

## Recommended Action

Option A

## Technical Details

- **Affected files**: `src/components/articles/ArticleDetailClient.tsx`, `src/app/dashboard/articles/[id]/page.tsx`

## Acceptance Criteria

- [ ] All AI-generated URLs validated before rendering as `<a href>`
- [ ] `javascript:`, `data:`, and other non-http protocols rejected
- [ ] Invalid URLs hidden or rendered as plain text
- [ ] `original_url` also validated

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | No dangerouslySetInnerHTML used (good), but href still allows protocol injection |

## Resources

- PR: #24
