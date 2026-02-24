---
status: complete
priority: p2
issue_id: "065"
tags: [code-review, dry, format-config]
dependencies: []
---

# Centralize RATIO_DIMENSIONS in format-config.ts

## Problem Statement
`RATIO_DIMENSIONS` is defined inside the POST handler of the content route (reconstructed every request) and the same ratio options are hardcoded inline in Step6's JSX. These should be centralized.

## Findings
- **Source**: TypeScript Reviewer, Architecture Strategist
- Step6 has an inline array of 5 ratio options (lines 883-889)
- Content route has `RATIO_DIMENSIONS` map (lines 172-178)
- Refine route also needs the same mapping
- Adding a new ratio requires changes in 3 places

## Proposed Solutions
Export from `format-config.ts`:
```typescript
export const ASPECT_RATIOS = [
  { label: '9:16', description: 'Story', width: 2160, height: 3840 },
  { label: '1:1', description: 'Square', width: 2160, height: 2160 },
  { label: '3:4', description: 'Portrait', width: 2160, height: 2880 },
  { label: '4:3', description: 'Landscape', width: 2880, height: 2160 },
  { label: '16:9', description: 'Wide', width: 3840, height: 2160 },
] as const
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Aspect ratios defined once in `format-config.ts`
- [ ] Step6, content route, and refine route all import from shared definition
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
