/**
 * Higgsfield API client for Studio (ENG-721).
 *
 * A thin fetch wrapper rather than `@higgsfield/client`: the surface we use is five calls, and a
 * raw client keeps the request/response shapes visible where the queue code reads them.
 *
 * Every model endpoint is PAID from the first byte — Kling accepted an empty body and queued a real
 * job during verification. `submit` therefore refuses a request without a prompt, and the
 * `estimate` endpoint (which validates but never enqueues) is the only probe the code may send.
 *
 * Docs: docs.higgsfield.ai — auth is `Authorization: Key <KEY_ID>:<KEY_SECRET>`; requests are
 * async (`request_id` + `status_url`); outputs are kept ~7 days; failed and nsfw are not charged.
 */

const API_BASE = 'https://api.higgsfield.ai'
const DEFAULT_TIMEOUT_MS = 30_000

export type HiggsfieldStatus = 'queued' | 'in_progress' | 'completed' | 'failed' | 'nsfw' | 'canceled'

export interface HiggsfieldSubmitResult {
  requestId: string
  statusUrl: string
  cancelUrl: string
}

export interface HiggsfieldStatusResult {
  status: HiggsfieldStatus
  /** Output URLs in the order Higgsfield returned them (images[] or the single video). */
  outputUrls: string[]
  error: string | null
  raw: Record<string, unknown>
}

export interface HiggsfieldEstimate {
  /** null when the model is metered in a way the endpoint does not price up front (Seedance). */
  usd: number | null
  credits: number | null
  description: string | null
}

export interface HiggsfieldCatalogueModel {
  slug: string
  title: string
  description: string
  outputType: 'image' | 'video'
  operationTypes: string[]
}

export class HiggsfieldError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly kind: 'auth' | 'validation' | 'concurrency' | 'not_found' | 'server' | 'network',
  ) {
    super(message)
    this.name = 'HiggsfieldError'
  }
}

function credentials(): string {
  const raw = (process.env.HIGGSFIELD_API_KEY ?? '').trim()
  if (!raw.includes(':')) {
    throw new HiggsfieldError(
      'HIGGSFIELD_API_KEY must be the key ID and secret joined with a colon (ID:SECRET).',
      0,
      'auth',
    )
  }
  return raw
}

export function isHiggsfieldConfigured(): boolean {
  return (process.env.HIGGSFIELD_API_KEY ?? '').includes(':')
}

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Key ${credentials()}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
  } catch (err) {
    throw new HiggsfieldError(
      err instanceof Error && err.name === 'AbortError'
        ? 'Higgsfield did not answer in time.'
        : `Could not reach Higgsfield: ${err instanceof Error ? err.message : String(err)}`,
      0,
      'network',
    )
  } finally {
    clearTimeout(timer)
  }

  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }

  if (!res.ok) {
    const detail = extractDetail(json) ?? text.slice(0, 300)
    if (res.status === 401 || res.status === 403) throw new HiggsfieldError(detail || 'Invalid credentials', res.status, 'auth')
    if (res.status === 404) throw new HiggsfieldError(detail || 'Not found', res.status, 'not_found')
    if (res.status === 400 && /concurrent/i.test(detail)) throw new HiggsfieldError(detail, res.status, 'concurrency')
    if (res.status === 400 || res.status === 422) throw new HiggsfieldError(detail, res.status, 'validation')
    throw new HiggsfieldError(detail || `Higgsfield answered ${res.status}`, res.status, 'server')
  }
  return json as T
}

function extractDetail(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null
  const detail = (json as { detail?: unknown }).detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((d) => (d && typeof d === 'object' && 'msg' in d ? String((d as { msg: unknown }).msg) : JSON.stringify(d)))
      .join('; ')
  }
  return null
}

/** Submit a generation. The webhook URL rides on the `hf_webhook` query parameter. */
export async function submitGeneration(
  endpoint: string,
  body: Record<string, unknown>,
  webhookUrl?: string,
): Promise<HiggsfieldSubmitResult> {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) {
    throw new HiggsfieldError('Refusing to submit a generation without a prompt.', 0, 'validation')
  }
  const query = webhookUrl ? `?hf_webhook=${encodeURIComponent(webhookUrl)}` : ''
  const res = await request<{ request_id: string; status_url: string; cancel_url: string }>(
    'POST',
    `/${endpoint}${query}`,
    body,
  )
  return { requestId: res.request_id, statusUrl: res.status_url, cancelUrl: res.cancel_url }
}

