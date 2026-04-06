/**
 * OpenAI Sora 2 Video Generation via OpenRouter.
 * Uses OpenRouter's /api/v1/videos endpoint (proxies to OpenAI Sora).
 * Falls back to direct OpenAI API if OPENAI_API_KEY is set.
 */

const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY
const OPENAI_KEY = process.env.OPENAI_API_KEY

// OpenRouter proxies the OpenAI videos API
const OPENROUTER_VIDEOS_URL = 'https://openrouter.ai/api/v1/videos'
const OPENAI_VIDEOS_URL = 'https://api.openai.com/v1/videos'

function getConfig(): { baseUrl: string; apiKey: string } {
  if (OPENROUTER_KEY) {
    return { baseUrl: OPENROUTER_VIDEOS_URL, apiKey: OPENROUTER_KEY }
  }
  if (OPENAI_KEY) {
    return { baseUrl: OPENAI_VIDEOS_URL, apiKey: OPENAI_KEY }
  }
  throw new Error('No API key configured for Sora (need OPENROUTER_API_KEY or OPENAI_API_KEY)')
}

export type SoraModel = 'openai/sora-2' | 'openai/sora-2-pro'

export interface SoraOptions {
  model?: SoraModel
  size?: string        // e.g. '720x1280' (vertical), '1920x1080' (landscape)
  seconds?: number     // 4-20
  imageUrl?: string    // I2V: reference image URL
}

/** Check if Sora video generation is configured */
export function isSoraConfigured(): boolean {
  return !!(OPENROUTER_KEY || OPENAI_KEY)
}

/** Submit a video generation job. Returns the video ID for polling. */
export async function submitSoraJob(
  prompt: string,
  options: SoraOptions = {},
): Promise<string> {
  const { baseUrl, apiKey } = getConfig()

  const {
    model = 'openai/sora-2',
    size = '720x1280',
    seconds = 6,
    imageUrl,
  } = options

  const body: Record<string, unknown> = {
    model,
    prompt: prompt.trim(),
    size,
    seconds: String(seconds),
  }

  // Image-to-video: pass as input_reference
  if (imageUrl) {
    body.input_reference = [{ type: 'image_url', image_url: { url: imageUrl } }]
  }

  console.log(`[Sora] Submitting video job: model=${model}, size=${size}, seconds=${seconds}, i2v=${!!imageUrl}, via=${baseUrl.includes('openrouter') ? 'OpenRouter' : 'OpenAI'}`)

  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      ...(baseUrl.includes('openrouter') ? { 'HTTP-Referer': 'https://a47.media' } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => 'Unknown error')
    throw new Error(`Sora API error ${res.status}: ${errText.slice(0, 300)}`)
  }

  const data = await res.json()
  const videoId = data.id
  if (!videoId) throw new Error('No video ID in Sora response')

  console.log(`[Sora] Video job submitted: ${videoId}`)
  return videoId
}

/** Poll a Sora video job for status. */
export async function pollSoraJob(videoId: string): Promise<{
  status: 'queued' | 'in_progress' | 'completed' | 'failed'
  videoUrl?: string
  errorMessage?: string
}> {
  const { baseUrl, apiKey } = getConfig()

  const res = await fetch(`${baseUrl}/${encodeURIComponent(videoId)}`, {
    headers: {
      'Authorization': `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => 'Unknown')
    throw new Error(`Sora poll failed: ${res.status} ${errText.slice(0, 200)}`)
  }

  const data = await res.json()
  const status = data.status as string

  if (status === 'completed') {
    // Video content is available at /content endpoint
    // Some providers return the URL directly in the response
    const videoUrl = data.video_url || data.url || `${baseUrl}/${encodeURIComponent(videoId)}/content`
    return { status: 'completed', videoUrl }
  }

  if (status === 'failed') {
    return {
      status: 'failed',
      errorMessage: data.error?.message || data.failure_reason || 'Video generation failed',
    }
  }

  // queued or in_progress
  return { status: status as 'queued' | 'in_progress' }
}

/**
 * Download video content from Sora and return as a Buffer.
 * Required because Sora content URLs need auth headers.
 */
export async function downloadSoraVideo(videoId: string): Promise<Buffer> {
  const { baseUrl, apiKey } = getConfig()

  const res = await fetch(`${baseUrl}/${encodeURIComponent(videoId)}/content`, {
    headers: {
      'Authorization': `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(60_000),
  })

  if (!res.ok) {
    throw new Error(`Sora download failed: ${res.status}`)
  }

  return Buffer.from(await res.arrayBuffer())
}
