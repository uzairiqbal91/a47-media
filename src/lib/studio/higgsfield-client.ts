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
/** A 25 MB reference picture over a slow link; the PUT had no bound before ENG-835. */
const UPLOAD_TIMEOUT_MS = 60_000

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

/**
 * Connection failures that happen before a byte of the request is sent, so repeating the request
 * cannot duplicate anything. A timeout or a dropped socket is different: the body may have landed.
 */
const PRE_SEND_ERROR_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])

export class HiggsfieldError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly kind: 'auth' | 'credits' | 'validation' | 'concurrency' | 'not_found' | 'unavailable' | 'server' | 'network' | 'unreachable' | 'unreadable',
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
  // Outside the try: a missing key is configuration, not a request that may have been sent.
  const authorization = `Key ${credentials()}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res: Response
  let text: string
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
    // Inside the timeout: a reply whose body never finishes arriving is as ambiguous as no reply.
    text = await res.text()
  } catch (err) {
    const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code
    if (typeof code === 'string' && PRE_SEND_ERROR_CODES.has(code)) {
      throw new HiggsfieldError(`Could not reach Higgsfield (${code}).`, 0, 'unreachable')
    }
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

  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }

  if (!res.ok) {
    const detail = extractDetail(json) ?? text.slice(0, 300)
    if (res.status === 402 || (res.status === 403 && /credit|balance|fund/i.test(detail))) throw new HiggsfieldError(detail || 'Payment required', res.status, 'credits')
    if (res.status === 401 || res.status === 403) throw new HiggsfieldError(detail || 'Invalid credentials', res.status, 'auth')
    if (res.status === 404) throw new HiggsfieldError(detail || 'Not found', res.status, 'not_found')
    if (res.status === 429 || (res.status === 400 && /concurrent/i.test(detail))) throw new HiggsfieldError(detail || 'Too many requests', res.status, 'concurrency')
    if (res.status === 400 || res.status === 422) throw new HiggsfieldError(detail, res.status, 'validation')
    // Higgsfield's error table (docs/concepts/errors, read 2026-09-26): 423 "model is temporarily
    // blocked", 503 "model is disabled or not ready". Both refuse the request before it exists (ENG-836).
    // A 503 counts only in Higgsfield's own JSON naming the model: a proxy's bare 503 may come after
    // the job was queued, so it stays ambiguous.
    const modelRefusal = /\bmodel\b/i.test(extractDetail(json) ?? '')
    if (res.status === 423 || (res.status === 503 && modelRefusal)) throw new HiggsfieldError(detail || 'Model unavailable', res.status, 'unavailable')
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

/**
 * True when a failed {@link submitGeneration} may still have created a paid request: a timeout or
 * dropped connection after the body was sent, a 5xx, or a success reply we could not read.
 * Higgsfield takes no idempotency key and says not to repeat a generation POST after an ambiguous
 * failure, so such a job must be observed (its webhook still names our job) or escalated, never
 * sent again. An unlisted 4xx is a refusal, not an acceptance, except 408 (a gateway timed out). A 503
 * whose JSON names the model is Higgsfield's documented "model disabled or not ready" refusal
 * (`unavailable`), so it is not here; any other 503 is.
 */
export function isAmbiguousSubmitFailure(err: unknown): boolean {
  if (!(err instanceof HiggsfieldError)) return false
  return err.kind === 'network' || err.kind === 'unreadable' || (err.kind === 'server' && (err.status >= 500 || err.status === 408))
}

/**
 * Submit a generation. The webhook URL rides on the `hf_webhook` query parameter.
 * A missing prompt is refused unless `allowMissingPrompt` is set AND the body carries an
 * https video_url. An empty POST once queued a paid Kling job; that guard stays the default.
 */
export async function submitGeneration(
  endpoint: string,
  body: Record<string, unknown>,
  webhookUrl?: string,
  options?: { allowMissingPrompt?: boolean },
): Promise<HiggsfieldSubmitResult> {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  const videoUrl = typeof body.video_url === 'string' ? body.video_url : ''
  if (!prompt && !(options?.allowMissingPrompt && videoUrl.startsWith('https://'))) {
    throw new HiggsfieldError('Refusing to submit a generation without a prompt.', 0, 'validation')
  }
  const query = webhookUrl ? `?hf_webhook=${encodeURIComponent(webhookUrl)}` : ''
  const res = await request<{ request_id?: unknown; status_url?: unknown; cancel_url?: unknown } | null>(
    'POST',
    `/${endpoint}${query}`,
    body,
  )
  if (!res || typeof res.request_id !== 'string' || !res.request_id) {
    throw new HiggsfieldError('Higgsfield accepted the request but its reply had no request id.', 200, 'unreadable')
  }
  return { requestId: res.request_id, statusUrl: String(res.status_url ?? ''), cancelUrl: String(res.cancel_url ?? '') }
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

export async function getGenerationStatus(requestId: string, timeoutMs?: number): Promise<HiggsfieldStatusResult> {
  const raw = await request<Record<string, unknown>>('GET', `/requests/${encodeURIComponent(requestId)}/status`, undefined, timeoutMs)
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
  let put: Response
  try {
    put = await fetch(res.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': contentType, ...(res.upload_headers ?? {}) },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    })
  } catch (err) {
    // Storage, not a generation: nothing is charged. It fails this job rather than holding the line.
    throw new HiggsfieldError(`Upload to Higgsfield storage did not finish: ${err instanceof Error ? err.message : String(err)}`, 0, 'server')
  }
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
