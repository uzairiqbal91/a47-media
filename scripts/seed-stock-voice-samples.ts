/**
 * Seed approved previews for enabled stock voices into `voice_samples`.
 *
 * The registry is the source of truth. Unavailable models are deliberately
 * skipped: they have neither an approved price nor an approved preview, so the
 * seeder must not synthesize or upload anything for them.
 *
 * Usage:
 *   npx tsx scripts/seed-stock-voice-samples.ts          # staging (SUPABASE_STAGING_*)
 *   npx tsx scripts/seed-stock-voice-samples.ts --prod   # production
 */

import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import {
  AI_VOICE_MODELS,
  type VoiceModelConfig,
  type VoiceModelVoice,
} from '../src/lib/ai/ai-voice-models'
import { ilmuSynthesize } from '../src/lib/ai/ilmu-tts'

config({ path: '.env.local' })

const PROD = process.argv.includes('--prod')
const URL = PROD ? process.env.NEXT_PUBLIC_SUPABASE_URL : process.env.SUPABASE_STAGING_URL
const KEY = PROD ? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY
const SAMPLE_BUCKET = 'voice-samples'

const ILMU_SAMPLE_TEXT =
  'Selamat datang ke A47. This is a preview of my voice — boleh guna untuk narration, voiceover, semua pun ok.'

function enabledModels(): VoiceModelConfig[] {
  return Object.values(AI_VOICE_MODELS).filter((model) => model.available)
}

async function synthesizeApprovedSample(model: VoiceModelConfig, voice: VoiceModelVoice) {
  if (model.provider === 'ilmu') {
    return {
      audio: await ilmuSynthesize(ILMU_SAMPLE_TEXT, voice.id, 'mp3'),
      contentType: 'audio/mpeg',
      extension: 'mp3',
      sampleText: ILMU_SAMPLE_TEXT,
      instructionsPrompt: 'None — ILMU voices take no style instructions.',
    }
  }

  throw new Error(`No approved sample synthesizer for enabled provider: ${model.provider}`)
}

async function main() {
  if (!URL || !KEY) {
    throw new Error(`Missing ${PROD ? 'prod' : 'staging'} Supabase URL/key in .env.local`)
  }
  if (!process.env.ILMU_API_KEY) {
    throw new Error('Missing ILMU_API_KEY in .env.local')
  }

  const models = enabledModels()
  console.log(`Seeding ${models.length} enabled stock-voice provider(s) → ${URL} (${PROD ? 'PROD' : 'staging'})\n`)
  const supabase = createClient(URL, KEY)

  const { data: bucket } = await supabase.storage.getBucket(SAMPLE_BUCKET)
  if (!bucket) {
    const { error } = await supabase.storage.createBucket(SAMPLE_BUCKET, { public: true })
    if (error) throw new Error(`could not create ${SAMPLE_BUCKET} bucket: ${error.message}`)
  }

  for (const model of models) {
    for (const voice of model.voices) {
      process.stdout.write(`  ${model.provider}/${voice.slug} … `)
      const sample = await synthesizeApprovedSample(model, voice)
      const storagePath = `${model.provider}/${voice.slug}.${sample.extension}`

      const { error: uploadError } = await supabase.storage
        .from(SAMPLE_BUCKET)
        .upload(storagePath, sample.audio, { contentType: sample.contentType, upsert: true })
      if (uploadError) throw new Error(`upload failed for ${voice.id}: ${uploadError.message}`)

      const { data: publicUrl } = supabase.storage.from(SAMPLE_BUCKET).getPublicUrl(storagePath)
      const now = new Date().toISOString()
      const { error: upsertError } = await supabase
        .from('voice_samples')
        .upsert({
          voice_id: voice.id,
          voice_label: voice.label,
          slug: voice.slug,
          provider: model.provider,
          model: model.id,
          gender: voice.gender,
          description: voice.characteristics,
          sample_text: sample.sampleText,
          instructions_prompt: sample.instructionsPrompt,
          storage_bucket: SAMPLE_BUCKET,
          storage_path: storagePath,
          public_url: publicUrl.publicUrl,
          generated_at: now,
          updated_at: now,
        }, { onConflict: 'voice_id' })
      if (upsertError) throw new Error(`upsert failed for ${voice.id}: ${upsertError.message}`)

      console.log(`ok → ${publicUrl.publicUrl}`)
    }
  }
}

main().catch((error) => {
  console.error(`\nFAILED: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
