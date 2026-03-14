---
status: pending
priority: p2
issue_id: "225"
tags: [code-review, security, error-handling, pr-114]
dependencies: ["221"]
---

# Inconsistent Error Message Sanitization Across Posting Routes

## Problem Statement
Facebook routes write sanitized "Photo upload failed. Please try again." to `content_output_posts.error_message`, but Instagram and LinkedIn routes store raw `errorMessage` from external APIs. Raw messages can contain internal API error codes, token fragments, or endpoint paths.

## Proposed Solutions
Standardize: log raw errors server-side, write generic user-friendly messages to DB and notifications. Will be addressed as part of the shared `post-helpers.ts` extraction (todo 221).

## Acceptance Criteria
- [ ] All routes use sanitized user-friendly error messages in DB
- [ ] Raw errors only in server console logs
- [ ] Consistent pattern across all platforms

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security review | |
