/**
 * DashScope Qwen3-TTS REST API client
 *
 * Endpoint: POST https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation
 * Model: qwen3-tts-instruct-flash
 * Response: WAV URL (signed, 24h TTL) — downloaded immediately before returning
 * Limit: instruction control max 1,600 tokens
 */

const DASHSCOPE_ENDPOINT = 'https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
const MAX_RETRIES = 3
const RETRY_BASE_DELAY_MS = 1000

// Voices suitable for news/broadcast content
// Full list at: https://www.alibabacloud.com/help/en/model-studio/qwen-tts
export const QWEN_TTS_VOICES = [
  { id: 'Neil', label: 'Neil', description: 'Professional news anchor', gender: 'male' },
  { id: 'Cherry', label: 'Cherry', description: 'Sunny, friendly, natural', gender: 'female' },
  { id: 'Ethan', label: 'Ethan', description: 'Warm and energetic', gender: 'male' },
  { id: 'Serena', label: 'Serena', description: 'Gentle young woman', gender: 'female' },
  { id: 'Elias', label: 'Elias', description: 'Academic storytelling style', gender: 'female' },
  { id: 'Arthur', label: 'Arthur', description: 'Earthy, time-worn storyteller', gender: 'male' },
  { id: 'Eldric Sage', label: 'Eldric Sage', description: 'Calm, wise elder', gender: 'male' },
  { id: 'Kai', label: 'Kai', description: 'Soothing', gender: 'male' },
  { id: 'Maia', label: 'Maia', description: 'Intellect and gentleness', gender: 'female' },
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
 * Split text into chunks that fit within DashScope's character limit.
 * Splits at sentence boundaries when possible.
 */
export function chunkTextForTTS(text: string, maxChars = 1900): string[] {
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
