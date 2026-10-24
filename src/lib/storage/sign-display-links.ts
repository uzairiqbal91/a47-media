import type { SupabaseClient } from '@supabase/supabase-js'

import {
  MC_IMAGE_BUCKETS,
  SAFE_PATH,
  escapeRegex,
  projectOrigin,
  validPath,
  type McImageBucket,
} from '@/lib/storage/durable-display-links'
import { VIDEO_SIGNED_TTL_SECONDS, signStudioObjectUrls } from '@/lib/storage/studio-signed-playback'

export { durableDisplayLinks } from '@/lib/storage/durable-display-links'

/**
 * ENG-588 — Mission Control's generated pictures (carousel slides, graphics, hero and body images)
 * live in the `A47` and `hero-images` buckets, and every stored link is a full `/object/public/`
 * URL. The stored strings must never change (the compliance approval hash covers
 * `generated_image_urls`, `hero_image` and the article body), so a response hands the browser a
 * 1-hour signed link instead, minted after the workspace access check, and never stores it.
 * Signed links also open while the buckets are still public, so this is safe before the flip.
 */

/**
 * ENG-588 step 1a: a link that could not be signed falls back to the stored public link, which
 * still opens while the buckets are public. Step 5 (the flip) sets this to false: the link is then
 * dropped (an empty string) rather than handed out as a dead or public pointer.
 */
export const MC_IMAGE_SIGNING_FAILS_OPEN = true

/** A slow storage API must not stall the feed, the detail or the 5-second image poll. */
export const SIGNING_TIMEOUT_MS = 3_000

/** Where an article's markdown body lives (`resolveArticleBody`): the only free text ever signed. */
export const ARTICLE_BODY_KEYS = ['body', 'full_text', 'conclusion'] as const

/** Picture fields: `image_url`, `imageUrls`, `painted_url`, `backgroundUrl`, `thumbnailUrl`, `src`… */
const LINK_KEY = /(?:url|urls|src)$/i

export interface DisplayLinkScope {
  /**
   * The runs whose folders this response may sign: the pieces the viewer was just authorized for.
   * A link to any other object stays as stored, so a link pasted into a field can never mint a
   * signature for another piece (or another workspace) once the buckets are private.
   */
  runIds: Iterable<string | null | undefined>
  /**
   * The top-level field holding the article `content`: inside it, and only there, the markdown body
   * (`ARTICLE_BODY_KEYS`) is read for embedded pictures. No other text (captions, slide copy,
   * feedback, rejection reasons, the composer text) is ever read.
   */
  articleField?: string
}

/** `CarouselVariants/{run}/…` and `Graphic/{run}/…` in `A47`; `{run}/…` in `hero-images`. */
function runOf(bucket: McImageBucket, path: string): string | null {
  const segments = path.split('/')
  if (bucket === 'hero-images') return segments.length >= 2 ? segments[0] : null
  return (segments[0] === 'CarouselVariants' || segments[0] === 'Graphic') && segments.length >= 3 ? segments[1] : null
}

type Visit = (text: string, mode: 'link' | 'text') => string

const BODY_KEYS: ReadonlySet<string> = new Set(ARTICLE_BODY_KEYS)

/** Rebuilds `value`, passing only picture fields (and, inside the article, its body) to `visit`. */
function walk<T>(value: T, visit: Visit, articleField: string | undefined, key: string | null = null, inArticle = false): T {
  if (typeof value === 'string') {
    if (inArticle && key !== null && BODY_KEYS.has(key)) return visit(value, 'text') as T
    if (key !== null && LINK_KEY.test(key)) return visit(value, 'link') as T
    return value
  }
  if (Array.isArray(value)) return value.map((item) => walk(item, visit, articleField, key, inArticle)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [childKey, nested] of Object.entries(value as Record<string, unknown>)) {
      out[childKey] = walk(nested, visit, articleField, childKey, inArticle || (key === null && childKey === articleField))
    }
    return out as T
  }
  return value
}

