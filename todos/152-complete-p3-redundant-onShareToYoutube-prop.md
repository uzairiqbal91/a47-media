---
status: complete
priority: p3
issue_id: "152"
tags: [code-review, simplification, pr-98]
dependencies: []
---

# Redundant onShareToYoutube Prop (Dual Dispatch Path)

## Problem Statement

`VideoLibraryGrid` receives both `onShareToYoutube` and `onShareToPlatform` props. YouTube is special-cased in `handlePlatformClick` to use `onShareToYoutube`, but back in `VideoStudio.tsx` the `onShareToPlatform` handler already routes YouTube to the same `handleShareToYoutube`. Both paths end at the same function.

## Findings

**Source**: Code simplicity reviewer (PR #98 review)

- `VideoLibraryGrid.tsx` lines 153-157: Special-case branch for YouTube
- `VideoStudio.tsx` lines 366-369: `onShareToPlatform` already handles YouTube
- Comment says "backward compat" but `VideoLibraryGrid` only has one consumer

## Proposed Solutions

### Option A: Remove onShareToYoutube prop, let YouTube flow through onShareToPlatform
- **Effort**: Small (10 min)
- **Risk**: None

## Acceptance Criteria

- [ ] `onShareToYoutube` prop removed from `VideoLibraryGrid` interface
- [ ] YouTube sharing still works through `onShareToPlatform` path

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created during PR #98 review | |
