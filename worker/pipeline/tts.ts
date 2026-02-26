/**
 * TTS synthesis for the video worker pipeline.
 * Routes to the correct DashScope model based on voice type:
 *   - Stock instruct voices (Neil, Cherry, etc.) → qwen3-tts-instruct-flash (supports instructions)
 *   - Stock flash-only voices (Jennifer, Aiden, etc.) → qwen3-tts-flash (no instructions)
 *   - Voice Design voices (qwen-tts-vd-*) → qwen3-tts-vd-2026-01-26 (personality baked in, no instructions)
 *   - Cloned voices (clone:*) → qwen3-tts-vc-2026-01-22 (no instructions)
 */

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

type VoiceType = 'instruct' | 'flash' | 'design' | 'clone';

function detectVoiceType(voiceId: string): VoiceType {
  if (voiceId.startsWith('qwen-tts-vd-')) return 'design';
  if (voiceId.startsWith('clone:')) return 'clone';
  if (FLASH_ONLY_VOICES.has(voiceId)) return 'flash';
  return 'instruct';
}

function getModelForVoiceType(type: VoiceType): string {
  switch (type) {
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

// ── Public API ──────────────────────────────────────────────────────

export interface TTSOptions {
  text: string;
  voice: string;
  instructions?: string;
  /** Override model explicitly (e.g. from DB config) */
  model?: string;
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
