import { promises as dns, lookup as dnsLookupCb, type LookupAddress, type LookupOptions } from 'node:dns'
import { Agent } from 'undici'
import { mcImageLinksDisabled, mcImageObjectOf } from '@/lib/storage/mc-image-object'

/**
 * SSRF defence: never fetch a URL that resolves somewhere private.
 *
 * Relocated verbatim out of the Brand RAG directory, which is being torn down. This is the
 * one thing in there that must NOT die with it — `reels/from-url` and the URL extractor both
 * fetch attacker-supplied URLs, and this is what stops them reaching 169.254.169.254 (the
 * cloud metadata endpoint), localhost, or an internal RFC1918 host.
 *
 * The important subtlety, and the reason `safeFetch` exists rather than a bare
 * `validateExternalURL` + `fetch`: validating a hostname and THEN fetching it is a TOCTOU
 * hole. A public hostname can resolve to a private address, and a public URL can 302 to one.
 * So the check runs against the RESOLVED addresses, and again on every redirect hop.
 * (See `docs/solutions/security-issues/ssrf-validate-then-fetch-dns-redirect-toctou.md`.)
 */


interface ExtractionResult {
  text: string
  metadata: Record<string, unknown>
}

export const MAX_URL_BODY_SIZE = 5 * 1024 * 1024 // 5 MB
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024 // 5 MB — cap image downloads

const BLOCKED_SOCIAL_HOSTNAMES = ['tiktok.com']

// Only Instagram and Facebook are supported for social extraction
const SOCIAL_PLATFORMS: Record<string, string> = {
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'fb.com': 'Facebook',
}

