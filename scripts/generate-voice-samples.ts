/**
 * One-time script to generate voice preview samples for all Qwen stock voices,
 * upload them to Supabase Storage, and persist metadata to Postgres.
 *
 * Prerequisites:
 *   1. Create a public Supabase Storage bucket called "voice-samples"
 *   2. Run migrations so `voice_samples` table exists
 *   3. Ensure DASHSCOPE_API_KEY is set in .env.local
 *   4. Ensure SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are set
 *
 * Usage:
 *   npx tsx scripts/generate-voice-samples.ts
 *   npx tsx scripts/generate-voice-samples.ts --new-only
 */

import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { QWEN_TTS_VOICES, synthesizeSpeech, voiceSupportsInstructions } from '../src/lib/ai/dashscope-tts'
import { getTTSInstructions } from '../src/lib/ai/audio-prompts'

// Load .env.local so the script picks up API keys
config({ path: '.env.local' })

type VoiceSampleRow = {
  voice_id: string
  voice_label: string
  slug: string
  provider: 'dashscope'
  model: string
  gender: string
  description: string
  sample_text: string
  instructions_prompt: string
  storage_bucket: string
  storage_path: string
  public_url: string
  generated_at: string
}

const SAMPLE_TEXT =
  'Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.'

const SAMPLE_FORMAT = 'Audio Short'
const STORAGE_BUCKET = 'voice-samples'

function slugifyVoiceId(voiceId: string): string {
  return voiceId.toLowerCase().replace(/\s+/g, '-')
}

async function main() {
  const newOnly = process.argv.includes('--new-only')
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!process.env.DASHSCOPE_API_KEY) throw new Error('DASHSCOPE_API_KEY not set')
  if (!supabaseUrl) throw new Error('SUPABASE_URL not set')
  if (!supabaseServiceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY not set')

  const instructionPrompt = getTTSInstructions(SAMPLE_FORMAT)
  if (!instructionPrompt) {
    throw new Error(`No TTS instruction prompt found for format: ${SAMPLE_FORMAT}`)
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  let existingVoiceIds = new Set<string>()
  if (newOnly) {
    const { data, error } = await supabase
      .from('voice_samples')
      .select('voice_id')

    if (error) {
      throw new Error(
        `Failed to read existing voice_samples rows. Ensure migrations are applied. ${error.message}`
      )
    }

    existingVoiceIds = new Set((data || []).map((row: { voice_id: string }) => row.voice_id))
  }

  const voicesToGenerate = newOnly
    ? QWEN_TTS_VOICES.filter(v => !existingVoiceIds.has(v.id))
    : QWEN_TTS_VOICES

  console.log(
    `Generating ${voicesToGenerate.length} voice samples${newOnly ? ' (new only)' : ''} using a consistent prompt...\n`
  )

  let successCount = 0

  for (const voice of voicesToGenerate) {
    try {
      const supportsInstructions = voiceSupportsInstructions(voice.id)
      console.log(`  Synthesizing ${voice.id} (${voice.model})${supportsInstructions ? '' : ' [no instructions]'}...`)

      const { audioBuffer } = await synthesizeSpeech({
        text: SAMPLE_TEXT,
        voice: voice.id,
        ...(supportsInstructions ? { instructions: instructionPrompt } : {}),
      })

      const slug = slugifyVoiceId(voice.id)
      const path = `previews/${slug}.wav`

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, audioBuffer, {
          contentType: 'audio/wav',
          upsert: true,
        })

      if (uploadError) {
        throw new Error(`Storage upload failed: ${uploadError.message}`)
      }

      const { data: urlData } = supabase.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(path)

      const row: VoiceSampleRow = {
        voice_id: voice.id,
        voice_label: voice.label,
        slug,
        provider: 'dashscope',
        model: voice.model,
        gender: voice.gender,
        description: voice.description,
        sample_text: SAMPLE_TEXT,
        instructions_prompt: supportsInstructions ? instructionPrompt : '',
        storage_bucket: STORAGE_BUCKET,
        storage_path: path,
        public_url: urlData.publicUrl,
        generated_at: new Date().toISOString(),
      }

      const { error: upsertError } = await supabase
        .from('voice_samples')
        .upsert(row, { onConflict: 'voice_id' })

      if (upsertError) {
        throw new Error(`DB upsert failed: ${upsertError.message}`)
      }

      successCount += 1
      console.log(`  OK ${voice.id} → ${urlData.publicUrl}`)
    } catch (err) {
      console.error(`  ERROR ${voice.id}:`, err instanceof Error ? err.message : err)
    }
  }

  console.log(`\nDone. ${successCount}/${voicesToGenerate.length} voices generated and persisted.`)
}

main().catch(console.error)
