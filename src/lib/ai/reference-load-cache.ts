/**
 * ENG-2244 — the references ONE render has fetched, decoded and resized (or fitted), keyed by URL and
 * target, so every slide, second paint and repaint of the render takes the same bytes instead of
 * loading them again on its own clock. Most decks send the same few references on every slide.
 *
 * A map of PROMISES: slides that ask at the same time share one load. A load that failed is never
 * kept (a later slide tries again, as before). Bounded: at most `maxEntries` loads and `maxBytes` of
 * kept bytes, the least recently used finished load going first. Made per render by its caller, never
 * a module global: one render's references are never served to another workspace's.
 *
 * Its own module (no image stack), so a renderer can make one without importing the ladder
 * (`generate-graphic-image.ts`, which fills it).
 */

/** One reference fetched, decoded and resized for its target: what the cache holds. */
export type ReferenceLoad =
  | {
      loaded: {
        buf: Buffer
        mimeType: string
        /** ENG-863 — a story picture re-encoded to the caller's size (the trace's `contentFit`). */
        contentFit?: { fromBytes: number; toBytes: number; width: number; height: number }
      }
    }
  | { dropped: 'fetch_failed' | 'unsupported_type' }

export interface ReferenceLoadCache {
  load(key: string, loader: () => Promise<ReferenceLoad>): Promise<ReferenceLoad>
  /** Records only: how many loads were started and how many asks were served from the cache. */
  stats(): { entries: number; bytes: number; loads: number; hits: number }
}

export const REFERENCE_LOAD_CACHE_MAX_ENTRIES = 24
export const REFERENCE_LOAD_CACHE_MAX_BYTES = 64 * 1024 * 1024
/** A failed load that more than one slide was waiting on is tried again after this long (ENG-808's window). */
export const SHARED_LOAD_RETRY_DELAY_MS = 1_500

export function createReferenceLoadCache(limits: { maxEntries?: number; maxBytes?: number } = {}): ReferenceLoadCache {
  const maxEntries = limits.maxEntries ?? REFERENCE_LOAD_CACHE_MAX_ENTRIES
  const maxBytes = limits.maxBytes ?? REFERENCE_LOAD_CACHE_MAX_BYTES
  /** In insertion (= least recently used first) order; `bytes` is 0 while the load is in flight. */
  const entries = new Map<string, { pending: Promise<ReferenceLoad>; bytes: number; askers: number }>()
  let keptBytes = 0
  let loads = 0
  let hits = 0
  const evict = (key: string) => {
    const entry = entries.get(key)
    if (!entry) return
    entries.delete(key)
    keptBytes -= entry.bytes
  }
  const trim = () => {
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries && keptBytes <= maxBytes) return
      // A load still in flight is never evicted: slides are waiting on it.
      if (entry.bytes > 0) evict(key)
    }
  }
  return {
    load(key, loader) {
      const found = entries.get(key)
      if (found) {
        hits += 1
        found.askers += 1
        entries.delete(key)
        entries.set(key, found)
        return found.pending
      }
      loads += 1
      const entry: { pending: Promise<ReferenceLoad>; bytes: number; askers: number } = { pending: Promise.resolve({ dropped: 'fetch_failed' }), bytes: 0, askers: 1 }
      // A load several slides are waiting on is tried once more before they are all handed its failure:
      // one 503 must not take a reference off every slide that shared it.
      entry.pending = (async (): Promise<ReferenceLoad> => {
        const first = await loader().then((outcome) => ({ outcome }), (error: unknown) => ({ error }))
        if ('outcome' in first && 'loaded' in first.outcome) return first.outcome
        // Only a failed read is worth another try; a picture of a type we cannot use stays that.
        const retryable = 'error' in first || ('dropped' in first.outcome && first.outcome.dropped === 'fetch_failed')
        if (retryable && entry.askers > 1) {
          await new Promise((resolve) => setTimeout(resolve, SHARED_LOAD_RETRY_DELAY_MS))
          return loader()
        }
        if ('error' in first) throw first.error
        return first.outcome
      })()
      entries.set(key, entry)
      entry.pending.then((outcome) => {
        if (entries.get(key) !== entry) return
        if (!('loaded' in outcome)) {
          evict(key)
          return
        }
        entry.bytes = Math.max(1, outcome.loaded.buf.length)
        keptBytes += entry.bytes
        trim()
      }, () => evict(key))
      return entry.pending
    },
    stats: () => ({ entries: entries.size, bytes: keptBytes, loads, hits }),
  }
}

/** The cache key: the same URL loaded for another target (a fitted story picture) is another entry. PURE. */
export function referenceLoadKey(url: string, label: string | undefined, contentMaxEdgePx?: number): string {
  return `${label === 'content' && contentMaxEdgePx ? `content@${contentMaxEdgePx}` : 'capped'} ${url}`
}

/**
 * Whether a reference may be served from the cache. Not a picture this render writes and may write
 * AGAIN at the same link (`upsert`): the deck anchor (`…/references/deck-anchor.png`, re-uploaded when
 * the cover is repainted) and the painted slides themselves (a kept slide used as BODY TYPE). A story
 * picture stored before painting (`…/references/slide-N-content.*`) is written once and is cached. PURE.
 */
export function referenceLoadCacheable(url: string): boolean {
  if (!/\/CarouselVariants\//.test(url)) return true
  return /\/references\/slide-\d+-content\.[a-z0-9]+(?:$|[?#])/i.test(url)
}
