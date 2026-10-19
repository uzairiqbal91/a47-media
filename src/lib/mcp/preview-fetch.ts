import { tosPublicHostname } from '@/lib/storage/tos-client'

const DEFAULT_TOS_ENDPOINT = 'tos-ap-southeast-1.bytepluses.com'
const MAX_REDIRECTS = 3
const FETCH_TIMEOUT_MS = 15_000

export type PreviewFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

export type AllowlistedPreview =
  | { ok: true; bytes: Buffer; contentType: string | null }
  | { ok: false; reason: 'rejected' | 'too_large' }

/** Base64 length of `byteLength` raw bytes, including padding. */
export function encodedPreviewLength(byteLength: number): number {
  if (byteLength <= 0) return 0
  return 4 * Math.ceil(byteLength / 3)
}

export function fitsEncodedPreviewBudget(byteLength: number, maxBytes: number): boolean {
  return encodedPreviewLength(byteLength) <= maxBytes
}

function configuredSupabaseHost(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!raw) return null
  try {
    return new URL(raw).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return null
  }
}

function tosEndpointHost(): string {
  const raw = process.env.TOS_ENDPOINT?.trim() || DEFAULT_TOS_ENDPOINT
  const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  const host = withoutScheme.split('/')[0]?.split(':')[0]?.toLowerCase().replace(/\.$/, '') ?? ''
  return host
}

/**
 * Origins the gallery iframe may load as images, video, and audio.
 * Same hosts as {@link isAllowedMediaPreviewHost}. Wildcard form is what MCP Apps CSP accepts.
 */
export function mediaPreviewResourceOrigins(): string[] {
  const origins = new Set<string>([
    'https://*.supabase.co',
    'https://*.supabase.in',
  ])
  const configuredRaw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (configuredRaw) {
    try {
      const configured = new URL(configuredRaw)
      if (isAllowedMediaPreviewHost(configured.hostname)) {
        origins.add(`${configured.protocol}//${configured.host}`)
      }
    } catch {
      // Ignore a malformed project URL. The wildcard Supabase origins still apply.
    }
  }
  const tosHost = tosPublicHostname()
  if (tosHost) origins.add(`https://${tosHost}`)
  const endpoint = tosEndpointHost()
  if (endpoint) {
    origins.add(`https://${endpoint}`)
    origins.add(`https://*.${endpoint}`)
  }
  return [...origins].sort()
}

/** Supabase project hosts and this server's TOS object hosts. */
export function isAllowedMediaPreviewHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return false
  if (host.endsWith('.supabase.co') || host.endsWith('.supabase.in')) return true
  const configured = configuredSupabaseHost()
  if (configured && host === configured) return true
  const tosHost = tosPublicHostname()
  if (tosHost && host === tosHost) return true
  const endpoint = tosEndpointHost()
  if (endpoint && (host === endpoint || host.endsWith(`.${endpoint}`))) return true
  return false
}

export function isAllowedMediaPreviewUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!isAllowedMediaPreviewHost(host)) return false
  if (url.protocol === 'https:') return true
  if (url.protocol !== 'http:') return false
  const configured = configuredSupabaseHost()
  return configured === host && (host === 'localhost' || host === '127.0.0.1')
}

async function readCapped(response: Response, maxBytes: number): Promise<Buffer | 'too_large' | 'rejected'> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    return 'too_large'
  }
  const reader = response.body?.getReader()
  if (!reader) {
    try {
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.byteLength > maxBytes) return 'too_large'
      if (bytes.byteLength === 0) return 'rejected'
      return bytes
    } catch {
      return 'rejected'
    }
  }

  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      if (total + value.byteLength > maxBytes) {
        await reader.cancel()
        return 'too_large'
      }
      chunks.push(value)
      total += value.byteLength
    }
  } catch {
    await reader.cancel().catch(() => undefined)
    return 'rejected'
  }
  if (total === 0) return 'rejected'
  return Buffer.concat(chunks, total)
}

function redirectLocation(current: string, response: Response): string | null {
  const location = response.headers.get('location')
  if (!location) return null
  try {
    return new URL(location, current).toString()
  } catch {
    return null
  }
}

function isRedirect(status: number): boolean {
  switch (status) {
    case 301:
    case 302:
    case 303:
    case 307:
    case 308:
      return true
    default:
      return false
  }
}

/**
 * Download a preview from our storage hosts only.
 * Stops at `maxBytes` even when content-length is missing, and will not follow a redirect off the allowlist.
 */
export async function readAllowlistedPreview(
  url: string,
  options: {
    fetchImpl?: PreviewFetch
    maxBytes: number
    accept: string
  },
): Promise<AllowlistedPreview> {
  const fetchImpl = options.fetchImpl ?? fetch
  let current = url.trim()
  if (!current) return { ok: false, reason: 'rejected' }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowedMediaPreviewUrl(current)) return { ok: false, reason: 'rejected' }
    let response: Response
    try {
      response = await fetchImpl(current, {
        redirect: 'manual',
        headers: { accept: options.accept },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
    } catch {
      return { ok: false, reason: 'rejected' }
    }

    if (isRedirect(response.status)) {
      const next = redirectLocation(current, response)
      await response.body?.cancel().catch(() => undefined)
      if (!next || hop === MAX_REDIRECTS) return { ok: false, reason: 'rejected' }
      current = next
      continue
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, reason: 'rejected' }
    }

    const body = await readCapped(response, options.maxBytes)
    if (body === 'too_large') return { ok: false, reason: 'too_large' }
    if (body === 'rejected') return { ok: false, reason: 'rejected' }
    return { ok: true, bytes: body, contentType: response.headers.get('content-type') }
  }

  return { ok: false, reason: 'rejected' }
}
