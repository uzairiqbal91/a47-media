---
title: "Paper-Explainer VO Timing Drift — Word-Count Estimate Replaced by eleven_v3 Per-Character Timestamps"
date: 2026-07-07
category: docs/solutions/logic-errors/
module: UGC Reel Generator — paper_explainer format
problem_type: logic_error
component: service_object
symptoms:
  - "Paper-explainer voiceover drifted out of sync — visuals did not land on the narrated words"
  - "Standalone text card (\"NEVER.\") shown for 0.39s, an unreadable flash"
  - "EDL interior cut boundaries were word-count fractions (e.g. endS=6.594827586) not measured times"
  - "VO total stretched to a whole number (90.0s) by Math.ceil rounding, shifting the whole timeline"
root_cause: logic_error
resolution_type: code_fix
severity: medium
related_components: [background_job, tooling]
tags:
  - paper-explainer
  - voiceover-timing
  - elevenlabs-timestamps
  - forced-alignment
  - edl-cut-boundaries
  - reel-generator
  - eleven-v3
  - timeline-drift
---

# Paper-Explainer VO Timing Drift — Word-Count Estimate Replaced by eleven_v3 Per-Character Timestamps

## Problem

The paper-explainer reel pipeline (`/dashboard/reels`, `reel_format: 'paper_explainer'`) timed its visuals against a *guess* at the voiceover's shape — it sliced the VO into beats by word-count proportion and rounded the total duration up to a whole second — so the on-screen cuts and text cards drifted off the narration and short beats collapsed into unreadable flashes. The fix swaps in ElevenLabs `eleven_v3` with-timestamps synthesis and derives all media timing from the model's own per-character alignment.

## Symptoms

- **Visuals drift off the narration.** Cut boundaries were computed from how many *words* each beat contained, on the assumption every word takes equal time. They don't — a beat with three short words and a beat with three long words got the same slice, so the image on screen steadily lagged (or ran ahead of) the voice as the reel played. The drift compounded across the ~90s runtime.
- **A "NEVER." text card flashed for 0.39s.** A one-word emphasis beat got a word-count-proportional slice so small it rendered as a sub-half-second flash — physically unreadable. The card was on and off the screen before a viewer could register it.
- **Word-count-fraction boundaries stored to the DB.** Repro run `eef11925` persisted cut boundaries like `endS = 6.594827586…` — the tell-tale signature of `(wordIndex / totalWords) * totalDuration` arithmetic, not a real spoken timestamp. The same run stored a `Math.ceil`-rounded `90.0` total, i.e. the true fractional VO length had already been thrown away before the EDL was built.

## What Didn't Work

**The original `estimateBeats` word-count-proportion approach.** Its own file comment admitted the drift. `beats-from-timestamps.ts` now records the epitaph:

> `estimate-beats.ts` sliced the VO by word-count proportion — it assumed every word takes equal time, so cut boundaries drifted off the narration (see run eef11925).

Proportional slicing can never be right: it has no access to the actual speech, only a text heuristic, so any beat whose words are spoken faster or slower than the average is mis-timed by construction. It also has no floor, which is what produced the 0.39s flash.

**The `Math.ceil` round-up in `wavDurationSeconds`.** That helper exists for a legitimate reason — it's the *billing* unit for avatar renders (whole seconds, minimum 1):

```ts
export function wavDurationSeconds(wav: ArrayBuffer): number {
  const bytesPerSecond = SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8)
  return Math.max(1, Math.ceil((wav.byteLength - WAV_HEADER_BYTES) / bytesPerSecond))
}
```

The bug was *reusing a billing rounding as a timeline total*. Feeding a ceil'd `90.0` into an EDL that then subdivides it means every interior boundary inherits up to a full second of slop, and the final held frame is stretched or clipped against a duration the audio never actually had.

**The tempting-but-wrong Whisper route.** The obvious "make timing accurate" instinct is to transcribe the rendered WAV with Whisper and align words to timestamps. It's the wrong tool *here*: we already own the exact transcript (we wrote the script) and we synthesize the audio ourselves, so a re-transcription throws away ground truth and then has to fuzzy-match its guessed words back onto the script. That re-matching mis-segments exactly the tokens a news explainer leans on — numbers and proper nouns like a scoreline "2-0" or a stadium name "Azteca" — because Whisper hears them as different token sequences than the script spells. It's also slower and costs money, to reconstruct timing the synthesis provider already knows precisely.

## Solution

Synthesize with `eleven_v3` via the `/with-timestamps` endpoint so a single call returns the audio *and* the exact spoken time of every character; then derive beats, the EDL, and text-card durations from that alignment.

