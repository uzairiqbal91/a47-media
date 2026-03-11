---
status: pending
priority: p2
issue_id: "176"
tags: [code-review, typescript, podcast-merge]
---

# Voice configs inline in Step6 should use exported constants

## Problem Statement

Step6GenerateContent defines voice configs inline (`{ type: 'design', dashscopeVoiceId: 'a47_ali' }`) rather than importing the identical `HARDCODED_HOST_VOICE` / `HARDCODED_GUEST_VOICE` constants from `synthesize-audio.ts`. Also creates new object references every render.

## Findings

- **Location**: `src/components/wizard/Step6GenerateContent.tsx:91-92`
- `HARDCODED_HOST_VOICE` and `HARDCODED_GUEST_VOICE` already exported from `synthesize-audio.ts`
- Inline objects cause unnecessary re-renders if passed as props

## Proposed Solutions

### Option A: Import and use the exported constants
- **Effort**: Small (2 line change)
- **Risk**: None

## Acceptance Criteria

- [ ] Step6 uses imported voice constants, not inline objects
