/**
 * Prototype: DashScope Voice Clone REST API validation
 *
 * Tests 3 operations:
 * 1. LIST - List existing cloned voices (always runs)
 * 2. CREATE - Register a new cloned voice from audio file (if --audio flag provided)
 * 3. SYNTHESIZE - Generate speech using a cloned voice (if voice ID available)
 *
 * Usage:
 *   node scripts/test-voice-clone-api.mjs                          # List voices only
 *   node scripts/test-voice-clone-api.mjs --audio sample.wav       # Create + list + synthesize
 *   node scripts/test-voice-clone-api.mjs --voice <voice-id>       # Synthesize with existing voice
 *   node scripts/test-voice-clone-api.mjs --delete <voice-id>      # Delete a voice
 *
 * Requires: DASHSCOPE_API_KEY in .env.local
 */

import { readFileSync, writeFileSync } from 'fs'
import { resolve, extname } from 'path'

// Load env
const envPath = resolve(import.meta.dirname, '..', '.env.local')
const envContent = readFileSync(envPath, 'utf-8')
const apiKey = envContent.match(/DASHSCOPE_API_KEY="([^"]+)"/)?.[1]
if (!apiKey) {
  console.error('DASHSCOPE_API_KEY not found in .env.local')
  process.exit(1)
}

const CUSTOMIZATION_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/audio/tts/customization'
const SYNTHESIS_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'

const headers = {
  'Content-Type': 'application/json',
  'Authorization': `Bearer ${apiKey}`,
}

// Parse args
const args = process.argv.slice(2)
const audioFlag = args.indexOf('--audio')
const voiceFlag = args.indexOf('--voice')
const deleteFlag = args.indexOf('--delete')
const audioPath = audioFlag !== -1 ? args[audioFlag + 1] : null
const voiceId = voiceFlag !== -1 ? args[voiceFlag + 1] : null
const deleteId = deleteFlag !== -1 ? args[deleteFlag + 1] : null

// --- 1. LIST existing cloned voices ---
async function listVoices() {
  console.log('\n--- LIST CLONED VOICES ---')
  const body = {
    model: 'qwen-voice-enrollment',
    input: {
      action: 'list',
      page_size: 20,
      page_index: 0,
    },
  }

  const res = await fetch(CUSTOMIZATION_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  const data = await res.json()
  console.log('Status:', res.status)
  console.log('Response:', JSON.stringify(data, null, 2))
  return data
}

// --- 2. CREATE a cloned voice ---
async function createVoice(filePath) {
  console.log('\n--- CREATE CLONED VOICE ---')
  console.log('Audio file:', filePath)

  const audioBuffer = readFileSync(resolve(filePath))
  const base64Audio = audioBuffer.toString('base64')

  // Determine MIME type from extension
  const ext = extname(filePath).toLowerCase()
  const mimeMap = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.webm': 'audio/webm' }
  const mimeType = mimeMap[ext] || 'audio/wav'

  const dataUri = `data:${mimeType};base64,${base64Audio}`
  console.log(`Audio size: ${audioBuffer.byteLength} bytes, MIME: ${mimeType}`)

  const body = {
    model: 'qwen-voice-enrollment',
    input: {
      action: 'create',
      target_model: 'qwen3-tts-vc-2026-01-22',
      preferred_name: 'test_clone_001',
      audio: {
        data: dataUri,
      },
      language: 'en',
    },
  }

  console.log('Sending create request...')
  const res = await fetch(CUSTOMIZATION_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  const data = await res.json()
  console.log('Status:', res.status)
  console.log('Response:', JSON.stringify(data, null, 2))

  const createdVoiceId = data?.output?.voice
  if (createdVoiceId) {
    console.log(`\nVoice created successfully! ID: ${createdVoiceId}`)
    console.log('Use this ID for synthesis: --voice', createdVoiceId)
  }
  return createdVoiceId
}

// --- 3. SYNTHESIZE speech with cloned voice ---
async function synthesize(voice) {
  console.log('\n--- SYNTHESIZE WITH CLONED VOICE ---')
  console.log('Voice ID:', voice)

  const body = {
    model: 'qwen3-tts-vc-2026-01-22',
    input: {
      text: 'Hello, this is a test of the voice cloning feature. The quick brown fox jumps over the lazy dog.',
      voice: voice,
    },
  }

  console.log('Sending synthesis request...')
  const res = await fetch(SYNTHESIS_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  const data = await res.json()
  console.log('Status:', res.status)
  console.log('Response:', JSON.stringify(data, null, 2))

  const audioUrl = data?.output?.audio?.url
  if (audioUrl) {
    console.log('\nAudio URL:', audioUrl)

    // Download the audio
    const audioRes = await fetch(audioUrl)
    const audioBuffer = Buffer.from(await audioRes.arrayBuffer())
    const outPath = resolve(import.meta.dirname, '..', 'test-clone-output.wav')
    writeFileSync(outPath, audioBuffer)
    console.log(`Audio saved to: ${outPath} (${audioBuffer.byteLength} bytes)`)
  }
}

// --- 4. DELETE a cloned voice ---
async function deleteVoice(voice) {
  console.log('\n--- DELETE CLONED VOICE ---')
  console.log('Voice ID:', voice)

  const body = {
    model: 'qwen-voice-enrollment',
    input: {
      action: 'delete',
      voice: voice,
    },
  }

  const res = await fetch(CUSTOMIZATION_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  const data = await res.json()
  console.log('Status:', res.status)
  console.log('Response:', JSON.stringify(data, null, 2))
}

// --- Main ---
async function main() {
  try {
    // Always list first
    await listVoices()

    // Delete if requested
    if (deleteId) {
      await deleteVoice(deleteId)
      return
    }

    // Create if audio provided
    let targetVoice = voiceId
    if (audioPath) {
      targetVoice = await createVoice(audioPath)
    }

    // Synthesize if we have a voice
    if (targetVoice) {
      await synthesize(targetVoice)
    } else {
      console.log('\nNo voice ID available for synthesis.')
      console.log('Provide --audio <file> to create one, or --voice <id> to use existing.')
    }

    console.log('\n--- PROTOTYPE COMPLETE ---')
  } catch (err) {
    console.error('Error:', err.message)
    process.exit(1)
  }
}

main()