**1. `synthesizeWithTimestamps` (`src/lib/ai/elevenlabs-tts.ts`).** The request shape — `output_format` as a query param (the body value is ignored and silently falls back to MP3), `model_id: eleven_v3`, and voice settings tuned so v3 audio tags actually fire:

```ts
const voice_settings = {
  speed: settings?.speed ?? 1.08, // v2 default read too slow; ~1.08 lifts pace without clipping
  style: settings?.style ?? 0.4,
  stability: settings?.stability ?? 0.4,
  similarity_boost: settings?.similarityBoost ?? 0.8,
}

const response = await fetch(
  `${API_BASE}/text-to-speech/${voiceId}/with-timestamps?output_format=${OUTPUT_FORMAT}`,
  { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'xi-api-key': apiKey, 'Accept': 'application/json' },
    body: JSON.stringify({ text, model_id: ELEVEN_V3_MODEL, output_format: OUTPUT_FORMAT, voice_settings }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
```

The return mapping takes the *last character's end time* as the true duration — not the byte-length round-up:

```ts
const endTimesS = al.character_end_times_seconds
const durationS = endTimesS.length > 0 ? endTimesS[endTimesS.length - 1] : wavDurationSeconds(wav)
return {
  wav,
  alignment: {
    characters: al.characters,
    startTimesS: al.character_start_times_seconds ?? [],
    endTimesS,
  },
  durationS,
}
```

New exported types `V3VoiceSettings`, `CharAlignment`, and `TimestampedSpeech` carry the alignment through the pipeline. `prepareElevenLabsText` was corrected — it *preserves* the delivery punctuation v3 acts on (single ellipses for pauses, CAPS for emphasis, `[audio tags]`) and only strips parenthetical stage cues and runs of ellipses.

**2. `beatsFromTimestamps` (`src/lib/ai/reel/beats-from-timestamps.ts`).** Maps each sentence of the *exact sent string* to its real spoken window via character offsets, which are 1:1 with the alignment array. First beat is clamped open to 0 (leading silence), last is closed on the true `totalDurationS`, and `[tags]` are stripped from the visible `voText`:

```ts
const raw = spans.map(({ piece, start, end }) => {
  const s = Math.min(start, lastIdx)
  const e = Math.min(end - 1, lastIdx)
  return {
    startS: startTimesS[s] ?? 0,
    endS: endTimesS[e] ?? totalDurationS,
    voText: stripAudioTags(piece),
  }
})
// …fold tag-only/empty beats into a neighbour…
merged[0].startS = 0
merged[merged.length - 1].endS = totalDurationS
```

`stripAudioTags` removes `[tags]` from spoken/display text while the tags stay in the alignment offsets. `estimateBeats` remains as a fallback only, used when no timestamps are available (empty result).

