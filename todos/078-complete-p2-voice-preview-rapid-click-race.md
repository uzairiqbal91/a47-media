---
status: complete
priority: p2
issue_id: "078"
tags: [code-review, race-condition, audio, ui-desync]
dependencies: []
---

# Voice Preview Rapid-Click Race Condition

## Problem Statement
When the user clicks voice preview buttons rapidly, the rejected `play()` promise from audio A's pause overwrites the state set by audio B's setup. The UI shows "stopped" while audio B continues playing.

## Findings
- **Source**: Frontend Races Reviewer
- **File**: `src/components/wizard/hooks/useAudioGeneration.ts`, lines 44-73
- Click voice A: play starts, ref set to Audio A
- Click voice B: Audio A paused (play() rejects), Audio B created, state set to B
- Audio A's play().catch() fires: sets `previewingVoice = null`, overwrites B's state
- UI desyncs from playback

## Proposed Solutions
Tag each audio instance so cleanup handlers only act on their own instance:
```typescript
const instanceId = Symbol()
const audio = new Audio(previewUrl)
audio.__instanceId = instanceId
// In onended and catch handlers:
if (previewAudioRef.current?.__instanceId === instanceId) {
  setPreviewingVoice(null)
  previewAudioRef.current = null
}
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Rapid voice preview clicks don't desync UI from audio state
- [ ] Old audio's cleanup doesn't overwrite new audio's state

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From frontend races review |
