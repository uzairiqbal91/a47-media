/**
 * ENG-774 — the Meta Threads post adapter, the Threads twin of `x-post.ts`.
 *
 * ─── Why the EMBED page ───
 *
 * A Threads post's own page is a login wall when fetched logged-out (`og:title` "Threads • Log in",
 * measured 2026-09-21). The post's EMBED page — `threads.com/@<user>/post/<code>/embed`, the one
 * Meta serves to third-party sites — is public: the same day it returned NASA's post text, the
 * author handle and the three photo URLs with no cookie, no token and no Apify run. Free is the
 * right first route for a read that today ends in "Threads isn't supported yet".
 *
 * ─── What it does NOT do ───
 *
 * No replies, no follow-ups, no video bytes — the embed shows the one post and its media. It never
 * throws: every failure is one of two typed refusals, exactly like the X adapter, so a caller's
 * single refusal vocabulary covers both. Server-rendered markup is untrusted content: the parse
 * reads text nodes and `src` attributes, decodes entities, and caps everything.
 */
import { safeFetch } from '@/lib/net/safe-fetch'
import { hostMatchesSuffixes } from '@/lib/net/social-hosts'

export const THREADS_HOST_SUFFIXES = ['threads.com', 'threads.net'] as const
const THREADS_FETCH_TIMEOUT_MS = 8_000
const MAX_EMBED_BYTES = 1_500_000
const MAX_TEXT_CHARS = 10_000
const MAX_IMAGES = 20
/**
 * A plain reader identity, deliberately NOT a Chrome one. Measured 2026-09-21: to a Chrome
 * user-agent the embed answers a 280 KB client-rendered shell with no post body (the staging
 * read of the NASA post failed on exactly this); to any non-Chrome client (bare Mozilla/5.0,
 * Safari, curl, facebookexternalhit, this string) it answers the 76 KB server-rendered page.
 */
export const THREADS_UA = 'Mozilla/5.0 (compatible; A47-SourceReader/1.0; +https://a47media.com)'

export interface ThreadsPost {
  /** The post text, decoded, as written. */
  text: string
  /** `handle` without the `@`, when the page names one. */
  authorHandle: string | null
  /** Direct image URLs of the post's media, in display order (profile pictures excluded). */
  images: string[]
  /** The canonical public URL of the post. */
  postUrl: string
}

export type ThreadsPostResult =
  | { ok: true; post: ThreadsPost }
  /** `unsupported_target`: a recognised Threads URL that is not one post (a profile, a search). */
  | { ok: false; reason: 'unsupported_target' | 'fetch_failed' }

export function isThreadsHost(url: string): boolean {
  return hostMatchesSuffixes(url, THREADS_HOST_SUFFIXES)
}

/** `{ handle, code }` from a `threads.com/@handle/post/<code>` URL, or null for anything else. */
export function threadsPostRef(url: string): { handle: string; code: string } | null {
  if (!isThreadsHost(url)) return null
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return null
  }
  const m = path.match(/^\/@([A-Za-z0-9_.]{1,64})\/post\/([A-Za-z0-9_-]{4,40})(?:\/|$)/)
  return m ? { handle: m[1], code: m[2] } : null
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
}

/** Pure. Read text, author and media images out of the embed page; nulls/empties when absent. */
export function parseThreadsEmbed(html: string): { text: string; authorHandle: string | null; images: string[] } {
  // The post body lives in one container; its inner markup is plain spans and links.
  const body = html.match(/<span class="BodyTextContainer">([\s\S]*?)<\/span>\s*<\/span>/) ?? html.match(/class="BodyTextContainer"[^>]*>([\s\S]*?)<\/div>/)
  const raw = body ? body[1] : ''
  const text = decodeEntities(
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n'),
  ).trim().slice(0, MAX_TEXT_CHARS)

  const follow = html.match(/intent\/follow\?username=([A-Za-z0-9_.]{1,64})/)
  const authorHandle = follow ? follow[1] : null

  const images: string[] = []
  const mediaBlocks = html.match(/class="MediaScrollImageContainer"[\s\S]*?<img[^>]+src="([^"]+)"/g) ?? []
  for (const block of mediaBlocks) {
    const src = block.match(/src="([^"]+)"/)?.[1]
    if (!src) continue
    const url = decodeEntities(src)
    try {
      const { protocol, hostname } = new URL(url)
      if (protocol !== 'https:' || !/cdninstagram\.com$|fbcdn\.net$/.test(hostname)) continue
    } catch {
      continue
    }
    if (!images.includes(url)) images.push(url)
    if (images.length >= MAX_IMAGES) break
  }
  return { text, authorHandle, images }
}

/** Fetch one Threads post through its embed page. Never throws. */
export async function fetchThreadsPost(url: string, opts: { signal?: AbortSignal } = {}): Promise<ThreadsPostResult> {
  const ref = threadsPostRef(url)
  if (!ref) return { ok: false, reason: 'unsupported_target' }
  const postUrl = `https://www.threads.com/@${ref.handle}/post/${ref.code}`
  let res: Response
  try {
    res = await safeFetch(
      `${postUrl}/embed`,
      {
        signal: opts.signal ?? AbortSignal.timeout(THREADS_FETCH_TIMEOUT_MS),
        headers: { 'user-agent': THREADS_UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
      },
      { connectTimeIpCheck: true },
    )
  } catch {
    return { ok: false, reason: 'fetch_failed' }
  }
  if (!res.ok) {
    void res.body?.cancel().catch(() => {})
    console.warn(`[threads-post] embed for ${ref.handle}/${ref.code} answered HTTP ${res.status}`)
    return { ok: false, reason: 'fetch_failed' }
  }
  let html = ''
  try {
    const reader = res.body?.getReader()
    if (!reader) return { ok: false, reason: 'fetch_failed' }
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.length
      if (total > MAX_EMBED_BYTES) {
        await reader.cancel()
        return { ok: false, reason: 'fetch_failed' }
      }
      chunks.push(value)
    }
    html = new TextDecoder().decode(Buffer.concat(chunks))
  } catch {
    return { ok: false, reason: 'fetch_failed' }
  }
  const parsed = parseThreadsEmbed(html)
  if (!parsed.text && parsed.images.length === 0) {
    console.warn(`[threads-post] embed for ${ref.handle}/${ref.code} had no post body (${html.length} bytes)`)
    return { ok: false, reason: 'fetch_failed' }
  }
  return {
    ok: true,
    post: { text: parsed.text, authorHandle: parsed.authorHandle ?? ref.handle, images: parsed.images, postUrl },
  }
}
