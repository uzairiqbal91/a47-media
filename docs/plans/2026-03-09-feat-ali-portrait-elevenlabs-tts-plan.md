---
title: "feat: Ali Portrait v2 + ElevenLabs Daniel Voice for Video Worker"
type: feat
date: 2026-03-09
status: ready-for-implementation
---

# feat: Ali Portrait v2 + ElevenLabs Daniel Voice (Video Worker)

## Overview

Two independent changes to the VPS video worker:

1. **Change 1 (trivial)**: Update Ali's portrait URL from `portrait.png` to
   `portrait-gemini-v2.png` in `worker/presenters.ts`.

2. **Change 2 (non-trivial)**: Add ElevenLabs TTS support to the worker's
   `generateTTS()` function using an `elevenlabs:` prefix routing pattern, and
   update Ali's voice to `elevenlabs:onwK4e9ZLuTAKqWW03F9` (Daniel).

Both assets have been validated end-to-end through OmniHuman (283s test run, confirmed good lip sync and visual quality).

---

## Pre-Implementation Checklist

Before starting, verify on the VPS:

```bash
sshpass -p 'kenooiA47@vpshostinger' ssh -o PreferredAuthentications=password comfyui-vps

# Confirm ELEVENLABS_API_KEY is not already set
grep ELEVENLABS /opt/a47-video-worker/.env || echo "not set yet"

# Confirm ffmpeg is available
which ffmpeg
```

---

## Change 1: Ali Portrait URL

**File**: `worker/presenters.ts` — line 16 only.

Current:
```typescript
portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Ali/portrait.png`,
```

New:
```typescript
portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Ali/portrait-gemini-v2.png`,
```

**Risk**: None. New portrait has been OmniHuman-tested. No other code paths reference this string.

---

## Change 2: ElevenLabs TTS in Worker Pipeline

### Architecture Decision

**Problem**: `generateTTS(client, options)` currently calls DashScope only. ElevenLabs does not use the `DashScopeClient`. The function must:

1. Detect `elevenlabs:` prefix on `voice` field
2. Call ElevenLabs REST API directly with `ELEVENLABS_API_KEY`
3. Convert MP3 response → WAV using FFmpeg (required — downstream `probeAudio`, `splitAudio`, `replaceAudio` all expect WAV at `.wav` paths)
4. Write WAV to `workDir` (auto-cleaned up after job)
5. Return the WAV temp file path as `audioUrl` in `TTSResult`

**Problem**: `scene-processor.ts` line 204 calls `downloadFile(ttsResult.audioUrl, fullAudioPath)` which expects an HTTP URL. Local WAV paths would fail.

**Solution (Option C)**: Add a `fetchAudio()` helper in `scene-processor.ts` that detects local paths (starts with `/`) and uses `copyFileSync` instead of `downloadFile`. Two call sites to update. No modification of compiled `downloader.js` on VPS.

---

### Files Modified

#### File 1: `worker/pipeline/tts.ts`

**Step 2.1** — Add top-level imports (after existing imports):

```typescript
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';
```

**Step 2.2** — Extend `VoiceType` union (line 30):

```typescript
type VoiceType = 'instruct' | 'flash' | 'design' | 'clone' | 'elevenlabs';
```

**Step 2.3** — Update `detectVoiceType` — add as first check (line 32):

```typescript
function detectVoiceType(voiceId: string): VoiceType {
  if (voiceId.startsWith('elevenlabs:')) return 'elevenlabs';  // ADD THIS
  if (voiceId.startsWith('qwen-tts-vd-')) return 'design';
  if (voiceId.startsWith('clone:')) return 'clone';
  if (FLASH_ONLY_VOICES.has(voiceId)) return 'flash';
  return 'instruct';
}
```

**Step 2.4** — Add `'elevenlabs'` case to `getModelForVoiceType` (line 39):

```typescript
function getModelForVoiceType(type: VoiceType): string {
  switch (type) {
    case 'elevenlabs': return 'eleven_turbo_v2_5';
    case 'design': return MODEL_VOICE_DESIGN;
    case 'clone': return MODEL_CLONE;
    case 'flash': return MODEL_FLASH;
    default: return MODEL_INSTRUCT;
  }
}
```

**Step 2.5** — Extend `TTSOptions` interface (line 96) — add `workDir?`:

```typescript
export interface TTSOptions {
  text: string;
  voice: string;
  instructions?: string;
  /** Override model explicitly (e.g. from DB config) */
  model?: string;
  /**
   * Working directory for ElevenLabs temp WAV files.
   * Required when voice starts with 'elevenlabs:'.
   */
  workDir?: string;
}
```

**Step 2.6** — Add ElevenLabs constants and functions after `prepareTTSText` (after line 92):

