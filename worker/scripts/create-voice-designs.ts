/**
 * Create custom Voice Design voices for Ali and Aisha presenters.
 * Uses DashScope qwen-voice-design API to generate purpose-built voices
 * that match each presenter's personality and delivery style.
 *
 * Usage: npx tsx worker/scripts/create-voice-designs.ts
 *
 * Reads DASHSCOPE_API_KEY from .env.local or environment.
 * Cost: $0.20 per voice creation ($0.40 total for both).
 *
 * After creation, the script saves preview WAVs locally and prints
 * the voice IDs to use in the pipeline.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// ── Load env vars from .env.local ──────────────────────────────────

function loadEnv() {
  try {
    const envPath = resolve(process.cwd(), '.env.local');
    const content = readFileSync(envPath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx);
      const value = trimmed.slice(eqIdx + 1);
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // .env.local not found, rely on environment
  }
}

loadEnv();

// ── Config ──────────────────────────────────────────────────────────

const DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY;
const ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts/customization';
const WORK_DIR = resolve('/tmp/voice-design-previews');

// Target model for standard (non-realtime) synthesis
const TARGET_MODEL = 'qwen3-tts-vd-2026-01-26';

// ── Voice Designs ───────────────────────────────────────────────────

interface VoiceDesign {
  name: string;
  preferredName: string;
  voicePrompt: string;
  previewText: string;
}

// ── Voice Design Prompts ────────────────────────────────────────────
//
// Best practices applied (from Alibaba docs + community research):
//
// 1. MULTI-DIMENSIONAL: Cover gender, age, pitch, pace, emotion,
//    vocal characteristics, breathing, intonation pattern, and use case
// 2. SPECIFIC over vague: "medium-low pitch with slight chest resonance"
//    not "nice deep voice"
// 3. OBJECTIVE: Describe physical/perceptual features, not preferences
// 4. APPLICATION CONTEXT: "suitable for X" triggers domain-specific
//    tuning in the model — always include this
// 5. INTONATION PATTERNS: Describe how pitch moves across sentences
//    (rising on questions, falling on conclusions, etc.)
// 6. BREATHING + PAUSES: Mention natural breathing rhythm to avoid
//    the robotic continuous-stream artifact
// 7. CONCISE: Every word earns its place — no filler
// 8. AVOID: Celebrity imitations, vague descriptors, single-dimension
//

const ALI_VOICE: VoiceDesign = {
  name: 'Ali',
  preferredName: 'a47_ali',
  voicePrompt:
    // Gender + Age + Identity
    'A young male news anchor in his late twenties. ' +
    // Pitch + Vocal quality
    'Medium-low pitch with a rich, crisp baritone and slight chest resonance. ' +
    'Clear and precise articulation with zero vocal fry. ' +
    // Pace + Rhythm
    'Medium-fast pace that conveys controlled urgency without rushing. ' +
    'Punchy, staccato rhythm on short declarative sentences, then smoothly transitions to a measured explanatory flow for longer passages. ' +
    // Intonation pattern (Ali's signature: [Short punch.] [Pause.] [Explain.] [Punchline.])
    'Falling intonation on factual statements for authority. ' +
    'Rising intonation with a slight lift before revealing a key number or counterintuitive data point. ' +
    'Natural downward pitch reset at paragraph boundaries. ' +
    // Breathing + Pauses
    'Natural breathing pauses between sentences, with a deliberate micro-pause before delivering punchlines or surprising statistics. ' +
    // Emotion + Personality
    'Confident and analytical tone with seventy percent seriousness and thirty percent playful wit. ' +
    'Direct energy that gets to the point — never lectures, never hedges. ' +
    'Slight intensity spike when citing specific numbers or contradictions. ' +
    // Pronunciation + Accent
    'Clean standard American English pronunciation with no regional accent. ' +
    'Pronounces numbers and acronyms with particular clarity and emphasis. ' +
    // Application context (triggers domain tuning)
    'Suitable for international business news broadcasting, financial market analysis, economic data reporting, and policy explainer videos.',
  previewText:
    'Dubai just built fifteen mosques in sixty days. ' +
    'That is not a typo... Official records confirm the infrastructure push, ' +
    'but the speed contradicts every published capacity planning document from the past three years. ' +
    'So the question is not how. The question is why now. ' +
    'Follow the procurement contracts and you start to see the pattern.',
};

const AISHA_VOICE: VoiceDesign = {
  name: 'Aisha',
  preferredName: 'a47_aisha',
  voicePrompt:
    // Gender + Age + Identity
    'A young female broadcaster in her mid twenties. ' +
    // Pitch + Vocal quality
    'Medium pitch with a warm, smooth alto and gentle resonance. ' +
    'Naturally flowing articulation that feels effortless and conversational. ' +
    'A hint of vocal warmth in the lower register, never breathy or whispery. ' +
    // Pace + Rhythm
    'Medium pace with unhurried confidence. ' +
    'Longer, flowing sentence cadence that draws the listener in, with a graceful deceleration before key insights. ' +
    // Intonation pattern (Aisha's signature: [Observation.] [Pause.] [Reframe.] ["Here's the signal."] [Close.])
    'Slightly rising intonation on observations to build curiosity. ' +
    'Measured, level pitch during analytical reframing. ' +
    'A subtle downward shift to composed authority when delivering the core insight. ' +
    'Gentle upward inflection on rhetorical questions that invite the listener to think. ' +
    // Breathing + Pauses
    'Natural breathing rhythm with thoughtful pauses that let ideas land before moving on. ' +
    'A brief contemplative pause before the phrase that reframes the story. ' +
    // Emotion + Personality
    'Composed and insightful tone with sixty percent seriousness and forty percent warm curiosity. ' +
    'Draws you in with quiet intelligence rather than pushing urgency. ' +
    'A subtle note of discovery in the voice when connecting patterns others have missed. ' +
    // Pronunciation + Accent
    'Clear standard American English with precise diction. ' +
    'Smoothly handles transitions between casual conversational phrasing and more formal analytical language. ' +
    // Application context (triggers domain tuning)
    'Suitable for lifestyle trend reporting, social and cultural analysis, documentary narration, and long-form storytelling about societal shifts.',
  previewText:
    'Every cafe in the city has started charging for water. ' +
    'It sounds small... But track the pattern across twelve months, and you see something bigger forming. ' +
    'The service economy is quietly repricing the basics, and most people have not noticed yet. ' +
    'Here is the signal everyone is missing. ' +
    'It is not about water. It is about what happens when convenience becomes a luxury.',
};

// ── API Call ─────────────────────────────────────────────────────────

interface VoiceDesignResponse {
  output?: {
    voice?: string;
    preview_audio?: {
      data?: string;
      sample_rate?: number;
      response_format?: string;
    };
    target_model?: string;
  };
  usage?: { count?: number };
  request_id?: string;
  code?: string;
  message?: string;
}

async function createVoice(design: VoiceDesign): Promise<{
  voiceId: string;
  previewPath: string;
}> {
  console.log(`\n--- Creating voice for ${design.name} ---`);
  console.log(`  Preferred name: ${design.preferredName}`);
  console.log(`  Prompt: ${design.voicePrompt.slice(0, 100)}...`);
  console.log(`  Preview text: ${design.previewText.slice(0, 80)}...`);

  const body = {
    model: 'qwen-voice-design',
    input: {
      action: 'create',
      target_model: TARGET_MODEL,
      voice_prompt: design.voicePrompt,
      preview_text: design.previewText,
      preferred_name: design.preferredName,
      language: 'en',
    },
    parameters: {
      sample_rate: 24000,
      response_format: 'wav',
    },
  };

  const start = Date.now();

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${DASHSCOPE_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const elapsed = Date.now() - start;
  const text = await response.text();
  let json: VoiceDesignResponse;

  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 500)}`);
  }

  if (!response.ok || json.code) {
    throw new Error(
      `Voice design failed for ${design.name}: ${response.status} — ${json.message || json.code || text.slice(0, 500)}`,
    );
  }

  const voiceId = json.output?.voice;
  if (!voiceId) {
    throw new Error(`No voice ID in response for ${design.name}: ${JSON.stringify(json).slice(0, 500)}`);
  }

  console.log(`  Voice ID: ${voiceId}`);
  console.log(`  Target model: ${json.output?.target_model}`);
  console.log(`  Elapsed: ${elapsed}ms`);

  // Save preview audio
  let previewPath = '';
  const audioData = json.output?.preview_audio?.data;
  if (audioData) {
    const buffer = Buffer.from(audioData, 'base64');
    previewPath = resolve(WORK_DIR, `${design.preferredName}_preview.wav`);
    writeFileSync(previewPath, buffer);
    console.log(`  Preview saved: ${previewPath} (${(buffer.length / 1024).toFixed(1)} KB)`);
  } else {
    console.log('  No preview audio in response');
  }

  return { voiceId, previewPath };
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  if (!DASHSCOPE_API_KEY) {
    console.error('Missing DASHSCOPE_API_KEY — set in .env.local or environment');
    process.exit(1);
  }

  if (!existsSync(WORK_DIR)) mkdirSync(WORK_DIR, { recursive: true });

  console.log('=== A47 Voice Design — Creating Custom Presenter Voices ===');
  console.log(`Target model: ${TARGET_MODEL}`);
  console.log(`Cost: $0.20 per voice ($0.40 total)`);
  console.log('');

  const results: { name: string; voiceId: string; previewPath: string }[] = [];

  for (const design of [ALI_VOICE, AISHA_VOICE]) {
    try {
      const { voiceId, previewPath } = await createVoice(design);
      results.push({ name: design.name, voiceId, previewPath });
    } catch (error) {
      console.error(`  FAILED: ${(error as Error).message}`);
    }
  }

  console.log('\n=== Results ===\n');

  if (results.length === 0) {
    console.log('No voices created. Check errors above.');
    process.exit(1);
  }

  for (const r of results) {
    console.log(`${r.name}:`);
    console.log(`  Voice ID:     ${r.voiceId}`);
    console.log(`  Preview:      ${r.previewPath}`);
    console.log(`  TTS model:    ${TARGET_MODEL}`);
    console.log('');
  }

  console.log('--- Pipeline Integration ---');
  console.log('To use these voices in the video pipeline:');
  console.log('1. Add voice IDs to the tts_voices table in Supabase');
  console.log('2. Update presenters.default_voice to the new voice ID');
  console.log(`3. Ensure TTS calls use model="${TARGET_MODEL}" for these voices`);
  console.log('');
  console.log('--- Preview Playback ---');
  for (const r of results) {
    console.log(`open "${r.previewPath}"`);
  }
}

main().catch((err) => {
  console.error('Script failed:', err);
  process.exit(1);
});
