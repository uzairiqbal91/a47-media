---
status: complete
priority: p1
issue_id: "063"
tags: [code-review, typescript, type-safety]
dependencies: []
---

# `content` and `allVersions` State Typed as `any`

## Problem Statement
In `Step6GenerateContent.tsx`, the central `content` state is typed as `any | null` (which is just `any`), and `allVersions` is typed as `any[]`. This defeats TypeScript's purpose for the most important data flowing through the component.

## Findings
- **Source**: TypeScript Reviewer (kieran-typescript-reviewer)
- **File**: `src/components/wizard/Step6GenerateContent.tsx`, lines 41, 48
- `content` gets passed to `ContentOutputView`, checked with type guards, accessed for download
- `allVersions` holds content_outputs rows from the database
- `useAudioGeneration` hook also takes `content: any | null` (line 11 of `useAudioGeneration.ts`)

## Proposed Solutions

### Option A: Type as WizardContent | null (Recommended)
```typescript
const [content, setContent] = useState<WizardContent | null>(wizardData.content)
const [allVersions, setAllVersions] = useState<ContentOutput[]>([])
```
Where `WizardContent` already exists in `types/wizard.ts` and `ContentOutput` is the DB row type.
- **Pros**: Full type safety, catches errors at compile time
- **Cons**: May need to update some downstream code
- **Effort**: Small-Medium
- **Risk**: Low

## Acceptance Criteria
- [ ] `content` state typed as proper union type, not `any`
- [ ] `allVersions` typed with DB row type
- [ ] `useAudioGeneration` content param typed properly
- [ ] Build passes with no type errors

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
