---
status: complete
priority: p3
issue_id: "101"
tags: [ffmpeg, known-issue, video-worker]
dependencies: []
---

# Fix replaceAudio() -shortest + -c:v copy Contradiction

## Problem Statement
`video.replaceAudio()` in `video.ts:140-146` uses `-shortest` with `-c:v copy`:

```typescript
.outputOptions([
  '-c:v', 'copy',
  '-c:a', 'aac',
  '-b:a', '192k',
  '-map', '0:v:0',
  '-map', '1:a:0',
  '-shortest',
])
```

The project's own documented constraint (CLAUDE.md, docs/solutions/runtime-errors/) warns: "FFmpeg `-shortest` is unreliable: Never use `-shortest` with `-c:v copy` for duration control." The `trimToExactDuration()` fix was applied elsewhere but this callsite still uses the problematic combination.

## Findings
- **Sources**: Architecture Strategist (known issue #4d), Performance Oracle (mentioned)
- Used in presenter mode (scene-processor.ts line 338) and voiceover mode (line 469)
- Downstream `trimToExactDuration()` may mask the issue in some cases
- Non-deterministic: sometimes works, sometimes produces wrong duration

## Proposed Solution

Replace `-shortest` with explicit `-t` duration based on the shorter of video/audio:

```typescript
export async function replaceAudio(
  videoPath: string,
  audioPath: string,
  outputPath: string,
  maxDurationSec?: number, // caller provides from TTS audio duration
): Promise<string> {
  // ...
  const opts = ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-map', '0:v:0', '-map', '1:a:0'];
  if (maxDurationSec) opts.push('-t', String(maxDurationSec));
  // ...
}
```

## Acceptance Criteria
- [ ] `-shortest` removed from `replaceAudio()`
- [ ] Duration is controlled via explicit `-t` flag
- [ ] Both presenter and voiceover modes produce correct-length output
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From architecture review — known documented contradiction |
