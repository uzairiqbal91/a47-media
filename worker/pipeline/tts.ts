/**
 * TTS synthesis for the video worker pipeline.
 * Routes to the correct DashScope model based on voice type:
 *   - Stock instruct voices (Neil, Cherry, etc.) → qwen3-tts-instruct-flash (supports instructions)
 *   - Stock flash-only voices (Jennifer, Aiden, etc.) → qwen3-tts-flash (no instructions)
 *   - Voice Design voices (qwen-tts-vd-*) → qwen3-tts-vd-2026-01-26 (personality baked in, no instructions)
 *   - Cloned voices (clone:*) → qwen3-tts-vc-2026-01-22 (no instructions)
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegStatic from 'ffmpeg-static';
import type { DashScopeClient } from './dashscope-client.js';
import { logger } from '../logger.js';

// ── Models ──────────────────────────────────────────────────────────

const MODEL_INSTRUCT = 'qwen3-tts-instruct-flash';
const MODEL_FLASH = 'qwen3-tts-flash';
const MODEL_VOICE_DESIGN = 'qwen3-tts-vd-2026-01-26';
const MODEL_CLONE = 'qwen3-tts-vc-2026-01-22';

const TTS_PATH = '/services/aigc/multimodal-generation/generation';

// Flash-only voices (do not support instruction prompts)
const FLASH_ONLY_VOICES = new Set([
  'Ryan', 'Aiden', 'Andre', 'Bodega', 'Alek', 'Dolce', 'Lenn',
  'Emilien', 'Radio Gol', 'Jennifer', 'Katerina', 'Sonrisa', 'Sohee', 'Ono Anna',
]);

// ── Voice Type Detection ────────────────────────────────────────────

type VoiceType = 'instruct' | 'flash' | 'design' | 'clone' | 'elevenlabs';

function detectVoiceType(voiceId: string): VoiceType {
  if (voiceId.startsWith('elevenlabs:')) return 'elevenlabs';
  if (voiceId.startsWith('qwen-tts-vd-')) return 'design';
  if (voiceId.startsWith('clone:')) return 'clone';
  if (FLASH_ONLY_VOICES.has(voiceId)) return 'flash';
  return 'instruct';
}

function getModelForVoiceType(type: VoiceType): string {
  switch (type) {
    case 'elevenlabs': return ELEVENLABS_MODEL;
    case 'design': return MODEL_VOICE_DESIGN;
    case 'clone': return MODEL_CLONE;
    case 'flash': return MODEL_FLASH;
    default: return MODEL_INSTRUCT;
  }
}

// ── Text Preparation ────────────────────────────────────────────────
// Transforms script text into TTS-optimized format for natural speech.

/**
 * Prepare script text for TTS synthesis — maximizes naturalness.
 *
 * Best practices applied:
 * 1. Convert parenthetical cues to punctuation (TTS reads cues as literal words)
 * 2. Add line breaks after sentences (natural breathing pauses)
 * 3. Add ellipsis before em dashes (mid-sentence beat)
 * 4. Insert commas before mid-sentence conjunctions for micro-pauses
 * 5. Ensure numbers are spelled out (TTS reads "200" as "two hundred" poorly)
 * 6. Clean up excessive whitespace and punctuation
 */
function prepareTTSText(text: string): string {
  return text
    // 1. Convert parenthetical pause cues to ellipsis (TTS reads cues literally)
    .replace(/\((?:PAUSE|LONGER\s+PAUSE|BEAT)\)/gi, '...')
    // Remove unsupported delivery cues
    .replace(/\((?:SLOWER|FASTER|SOFTER|LOUDER|EMPHASIZE(?::\s*(?:"[^"]*"|'[^']*'))?)\)/gi, '')

    // 2. Add line break after sentence-ending punctuation for natural breathing
    .replace(/([.!?])\s+/g, '$1\n')

    // 3. Add ellipsis before em dashes for enhanced mid-sentence pauses
    .replace(/\s*—\s*/g, '... — ')

    // 4. Insert comma before mid-sentence conjunctions that lack one
    //    "the data is clear but nobody" → "the data is clear, but nobody"
    .replace(/(\w)\s+(but|yet|so|however|meanwhile)\s+/gi, '$1, $2 ')

    // 5. Normalize common abbreviations TTS stumbles on
    .replace(/\bU\.S\.\b/g, 'U.S.')
    .replace(/\bGDP\b/g, 'G.D.P.')
    .replace(/\bCEO\b/g, 'C.E.O.')
    .replace(/\bIPO\b/g, 'I.P.O.')

    // 6. Collapse excessive ellipses (2+ consecutive)
    .replace(/(?:\.{3}\s*){2,}/g, '... ')
    // Collapse excessive newlines
    .replace(/\n{3,}/g, '\n\n')
    // Clean up spaces
    .replace(/ {2,}/g, ' ')
    .trim();
}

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

// ── Public API ──────────────────────────────────────────────────────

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

export interface TTSResult {
  audioUrl: string;
  characters: number;
  model: string;
  voiceType: VoiceType;
}

/**
 * Generate TTS audio via DashScope.
 *
 * Automatically routes to the correct model based on voice ID:
 * - Stock instruct voices: sends instructions for per-scene tone control
 * - Voice Design voices: personality is baked in, instructions are skipped
 * - Flash / clone voices: instructions not supported, skipped
 *
 * Text is pre-processed with prepareTTSText() for natural-sounding output.
 */
export async function generateTTS(
  client: DashScopeClient,
  options: TTSOptions,
): Promise<TTSResult> {
  const { voice, instructions, model: modelOverride } = options;

  const voiceType = detectVoiceType(voice);

  // ElevenLabs: early return — bypasses DashScope entirely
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

  const model = modelOverride || getModelForVoiceType(voiceType);
  const supportsInstructions = voiceType === 'instruct';

  // Prepare text for natural TTS output
  const preparedText = prepareTTSText(options.text);

  const input: Record<string, unknown> = {
    text: preparedText,
    voice,
    language_type: 'English',
  };

  // Only send instructions for instruct-model voices
  if (supportsInstructions && instructions) {
    input.instructions = instructions;
    // Let well-crafted instructions through without model rewriting
    input.optimize_instructions = false;
  }

  const payload = { model, input };

  logger.info(
    {
      voice,
      voiceType,
      model,
      textLength: preparedText.length,
      hasInstructions: !!instructions && supportsInstructions,
    },
    'TTS: Synthesizing speech',
  );

  const start = Date.now();

  const response = await client.submitSync<{
    output?: { audio?: { url?: string } };
    usage?: { characters?: number };
    request_id?: string;
  }>(TTS_PATH, payload);

  const audioUrl = response.output?.audio?.url;
  if (!audioUrl) {
    throw new Error(`TTS: No audio URL in response: ${JSON.stringify(response).slice(0, 500)}`);
  }

  const characters = response.usage?.characters || preparedText.length;
  const elapsed = Date.now() - start;

  logger.info(
    { voice, model, characters, elapsed: `${elapsed}ms` },
    'TTS: Synthesis complete',
  );

  return {
    audioUrl,
    characters,
    model,
    voiceType,
  };
}
