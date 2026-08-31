/**
 * Seed ElevenLabs voices into the voice_samples table.
 *
 * This script:
 * 1. Inserts curated ElevenLabs voices into voice_samples with provider='elevenlabs'
 * 2. Optionally generates preview audio samples via ElevenLabs API
 * 3. Uploads samples to voice-samples/previews/ in Supabase storage
 *
 * Usage:
 *   npx tsx scripts/seed-elevenlabs-voices.ts                  # Insert DB rows only
 *   npx tsx scripts/seed-elevenlabs-voices.ts --with-previews  # Also generate + upload preview samples
 *
 * Requires:
 *   ELEVENLABS_API_KEY — ElevenLabs API key
 *   NEXT_PUBLIC_SUPABASE_URL — Supabase project URL
 *   SUPABASE_SERVICE_ROLE_KEY — Supabase service role key (for storage uploads)
 */

import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'

config({ path: '.env.local' })

const ELEVENLABS_VOICES = [
  { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam', description: 'Deep, professional narration', gender: 'male' },
  { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni', description: 'Well-rounded, clear', gender: 'male' },
  { id: 'VR6AewLTigWG4xSOukaG', label: 'Arnold', description: 'Crisp, authoritative', gender: 'male' },
  { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella', description: 'Soft, warm, conversational', gender: 'female' },
  { id: 'onwK4e9ZLuTAKqWW03F9', label: 'Daniel', description: 'British, authoritative news', gender: 'male' },
  { id: 'jsCqWAovK2LkecY7zXl4', label: 'Freya', description: 'Warm, professional female', gender: 'female' },
  { id: 'oWAxZDx7w5VEj9dCyTzz', label: 'Grace', description: 'Gentle, composed', gender: 'female' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', label: 'Liam', description: 'Young, articulate', gender: 'male' },
  { id: 'XB0fDUnXU5powFXDhCwa', label: 'Charlotte', description: 'Warm, mature, Swedish English', gender: 'female' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', label: 'George', description: 'Warm British, storytelling', gender: 'male' },
  { id: 'IKne3meq5aSn9XLyUdCD', label: 'Charlie', description: 'Natural Australian English', gender: 'male' },
  { id: 'ThT5KcBeYPX3keUQqHPh', label: 'Dorothy', description: 'Pleasant, upbeat British', gender: 'female' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', label: 'Lily', description: 'Warm, clear British', gender: 'female' },
  { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel', description: 'Calm, composed American', gender: 'female' },
]

const PREVIEW_TEXT = 'Welcome to A47 News. Today we explore the latest developments in technology and their impact on our daily lives. From breakthroughs in artificial intelligence to shifts in global markets, here is your briefing on the stories that matter most, delivered with clarity and insight. Stay tuned for more.'
const API_BASE = 'https://api.elevenlabs.io/v1'

async function main() {
  const withPreviews = process.argv.includes('--with-previews')

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const elevenLabsKey = process.env.ELEVENLABS_API_KEY

  if (!supabaseUrl || !supabaseKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
  }

  if (withPreviews && !elevenLabsKey) {
    console.error('--with-previews requires ELEVENLABS_API_KEY')
    process.exit(1)
  }

  const supabase = createClient(supabaseUrl, supabaseKey)
  const previewBase = `${supabaseUrl}/storage/v1/object/public/voice-samples/previews`

  console.log(`Seeding ${ELEVENLABS_VOICES.length} ElevenLabs voices...`)

  for (const voice of ELEVENLABS_VOICES) {
    const slug = `elevenlabs-${voice.label.toLowerCase().replace(/\s+/g, '-')}`
    const previewPath = `previews/${slug}.mp3`
    const publicUrl = `${previewBase}/${slug}.mp3`

    // Generate and upload preview if requested
    if (withPreviews && elevenLabsKey) {
      console.log(`  Generating preview for ${voice.label}...`)
      try {
        const response = await fetch(`${API_BASE}/text-to-speech/${voice.id}?output_format=mp3_44100_128`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': elevenLabsKey,
          },
          body: JSON.stringify({
            text: PREVIEW_TEXT,
            model_id: 'eleven_multilingual_v2',
          }),
        })

        if (!response.ok) {
          const err = await response.text().catch(() => '')
          console.error(`    Failed to generate preview: ${response.status} ${err}`)
        } else {
          const audioBuffer = await response.arrayBuffer()

          const { error: uploadError } = await supabase.storage
            .from('voice-samples')
            .upload(previewPath, new Uint8Array(audioBuffer), {
              contentType: 'audio/mpeg',
              upsert: true,
            })

          if (uploadError) {
            console.error(`    Upload failed: ${uploadError.message}`)
          } else {
            console.log(`    Preview uploaded: ${previewPath}`)
          }
        }
      } catch (err) {
        console.error(`    Error: ${err}`)
      }
    }

    // Upsert into voice_samples table
    const { error: dbError } = await supabase
      .from('voice_samples')
      .upsert({
        voice_id: voice.id,
        voice_label: voice.label,
        slug,
        description: voice.description,
        gender: voice.gender,
        public_url: publicUrl,
        provider: 'elevenlabs',
        model: 'eleven_multilingual_v2',
        sample_text: PREVIEW_TEXT,
        instructions_prompt: '',
        storage_path: previewPath,
      }, { onConflict: 'provider,model,voice_id' })

    if (dbError) {
      console.error(`  DB error for ${voice.label}: ${dbError.message}`)
    } else {
      console.log(`  ${voice.label} (${voice.id}) — inserted`)
    }
  }

  console.log('Done!')
}

main().catch(console.error)
