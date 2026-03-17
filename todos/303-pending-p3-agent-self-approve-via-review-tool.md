---
status: pending
priority: p3
issue_id: "303"
tags: [code-review, security, plan-review, mission-control]
dependencies: []
---

# Agent Can Self-Approve Content via review_content Tool

## Problem Statement

The `review_content` tool lets the agent approve/reject content. Combined with `generate_content`, the agent could generate content and immediately approve it, bypassing human review — even if auto-approve is disabled.

**Agents:** Security Sentinel (M5)

## Proposed Solutions

Options:
1. Remove `review_content` from agent tools entirely — keep approval as UI-only
2. Restrict: `review_content` only callable from human-initiated commands, not autonomous pipeline
3. `review_content` always respects workspace confidence thresholds regardless of who calls it

**Effort:** Small | **Risk:** Low

## Acceptance Criteria

- [ ] Decision made on whether agents can approve content
- [ ] If yes, must respect confidence thresholds and set `reviewed_by` to operator (not service client)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Security Sentinel) | Agents should not approve their own output |
