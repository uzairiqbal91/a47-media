const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions'
const MODEL = 'anthropic/claude-sonnet-4.5'
// For document/image brand analysis — Llama 4 Maverick (high-res vision)
export const VISION_MODEL = 'meta-llama/llama-4-maverick'
// For YouTube frame analysis — Llama 3.2 90B Vision
export const YOUTUBE_VISION_MODEL = 'meta-llama/llama-3.2-90b-vision-instruct'
// For web page URL analysis — Gemini 2.0 Flash (very affordable, fast, great at structured JSON)
export const GEMINI_FLASH_MODEL = 'google/gemini-2.0-flash-001'
// For Perplexity web search pre-pass (enhance prompt context)
export const PERPLEXITY_SONAR_MODEL = 'perplexity/sonar'
// For lightweight classification (topic classifier gate)
export const HAIKU_MODEL = 'anthropic/claude-haiku-4.5'
const MAX_RETRIES = 3
const RETRY_DELAY = 1000 // 1 second

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type VisionContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface OpenRouterVisionMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | VisionContentPart[]
}

interface OpenRouterRequest {
  model: string
  messages: OpenRouterMessage[]
  temperature?: number
  max_tokens?: number
  stream?: boolean
}

interface StreamOptions {
  onChunk?: (chunk: string) => void
  onComplete?: (fullText: string) => void
  onError?: (error: Error) => void
}

/** Non-retryable HTTP status codes (client errors that won't succeed on retry) */
function isNonRetryable(status: number): boolean {
  return status >= 400 && status < 500
}

/**
 * Shared retry + fetch logic for all non-streaming OpenRouter calls.
 * Returns the message content string from the first successful response.
 */
async function callOpenRouterBase(
  payload: object,
  timeout: number,
  label: string,
  maxRetries: number = MAX_RETRIES
): Promise<string> {
  let lastError: Error | null = null

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
          'X-Title': 'Publisher Lens',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeout),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        const err = new Error(`OpenRouter ${label} error: ${response.status} - ${JSON.stringify(errorData)}`)
        // Don't retry 4xx client errors — they will never succeed
        if (isNonRetryable(response.status)) throw err
        throw err
      }

      const data = await response.json()

      if (!data.choices || !data.choices[0] || !data.choices[0].message) {
        throw new Error(`Invalid response format from OpenRouter ${label}`)
      }

      return data.choices[0].message.content
    } catch (error) {
      lastError = error as Error
      console.error(`OpenRouter ${label} attempt ${attempt + 1} failed:`, error)

      // Skip retries on non-retryable errors or last attempt
      if (lastError.message.includes('OpenRouter') && isNonRetryable(parseInt(lastError.message.match(/error: (\d+)/)?.[1] || '0'))) {
        break
      }
      if (attempt < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
      }
    }
  }

  throw new Error(
    `Failed ${label} after ${maxRetries} attempts. ${lastError?.message || ''}`
  )
}

/**
 * Call OpenRouter API with a full messages array (multi-turn).
 * Used by refine-prompt and help/chat routes.
 */
export async function callOpenRouterWithMessages(
  messages: OpenRouterMessage[],
  options: {
    temperature?: number
    maxTokens?: number
    model?: string
    timeout?: number
    responseFormat?: { type: 'json_object' }
  } = {}
): Promise<string> {
  const { temperature = 0.7, maxTokens = 4096, model, timeout = 180_000, responseFormat } = options

  const payload = {
    model: model || MODEL,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(responseFormat && { response_format: responseFormat }),
  }

  return callOpenRouterBase(payload, timeout, 'Messages API')
}

/**
 * Call OpenRouter API with retry logic
 */
export async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
  options: {
    temperature?: number
    maxTokens?: number
    model?: string
    timeout?: number
    responseFormat?: { type: 'json_object' }
    maxRetries?: number
  } = {}
): Promise<string> {
  const { temperature = 0.7, maxTokens = 4096, model, timeout = 180_000, responseFormat, maxRetries } = options

  const payload: OpenRouterRequest & { response_format?: { type: string } } = {
    model: model || MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(responseFormat && { response_format: responseFormat }),
  }

  return callOpenRouterBase(payload, timeout, 'API', maxRetries)
}

/**
 * Call OpenRouter API with streaming
 */
export async function callOpenRouterStream(
  systemPrompt: string,
  userPrompt: string,
  streamOptions: StreamOptions = {},
  options: {
    temperature?: number
    maxTokens?: number
  } = {}
): Promise<ReadableStream> {
  const { temperature = 0.7, maxTokens = 4096 } = options
  const { onChunk, onComplete, onError } = streamOptions

  const payload: OpenRouterRequest = {
    model: MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: true,
  }

  let fullText = ''
  let lastError: Error | null = null

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
          'X-Title': 'Publisher Lens',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(180_000), // 180s timeout for streaming
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(`OpenRouter API error: ${response.status} - ${JSON.stringify(errorData)}`)
      }

      if (!response.body) {
        throw new Error('No response body from OpenRouter')
      }

      // Create a transform stream to process chunks
      const transformStream = new TransformStream({
        async transform(chunk, controller) {
          const text = new TextDecoder().decode(chunk)
          const lines = text.split('\n').filter(line => line.trim() !== '')

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6)

              if (data === '[DONE]') {
                if (onComplete) {
                  onComplete(fullText)
                }
                continue
              }

              try {
                const parsed = JSON.parse(data)
                const content = parsed.choices?.[0]?.delta?.content

                if (content) {
                  fullText += content
                  if (onChunk) {
                    onChunk(content)
                  }
                  controller.enqueue(chunk)
                }
              } catch (e) {
                console.error('Error parsing stream chunk:', e)
              }
            }
          }
        },
      })

      return response.body.pipeThrough(transformStream)
    } catch (error) {
      lastError = error as Error
      console.error(`OpenRouter stream attempt ${attempt + 1} failed:`, error)

      if (onError) {
        onError(lastError)
      }

      // Don't retry on the last attempt
      if (attempt < MAX_RETRIES - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
      }
    }
  }

  throw new Error(
    `Failed to generate content after ${MAX_RETRIES} attempts. Please try again later. ${lastError?.message || ''}`
  )
}

