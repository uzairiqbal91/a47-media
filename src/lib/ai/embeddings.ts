/**
 * Embedding generation via OpenRouter API.
 * Reuses the existing OPENROUTER_API_KEY — no new credentials needed.
 */

import { nowMs, parseOpenRouterUsage, recordAiUsage, shortError } from './usage-meter'

const OPENROUTER_EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings'
const EMBEDDING_MODEL = 'openai/text-embedding-3-small' // Native output: 1536 dimensions

interface EmbeddingResponseItem {
  index: number
  embedding: number[]
  object: string
}

/**
 * Generate embeddings for a single text string. `tag` is the job, as `ai_call_usage.tag` (ENG-1609).
 */
export async function generateEmbedding(text: string, tag?: string): Promise<number[]> {
  const results = await generateEmbeddings([text], tag)
  return results[0]
}

/**
 * Generate embeddings for multiple text strings in a single API call.
 * OpenRouter supports batched embedding requests.
 */
export async function generateEmbeddings(texts: string[], tag?: string): Promise<number[][]> {
  if (texts.length === 0) return []

  // Bound the call so a slow (not down) endpoint can't burn the whole cron budget — matches the
  // timeout discipline elsewhere (ai-video-providers, poll-postforme, feed-ingest). AbortSignal
  // rejects the fetch, which the feed-embed cron now treats as a transient, retryable failure.
  const started = nowMs()
  const meterBase = { label: 'embeddings', tag: tag ?? null, requestedModel: EMBEDDING_MODEL }
  let response: Response
  try {
    response = await fetch(OPENROUTER_EMBEDDINGS_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
        'X-Title': 'Publisher Lens',
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: texts,
      }),
      signal: AbortSignal.timeout(60_000),
    })
  } catch (error) {
    recordAiUsage({ ...meterBase, status: 'error', errorMessage: shortError(error), durationMs: nowMs() - started })
    throw error
  }

  if (!response.ok) {
    const status = response.status
    console.error('Embedding API error:', status)
    recordAiUsage({ ...meterBase, status: 'error', httpStatus: status, errorMessage: `HTTP ${status}`, durationMs: nowMs() - started })
    throw new Error(`Embedding API error: ${status}`)
  }

  const data = await response.json()

  if (!data.data || !Array.isArray(data.data)) {
    recordAiUsage({ ...meterBase, status: 'error', httpStatus: response.status, errorMessage: 'Invalid embedding response format', durationMs: nowMs() - started })
    throw new Error('Invalid embedding response format')
  }
  const parsedUsage = parseOpenRouterUsage(data.usage)
  recordAiUsage({
    ...meterBase,
    status: 'ok',
    httpStatus: response.status,
    durationMs: nowMs() - started,
    returnedModel: typeof data.model === 'string' ? data.model : null,
    promptTokens: parsedUsage?.promptTokens,
    costUsd: parsedUsage?.costUsd,
    requestId: typeof data.id === 'string' ? data.id : null,
  })

  // Sort by index to ensure correct order
  const sorted = (data.data as EmbeddingResponseItem[]).sort((a, b) => a.index - b.index)
  return sorted.map((item) => item.embedding)
}

/**
 * Generate embeddings in batches to avoid API limits.
 * Processes chunks in groups of `batchSize`.
 */
export async function generateEmbeddingsBatched(
  texts: string[],
  batchSize: number = 20,
  tag?: string,
): Promise<number[][]> {
  const allEmbeddings: number[][] = []

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize)
    const embeddings = await generateEmbeddings(batch, tag)
    allEmbeddings.push(...embeddings)
  }

  return allEmbeddings
}
