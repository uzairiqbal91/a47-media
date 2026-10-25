/**
 * ENG-588 — every feed load, image-status poll and detail refetch mints NEW signed picture links
 * (a signed link carries its own token), and a new `src` makes the browser download the picture
 * again and the card flicker. This keeps the FIRST signed link the browser saw for each stored
 * object until it is within five minutes of expiring (ENG-1149 did the same for the morning video).
 * Keyed by bucket + path, the same identity a public link had, so a new picture (a new path) always
 * shows. Only this project's picture buckets count (`A47`, `hero-images`, `ai_videos`); a stored
 * signed link elsewhere (an old `audio-files` link, another host) is left alone. Browser-only memory:
 * nothing is stored.
 */
import { projectOrigin } from '@/lib/storage/durable-display-links'

const PICTURE_BUCKETS: ReadonlySet<string> = new Set(['A47', 'hero-images', 'ai_videos'])

export const REFRESH_MARGIN_MS = 5 * 60_000
/**
 * A screen's own link-refresh fetch takes the fresh link for every picture whose kept link has less
 * than this left (all of them, as a link lasts an hour), so pages loaded at different times end up
 * sharing one expiry and the next refresh is an hour away, not a few minutes.
 */
export const RENEW_ALL_WITHIN_MS = 60 * 60_000
const FALLBACK_LIFETIME_MS = 50 * 60_000
const MAX_KEPT = 5_000
/** Exactly what Supabase signs: path, `?token=<JWT, three parts>`, optionally `&download=`. Nothing after it. */
const SIGNED_LINK = /https?:\/\/[^\s/)"'<>]+\/storage\/v1\/object\/sign\/[A-Za-z0-9._~/%-]+\?token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:&download=[^&\s)"'<>\]]*)?/g

const kept = new Map<string, { url: string; expiresAtMs: number }>()

const SIGN_PREFIX = '/storage/v1/object/sign/'

function objectKey(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.origin !== projectOrigin() || !parsed.pathname.startsWith(SIGN_PREFIX)) return null
    const bucket = parsed.pathname.slice(SIGN_PREFIX.length).split('/')[0]
    return PICTURE_BUCKETS.has(bucket) ? `${parsed.origin}${parsed.pathname}` : null
  } catch {
    return null
  }
}

/** The token's own `exp`, else null. */
function tokenExpiryMs(url: string): number | null {
  try {
    const token = new URL(url).searchParams.get('token')
    const payload = token?.split('.')[1]
    if (!payload) return null
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown }
    return typeof json.exp === 'number' ? json.exp * 1000 : null
  } catch {
    return null
  }
}

/**
 * The kept link for this object while it has more than `renewWithinMs` (five minutes) left, else
 * `url` (now kept). A renewal never swaps in a link that expires sooner than the kept one.
 */
export function keepSignedLink(url: string, nowMs: number = Date.now(), renewWithinMs: number = REFRESH_MARGIN_MS): string {
  const key = objectKey(url)
  if (!key) return url
  const prior = kept.get(key)
  const expiresAtMs = tokenExpiryMs(url) ?? nowMs + FALLBACK_LIFETIME_MS
  if (prior && (prior.url === url || prior.expiresAtMs - nowMs > renewWithinMs || expiresAtMs <= prior.expiresAtMs)) return prior.url
  if (kept.size >= MAX_KEPT) kept.clear()
  kept.set(key, { url, expiresAtMs })
  return url
}

/** {@link keepSignedLink} over a whole response payload, including links inside text (an article body). */
export function keepSignedLinks<T>(value: T, nowMs: number = Date.now(), renewWithinMs: number = REFRESH_MARGIN_MS): T {
  if (typeof value === 'string') {
    return (value.includes(SIGN_PREFIX) ? value.replace(SIGNED_LINK, (link) => keepSignedLink(link, nowMs, renewWithinMs)) : value) as T
  }
  if (Array.isArray(value)) return value.map((item) => keepSignedLinks(item, nowMs, renewWithinMs)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) out[key] = keepSignedLinks(nested, nowMs, renewWithinMs)
    return out as T
  }
  return value
}

/**
 * The kept (freshest) link for each signed picture link in `value`, for copies a screen made of an
 * earlier response: after a refetch they show the renewed link for the same picture. Returns
 * `value` itself when nothing changes. Never adds to the kept links.
 */
export function currentSignedLinks<T>(value: T): T {
  if (typeof value === 'string') {
    if (!value.includes(SIGN_PREFIX)) return value
    return value.replace(SIGNED_LINK, (link) => {
      const key = objectKey(link)
      return (key && kept.get(key)?.url) || link
    }) as T
  }
  if (Array.isArray(value)) {
    const next = value.map((item) => currentSignedLinks(item))
    return (next.some((item, index) => item !== value[index]) ? next : value) as T
  }
  if (value && typeof value === 'object') {
    let changed = false
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = currentSignedLinks(nested)
      if (out[key] !== nested) changed = true
    }
    return (changed ? out : value) as T
  }
  return value
}

/**
 * When a screen showing `value` must fetch again so its pictures never outlive their links: five
 * seconds after the soonest link enters its last five minutes (so {@link keepSignedLink} then takes
 * the fresh one). Token time (the server's clock). Counts only this project's picture links, and
 * skips any already expired at `nowMs` (a stale link the server stored, which a refetch cannot renew).
 * Null when nothing counts.
 */
export function signedLinksRefreshAtMs(value: unknown, nowMs: number = Date.now()): number | null {
  let soonest = Infinity
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const node = stack.pop()
    if (typeof node === 'string') {
      if (!node.includes(SIGN_PREFIX)) continue
      for (const link of node.match(SIGNED_LINK) ?? []) {
        const exp = objectKey(link) ? tokenExpiryMs(link) : null
        if (exp !== null && exp > nowMs) soonest = Math.min(soonest, exp)
      }
    } else if (Array.isArray(node)) stack.push(...node)
    else if (node && typeof node === 'object') stack.push(...Object.values(node))
  }
  return Number.isFinite(soonest) ? soonest - REFRESH_MARGIN_MS + 5_000 : null
}

/** Tests only. */
export function resetKeptSignedLinks(): void {
  kept.clear()
}
