---
status: complete
priority: p2
issue_id: 184
tags: [code-review, pr-104, documentation, logging, n8n]
dependencies: [183]
---

# n8n Misleading Success Log + CLAUDE.md Contradiction

## Problem Statement

Two related issues in the n8n-images route:

1. Line 83 logs `"Webhook delivered successfully"` unconditionally — even after a non-200 response or fetch error was caught and swallowed. This actively misleads incident investigation.

2. The file header comment (line 3) and inline comment (line 56) say "fire-and-forget" but the code still `await`s the fetch with a 120s timeout. CLAUDE.md says "Awaited fetch... Vercel kills the function before n8n receives it otherwise." These contradict each other.

## Findings

- Security Sentinel: Log says "delivered successfully" on failure path — operators will find false positives when searching logs.
- Architecture Strategist: CLAUDE.md gotcha must be updated to match actual chosen pattern.
- Performance Oracle: The comment "We only wait long enough to confirm n8n received the request (TCP connect + headers)" does not match a 120s timeout.

## Proposed Solutions

### Option A: Fix log + update comments/CLAUDE.md (Recommended)
- Track `delivered` boolean from fetch result
- Log "delivered successfully" only when `n8nResponse.ok`
- Otherwise log "dispatch attempted (callback may still arrive)"
- Update CLAUDE.md gotcha to describe actual pattern
- **Effort**: Small | **Risk**: None

## Acceptance Criteria
- [ ] Log message accurately reflects delivery status
- [ ] CLAUDE.md n8n gotcha matches actual code behavior
- [ ] In-file comments are consistent with CLAUDE.md

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #104 review | Multiple agents flagged the log/doc inconsistency |