export function parseStatusPayload(raw: Record<string, unknown>): HiggsfieldStatusResult {
  const status = String(raw.status ?? 'queued') as HiggsfieldStatus
  const outputUrls: string[] = []
  const images = raw.images
  if (Array.isArray(images)) {
    for (const img of images) {
      const url = img && typeof img === 'object' ? (img as { url?: unknown }).url : null
      if (typeof url === 'string') outputUrls.push(url)
    }
  }
  const video = raw.video
  if (video && typeof video === 'object' && typeof (video as { url?: unknown }).url === 'string') {
    outputUrls.push((video as { url: string }).url)
  }
  const error = typeof raw.error === 'string' ? raw.error : null
  return { status, outputUrls, error, raw }
}

export async function getGenerationStatus(requestId: string): Promise<HiggsfieldStatusResult> {
  const raw = await request<Record<string, unknown>>('GET', `/requests/${encodeURIComponent(requestId)}/status`)
  return parseStatusPayload(raw)
}

/** Cancel a queued request. Returns false when Higgsfield refuses because it already started. */
export async function cancelGeneration(requestId: string): Promise<boolean> {
  try {
    await request('POST', `/requests/${encodeURIComponent(requestId)}/cancel`)
    return true
  } catch (err) {
    if (err instanceof HiggsfieldError && (err.kind === 'validation' || err.kind === 'not_found')) return false
    throw err
  }
}

/** Validates the body and prices it. Never enqueues — the only probe the code may send. */
export async function estimateGeneration(endpoint: string, body: Record<string, unknown>): Promise<HiggsfieldEstimate> {
  const res = await request<Record<string, unknown>>('POST', `/estimate/${endpoint}`, body)
  const usd = typeof res.usd === 'string' || typeof res.usd === 'number' ? Number(res.usd) : null
  const credits = typeof res.credits === 'string' || typeof res.credits === 'number' ? Number(res.credits) : null
  const description = typeof res.pricing_description === 'string' ? res.pricing_description : null
  return { usd: usd !== null && Number.isFinite(usd) ? usd : null, credits, description }
}

/** Presigned upload: PUT the bytes, then hand the public URL to a model as image_url. */
export async function uploadInputFile(bytes: Buffer, contentType: string): Promise<string> {
  const res = await request<{ upload_url: string; public_url: string; upload_headers?: Record<string, string> }>(
    'POST',
    '/files/generate-upload-url',
    { content_type: contentType },
  )
  const put = await fetch(res.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': contentType, ...(res.upload_headers ?? {}) },
    body: new Uint8Array(bytes),
  })
  if (!put.ok) {
    throw new HiggsfieldError(`Upload to Higgsfield storage failed (${put.status}).`, put.status, 'server')
  }
  return res.public_url
}

const catalogueCache: { at: number; items: HiggsfieldCatalogueModel[] } = { at: 0, items: [] }
const CATALOGUE_TTL_MS = 60 * 60 * 1000
/**
 * The unfiltered list caps at 78 rows, so the catalogue is assembled from a handful of searches
 * and de-duplicated. Missing families simply do not appear under "More models".
 */
const CATALOGUE_SEARCHES = [
  'seedance', 'kling', 'veo', 'sora', 'grok', 'soul', 'nano', 'wan', 'hailuo', 'minimax',
  'luma', 'runway', 'flux', 'qwen', 'imagen', 'gpt', 'seedream', 'pixverse', 'vidu', 'ltx', 'happy',
]

export async function listCatalogue(): Promise<HiggsfieldCatalogueModel[]> {
  if (Date.now() - catalogueCache.at < CATALOGUE_TTL_MS && catalogueCache.items.length > 0) {
    return catalogueCache.items
  }
  const bySlug = new Map<string, HiggsfieldCatalogueModel>()
  const pages = await Promise.allSettled(
    CATALOGUE_SEARCHES.map((term) =>
      request<{ items?: Array<Record<string, unknown>> }>('GET', `/models?search=${encodeURIComponent(term)}`),
    ),
  )
  for (const page of pages) {
    if (page.status !== 'fulfilled') continue
    for (const item of page.value.items ?? []) {
      const slug = typeof item.slug === 'string' ? item.slug : null
      if (!slug || bySlug.has(slug)) continue
      const outputType = item.output_type === 'image' ? 'image' : 'video'
      bySlug.set(slug, {
        slug,
        title: typeof item.title === 'string' ? item.title : slug,
        description: typeof item.description === 'string' ? item.description : '',
        outputType,
        operationTypes: Array.isArray(item.operation_type) ? item.operation_type.map(String) : [],
      })
    }
  }
  const items = [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug))
  if (items.length > 0) {
    catalogueCache.at = Date.now()
    catalogueCache.items = items
  }
  return items
}
