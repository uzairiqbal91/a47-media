---
name: Flash of empty state after generation — double round-trip
description: Placeholders removed before refresh data arrives, causing visible flash
type: code-review
status: pending
priority: p2
issue_id: "281"
tags: [code-review, ux, performance, pr-121]
dependencies: []
---

## Problem Statement

After generation succeeds (`AiImageStudio.tsx:80-84`), placeholders are removed from state but real data isn't added until the refresh GET completes (lines 87-92). This causes a visible flash where generated images disappear and reappear. Additionally, the POST response already contains the results — the GET refresh is redundant.

## Findings

- **Source**: TypeScript Reviewer, Performance Oracle, Simplicity Reviewer
- **File**: `src/components/ai-images/AiImageStudio.tsx:76-92`

## Acceptance Criteria

- [ ] No visible flash after generation completes
- [ ] POST response data used directly to replace placeholders (eliminate extra GET)
- [ ] OR: Skip placeholder removal and go straight to refresh fetch
