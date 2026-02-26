/**
 * DashScope wan2.6-image text-to-image client for Next.js.
 * Ported from worker/pipeline/text-to-image.ts for server-side use.
 * Uses SSE streaming endpoint to generate editorial storyboard images.
 */

const DASHSCOPE_BASE = 'https://dashscope-intl.aliyuncs.com/api/v1'
const T2I_ENDPOINT = '/services/aigc/multimodal-generation/generation'
const T2I_MODEL = 'wan2.6-image'

const STORYBOARD_PROMPT_PREFIX =
  'Photorealistic editorial news photography, cinematic composition, natural lighting, high detail, sharp focus, '
const STORYBOARD_PROMPT_SUFFIX =
  ', professional journalism, no text overlay, no watermark'
const T2I_NEGATIVE_PROMPT =
  'blurry, cartoon, illustration, watermark, text, logo, ugly, deformed, low quality, oversaturated, artificial lighting, over-sharpened, extra limbs, extra fingers, mutated hands'

/** Enrich a beat's visual_description with shot type context */
export function buildStoryboardPrompt(visualDescription: string, shotType?: string): string {
  const shotPrefix = shotType ? `${shotType} shot, ` : ''
  return `${STORYBOARD_PROMPT_PREFIX}${shotPrefix}${visualDescription}${STORYBOARD_PROMPT_SUFFIX}`
}

/** Parse SSE response to extract image URL */
function extractImageUrlFromSSE(responseText: string): string {
  const lines = responseText.split('\n')
  let imageUrl = ''

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line === 'data: [DONE]' || line.startsWith(':')) continue

    const jsonStr = line.startsWith('data:') ? line.slice(5).trim() : line
    if (!jsonStr || jsonStr === '[DONE]') continue

    try {
      const event = JSON.parse(jsonStr)
      const choices = event.output?.choices
      if (Array.isArray(choices)) {
        for (const choice of choices) {
          const content = choice?.message?.content
          if (Array.isArray(content)) {
            for (const item of content) {
              if (item.image) {
                imageUrl = item.image
              }
            }
          }
        }
      }
    } catch {
      // Skip unparseable SSE chunks
    }
  }

  return imageUrl
}

/**
 * Generate a single storyboard image via DashScope wan2.6-image SSE.
 * Returns the DashScope-hosted image URL (temporary, ~24h expiry).
 */
export async function generateStoryboardImage(
  prompt: string,
  width: number = 1440,
  height: number = 1080,
): Promise<string> {
  const apiKey = process.env.DASHSCOPE_API_KEY
  if (!apiKey) {
    throw new Error('DASHSCOPE_API_KEY not configured')
  }

  const sizeStr = `${width}*${height}`

  const payload = {
    model: T2I_MODEL,
    input: {
      messages: [
        {
          role: 'user',
          content: [
            { text: `${prompt}\n\nNegative prompt: ${T2I_NEGATIVE_PROMPT}` },
          ],
        },
      ],
    },
    parameters: {
      enable_interleave: true,
      stream: true,
      max_images: 1,
      size: sizeStr,
    },
  }

  const response = await fetch(`${DASHSCOPE_BASE}${T2I_ENDPOINT}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'X-DashScope-SSE': 'enable',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(180_000),
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => 'unknown')
    throw new Error(`DashScope T2I failed (${response.status}): ${errorText.slice(0, 200)}`)
  }

  const responseText = await response.text()
  const imageUrl = extractImageUrlFromSSE(responseText)

  if (!imageUrl) {
    throw new Error('No image URL in DashScope T2I SSE response')
  }

  return imageUrl
}
