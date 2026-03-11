---
status: complete
priority: p1
issue_id: "128"
tags: [code-review, performance, data-integrity, pr-96]
dependencies: []
---

# Base64 Image Blob Persisted to Database Metadata

## Problem Statement

`social_post_image_base64` is stored in extraction metadata and never cleaned up before the final DB write. The process route cleans `image_base64` and `embedded_images` but NOT `social_post_image_base64`. This means potentially multi-MB base64 blobs get written to the `brand_documents.metadata` JSONB column.

## Findings

- **Source**: Security Sentinel, Performance Oracle, Architecture Strategist agents
- **Evidence**: `process/route.ts` lines 194-196 delete `image_base64` and `embedded_images` but not `social_post_image_base64`
- **Impact**: Each social post stores a full image blob (5-7MB base64) in the DB, causing table bloat and slow queries

## Proposed Solutions

### Option A: Add cleanup line (Recommended)
Add `delete extractionMetadata.social_post_image_base64` alongside existing cleanup in `processDocument()`.
- **Effort**: Trivial (1 line)
- **Risk**: None

## Acceptance Criteria

- [ ] `social_post_image_base64` deleted from metadata before DB write
- [ ] `social_post_image_mime` also cleaned up (optional, tiny but unnecessary)
- [ ] Verified vision analysis still works (it uses the data before cleanup)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | Always clean large blobs from metadata before DB persistence |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
