---
status: complete
priority: p2
issue_id: "074"
tags: [code-review, security, input-validation]
dependencies: ["065"]
---

# Validate aspect_ratio Against Server-Side Allowlist

## Problem Statement
The `aspect_ratio` parameter from request body is passed through to OpenRouter API without validation. While `RATIO_DIMENSIONS` falls back to `9:16` for unknown values, the raw string is still passed to `callOpenRouterImageGen()` in both content and refine routes.

## Findings
- **Source**: Security Sentinel
- Content route: line 180-181 uses `RATIO_DIMENSIONS` lookup (safe) but passes raw key to image gen
- Refine route: line 116 passes `aspectRatio` directly without any allowlist check
- Risk is low for injection but medium for unexpected API behavior

## Proposed Solutions
Validate against known allowlist in both routes:
```typescript
const VALID_RATIOS = ['9:16', '1:1', '3:4', '4:3', '16:9']
const ratioKey = VALID_RATIOS.includes(aspectRatio || '') ? aspectRatio! : '9:16'
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Both routes validate `aspect_ratio` against allowlist
- [ ] Invalid values fall back to `9:16`
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From security review |
