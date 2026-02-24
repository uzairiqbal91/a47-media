---
status: pending
priority: p3
issue_id: "013"
tags: [code-review, architecture]
dependencies: []
---

# Duplicated Wizard Shell, Navigation, and Lens Persistence Logic

## Problem Statement

Three wizard consumers (ContentWizard, LensQAWizard, LensSamplesWizard) duplicate identical code for:
- Two-panel layout shell with sub-header (~30 lines each)
- Step navigation logic (nextStep, prevStep, goToStepIndex, maxStepReached)
- Lens save/mark-definitive DB operations (QA and Samples share identical Supabase insert sequences)

## Findings

- **Source**: Architecture Strategist (A, B, C), TypeScript Reviewer (HIGH-5)
- **Estimated duplication**: ~200 lines across 3 files

## Proposed Solutions

- Extract `WizardLayout` shell component
- Extract `useWizardNavigation(steps)` custom hook
- Extract `useLensPersistence(lensName, lensData, extractionMethod)` hook
- **Effort**: Medium (2-3 hrs)

## Acceptance Criteria

- [ ] Shared `WizardLayout` component for all wizard consumers
- [ ] Shared `useWizardNavigation` hook
- [ ] Shared lens persistence logic

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | Bug fix in handleSave would need 2 updates today |