```typescript
// ── ElevenLabs TTS ──────────────────────────────────────────────────

const ELEVENLABS_API_BASE = 'https://api.elevenlabs.io/v1';
const ELEVENLABS_MODEL = 'eleven_turbo_v2_5';
const ELEVENLABS_OUTPUT_FORMAT = 'mp3_44100_128';
const ELEVENLABS_MAX_RETRIES = 3;
const ELEVENLABS_RETRY_BASE_DELAY_MS = 1000;

const ELEVENLABS_VOICE_SETTINGS = {
  stability: 0.80,
  similarity_boost: 0.75,
  style: 0.0,
  use_speaker_boost: true,
};

function prepareElevenLabsText(text: string): string {
  return text
    .replace(/\((?:PAUSE|LONGER\s+PAUSE|BEAT)\)/gi, '...')
    .replace(/\((?:SLOWER|FASTER|SOFTER|LOUDER|EMPHASIZE(?::\s*(?:"[^"]*"|'[^']*'))?)\)/gi, '')
    .replace(/(?:\.{3}\s*){2,}/g, '... ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

const execFileAsync = promisify(execFile);

async function convertMp3ToWav(mp3Path: string, wavPath: string): Promise<void> {
  const ffmpegPath = (ffmpegStatic as unknown as string) || 'ffmpeg';
  await execFileAsync(ffmpegPath, [
    '-y', '-i', mp3Path,
    '-ar', '44100', '-ac', '1', '-c:a', 'pcm_s16le',
    wavPath,
  ]);
  logger.info({ mp3Path, wavPath }, 'ElevenLabs TTS: MP3 → WAV conversion complete');
}

async function callElevenLabsTTS(
  voiceId: string,
  text: string,
  workDir: string,
): Promise<{ wavPath: string; characters: number }> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not configured');

  const preparedText = prepareElevenLabsText(text);
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < ELEVENLABS_MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(
        `${ELEVENLABS_API_BASE}/text-to-speech/${voiceId}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': apiKey,
            'Accept': 'audio/mpeg',
          },
          body: JSON.stringify({
            text: preparedText,
            model_id: ELEVENLABS_MODEL,
            output_format: ELEVENLABS_OUTPUT_FORMAT,
            voice_settings: ELEVENLABS_VOICE_SETTINGS,
          }),
        },
      );

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new Error(`ElevenLabs API error ${response.status}: ${errorBody}`);
      }

      const mp3Buffer = Buffer.from(await response.arrayBuffer());
      const mp3Path = resolve(workDir, `elevenlabs_${Date.now()}.mp3`);
      writeFileSync(mp3Path, mp3Buffer);

      const wavPath = mp3Path.replace(/\.mp3$/, '.wav');
      await convertMp3ToWav(mp3Path, wavPath);

      return { wavPath, characters: preparedText.length };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      logger.warn(
        { attempt: attempt + 1, error: lastError.message },
        'ElevenLabs TTS: Attempt failed',
      );
      if (attempt < ELEVENLABS_MAX_RETRIES - 1) {
        await new Promise((r) => setTimeout(r, ELEVENLABS_RETRY_BASE_DELAY_MS * Math.pow(2, attempt)));
      }
    }
  }

  throw lastError ?? new Error('ElevenLabs TTS synthesis failed after retries');
}
```

**Step 2.7** — Add ElevenLabs early-return branch in `generateTTS` — add immediately after `const voiceType = detectVoiceType(voice);`:

```typescript
if (voiceType === 'elevenlabs') {
  const elVoiceId = voice.slice('elevenlabs:'.length);
  const workDir = options.workDir;
  if (!workDir) throw new Error('ElevenLabs TTS requires options.workDir');

  const start = Date.now();
  logger.info({ voice, voiceId: elVoiceId, model: ELEVENLABS_MODEL }, 'TTS: ElevenLabs synthesis');

  const { wavPath, characters } = await callElevenLabsTTS(elVoiceId, options.text, workDir);
  const elapsed = Date.now() - start;

  logger.info({ voice, model: ELEVENLABS_MODEL, characters, elapsed: `${elapsed}ms` }, 'TTS: ElevenLabs complete');

  return {
    audioUrl: wavPath,
    characters,
    model: ELEVENLABS_MODEL,
    voiceType: 'elevenlabs',
  };
}
```

---

#### File 2: `worker/scene-processor.ts`

**Step 2.8** — Add `copyFileSync` import (top of file, with existing `node:fs` imports).

**Step 2.9** — Add `fetchAudio` helper function (after imports, before `processScene`):

```typescript
/**
 * Fetch or copy audio to destPath.
 * DashScope returns https:// CDN URLs → use downloadFile.
 * ElevenLabs returns local WAV paths (absolute) → use copyFileSync.
 */
