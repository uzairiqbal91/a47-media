---
status: complete
priority: p2
issue_id: "031"
tags: [code-review, performance, wizard-overhaul]
dependencies: []
---

# Right-Panel Key Includes Polling State — Causes Unnecessary Remounts

## Problem Statement

Step 7's right-panel key is `step7-v${currentVersion}-${imagePollingState}`. When `imagePollingState` changes (e.g., `'idle'` → `'polling'`), AnimatePresence destroys and recreates the entire `ContentOutputView` — 700ms of animation (350ms exit + 350ms enter), scroll position lost, audio playback reset.

## Findings

- **Source**: Performance Oracle (P0)
- Current key in `Step7GenerateContent.tsx` line 131: `step7-v${currentVersion}-${imagePollingState}`
- Key changes on polling state transition, triggering AnimatePresence exit+enter
- Within same polling state (e.g., `polling` → `polling` with new URLs), key stays same — React reconciles normally (correct)
- The plan identifies this (line 814-816) and prescribes: use `step7-v${version}` only

## Proposed Solutions

Change right-panel key to `step7-v${currentVersion}` — remove `imagePollingState` from key. Polling state changes handled by React reconciliation, not AnimatePresence remount.
- **Effort**: Small (1 line change)

## Acceptance Criteria

- [ ] Right-panel key does not include polling state
- [ ] No AnimatePresence exit/enter during image polling
- [ ] Scroll position and playback state preserved during polling

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Can be fixed immediately — not dependent on wizard overhaul |
