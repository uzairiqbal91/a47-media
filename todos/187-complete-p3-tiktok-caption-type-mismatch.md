---
status: complete
priority: p3
issue_id: 187
tags: [code-review, pr-104, type-safety, worker]
dependencies: []
---

# TikTokCaption Null Guard Contradicts Type Definition

## Problem Statement

`TikTokCaption.tsx` line 23 adds `!captions ||` before `.length === 0`, but the prop type is `captions: Caption[]` (required, non-nullable). The guard works at runtime but signals a type contract violation — either the type should be `Caption[] | undefined | null` or the guard is dead code.

Similarly, `worker/server.ts` lines 133-134 use `(job.newsContent || '')` but `WorkerJob.newsContent` is typed as required `string`.

## Proposed Solutions

Update the types to match reality (`captions?: Caption[]`, `newsContent?: string | null`) or fix the callers that pass nullish values.

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #104 review | Defensive guards are fine but types should reflect reality |
