---
name: currentIndex can be -1 when opening lightbox
description: findIndex returns -1 if clicked image is processing/pending — passes -1 to lightbox
type: code-review
status: pending
priority: p2
issue_id: "283"
tags: [code-review, react, bug, pr-121]
dependencies: ["274"]
---

## Problem Statement

In `AiImageStudio.tsx:157-161`, the lightbox filters images to `completed|failed` then uses `findIndex` to map the clicked index. If the clicked image was `processing`, `findIndex` returns -1, passing -1 to `ImageLightbox` where `images[-1]` is `undefined`. Combined with the hooks violation (#274), this can cause a crash.

## Findings

- **Source**: TypeScript Reviewer
- **File**: `src/components/ai-images/AiImageStudio.tsx:157-161`
- Partially mitigated: `ImageCard` for pending/processing doesn't fire `onClick`
- But race conditions between status change and click could still trigger it

## Acceptance Criteria

- [ ] Guard against -1 index before rendering lightbox
- [ ] `if (resolvedIndex === -1) return` or don't render lightbox
