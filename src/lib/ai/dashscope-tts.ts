/**
 * DashScope Qwen3-TTS REST API client
 *
 * Endpoint: POST https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation
 * Model: qwen3-tts-instruct-flash
 * Response: WAV URL (signed, 24h TTL) — downloaded immediately before returning
 * Limit: input text max 600 characters per request
 */

const DASHSCOPE_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000

// Voices suitable for news/broadcast content
// Full list at: https://www.alibabacloud.com/help/en/model-studio/qwen-tts
const VOICE_SAMPLES_BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/voice-samples/previews`

export const QWEN_TTS_VOICES = [
  { id: 'Neil', label: 'Neil', description: 'Professional news anchor', gender: 'male', preview_url: `${VOICE_SAMPLES_BASE}/neil.wav` },
  { id: 'Cherry', label: 'Cherry', description: 'Sunny, friendly, natural', gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/cherry.wav` },
  { id: 'Ethan', label: 'Ethan', description: 'Warm and energetic', gender: 'male', preview_url: `${VOICE_SAMPLES_BASE}/ethan.wav` },
  { id: 'Serena', label: 'Serena', description: 'Gentle young woman', gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/serena.wav` },
  { id: 'Elias', label: 'Elias', description: 'Academic storytelling style', gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/elias.wav` },
  { id: 'Arthur', label: 'Arthur', description: 'Earthy, time-worn storyteller', gender: 'male', preview_url: `${VOICE_SAMPLES_BASE}/arthur.wav` },
  { id: 'Eldric Sage', label: 'Eldric Sage', description: 'Calm, wise elder', gender: 'male', preview_url: `${VOICE_SAMPLES_BASE}/eldric-sage.wav` },
  { id: 'Kai', label: 'Kai', description: 'Soothing', gender: 'male', preview_url: `${VOICE_SAMPLES_BASE}/kai.wav` },
  { id: 'Maia', label: 'Maia', description: 'Intellect and gentleness', gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/maia.wav` },
] as const

export type QwenTTSVoice = typeof QWEN_TTS_VOICES[number]['id']

interface SynthesizeOptions {
  text: string
  voice?: QwenTTSVoice
  language?: string
  instructions?: string
  optimizeInstructions?: boolean
}

interface SynthesizeResult {
  audioBuffer: ArrayBuffer
  requestId: string
}

/**
 * Synthesize speech using DashScope Qwen3-TTS-Instruct-Flash.
 * Downloads the WAV binary immediately (URL has 24h TTL).
 */
export async function synthesizeSpeech(options: SynthesizeOptions): Promise<SynthesizeResult> {
  const {
    text,
    voice = 'Cherry',
    language = 'English',
    instructions,
    optimizeInstructions = true,
  } = options

  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY is not configured')
  }

  const requestBody: Record<string, unknown> = {
    model: 'qwen3-tts-instruct-flash',
    input: {
      text,
      voice,
      language_type: language,
      ...(instructions ? { instructions, optimize_instructions: optimizeInstructions } : {}),
    },
  }

  let lastError: Error | null = null

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(DASHSCOPE_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestBody),
      })

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '')
        throw new Error(`DashScope API error ${response.status}: ${errorBody}`)
      }

      const data = await response.json()
      const audioUrl = data?.output?.audio?.url

      if (!audioUrl) {
        throw new Error('DashScope response missing audio URL')
      }

      // Download the WAV binary immediately before URL expires
      const audioResponse = await fetch(audioUrl)
      if (!audioResponse.ok) {
        throw new Error(`Failed to download audio WAV: ${audioResponse.status}`)
      }

      const audioBuffer = await audioResponse.arrayBuffer()

      return {
        audioBuffer,
        requestId: data.request_id || '',
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      console.error(`[DashScope TTS] Attempt ${attempt + 1}/${MAX_RETRIES} failed:`, lastError.message)

      if (attempt < MAX_RETRIES - 1) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt)
        await new Promise(resolve => setTimeout(resolve, delay))
      }
    }
  }

  throw lastError || new Error('DashScope TTS synthesis failed after retries')
}

/**
 * Concatenate multiple WAV buffers into a single valid WAV file.
 * Strips headers from subsequent files and rewrites the combined header.
 * Assumes all WAV files share the same format (sample rate, bit depth, channels).
 */
export function concatenateWavBuffers(buffers: ArrayBuffer[]): ArrayBuffer {
  if (buffers.length === 0) throw new Error('No WAV buffers to concatenate')
  if (buffers.length === 1) return buffers[0]

  const WAV_HEADER_SIZE = 44

  // Extract raw audio data (skip 44-byte header) from each buffer
  const audioChunks = buffers.map(buf => {
    const view = new Uint8Array(buf)
    // Verify it's a WAV file (starts with "RIFF")
    if (view[0] !== 0x52 || view[1] !== 0x49 || view[2] !== 0x46 || view[3] !== 0x46) {
      // Not a standard WAV — return entire buffer as-is
      return view
    }
    return view.slice(WAV_HEADER_SIZE)
  })

  const totalDataSize = audioChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)

  // Copy the header from the first WAV file and update sizes
  const firstHeader = new Uint8Array(buffers[0]).slice(0, WAV_HEADER_SIZE)
  const result = new Uint8Array(WAV_HEADER_SIZE + totalDataSize)

  // Copy header
  result.set(firstHeader, 0)

  // Update RIFF chunk size (bytes 4-7): total file size - 8
  const riffSize = WAV_HEADER_SIZE + totalDataSize - 8
  result[4] = riffSize & 0xff
  result[5] = (riffSize >> 8) & 0xff
  result[6] = (riffSize >> 16) & 0xff
  result[7] = (riffSize >> 24) & 0xff

  // Update data sub-chunk size (bytes 40-43): total audio data size
  result[40] = totalDataSize & 0xff
  result[41] = (totalDataSize >> 8) & 0xff
  result[42] = (totalDataSize >> 16) & 0xff
  result[43] = (totalDataSize >> 24) & 0xff

  // Copy all audio data chunks after the header
  let offset = WAV_HEADER_SIZE
  for (const chunk of audioChunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }

  return result.buffer
}

/**
 * Generate a WAV-compatible silence buffer of a given duration.
 * Reads format info (sample rate, channels, bit depth) from a reference WAV buffer
 * so the silence matches the TTS output format exactly.
 */
export function generateSilence(referenceWav: ArrayBuffer, durationSeconds: number): ArrayBuffer {
  const view = new DataView(referenceWav)

  // Read format from WAV header
  const numChannels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)

  const bytesPerSample = bitsPerSample / 8
  const dataSize = Math.round(sampleRate * numChannels * bytesPerSample * durationSeconds)

  // Build a minimal WAV file with silence (zero-filled data)
  const WAV_HEADER_SIZE = 44
  const buffer = new ArrayBuffer(WAV_HEADER_SIZE + dataSize)
  const out = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  // Copy the 44-byte header from the reference WAV (preserves format fields)
  bytes.set(new Uint8Array(referenceWav, 0, WAV_HEADER_SIZE))

  // Fix RIFF chunk size
  out.setUint32(4, WAV_HEADER_SIZE + dataSize - 8, true)
  // Fix data sub-chunk size
  out.setUint32(40, dataSize, true)

  // Data portion is already zero-filled (silence)
  return buffer
}

/**
 * Interleave silence buffers between segment buffers.
 * Returns a new array with silence inserted between each pair of segments.
 */
export function interleaveWithSilence(
  segmentBuffers: ArrayBuffer[],
  silenceDurationSeconds = 0.75
): ArrayBuffer[] {
  if (segmentBuffers.length <= 1) return segmentBuffers

  const silence = generateSilence(segmentBuffers[0], silenceDurationSeconds)
  const result: ArrayBuffer[] = []

  for (let i = 0; i < segmentBuffers.length; i++) {
    result.push(segmentBuffers[i])
    if (i < segmentBuffers.length - 1) {
      result.push(silence)
    }
  }

  return result
}

/**
 * Convert inline pacing cues to TTS-friendly text before synthesis.
 * - (PAUSE) / (LONGER PAUSE) / (BEAT) → "..." (ellipsis triggers natural TTS pause)
 * - (SLOWER), (FASTER), (SOFTER), (LOUDER), (EMPHASIZE: "...") → removed (no text-level equivalent)
 * Also collapses any resulting double spaces.
 */
export function stripPacingCues(text: string): string {
  return text
    // Convert pause cues to ellipsis (TTS engines naturally pause on "...")
    .replace(/\((?:PAUSE|LONGER\s+PAUSE|BEAT)\)/gi, '...')
    // Remove cues that have no text-level equivalent
    .replace(/\((?:SLOWER|FASTER|SOFTER|LOUDER|EMPHASIZE(?::\s*(?:"[^"]*"|'[^']*'))?)\)/gi, '')
    // Collapse multiple consecutive ellipses
    .replace(/(?:\.{3}\s*){2,}/g, '... ')
    // Collapse multiple spaces into one
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/**
 * Split text into chunks that fit within DashScope's character limit.
 * Splits at sentence boundaries when possible.
 */
export function chunkTextForTTS(text: string, maxChars = 500): string[] {
  if (text.length <= maxChars) return [text]

  const chunks: string[] = []
  let remaining = text

  while (remaining.length > 0) {
    if (remaining.length <= maxChars) {
      chunks.push(remaining)
      break
    }

    // Find the last sentence boundary within the limit
    const segment = remaining.slice(0, maxChars)
    const lastSentenceEnd = Math.max(
      segment.lastIndexOf('. '),
      segment.lastIndexOf('! '),
      segment.lastIndexOf('? '),
    )

    let splitAt: number
    if (lastSentenceEnd > maxChars * 0.3) {
      // Split at sentence boundary (add 2 to include the punctuation and space)
      splitAt = lastSentenceEnd + 2
    } else {
      // Fallback: split at last space
      const lastSpace = segment.lastIndexOf(' ')
      splitAt = lastSpace > 0 ? lastSpace + 1 : maxChars
    }

    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  return chunks
}
