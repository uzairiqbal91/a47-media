---
status: pending
priority: p2
issue_id: "051"
tags: [code-review, wizard-overhaul, audio, ux]
dependencies: []
---

# Audio TTS Two-Step Not Covered by Background Gen Toast

## Problem Statement

Audio generation is a two-step process: (1) generate script via AI, (2) synthesize audio via DashScope TTS. The plan's background generation toast says "Your [format] is ready!" but doesn't account for the two-step nature. After script generation, the user might think it's "ready" but TTS hasn't started yet. The toast notification and status tracking need to cover both steps.

## Findings

- **Source**: SpecFlow Analyzer, Architecture Strategist
- Script generation: 30-60s (OpenRouter)
- TTS synthesis: 30-60s (DashScope Qwen3-TTS)
- Total: 60-120s — longer than text generation
- Zustand job status should track: `generating_script` → `synthesizing_audio` → `complete`
- Toast should only fire after BOTH steps complete
- Progress indicator should show which step is happening

## Proposed Solutions

1. **Add sub-status to GenerationJob type.** Extend the `status` field or add a `stage` field: `'script' | 'tts' | 'complete'`.
2. **Toast fires only on final completion.** The progress indicator shows "Generating script..." → "Synthesizing audio..." → toast.
3. **Single API call handles both steps** server-side, updating status in DB as it progresses. Poller reads the latest status.
- **Effort**: Small-Medium (status field extension + progress display)

## Acceptance Criteria

- [ ] Audio background job tracks both script and TTS stages
- [ ] Toast only fires after both steps complete
- [ ] Progress indicator shows current stage
- [ ] User sees meaningful status, not just "generating..."

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Multi-step generation pipelines need stage-aware status tracking |
