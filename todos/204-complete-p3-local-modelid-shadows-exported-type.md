---
status: pending
priority: p3
issue_id: "204"
tags: [code-review, typescript, ai-videos, pr-105]
dependencies: []
---

# Local ModelId Type Shadows Exported Type

## Problem Statement

`VideoGeneratorForm.tsx` lines 12-13 define a local `MODEL_ID` constant and `type ModelId = typeof MODEL_ID` which shadows the exported `ModelId` from `ai-video-models.ts`. Confusing to have two `ModelId` types.

## Proposed Solutions

Use the string literal directly or import the type from the shared module.

- **Effort**: Small
- **Risk**: Low