/**
 * Call OpenRouter API for image generation using Gemini 3 Pro Image
 */
const IMAGE_MODEL = 'google/gemini-3-pro-image-preview'

export async function callOpenRouterImageGen(prompt: string, aspectRatio: string = '9:16'): Promise<{
  base64Data: string
  mimeType: string
  textResponse?: string
}> {
  const payload = {
    model: IMAGE_MODEL,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    modalities: ['image', 'text'],
    image_config: { aspect_ratio: aspectRatio },
    stream: false,
  }

  let lastError: Error | null = null

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
          'X-Title': 'Publisher Lens',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120_000), // 120s timeout (image gen can be slow)
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(`OpenRouter Image API error: ${response.status} - ${JSON.stringify(errorData)}`)
      }

      const data = await response.json()

      if (!data.choices || !data.choices[0] || !data.choices[0].message) {
        throw new Error('Invalid response format from OpenRouter Image API')
      }

      const message = data.choices[0].message

      // Extract image from response
      let base64Data = ''
      let mimeType = 'image/png'

      if (message.images && message.images.length > 0) {
        const imageUrl = message.images[0].image_url?.url || ''
        // Format: data:image/png;base64,<data>
        const [header, data64] = imageUrl.split(',')
        base64Data = data64 || ''
        const mimeMatch = header?.match(/data:(.*?);/)
        if (mimeMatch) mimeType = mimeMatch[1]
      }

      if (!base64Data) {
        throw new Error('No image data in OpenRouter response')
      }

      // Extract any text response
      let textResponse: string | undefined
      if (Array.isArray(message.content)) {
        const textParts = message.content.filter((part: any) => part.type === 'text')
        if (textParts.length > 0) {
          textResponse = textParts.map((part: any) => part.text).join('\n')
        }
      } else if (typeof message.content === 'string') {
        textResponse = message.content
      }

      return { base64Data, mimeType, textResponse }
    } catch (error) {
      lastError = error as Error
      console.error(`OpenRouter Image attempt ${attempt + 1} failed:`, error)

      if (attempt < MAX_RETRIES - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
      }
    }
  }

  throw new Error(
    `Failed to generate image after ${MAX_RETRIES} attempts. ${lastError?.message || ''}`
  )
}

/**
 * Parse JSON from AI response with 3-layer fallback.
 * Uses generic overload for gradual type safety migration.
 *
 * Layer 1: Direct JSON.parse (fastest path)
 * Layer 2: Strip markdown fences (```json ... ```)
 * Layer 3: jsonrepair (fixes truncated JSON, missing quotes, trailing commas, extra text)
 *
 * Returns null instead of throwing on truly invalid input.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseAIResponse<T = any>(response: string): T | null {
  const text = response.trim()

  // Layer 1: Direct JSON.parse (fastest path)
  try {
    return JSON.parse(text) as T
  } catch {
    // continue to next layer
  }

  // Layer 2: Strip markdown fences (```json ... ```)
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as T
    } catch {
      // continue to next layer
    }
  }

  // Layer 3: jsonrepair (handles trailing text, missing quotes, truncated JSON, etc.)
  try {
    const { jsonrepair } = require('jsonrepair')
    return JSON.parse(jsonrepair(text)) as T
  } catch {
    // all layers exhausted
  }

  console.error('Failed to parse AI response as JSON after 3-layer fallback')
  console.error('Response (first 500 chars):', text.substring(0, 500))
  return null
}

/**
 * Call OpenRouter API with vision (multimodal) support.
 * Accepts base64-encoded images or image URLs alongside text.
 */
export async function callOpenRouterVision(
  systemPrompt: string,
  images: Array<{ base64: string; mimeType?: string } | { url: string }>,
  userText: string,
  options: {
    temperature?: number
    maxTokens?: number
    model?: string
    timeout?: number
  } = {}
): Promise<string> {
  const { temperature = 0.3, maxTokens = 4096, model, timeout = 180_000 } = options

  const contentParts: VisionContentPart[] = images.map((img) => {
    if ('url' in img) {
      return { type: 'image_url' as const, image_url: { url: img.url } }
    }
    const mime = img.mimeType || 'image/jpeg'
    return { type: 'image_url' as const, image_url: { url: `data:${mime};base64,${img.base64}` } }
  })

  contentParts.push({ type: 'text' as const, text: userText })

  const messages: OpenRouterVisionMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: contentParts },
  ]

  const payload = {
    model: model || VISION_MODEL,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
  }

  return callOpenRouterBase(payload, timeout, 'Vision API')
}