async function fetchAudio(srcUrl: string, destPath: string): Promise<void> {
  if (srcUrl.startsWith('/')) {
    copyFileSync(srcUrl, destPath);
    return;
  }
  await downloadFile(srcUrl, destPath);
}
```

**Step 2.10** — Pass `workDir` to both `generateTTS` call sites:

Call site 1 (presenter mode, ~line 197):
```typescript
const ttsResult = await generateTTS(client, {
  text: scene.dialogue,
  voice: scene.ttsVoice || presenter.voice,
  instructions: scene.ttsInstructions,
  workDir,  // ADD THIS
});
```

Call site 2 (voiceover mode, ~line 414):
```typescript
const ttsResult = await generateTTS(client, {
  text: scene.dialogue,
  voice: scene.ttsVoice || presenter.voice,
  instructions: scene.ttsInstructions,
  workDir,  // ADD THIS
});
```

**Step 2.11** — Replace both `downloadFile(ttsResult.audioUrl, ...)` calls with `fetchAudio(...)`:

```typescript
// Both call sites — line ~204 and ~421
await fetchAudio(ttsResult.audioUrl, fullAudioPath);
```

---

#### File 3: `worker/presenters.ts`

**Step 2.12** — Update Ali (two changes on lines 15-16):

```typescript
ali: {
  name: 'Ali',
  voice: 'elevenlabs:onwK4e9ZLuTAKqWW03F9',   // was 'Neil'
  portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Ali/portrait-gemini-v2.png`,  // was portrait.png
  ...
}
```

---

#### File 4: VPS `.env`

**Step 2.13** — Add ElevenLabs API key on the VPS:

```bash
sshpass -p 'kenooiA47@vpshostinger' ssh -o PreferredAuthentications=password comfyui-vps \
  "echo 'ELEVENLABS_API_KEY=sk_1f0a32aed09ae690c6c569228c36126f419ee5d9935aab49' >> /opt/a47-video-worker/.env"
```

---

## Implementation Order

1. Add `ELEVENLABS_API_KEY` to VPS `.env` (Step 2.13)
2. Edit `worker/pipeline/tts.ts` (Steps 2.1 → 2.7)
3. Edit `worker/scene-processor.ts` (Steps 2.8 → 2.11)
4. Edit `worker/presenters.ts` (Step 2.12 — both portrait + voice)
5. Build + deploy

---

## Build and Deploy

```bash
cd "/Users/kenooimh/Documents/AI tests/A47 b2b site/a47-newsroom-platform-andre"
npm run build

# SCP only changed files (NEVER cp -r remotion dist/)
sshpass -p 'kenooiA47@vpshostinger' scp -o PreferredAuthentications=password \
  dist/pipeline/tts.js \
  comfyui-vps:/opt/a47-video-worker/dist/pipeline/tts.js

sshpass -p 'kenooiA47@vpshostinger' scp -o PreferredAuthentications=password \
  dist/scene-processor.js \
  comfyui-vps:/opt/a47-video-worker/dist/scene-processor.js

sshpass -p 'kenooiA47@vpshostinger' scp -o PreferredAuthentications=password \
  dist/presenters.js \
  comfyui-vps:/opt/a47-video-worker/dist/presenters.js

# Restart worker
sshpass -p 'kenooiA47@vpshostinger' ssh -o PreferredAuthentications=password comfyui-vps \
  "pm2 restart a47-video-worker && pm2 logs a47-video-worker --lines 30"
```

---

## Verification

Trigger a test run with Ali as presenter and check logs:

```bash
sshpass -p 'kenooiA47@vpshostinger' ssh -o PreferredAuthentications=password comfyui-vps \
  "pm2 logs a47-video-worker --lines 100"
```

Expected log lines:
- `TTS: ElevenLabs synthesis` — with Daniel voice ID
- `ElevenLabs TTS: MP3 → WAV conversion complete`
- OmniHuman image URL should contain `portrait-gemini-v2.png`

---

## Risks

| Risk | Severity | Mitigation |
|---|---|---|
| `ffmpeg-static` returns null on VPS | Low | Fallback `|| 'ffmpeg'` uses system FFmpeg (already installed) |
| ElevenLabs API rate limit mid-job | Low | 3-retry exponential backoff |
| `ELEVENLABS_API_KEY` missing after deploy | Medium | Step 2.13 adds it first |
| WAV sample rate mismatch (44100 vs 24000) | Low | FFmpeg resamples to 44100; `splitAudio` uses `-c copy` which preserves rate |
| Temp MP3/WAV files left on disk | Low | Both land in `workDir`, cleaned up by worker after job |

---

## What Does NOT Change

- Aisha (portrait + voice) — unchanged
- All DashScope voices (Neil, Chelsie, qwen-tts-vd-*, clone:*) — unchanged
- Vercel/Next.js app — not touched
- `tts_voices` DB table — not updated (voice hardcoded in `presenters.ts`)
- No new npm packages required (`fetch` is Node 18 built-in, `ffmpeg-static` already in `package.json`)

---

## References

- Validated portrait: `video_gen_A47/A47/Ali/portrait-gemini-v2.png`
- Daniel voice ID: `onwK4e9ZLuTAKqWW03F9`
- ElevenLabs model: `eleven_turbo_v2_5`
- Prior ElevenLabs work (audio route only): `docs/plans/2026-02-24-feat-elevenlabs-tts-provider-integration-plan.md`
- Reference ElevenLabs provider: `scripts/audio-lab/tts-providers/elevenlabs.ts`