/** Block private/internal IPs to prevent SSRF */
export function validateExternalURL(url: string): void {
  const parsed = new URL(url)

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported')
  }

  const hostname = parsed.hostname.toLowerCase()
  const blockedPatterns = [
    /^localhost$/,            // localhost
    /^127\./,                 // IPv4 loopback
    /^10\./,                  // RFC 1918 Class A
    /^172\.(1[6-9]|2\d|3[01])\./, // RFC 1918 Class B
    /^192\.168\./,            // RFC 1918 Class C
    /^169\.254\./,            // Link-local
    /^\[?::1\]?$/,            // IPv6 loopback
    /^\[?::ffff:/i,           // IPv4-mapped IPv6
    /^\[?fe80:/i,             // IPv6 link-local
    /^\[?fc00:/i,             // IPv6 unique local
    /^\[?fd[0-9a-f]{2}:/i,   // IPv6 unique local (fd00::/8)
    /^\[?::(?:\]|$)/,         // IPv6 unspecified
    /^0\./,                   // 0.0.0.0/8
    /^0x/i,                   // Hex-encoded IP
    /^\d+$/,                  // Decimal-encoded IP
    /^metadata\./i,           // Cloud metadata endpoints
  ]

  if (blockedPatterns.some(p => p.test(hostname))) {
    throw new Error('Internal or private URLs are not allowed')
  }
}

/**
 * True if a resolved IP address (from DNS) is in a private/loopback/link-local/reserved range.
 * `validateExternalURL` only pattern-matches the literal hostname string, so a public hostname
 * that DNS-resolves to a private IP (e.g. `attacker.com` → 127.0.0.1) slips past it — this is the
 * check applied to the ACTUAL resolved addresses (issue #296). Malformed input fails closed (block).
 */
export function isPrivateIpAddress(ip: string): boolean {
  const addr = ip.toLowerCase().trim()
  // IPv4, or an IPv4-mapped IPv6 address (::ffff:127.0.0.1) → check the embedded v4.
  const mapped = addr.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  const v4 = mapped ? mapped[1] : (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(addr) ? addr : null)
  if (v4) {
    const p = v4.split('.').map(Number)
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true
    const [a, b] = p
    if (a === 10 || a === 127 || a === 0) return true          // private-A / loopback / "this host"
    if (a === 169 && b === 254) return true                     // link-local (incl. cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true            // private-B
    if (a === 192 && b === 168) return true                     // private-C
    if (a === 100 && b >= 64 && b <= 127) return true           // CGNAT (100.64.0.0/10)
    if (a >= 224) return true                                   // multicast / reserved
    return false
  }
  // IPv6 (contains a colon): block loopback / unspecified / IPv4-mapped / link-local / ULA
  // (fc00::/7 = fc/fd prefixes); a well-formed public IPv6 is allowed.
  if (addr.includes(':')) {
    if (addr === '::1' || addr === '::' || addr.startsWith('::ffff:')) return true
    if (addr.startsWith('fe80:') || addr.startsWith('fc') || addr.startsWith('fd')) return true
    // NAT64 (RFC 6052 well-known `64:ff9b::/96` and RFC 8215 local-use `64:ff9b:1::/48`): the low 32
    // bits embed an IPv4 address a NAT64 gateway translates to. On a host with NAT64, `64:ff9b::7f00:1`
    // reaches 127.0.0.1 while presenting as a "public" IPv6 — so both the per-hop DNS check and the
    // connect-time lookup would pass it. Block the whole prefix; we never legitimately fetch via NAT64.
    if (addr.startsWith('64:ff9b:')) return true
    return false
  }
  // Anything that is neither a well-formed IPv4 nor an IPv6 literal is not a resolvable public
  // address — fail closed (block). isPrivateIpAddress only ever receives DNS-resolved IPs, so this
  // is defense in depth against a malformed/garbage value slipping through as "allowed".
  return true
}

/** Why safeFetch stopped before completing a request. Ordinary HTTP failures are not this. */
export type SafeFetchRefusalReason = 'private_address' | 'blocked_port' | 'connect_time'

/**
 * A URL safeFetch will not fetch and will not hand to another reader: a private host or
 * resolved address, a blocked port, or a connect-time private address (a DNS rebind).
 */
export class SafeFetchRefusal extends Error {
  readonly safeFetchRefusal = true as const
  readonly name = 'SafeFetchRefusal'
  constructor(message: string, readonly reason: SafeFetchRefusalReason) {
    super(message)
  }
}

export function isSafeFetchRefusal(error: unknown): error is SafeFetchRefusal {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    if (current instanceof SafeFetchRefusal) return true
    if ((current as { safeFetchRefusal?: unknown }).safeFetchRefusal === true) return true
    const message = current instanceof Error ? current.message : ''
    if (/private address at connect time/i.test(message)) return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

/**
 * Validate a URL string AND its DNS resolution before a server-side fetch. Combines the sync
 * hostname-pattern check with a DNS lookup that rejects if ANY resolved address is private —
 * closing the `public-hostname → private-IP` bypass that `validateExternalURL` alone misses.
 */
export async function assertUrlSafeToFetch(url: string): Promise<void> {
  try {
    validateExternalURL(url)
  } catch (error) {
    throw new SafeFetchRefusal(
      error instanceof Error ? error.message : 'Internal or private URLs are not allowed',
      'private_address',
    )
  }
  const hostname = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')
  let addresses: { address: string }[]
  try {
    addresses = await dns.lookup(hostname, { all: true })
  } catch {
    throw new SafeFetchRefusal('Internal or private URLs are not allowed', 'private_address')
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIpAddress(a.address))) {
    throw new SafeFetchRefusal('Internal or private URLs are not allowed', 'private_address')
  }
}

/** True when the host and every resolved address are public. A refusal is not a URL to send onward. */
export async function urlSafeToFetch(url: string): Promise<boolean> {
  try {
    await assertUrlSafeToFetch(url)
    return true
  } catch {
    return false
  }
}

/**
 * True when this address is private, or DNS resolved it to a private address.
 * A name that does not resolve is not itself a private address: the caller still
 * must not treat a vendor's landing URL as safe without {@link urlSafeToFetch}.
 */
export async function isPrivateFetchTarget(url: string): Promise<boolean> {
  try {
    validateExternalURL(url)
  } catch {
    return true
  }
  const hostname = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')
  let addresses: { address: string }[]
  try {
    addresses = await dns.lookup(hostname, { all: true })
  } catch {
    return false
  }
  return addresses.length === 0 || addresses.some((address) => isPrivateIpAddress(address.address))
}

/** Cap on redirect hops a safe fetch will follow (each re-validated). */
const MAX_SAFE_REDIRECTS = 8

/**
 * Opt-in extras for {@link safeFetch}. Every field is optional and OFF by default, so every
 * pre-existing caller — which passes no third argument at all — behaves byte-for-byte as before.
 */
export interface SafeFetchOptions {
  /**
   * Close the DNS-rebinding window this module documents as out of scope (KTD13). The per-hop
   * `assertUrlSafeToFetch` resolves the hostname and rejects a private IP, but between that check
   * and the socket connect `fetch` RE-resolves the name — an attacker who controls the domain, its
   * TTL, and the retry cadence can answer "public" for the check and "127.0.0.1" for the connect.
   *
   * When true, a shared `undici` Agent is installed whose connector `lookup` runs
   * `isPrivateIpAddress` at CONNECT time and refuses a private resolved address. undici still
   * connects to the resolved IP with the original hostname as SNI/Host, so TLS is unaffected and
   * there is no IP-pinning breakage. Only callers fetching attacker-CONTROLLED domains (the source
   * verifier) need this; operator-typed URLs do not, so it stays opt-in.
   */
  connectTimeIpCheck?: boolean
  /**
   * Sink for the FINAL resolved URL after every redirect hop has been followed and SSRF-checked.
   * A constructed `Response` cannot carry a `url`, and this function follows redirects MANUALLY, so
   * the final hop is otherwise invisible to the caller. The source verifier needs it for the
   * final-host social denylist and for persistence (R23). Called exactly once, just before return.
   */
  onFinalUrl?: (finalUrl: string) => void
  /**
   * Extra gate run on every hop, including the first, BEFORE DNS and BEFORE the request.
   * Throw to refuse that hop. `onFinalUrl` is too late for an allowlist: the off-list request
   * would already have been sent. A throw here means the disallowed hop is never fetched.
   */
  assertHopUrl?: (url: string) => void
  /**
   * Cap on redirect hops for THIS call, at most {@link MAX_SAFE_REDIRECTS}. Omitted keeps the
   * module default, so every pre-existing caller is unchanged.
   *
   * `0` means "do not follow a redirect at all", and it exists because {@link onFinalUrl} cannot
   * express that: it fires only once the FINAL response is in hand, so a caller enforcing a host
   * ALLOWLIST on the final URL has already issued the off-allowlist request by the time it is told
   * where it ended up. A direct-CDN download (ENG-535: Apify hands back a direct media URL) has no
   * legitimate redirect, so refusing one outright is both correct and the only order in which the
   * allowlist actually gates the fetch.
   */
  maxRedirects?: number
}

/**
 * Connector-level lookup that rejects a hostname resolving to a private/reserved IP AT CONNECT
 * time. undici's connector calls this with node:dns.lookup's contract; it may hand back a single
 * address (`callback(err, address, family)`) or an array when `options.all` is set — handle both.
 */
function connectTimeLookup(
  hostname: string,
  options: LookupOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family: number) => void,
): void {
  dnsLookupCb(hostname, options, (err, address, family) => {
    if (err) return callback(err, address as string, family)
    const addrs = Array.isArray(address)
      ? (address as LookupAddress[]).map((a) => a.address)
      : [address as string]
    if (addrs.length === 0 || addrs.some((a) => isPrivateIpAddress(a))) {
      return callback(
        new SafeFetchRefusal('Blocked: hostname resolved to a private address at connect time', 'connect_time'),
        [] as LookupAddress[],
        0,
      )
    }
    callback(null, address as string | LookupAddress[], family)
  })
}

/**
 * A single shared Agent for connect-time-checked fetches. The lookup is pure (it only reads the
 * resolved IPs), so one process-wide Agent is correct AND leak-free — a per-call Agent would linger
 * un-closed because the caller reads the Response body after `safeFetch` returns.
 */
let connectCheckDispatcher: Agent | undefined
function getConnectCheckDispatcher(): Agent {
  if (!connectCheckDispatcher) {
    // Cast: undici's LookupFunction type is stricter than the wrapper we can express cleanly here;
    // the runtime contract (node:dns.lookup shape) is honoured by connectTimeLookup above.
    connectCheckDispatcher = new Agent({ connect: { lookup: connectTimeLookup as never } })
  }
  return connectCheckDispatcher
}

/**
 * SSRF-safe replacement for a redirect-following `fetch` of a user-supplied URL. The default
 * `fetch` follows redirects transparently, so a public URL that 302s to `http://169.254.169.254/…`
 * defeats a validate-then-fetch guard (TOCTOU). This follows redirects MANUALLY, re-running the
 * full URL+DNS safety check on every hop (issue #296).
 *
 * Residual (documented): between the DNS check and the socket connect, `fetch` re-resolves the
 * hostname, leaving a narrow DNS-rebinding window. Fully closing it needs IP-pinned connections
 * (breaks TLS SNI with plain fetch) and is out of scope here — this closes the redirect + resolved-
 * IP bypasses, which are the reachable ones. The optional `connectTimeIpCheck` (KTD13) closes the
 * remaining window for callers fetching attacker-controlled domains.
 */
export async function safeFetch(
  url: string,
  init: RequestInit,
  options?: SafeFetchOptions,
): Promise<Response> {
  // `dispatcher` is an undici-only field absent from the DOM RequestInit type; attach it through a
  // Record cast so it passes through at runtime without widening the public signature.
  const dispatcher = options?.connectTimeIpCheck ? getConnectCheckDispatcher() : undefined
  warnIfStoredPictureByPublicLink(url)

  const hopLimit = Math.min(options?.maxRedirects ?? MAX_SAFE_REDIRECTS, MAX_SAFE_REDIRECTS)
  let current = url
  for (let hop = 0; hop <= hopLimit; hop++) {
    options?.assertHopUrl?.(current)
    await assertUrlSafeToFetch(current)
    // Per-hop port allowlist for the hostile-URL posture. `assertUrlSafeToFetch` validates the host
    // and its resolved IPs but NOT the port, so a candidate can 302 to `http://public-host:6379/`
    // (Redis) etc. and we would issue a blind server-side connect to an arbitrary public TCP port on
    // an INTERMEDIATE hop — before any final-URL port re-check the caller does. Gated on the same
    // opt-in flag as the connect-time IP check so pre-existing callers that fetch non-standard ports
    // are unaffected; only attacker-controlled-URL callers (the source verifier) restrict to 80/443.
    if (options?.connectTimeIpCheck) {
      const port = (() => { try { return new URL(current).port } catch { return '' } })()
      if (port && port !== '80' && port !== '443') {
        throw new SafeFetchRefusal('Blocked: disallowed port on a hostile-URL fetch (only 80/443 permitted)', 'blocked_port')
      }
    }
    const fetchInit: Record<string, unknown> = { ...init, redirect: 'manual' }
    if (dispatcher) fetchInit.dispatcher = dispatcher
    let res: Response
    try {
      res = await fetch(current, fetchInit as RequestInit)
    } catch (error) {
      if (isSafeFetchRefusal(error)) {
        throw error instanceof SafeFetchRefusal
          ? error
          : new SafeFetchRefusal('Blocked: hostname resolved to a private address at connect time', 'connect_time')
      }
      throw error
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) {
        options?.onFinalUrl?.(current)
        return res
      }
      // Release the redirect response's body before moving on (or before the loop ends and this
      // function throws) — an undrained body holds its socket open until the agent times out.
      await res.body?.cancel().catch(() => undefined)
      current = new URL(location, current).toString() // resolve relative redirects against the current URL
      continue
    }
    options?.onFinalUrl?.(current)
    return res
  }
  throw new Error(hopLimit === 0 ? 'Redirect refused (this fetch follows none)' : 'Too many redirects')
}

/**
 * ENG-588 step 4 — a tripwire, not a block: our own `A47` / `hero-images` picture fetched over its
 * stored `/object/public/` link stops working when those buckets go private (step 5). Server reads of
 * our own pictures go through `stored-picture-fetch.ts`, so this should only fire for a link a user
 * pasted. Grep the logs for it before the flip. Bucket only: never the path or the link.
 * Silent while `MC_IMAGE_SIGNED_LINKS=0`: then every stored read uses its public link on purpose.
 */
function warnIfStoredPictureByPublicLink(url: string): void {
  if (mcImageLinksDisabled()) return
  const object = url.includes('/object/public/') ? mcImageObjectOf(url) : null
  if (object) console.warn('[safe-fetch] Mission Control picture fetched by its public link (ENG-588)', { bucket: object.bucket })
}

/**
 * Detect if a URL belongs to a supported social media platform.
 * Returns { platform, handle, isPost } or null.
 */
export function detectSocialPlatform(url: string): { platform: string; handle: string; isPost: boolean } | null {
  try {
    const parsed = new URL(url)
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const platform = SOCIAL_PLATFORMS[hostname]
    if (!platform) return null

    const parts = parsed.pathname.split('/').filter(Boolean)
    let handle = parts[0] || ''
    if (handle.startsWith('@')) handle = handle.slice(1)

    // Detect post/reel/video URLs vs profile URLs
    const isPost = isSocialPostUrl(url, platform)

    return { platform, handle: handle || parsed.hostname, isPost }
  } catch {
    return null
  }
}

/** Returns true if this URL points to an individual post/reel/video (not a profile page) */
function isSocialPostUrl(url: string, platform: string): boolean {
  const pathname = new URL(url).pathname.toLowerCase()
  const search = new URL(url).search.toLowerCase()

  if (platform === 'Instagram') {
    // /p/CODE/, /reel/CODE/, /tv/CODE/
    return /\/(p|reel|tv)\/[^/]+/.test(pathname)
  }
  if (platform === 'Facebook') {
    // /posts/, /videos/, /watch/, /reel/, /photo/, ?v=
    return /\/(posts|videos|watch|reel|photo)/.test(pathname) || search.includes('v=')
  }
  return false
}

/**
 * Blocks unsupported social platforms (e.g. TikTok).
 * Instagram/Facebook are allowed — they are routed to extractSocialMedia().
 */
export function checkSocialMediaBlocklist(url: string): void {
  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
    if (BLOCKED_SOCIAL_HOSTNAMES.some(h => hostname === h || hostname.endsWith('.' + h))) {
      throw new Error(`${hostname} is not supported for brand knowledge extraction`)
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('not supported')) throw err
    // Invalid URL — let downstream handle it
  }
}

/**
 * Download an image URL as base64 with SSRF validation and streaming size limit.
 * Returns null on any failure (non-throwing for resilient extraction).
 */
export async function downloadImageAsBase64(imageUrl: string): Promise<{ base64: string; mime: string } | null> {
  try {
    // safeFetch re-validates the URL + DNS and re-checks every redirect hop (SSRF-safe).
    const imgRes = await safeFetch(imageUrl, { signal: AbortSignal.timeout(12000) })
    if (!imgRes.ok) return null
    const reader = imgRes.body?.getReader()
    if (!reader) return null
    let totalSize = 0
    const chunks: Uint8Array[] = []
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalSize += value.length
      if (totalSize > MAX_IMAGE_SIZE) { reader.cancel(); return null }
      chunks.push(value)
    }
    const base64 = Buffer.concat(chunks).toString('base64')
    const mime = imgRes.headers.get('content-type')?.split(';')[0] || 'image/jpeg'
    return { base64, mime }
  } catch {
    return null
  }
}

/** Sanitize a social media handle to prevent prompt injection */
export function sanitizeHandle(handle: string): string {
  return handle.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 30)
}

/**
 * Extract text from various document types.
 */