async function signBucket(client: SupabaseClient, bucket: McImageBucket, paths: string[]): Promise<Map<string, string>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<Map<string, string>>((resolve) => {
    timer = setTimeout(() => {
      console.warn('[sign-display-links] signing timed out', { bucket, count: paths.length })
      resolve(new Map())
    }, SIGNING_TIMEOUT_MS)
  })
  try {
    return await Promise.race([signStudioObjectUrls(client, bucket, paths, VIDEO_SIGNED_TTL_SECONDS), timedOut])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Returns `value` with each stored `A47` / `hero-images` public link of this project swapped for a
 * 1-hour signed one, where the link sits in a picture field (a key ending in `url`, `urls` or `src`)
 * or inside the article body of `scope.articleField`, and its object is in one of `scope.runIds`'
 * folders. Any other
 * string (captions, feedback, rejection reasons) is never read. One storage call per bucket for the
 * whole value; a call that fails or takes over 3 s leaves the stored links. Call it only after the
 * viewer's workspace access is checked, with the service client. Never store what it returns.
 * `MC_IMAGE_SIGNED_LINKS=0` turns it off.
 */
export async function signDisplayLinks<T>(client: SupabaseClient, value: T, scope: DisplayLinkScope): Promise<T> {
  if (process.env.MC_IMAGE_SIGNED_LINKS === '0') return value
  const origin = projectOrigin()
  if (!origin) return value
  const runs = new Set([...scope.runIds].filter((id): id is string => typeof id === 'string' && id.length > 0))
  if (runs.size === 0) return value
  const prefix = `${escapeRegex(origin)}/storage/v1/object/public/(${MC_IMAGE_BUCKETS.map(escapeRegex).join('|')})/(${SAFE_PATH})`
  const inText = new RegExp(`${prefix}(?![A-Za-z0-9._~/%?#-])`, 'g')
  const whole = new RegExp(`^${prefix}$`)
  const allowed = (bucket: string, path: string) => validPath(path) && runs.has(runOf(bucket as McImageBucket, path) ?? '')

  const paths = new Map<McImageBucket, Set<string>>()
  const want = (bucket: string, path: string) => {
    if (!allowed(bucket, path)) return
    const set = paths.get(bucket as McImageBucket) ?? new Set<string>()
    set.add(path)
    paths.set(bucket as McImageBucket, set)
  }
  walk(value, (text, mode) => {
    if (mode === 'link') {
      const match = whole.exec(text)
      if (match) want(match[1], match[2])
    } else if (text.includes('/storage/v1/object/public/')) {
      for (const match of text.matchAll(inText)) want(match[1], match[2])
    }
    return text
  }, scope.articleField)
  if (paths.size === 0) return value

  const signed = new Map<string, string>()
  let unsigned = 0
  await Promise.all([...paths].map(async ([bucket, set]) => {
    const byPath = await signBucket(client, bucket, [...set])
    for (const path of set) {
      const url = byPath.get(path)
      if (url) signed.set(`${bucket}/${path}`, url)
      else unsigned += 1
    }
  }))
  if (unsigned > 0) {
    // Counts only: no links, no tokens. Fail-open until ENG-588 step 5.
    console.warn('[sign-display-links] links left unsigned', { unsigned, failsOpen: MC_IMAGE_SIGNING_FAILS_OPEN })
  }

  const swap = (stored: string, bucket: string, path: string) =>
    !allowed(bucket, path) ? stored : signed.get(`${bucket}/${path}`) ?? (MC_IMAGE_SIGNING_FAILS_OPEN ? stored : '')
  return walk(value, (text, mode) => {
    if (mode === 'link') {
      const match = whole.exec(text)
      return match ? swap(text, match[1], match[2]) : text
    }
    if (!text.includes('/storage/v1/object/public/')) return text
    return text.replace(inText, (stored, bucket: string, path: string) => swap(stored, bucket, path))
  }, scope.articleField)
}
