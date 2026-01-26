const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions'
const MODEL = 'anthropic/claude-sonnet-4.5'
const MAX_RETRIES = 3
const RETRY_DELAY = 1000 // 1 second

interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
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

/**
 * Call OpenRouter API with retry logic
 */
export async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
  options: {
    temperature?: number
    maxTokens?: number
  } = {}
): Promise<string> {
  const { temperature = 0.7, maxTokens = 4096 } = options

  const payload: OpenRouterRequest = {
    model: MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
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
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(`OpenRouter API error: ${response.status} - ${JSON.stringify(errorData)}`)
      }

      const data = await response.json()

      if (!data.choices || !data.choices[0] || !data.choices[0].message) {
        throw new Error('Invalid response format from OpenRouter')
      }

      return data.choices[0].message.content
    } catch (error) {
      lastError = error as Error
      console.error(`OpenRouter attempt ${attempt + 1} failed:`, error)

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
 * Parse JSON from AI response (handles markdown code blocks)
 */
export function parseAIResponse(response: string): any {
  // Remove markdown code blocks if present
  let cleaned = response.trim()

  // Remove ```json and ``` markers
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7)
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3)
  }

  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3)
  }

  cleaned = cleaned.trim()

  try {
    return JSON.parse(cleaned)
  } catch (error) {
    console.error('Failed to parse AI response as JSON:', error)
    console.error('Response:', cleaned)
    throw new Error('AI returned invalid JSON format')
  }
}
