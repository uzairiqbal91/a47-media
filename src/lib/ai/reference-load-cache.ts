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

export function createReferenceLoadCache(limits: { maxEntries?: number; maxBytes?: number } = {}): ReferenceLoadCache {
  const maxEntries = limits.maxEntries ?? REFERENCE_LOAD_CACHE_MAX_ENTRIES
  const maxBytes = limits.maxBytes ?? REFERENCE_LOAD_CACHE_MAX_BYTES
  /** In insertion (= least recently used first) order; `bytes` is 0 while the load is in flight. */
  const entries = new Map<string, { pending: Promise<ReferenceLoad>; bytes: number }>()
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
        entries.delete(key)
        entries.set(key, found)
        return found.pending
      }
      loads += 1
      const entry = { pending: loader(), bytes: 0 }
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
