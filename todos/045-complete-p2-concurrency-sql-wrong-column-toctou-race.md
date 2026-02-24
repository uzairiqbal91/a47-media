---
status: complete
priority: p2
issue_id: "045"
tags: [code-review, wizard-overhaul, database, security]
dependencies: []
---

# Concurrency SQL Uses Non-Existent Column + TOCTOU Race

## Problem Statement

The plan's server-side concurrency check references `publisher_id` on `content_outputs` table — but this column doesn't exist. The `content_outputs` table links to runs via `run_id`, and `runs` has the `publisher_id`. The SQL must join through `runs` to check ownership.

Additionally, there's a TOCTOU (time-of-check-time-of-use) race: between checking the concurrency limit and inserting the new generation, another request could slip through. The concurrency check must also run BEFORE credit deduction (line 112 in content route).

## Findings

- **Source**: Performance Oracle, Security Sentinel, SpecFlow Analyzer
- `content_outputs` schema has: `id`, `run_id`, `content`, `artifact_type`, `status`, etc. — no `publisher_id`
- Must `JOIN runs ON content_outputs.run_id = runs.id WHERE runs.publisher_id = $userId`
- TOCTOU race: two concurrent requests could both pass the concurrency check
- Credit deduction at line 112 happens BEFORE generation starts — if concurrency blocks, credits are already spent
- Fix: Move concurrency check before credit deduction, use `SELECT ... FOR UPDATE` or advisory lock

## Proposed Solutions

1. **Fix SQL to join through runs table.** Use `SELECT count(*) FROM content_outputs co JOIN runs r ON co.run_id = r.id WHERE r.publisher_id = $userId AND co.status = 'generating'`.
2. **Move concurrency check before credit deduction** in the content route.
3. **Use `SELECT ... FOR UPDATE`** or Postgres advisory lock to prevent TOCTOU race.
- **Effort**: Small-Medium (SQL fix is small, advisory lock is medium)

## Acceptance Criteria

- [ ] Concurrency SQL correctly joins through `runs` table
- [ ] Concurrency check runs BEFORE credit deduction
- [ ] TOCTOU race mitigated (advisory lock or FOR UPDATE)
- [ ] Credits not deducted if concurrency limit is hit

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Always verify column existence before writing SQL; check operation ordering for financial implications |
