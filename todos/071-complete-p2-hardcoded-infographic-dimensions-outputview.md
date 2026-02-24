---
status: complete
priority: p2
issue_id: "071"
tags: [code-review, ui, infographic]
dependencies: ["065"]
---

# Hardcoded Infographic Dimensions in ContentOutputView

## Problem Statement
`ContentOutputView.tsx` hardcodes `1080 x 1920` badge and `aspectRatio: '9/16'` CSS regardless of the actual aspect ratio selected. After adding the 5-option aspect ratio selector, this is now incorrect for non-9:16 outputs.

## Findings
- **Source**: Agent-Native Reviewer
- **File**: `src/components/wizard/right-panels/ContentOutputView.tsx`, lines 69, 83
- Should read actual dimensions from `content.infographic_image` metadata

## Proposed Solutions
1. Store `aspect_ratio` in infographic metadata alongside `prompt_used` and `model`
2. Read back and display actual dimensions
3. Use `style={{ aspectRatio: ratio.replace(':', '/') }}` dynamically
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Dimension badge shows actual selected dimensions
- [ ] CSS aspect ratio matches actual output
- [ ] Works for all 5 ratio options

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