**3. Measured-beatRef EDL (`src/lib/ai/reel/derive-paper-cutsheet.ts`).** `buildEdl` derives interior cut boundaries from the measured beat times (via each cut's `beatRefs`), sanity-guarded so it can never throw on ordinary output:

```ts
const fromBeats = cutEndFromBeats(cut, beatEndByN)
const sane = (v: number | null): v is number =>
  v !== null && v > startS + EPSILON && v <= totalDurationS + EPSILON
endS = sane(fromBeats) ? fromBeats : sane(cut.endS) ? cut.endS
  : Math.min(totalDurationS, startS + (totalDurationS - startS) / (cuts.length - i))
```

The measured boundary wins; the LLM's own `endS` is only used if the measured one is missing or out of range; even-distribution is the last resort. `synthPaperVoiceover` now returns `{ voiceAudioPath, durationS, alignment, preparedText }`, and `runPaperExplainerStills` computes `beats = beatsFromTimestamps(preparedText, alignment, durationS)` (falling back to `estimateBeats` only if empty) and passes the tag-stripped script to `derivePaperCutSheet`.

**4. Text-card floor.** `absorbTinyTextCards` folds any standalone text cut shorter than `MIN_TEXT_CARD_S = 1.4` into the previous cut, carrying its punch word onto that cut as an overlay instead of rendering a flash:

```ts
const isTinyText = cut.tier === 'text' && cut.endS - cut.startS < MIN_TEXT_CARD_S
if (isTinyText && out.length > 0) {
  const prev = out[out.length - 1]
  prev.endS = cut.endS
  if (!prev.onScreenText && cut.onScreenText) prev.onScreenText = cut.onScreenText
  continue
}
```

**5. Pacing tags (`src/lib/ai/reel/explainer-prompts.ts`).** The script writer now emits sparse `eleven_v3` emotion tags (`[curious]`/`[tense]`/`[somber]`) plus v3 pacing guidance — ellipses `…` for pauses, one CAPS word per beat for emphasis — so the synthesis carries the intended delivery, which in turn produces cleaner sentence boundaries in the alignment.

## Why This Works

- **The alignment is the model's own synthesis timing — exact by construction.** These aren't estimates or a post-hoc alignment of separate transcript and audio; they are the timestamps `eleven_v3` emits *as it generates the very PCM we play*. There is no gap between "what we timed against" and "what the viewer hears."
- **It is 1:1 with the exact string we sent, audio tags included.** Because the alignment array indexes the literal input characters — tags and all — a sentence's character range maps directly to its start/end times. A probe confirmed `nChars == sentLen` including a `[sad]` tag: the tag occupies positions in the alignment (so offsets stay accurate) but is stripped from the visible `voText`. This is exactly why the invariant "pass the SAME string you sent to any beat mapper" is load-bearing.
- **The last character's end time equals the real PCM duration, so the round-up dies.** A probe measured `5.28 ≈ 5.283` — the alignment's final `end` time matches the actual audio length to the millisecond, versus the `Math.ceil` whole-second value used before. Feeding the true fractional total into the EDL removes the up-to-one-second slop from every interior boundary and the held-frame tail.
- **Measured beatRefs make cuts track speech.** Interior boundaries now land where the narrator actually finishes each beat, not where a word-count fraction guessed. Visual and voice stay locked for the full runtime.
- **The 1.4s floor kills the flash.** A punch word can no longer own a sub-readable slice of its own — it's absorbed onto the neighbouring cut as an overlay, so it's on screen long enough to read.

## Prevention

Durable rules this fix establishes:

1. **When you own BOTH the transcript AND synthesize the audio, use the TTS provider's own timestamps / forced alignment — never Whisper.** You already have ground-truth text; the provider already knows exactly when it spoke each character. Re-transcribing is slower, costs money, and *loses* accuracy by fuzzy-matching guessed tokens back onto your script (it mis-segments numbers and proper nouns like "2-0" / "Azteca"). Whisper is only the right tool when you *don't* own the transcript.
2. **Never derive media timing from word-count proportion.** Equal-time-per-word is false for real speech; any such slice drifts and can starve short beats below readability.
3. **Never `Math.ceil` a duration you then subdivide.** A rounding meant for billing (whole-second, minimum 1) is not a timeline total — the slop propagates into every child boundary. Keep the true fractional length for anything that syncs visuals to audio.
4. **Give text cards a readable minimum duration.** Enforce a floor (here 1.4s) and absorb anything shorter into a neighbour rather than rendering an unreadable flash.
5. **For `eleven_v3` audio tags to fire, stability must be Natural/Creative (~0.4–0.5), not Robust.** A high-stability (Robust ≈ v2) setting makes the model ignore inline `[tags]`; ellipses and CAPS are what actually drive v3 delivery, so preserve them through text preparation.

**Regression tests added:** `src/lib/ai/reel/beats-from-timestamps.test.ts` (sentence→time mapping, 0/total clamping, tag stripping, tag-only beat folding); and the `absorbTinyTextCards` test in `src/lib/ai/reel/derive-paper-cutsheet.test.ts` (a sub-1.4s standalone text card is folded into the previous cut and its `onScreenText` carried as an overlay).

## Verification

Validated live on reel `24f0f52f`: a fractional `90.72s` total (not a ceil'd whole second), real cut boundaries at `20.480` / `43.760` / `58.320` sourced from measured beat times, readable text cards (`WHY?` = 1.56s, `THE SHIFT` = 4.64s — both above the 1.4s floor), and 6 Seedance hero cuts. `tsc` is clean. The reel suite runs 106 tests (8 new); the only failures are 2 pre-existing mission-control tests unrelated to this change.

## Related Issues

- [`av-sync-drift-ffmpeg-whisper-timing`](../integration-issues/av-sync-drift-ffmpeg-whisper-timing.md) — the video-worker counterpart of the same class of problem: derive timing from *measured* alignment, not even-spacing. That fix uses **Whisper** for word timing; this one deliberately chose ElevenLabs forced-alignment **over** Whisper. Read both together to see when each tool is right (own the transcript + synthesize the audio → provider timestamps; otherwise → Whisper).
- [`reel-empty-array-default-defeats-ready-guard`](reel-empty-array-default-defeats-ready-guard.md) — same module (UGC Reel Generator / paper_explainer), a distinct bug: status-resolution flicker from a Postgres empty-array default defeating a null-check guard.
