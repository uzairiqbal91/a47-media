---
title: "fix: Dynamic On-Cam / B-Roll Duration Split"
type: fix
status: active
date: 2026-03-02
priority: high
---

# Fix: Dynamic On-Cam / B-Roll Duration Split

## Problem

The presenter video pipeline hardcodes `onCamDurationSec: 5` for every scene regardless of dialogue length. This creates three user-visible problems:

### 1. B-Roll Too Short to Register

When TTS audio is short (6-7s), the b-roll segment gets only 1-1.3s — a visual blip that cuts away before the viewer can process what they're seeing.

**Example from run `2d993419` (Sonal Chauhan / UAE missile strikes):**

| Scene | TTS Duration | On-Cam | B-Roll | Problem |
|-------|-------------|--------|--------|---------|
| s1-hook | 6.32s | 5s | **1.32s** | Missile strike footage flashes for 1s — no impact |
| s2-context | 10.08s | 5s | 5.08s | Works well — good balance |
| s3-close | 6.0s | 5s | **1.0s** | Hotel footage appears for 1s then video ends |

### 2. Audio-Visual Mismatch at Transitions

The 5s hard cut means the presenter disappears mid-sentence and b-roll appears while dialogue continues. With only 1s of b-roll, the transition feels jarring — the viewer hears words but the visual doesn't match the timing of what's being said.

### 3. Abrupt Ending

When the final scene (close) has a short TTS, the video ends with a ~1s flash of b-roll after the presenter. The closing statement plays over footage that vanishes before it registers, making the video feel cut off rather than intentionally concluded.

## Root Cause

In `worker/script-expander.ts`, the expander system prompt instructs the AI to set `onCamDurationSec` but in practice it always outputs `5` for every scene. The audio split in `worker/pipeline/tts.ts` then mechanically splits at exactly that boundary:

```
TTS full audio (e.g., 6.32s)
├── on-cam portion: first 5s → plays over I2V talking head
└── b-roll portion: remaining 1.32s → plays over b-roll clip
```

The b-roll clip itself is acquired at 5s duration, but gets trimmed to match the tiny remaining audio — wasting most of the footage.

## Proposed Fix

### Approach: Proportional Split with Minimum B-Roll Duration

Instead of a fixed 5s on-cam, the expander should set `onCamDurationSec` dynamically based on estimated dialogue length, ensuring b-roll always gets a minimum viable duration.

**Rules:**
- **Minimum b-roll duration**: 3s (anything shorter is a visual blip)
- **Target split**: ~60% on-cam / ~40% b-roll for standard scenes
- **Hook scenes**: Can go up to 70% on-cam (presenter establishes presence)
- **Close scenes**: Should have at least 40% b-roll (visual payoff before end)
- **If TTS < 8s**: Cap on-cam at `TTS - 3s` to guarantee minimum b-roll
- **If TTS >= 8s**: Use 60/40 proportional split

**Example with proposed rules:**

| Scene | TTS Duration | Current On-Cam | Current B-Roll | Proposed On-Cam | Proposed B-Roll |
|-------|-------------|---------------|---------------|----------------|----------------|
| s1-hook (6.32s) | 6.32s | 5s | 1.32s | 3.3s | **3.0s** |
| s2-context (10.08s) | 10.08s | 5s | 5.08s | 6.0s | **4.08s** |
| s3-close (6.0s) | 6.0s | 5s | 1.0s | 3.0s | **3.0s** |

### Implementation Options

**Option A: Expander prompt change (simplest)**

Update the expander system prompt rules to instruct the AI to calculate `onCamDurationSec` based on dialogue word count. The AI estimates TTS duration (~2.5 words/sec) and applies the proportional split.

- Pros: No code changes, just prompt engineering
- Cons: AI might not consistently calculate correctly, hard to enforce minimum b-roll

**Option B: Post-expander adjustment in server.ts (recommended)**

After the expander returns scenes, apply the split rules in code before passing to scene-processor:

```typescript
// After expandStoryboard() returns scenes
for (const scene of scenes) {
  const ttsDuration = scene.estimatedTtsDurationSec; // or compute from word count
  const minBroll = 3;
  if (ttsDuration - scene.onCamDurationSec < minBroll) {
    scene.onCamDurationSec = Math.max(2, ttsDuration - minBroll);
  }
}
```

- Pros: Deterministic, guaranteed minimum b-roll, no AI variability
- Cons: Needs TTS duration estimate before actual TTS runs (can estimate from word count)

**Option C: Post-TTS adjustment in scene-processor.ts (most accurate)**

After TTS generates the actual audio and we know the real duration, adjust the split point before the audio split step:

```typescript
// After TTS, before splitAudio()
const actualTtsDuration = getAudioDuration(ttsFullPath);
const minBroll = 3;
const onCamSec = Math.min(scene.onCamDurationSec, actualTtsDuration - minBroll);
```

- Pros: Uses real TTS duration (most accurate), simple change
- Cons: Slightly later in pipeline, but before any dependent steps

### Recommended: Option C

Option C is the most reliable because it uses the actual TTS duration rather than estimates. The change is small and localized to the audio split logic.

## Files to Change

- `worker/pipeline/tts.ts` or `worker/scene-processor.ts` — adjust `onCamDurationSec` after TTS based on actual audio duration
- `worker/script-expander.ts` — (optional) update prompt to suggest better splits, but don't rely on it

## Testing

- [ ] Generate video with short dialogue (~6s TTS per scene) — verify b-roll is at least 3s
- [ ] Generate video with long dialogue (~12s TTS per scene) — verify proportional split works
- [ ] Generate video with mixed lengths — verify per-scene adjustment
- [ ] Verify close scene specifically doesn't end abruptly
- [ ] Compare before/after for the same article to confirm improvement

## References

- Run log with the issue: `runs/2d993419-4c0a-47d0-8cd7-672816457556/run-log.json`
- Video with the issue: `runs/2d993419-4c0a-47d0-8cd7-672816457556/final.mp4`
- Audio split logic: `worker/pipeline/tts.ts` (splitAudio function)
- Scene processor: `worker/scene-processor.ts`
- Expander on-cam duration: `worker/script-expander.ts` (onCamDurationSec in system prompt)
