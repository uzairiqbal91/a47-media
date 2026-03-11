---
status: pending
priority: p2
issue_id: "174"
tags: [code-review, architecture, podcast-merge]
---

# Magic string 'News Roundup Podcast' scattered across 4 files

## Problem Statement

The string `'News Roundup Podcast'` appears in `Step3SelectFormat.tsx`, `Step6GenerateContent.tsx`, `content/route.ts`, and the migration SQL. If the format name changes in the database, all four locations silently break.

## Findings

- The format spec already includes `spec_details.multi_article: true` which could be used for detection instead
- A shared constant would prevent drift

## Proposed Solutions

### Option A: Use `spec_details.multi_article` for detection (Recommended)
Replace `format.spec_name === 'News Roundup Podcast'` with `format.spec_details?.multi_article === true` in all TypeScript files. This is extensible to future multi-article formats.

- **Effort**: Small
- **Risk**: Low

### Option B: Extract as shared constant
Export `NEWS_ROUNDUP_FORMAT_NAME` from format-config.ts and use everywhere.

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] No hardcoded 'News Roundup Podcast' string in TypeScript code (migration SQL is acceptable)
