---
status: pending
priority: p1
issue_id: "039"
tags: [code-review, wizard-overhaul, audio, bug]
dependencies: []
---

# Audio Missing from Server-Side Storyboard Exemption

## Problem Statement

The content API route at `/src/app/api/runs/[id]/content/route.ts` (line 88) blocks non-text formats that lack a storyboard. The plan adds skip logic for audio in the frontend (`shouldSkipStoryboard()`), but the server-side storyboard requirement check was NOT updated. Audio generation will fail with "storyboard required" because the API still demands it.

Additionally, line 104 checks storyboard `is_approved` — this also blocks audio, Quote Card, and Single-page formats that skip storyboard entirely.

## Findings

- **Source**: SpecFlow Analyzer, Architecture Strategist
- `shouldSkipStoryboard()` in `ContentWizard.tsx` currently only checks text/graphics, NOT audio — confirmed bug
- Server-side route has TWO separate checks: storyboard existence (line 88) AND storyboard approval (line 104)
- Both checks must be updated to exempt: all audio formats, Quote Card, Single-page
- Without this fix, the entire audio pipeline and simplified graphics pipeline will be broken

## Proposed Solutions

1. **Add format exemption list to content API route.** Create a `STORYBOARD_EXEMPT_FORMATS` constant listing all formats that skip storyboard. Check against this list before requiring storyboard existence/approval.
2. **Also update `shouldSkipStoryboard()` in ContentWizard.tsx** to include audio formats.
- **Effort**: Small (2 files, ~10 lines each)

## Acceptance Criteria

- [ ] Audio formats (Audio Short, Audio Essay, Podcast) can generate content without a storyboard
- [ ] Quote Card and Single-page can generate content without storyboard
- [ ] Server-side route exempts both storyboard existence AND approval checks
- [ ] Frontend `shouldSkipStoryboard()` includes audio formats
- [ ] Existing video/text storyboard requirements unchanged

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Server-side and client-side skip logic must stay in sync |
