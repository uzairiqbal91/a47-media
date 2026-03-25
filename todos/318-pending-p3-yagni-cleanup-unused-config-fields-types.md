---
status: pending
priority: p3
issue_id: "318"
tags: [code-review, simplicity, mission-control]
dependencies: []
---

# YAGNI Cleanup: Unused Config Fields, FeedItem Fields, Duplicated Constants

## Problem Statement

Several speculative features built for hypothetical future needs:
1. `agentConfigSchema` has 4 unused fields (reviewThreshold, preferredFormats, maxDailyTokenBudget, enabledTools)
2. `FeedItem` interface has 6 unused fields (hasCarousel, hasAudio, hasVideo, hasImages, heroImage, versionNumber)
3. GRADIENTS array duplicated across 3 files
4. `formatDuration` function duplicated in 2 files

## Findings

- **Source**: Code Simplicity Reviewer (#1,3,4,12)
- `src/lib/workspace/workspace-types.ts:8-13` — unused schema fields
- `src/components/workspace/ContentFeedItem.tsx:20-26` — unused FeedItem fields
- Gradient arrays in MissionControlDashboard, ContentFeedItem, SceneCard
- formatDuration in SmartAssembly and SceneCard

## Proposed Solutions

- Remove unused agentConfigSchema fields (add back when needed)
- Remove unused FeedItem fields from interface and API query
- Extract GRADIENTS to shared constant
- Extract formatDuration to shared util

- **Effort**: Small (30 min)
