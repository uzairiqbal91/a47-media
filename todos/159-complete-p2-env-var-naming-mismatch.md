---
status: complete
priority: p2
issue_id: "159"
tags: [code-review, configuration]
dependencies: []
---

# ENV Var Naming Mismatch: ARK_API_KEY vs BYTEPLUS_MODELARK_API_KEY

## Problem Statement
In `src/lib/ai/ai-video-providers.ts` line 52, the code checks `process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY`, but CLAUDE.md documents the variable as `BYTEPLUS_MODELARK_API_KEY`. This creates confusion about which env var to configure.

## Proposed Solutions
Align the code to use `BYTEPLUS_MODELARK_API_KEY` as documented, with a fallback to `ARK_API_KEY` for backward compatibility.
- **Effort**: Small

## Technical Details
- **Affected files**: `src/lib/ai/ai-video-providers.ts`

## Acceptance Criteria
- [ ] Code checks env var matching CLAUDE.md documentation

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |
