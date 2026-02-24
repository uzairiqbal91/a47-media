/**
 * One-time script to generate voice preview samples for all Qwen TTS voices.
 *
 * Prerequisites:
 *   1. Create a public Supabase Storage bucket called "voice-samples"
 *   2. Ensure DASHSCOPE_API_KEY is set in .env.local
 *   3. Ensure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set in .env.local
 *
 * Usage:
 *   npx tsx scripts/generate-voice-samples.ts
 */

import { config } from 'dotenv'
import { createClient } from '@supabase/supabase-js'

// Load .env.local so the script picks up API keys
config({ path: '.env.local' })

const DASHSCOPE_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'

const SAMPLE_TEXT =
  'Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.'

const VOICES = [
  { id: 'Neil', slug: 'neil' },
  { id: 'Cherry', slug: 'cherry' },
  { id: 'Ethan', slug: 'ethan' },
  { id: 'Serena', slug: 'serena' },
  { id: 'Elias', slug: 'elias' },
  { id: 'Arthur', slug: 'arthur' },
  { id: 'Eldric Sage', slug: 'eldric-sage' },
  { id: 'Kai', slug: 'kai' },
  { id: 'Maia', slug: 'maia' },
]

async function synthesize(voiceId: string, apiKey: string): Promise<ArrayBuffer> {
  const response = await fetch(DASHSCOPE_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'qwen3-tts-instruct-flash',
      input: {
        text: SAMPLE_TEXT,
        voice: voiceId,
        language_type: 'English',
      },
    }),
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`DashScope API error ${response.status}: ${body}`)
  }

  const data = await response.json()
  const audioUrl = data?.output?.audio?.url
  if (!audioUrl) throw new Error('DashScope response missing audio URL')

  const audioResponse = await fetch(audioUrl)
  if (!audioResponse.ok) throw new Error(`Failed to download WAV: ${audioResponse.status}`)

  return audioResponse.arrayBuffer()
}

async function main() {
  const dashscopeKey = process.env.DASHSCOPE_API_KEY
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!dashscopeKey) throw new Error('DASHSCOPE_API_KEY not set')
  if (!supabaseUrl) throw new Error('SUPABASE_URL not set')
  if (!supabaseServiceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY not set')

  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  console.log(`Generating ${VOICES.length} voice samples...\n`)

  for (const voice of VOICES) {
    try {
      console.log(`  Synthesizing ${voice.id}...`)
      const buffer = await synthesize(voice.id, dashscopeKey)

      const path = `previews/${voice.slug}.wav`
      const { error } = await supabase.storage
        .from('voice-samples')
        .upload(path, buffer, {
          contentType: 'audio/wav',
          upsert: true,
        })

      if (error) {
        console.error(`  FAILED ${voice.id}: ${error.message}`)
      } else {
        const { data: urlData } = supabase.storage
          .from('voice-samples')
          .getPublicUrl(path)
        console.log(`  OK ${voice.id} → ${urlData.publicUrl}`)
      }
    } catch (err) {
      console.error(`  ERROR ${voice.id}:`, err instanceof Error ? err.message : err)
    }
  }

  console.log('\nDone.')
}

main().catch(console.error)
