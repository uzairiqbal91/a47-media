---
name: batch_id column unused in UI — YAGNI
description: batch_id generated and stored but never consumed by frontend or any query
type: code-review
status: pending
priority: p3
issue_id: "284"
tags: [code-review, simplicity, yagni, pr-121]
dependencies: []
---

## Problem Statement

`batch_id` UUID is generated in the POST handler, stored in the DB, returned in the response, and has a dedicated partial index — but nothing reads or groups by it. The frontend discards it.

## Findings

- **Source**: Simplicity Reviewer
- **Files**: `route.ts:200-201,270`, `migration:18,33-34`

## Acceptance Criteria

- [ ] Remove `batch_id` from insert, response, DB column, and index
- [ ] OR: Document why it's needed for future use
