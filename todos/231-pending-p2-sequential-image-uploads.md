---
status: pending
priority: p2
issue_id: "231"
tags: [code-review, performance, pr-114]
dependencies: []
---

# Sequential Image Uploads in Carousel/Multi-Photo Routes

## Problem Statement
Instagram carousel, Facebook multi-photo, and LinkedIn multi-image routes upload images one-by-one in a `for...of` loop. A 10-image carousel takes 20-50 seconds where parallel uploads could do it in 5-10 seconds.

## Proposed Solutions
Use `Promise.all` with bounded concurrency (3-4 concurrent uploads). All three platform APIs support parallel container creation.

## Acceptance Criteria
- [ ] Image uploads parallelized with bounded concurrency
- [ ] Error handling for partial failures
- [ ] Order preserved for Instagram carousel (children array order matters)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 performance review | |
