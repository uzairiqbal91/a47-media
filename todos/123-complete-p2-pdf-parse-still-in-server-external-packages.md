---
status: pending
priority: p2
issue_id: "123"
tags: [code-review, quality, rag]
dependencies: []
---

# pdf-parse Still in serverExternalPackages After Replacement

## Problem Statement

`next.config.js` still lists `pdf-parse` in `serverExternalPackages` even though `extractors.ts` now uses `unpdf` instead. The `pdf-parse` package may still be installed as a dependency. Dead configuration and potentially dead dependency.

## Proposed Solutions

- Remove `'pdf-parse'` from `serverExternalPackages` in `next.config.js`
- Check if `pdf-parse` is still in `package.json` and remove if unused
- Add `'unpdf'` to `serverExternalPackages` if needed for proper bundling
- **Effort**: Small

## Technical Details

- **Affected files**: `next.config.js` (line 14), `package.json`

## Acceptance Criteria

- [ ] `pdf-parse` removed from serverExternalPackages if unused
- [ ] `unpdf` added if it needs external package treatment
- [ ] Build still works after changes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #95 code review | |
