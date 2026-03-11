---
status: complete
priority: p3
issue_id: "134"
tags: [code-review, quality, simplification, pr-96]
dependencies: ["126", "127", "129", "130"]
---

# Social Extractor Code Simplification

## Problem Statement

Several simplification opportunities identified across the social media extraction code:
1. Duplicate image download logic in IG and FB extractors (~15 LOC each)
2. Process route if/else chain for synthesis model routing could be a lookup table
3. Cheerio dynamically imported 5+ times per request (now a direct dependency)
4. Sequential fallback chains could be parallelized (imginn + IG direct)
5. Barrel export not updated for new prompts and `GEMINI_FLASH_MODEL`

## Findings

- **Source**: Simplicity Reviewer, Performance Oracle
- **Estimated LOC reduction**: ~90 lines total across all simplifications

## Proposed Solutions

### Option A: Incremental cleanup (Recommended)
1. Extract `downloadImageAsBase64()` shared helper (combines with #126/#127)
2. Replace if/else with `SYNTHESIS_CONFIG` lookup table
3. Static import for cheerio (it's now a direct dependency)
4. Update barrel export in `src/lib/ai/index.ts`
- **Effort**: Medium
- **Risk**: Low

## Acceptance Criteria

- [ ] Shared image download helper exists
- [ ] Synthesis routing uses lookup table, not if/else chain
- [ ] Cheerio imported once, not 5+ times
- [ ] Barrel export updated with new prompts

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
