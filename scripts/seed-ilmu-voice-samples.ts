/**
 * Seed ILMU voice previews into the existing `voice_samples` registry.
 *
 * Generates one sample per ILMU voice (bilingual line that exercises the
 * Malaysian accent), uploads to the public `voice-samples` bucket, and upserts
 * a `voice_samples` row per voice. Idempotent: re-running regenerates the audio
 * and updates the rows in place (`onConflict: provider,model,voice_id`; storage upsert).
 *
 * Voice IDs are provider/model scoped. Slugs remain globally unique, and ILMU's
 * provider-prefixed slugs are verified collision-free.
 *
 * Usage:
 *   npx tsx scripts/seed-ilmu-voice-samples.ts          # staging (SUPABASE_STAGING_*)
 *   npx tsx scripts/seed-ilmu-voice-samples.ts --prod   # production
 *
 * Plan: docs/plans/2026-08-03-001-feat-ai-voice-studio-plan.md (U5)
 */

import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { AI_VOICE_MODELS, ILMU_TTS_MODEL } from '../src/lib/ai/ai-voice-models'
import { ilmuSynthesize } from '../src/lib/ai/ilmu-tts'

config({ path: '.env.local' })

const PROD = process.argv.includes('--prod')
const URL = PROD ? process.env.NEXT_PUBLIC_SUPABASE_URL : process.env.SUPABASE_STAGING_URL
const KEY = PROD ? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY

const SAMPLE_BUCKET = 'voice-samples'

/** One line, BM + English + a Manglish tail — the accent is what's being previewed. */
const SAMPLE_TEXT =
  'Selamat datang ke A47. This is a preview of my voice — boleh guna untuk narration, voiceover, semua pun ok.'

const DESCRIPTIONS: Record<string, string> = {
  voice_1: 'Malaysian-accented female voice — Bahasa Melayu, English, and code-switched Manglish.',
  voice_2: 'Malaysian-accented male voice — Bahasa Melayu, English, and code-switched Manglish.',
  voice_3: 'Malaysian-accented male voice (lighter tone) — Bahasa Melayu, English, and Manglish.',
}

async function main() {
  if (!URL || !KEY) {
    console.error(`Missing ${PROD ? 'prod' : 'staging'} Supabase URL/key in .env.local`)
    process.exit(1)
  }
  if (!process.env.ILMU_API_KEY) {
    console.error('Missing ILMU_API_KEY in .env.local')
    process.exit(1)
  }
  console.log(`Seeding ILMU voice samples → ${URL} (${PROD ? 'PROD' : 'staging'})\n`)

  const supabase = createClient(URL, KEY)

  // Preview branches clone the Postgres schema but NOT storage buckets — ensure
  // the public sample bucket exists (no-op on prod, where it holds 53 samples).
  const { data: bucket } = await supabase.storage.getBucket(SAMPLE_BUCKET)
  if (!bucket) {
    const { error: bucketError } = await supabase.storage.createBucket(SAMPLE_BUCKET, { public: true })
    if (bucketError) throw new Error(`could not create ${SAMPLE_BUCKET} bucket: ${bucketError.message}`)
    console.log(`  (created missing ${SAMPLE_BUCKET} bucket on this branch)`)
  }

  const model = AI_VOICE_MODELS[ILMU_TTS_MODEL]

  for (const voice of model.voices) {
    process.stdout.write(`  ${voice.id} (${voice.slug}) … `)

    const audio = await ilmuSynthesize(SAMPLE_TEXT, voice.id, 'mp3')
    const storagePath = `ilmu/${voice.slug}.mp3`

    const { error: uploadError } = await supabase.storage
      .from(SAMPLE_BUCKET)
      .upload(storagePath, audio, { contentType: 'audio/mpeg', upsert: true })
    if (uploadError) throw new Error(`upload failed for ${voice.id}: ${uploadError.message}`)

    const { data: pub } = supabase.storage.from(SAMPLE_BUCKET).getPublicUrl(storagePath)
    const now = new Date().toISOString()

    const { error: upsertError } = await supabase
      .from('voice_samples')
      .upsert(
        {
          voice_id: voice.id,
          voice_label: voice.label,
          slug: voice.slug,
          provider: 'ilmu',
          model: ILMU_TTS_MODEL,
          gender: voice.gender,
          description: DESCRIPTIONS[voice.id] ?? 'Malaysian-accented voice.',
          sample_text: SAMPLE_TEXT,
          instructions_prompt: 'None — ILMU voices take no style instructions.',
          storage_bucket: SAMPLE_BUCKET,
          storage_path: storagePath,
          public_url: pub.publicUrl,
          generated_at: now,
          updated_at: now,
        },
        { onConflict: 'provider,model,voice_id' }
      )
    if (upsertError) throw new Error(`upsert failed for ${voice.id}: ${upsertError.message}`)

    console.log(`ok (${(audio.byteLength / 1024).toFixed(0)} KB) → ${pub.publicUrl}`)
  }

  const { data: rows } = await supabase
    .from('voice_samples')
    .select('voice_id, slug, public_url')
    .eq('provider', 'ilmu')
  console.log(`\nDone — ${rows?.length ?? 0} ilmu rows in voice_samples.`)
}

main().catch((err) => {
  console.error(`\nFAILED: ${err.message}`)
  process.exit(1)
})
