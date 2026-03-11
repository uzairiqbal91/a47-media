---
status: pending
priority: p1
issue_id: "171"
tags: [code-review, architecture, agent-native, podcast-merge]
---

# Automation pipeline cannot run News Roundup Podcasts

## Problem Statement

The automation pipeline (`src/lib/automation/pipeline.ts`) has no multi-article discovery or content generation for News Roundup. If an automation is configured with this format:
1. No article discovery happens (zero additional articles)
2. `generateContentForRun()` uses single-article prompt (ignores `run_articles`)
3. The output is a "roundup" of just one article

## Findings

- **Location**: `src/lib/automation/pipeline.ts` — `generateContentForRun()` lines 609-641
- The content API route (`/api/runs/[id]/content/route.ts:821-873`) has the correct `isNewsRoundup` branching, but this logic was not mirrored
- No `discoverArticles` equivalent exists in the pipeline
- Identified by both architecture-strategist and agent-native-reviewer

## Proposed Solutions

### Option A: Extract discovery into shared function + mirror content branch (Recommended)
1. Extract discovery logic from the API route into a shared function (like `synthesizeAudio` was extracted)
2. Call it from the automation pipeline between article selection and content generation
3. Add `isNewsRoundup` branch to `generateContentForRun()`

- **Effort**: Medium
- **Risk**: Low

### Option B: Block News Roundup from automations
Prevent News Roundup from being selected as an automation format. Simpler but limits functionality.

- **Effort**: Small
- **Risk**: None — but reduces feature scope

## Acceptance Criteria

- [ ] Either: automation pipeline supports full News Roundup flow (discovery + multi-article content)
- [ ] Or: News Roundup is explicitly blocked from automation format selection with clear error message
