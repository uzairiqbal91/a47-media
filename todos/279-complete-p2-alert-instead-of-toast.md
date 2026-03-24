---
name: alert() instead of toast notifications
description: 5 uses of window.alert() — rest of codebase uses sonner toasts
type: code-review
status: pending
priority: p2
issue_id: "279"
tags: [code-review, ux, consistency, pr-121]
dependencies: []
---

## Problem Statement

The AI Image Studio uses `window.alert()` for error handling in 5 places, while the rest of the codebase (including AI Videos) uses `sonner` toast notifications. `alert()` blocks the main thread and cannot be styled.

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist
- **Files**:
  - `src/components/ai-images/AiImageStudio.tsx:64,72,97` (3 uses)
  - `src/components/ai-images/ImagePromptBar.tsx:167,186` (2 uses)
- AI Videos pattern: `toast.error(...)` with title/description, 429-specific handler

## Acceptance Criteria

- [ ] All `alert()` calls replaced with `toast.error()` or `toast.success()` from sonner
- [ ] 429 rate limit errors show descriptive toast (matching AI Videos pattern)
