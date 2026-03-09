---
status: complete
priority: p2
issue_id: "129"
tags: [code-review, quality, naming, pr-96]
dependencies: []
---

# Grok vs Gemini Naming Mismatch

## Problem Statement

`extractSocialViaGrok()` in `extractors.ts` actually calls `google/gemini-2.0-flash-001`, not Grok. Function name, error messages, metadata (`extracted_via: 'grok_ai'`), and output labels (`ANALYSIS (via Grok AI)`) all say "Grok" while the code uses Gemini Flash. This will cause confusion when debugging production issues.

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist, Simplicity Reviewer — all flagged this independently
- **Evidence**: Function name `extractSocialViaGrok` at line ~497, model `google/gemini-2.0-flash-001` at line ~525
- **Evidence**: Error message "Grok API error" at line ~541, metadata `extracted_via: 'grok_ai'` at line ~564

## Proposed Solutions

### Option A: Rename to `extractSocialViaGemini` (Recommended)
- Rename function, update all error messages, metadata values, and log labels
- **Effort**: Small (find-replace)
- **Risk**: None

## Acceptance Criteria

- [ ] Function renamed to `extractSocialViaGemini` or `extractSocialViaAI`
- [ ] Error messages reference correct model
- [ ] Metadata `extracted_via` says `'gemini_flash'`
- [ ] Output text says `ANALYSIS (via Gemini AI)`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
