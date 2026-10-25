/**
 * ENG-588 — the shapes of Mission Control picture links, shared by the server signer
 * (`sign-display-links.ts`) and the browser (copy / Word download). No imports: safe in a client
 * component.
 */
export const MC_IMAGE_BUCKETS = ['A47', 'hero-images'] as const
export type McImageBucket = (typeof MC_IMAGE_BUCKETS)[number]

/** Paths outside this set (4 legacy uploads in prod `A47`, none generated) are never signed. */
export const SAFE_PATH = '[A-Za-z0-9._~/-]+'
/** Exactly what Supabase appends to a signed link: the JWT (three parts), optionally a download name. */
export const SIGNED_QUERY = '\\?token=[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+(?:&download=[^&\\s)"\'<>\\]]*)?'

export function projectOrigin(): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!base) return null
  try {
    return new URL(base).origin
  } catch {
    return null
  }
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function validPath(path: string): boolean {
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

const BUCKETS = MC_IMAGE_BUCKETS.map(escapeRegex).join('|')

function signedLinkPattern(origin: string): RegExp {
  return new RegExp(`${escapeRegex(origin)}/storage/v1/object/sign/(${BUCKETS})/(${SAFE_PATH})${SIGNED_QUERY}`, 'g')
}

/**
 * Sets `key` on a copy as an own, plain data property. A plain `out[key] =` with a parsed body's
 * `__proto__` key would replace the copy's prototype instead (JSON.parse keeps it as an own key).
 */
export function setOwn(out: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true })
}

function mapStrings<T>(value: T, map: (text: string) => string): T {
  if (typeof value === 'string') return map(value) as T
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) setOwn(out, key, mapStrings(nested, map))
    return out as T
  }
  return value
}

/**
 * For every save path, copy and export whose input can carry a link a response signed: each signed
 * `A47` / `hero-images` link of this project, whole or inside text, goes back to the stored public
 * pointer, byte for byte. Anything else is unchanged. Never persist or hand out a `token=`.
 */
export function durableDisplayLinks<T>(value: T): T {
  const origin = projectOrigin()
  if (!origin) return value
  const pattern = signedLinkPattern(origin)
  return mapStrings(value, (text) => {
    if (!text.includes('/storage/v1/object/sign/')) return text
    return text.replace(pattern, (whole, bucket: string, path: string) =>
      validPath(path) ? `${origin}/storage/v1/object/public/${bucket}/${path}` : whole)
  })
}
