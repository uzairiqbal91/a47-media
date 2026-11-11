import { safeFetch } from '@/lib/net/safe-fetch'
import type { ResolvedSourceImage } from '@/lib/content/source-image'
import type { CommonsPhotoSearchResult } from '@/lib/content/wikimedia-commons-photos'

/**
 * ENG-2038 — Pexels stock photos for the photo desk (Andre, 11 Nov: web search for real photos first,
 * then Pexels, then an AI picture). Pexels is free to use with credit; the key is `PEXELS_API_KEY`.
 * Without a key the search is skipped and the desk goes on with its other sources.
 *
 * The credit ("<photographer> / Pexels") rides the candidate's `outlet`, which the post caption prints
 * as "Photo: …" (ENG-845), as Pexels asks.
 */

const API = 'https://api.pexels.com/v1/search'
const TIMEOUT_MS = 8_000
/** Fetched 1600 px wide: big enough for any slide window, well under the 5 MB download cap. */
const FETCH_WIDTH = 1600
const MIN_SHORT_SIDE = 600
const MAX_CREDIT_CHARS = 80
const MAX_QUERIES = 3

interface PexelsPhoto {
  id?: number
  width?: number
  height?: number
  url?: string
  photographer?: string
  alt?: string
  src?: { original?: string }
}

/** One Pexels photo as a desk candidate, or null when it is not usable. PURE. */
export function pexelsPhotoCandidate(photo: PexelsPhoto): ResolvedSourceImage | null {
  const original = photo.src?.original
  const sourceUrl = photo.url
  if (!original?.startsWith('https://images.pexels.com/') || !sourceUrl?.startsWith('https://www.pexels.com/')) return null
  if (!photo.width || !photo.height || Math.min(photo.width, photo.height) < MIN_SHORT_SIDE) return null
  const imageUrl = `${original.split('?')[0]}?auto=compress&cs=tinysrgb&w=${FETCH_WIDTH}`
  const tail = ' / Pexels'
  const photographer = (photo.photographer ?? '').replace(/\s+/g, ' ').trim()
  const room = MAX_CREDIT_CHARS - tail.length
  const name = photographer.length > room ? `${photographer.slice(0, room - 1).trim()}…` : photographer
  const alt = (photo.alt ?? '').replace(/\s+/g, ' ').trim()
  return {
    imageUrl,
    sourceUrl,
    sourceName: (alt || `Pexels photo ${photo.id ?? ''}`.trim()).slice(0, 200),
    outlet: name ? `${name}${tail}` : 'Pexels',
    pageText: alt.slice(0, 1200),
  }
}

async function searchOnce(apiKey: string, query: string, limit: number): Promise<ResolvedSourceImage[]> {
  const params = new URLSearchParams({ query, per_page: String(Math.min(30, Math.max(1, limit * 2))) })
  const res = await safeFetch(`${API}?${params.toString()}`, {
    headers: { Authorization: apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`pexels search ${res.status}`)
  const body = await res.json() as { photos?: PexelsPhoto[] }
  return (body.photos ?? [])
    .map(pexelsPhotoCandidate)
    .filter((photo): photo is ResolvedSourceImage => photo !== null)
    .slice(0, limit)
}

/**
 * Search Pexels with each query (most specific first) and return up to `limit` distinct photos, the
 * queries' results taken in turn. Fails open: no key or an outage leaves the desk its other sources.
 */
export async function searchPexelsPhotos(params: { queries: string[]; limit: number; apiKey?: string }): Promise<CommonsPhotoSearchResult> {
  const apiKey = (params.apiKey ?? process.env.PEXELS_API_KEY ?? '').trim()
  const queries = Array.from(new Set(params.queries.map((query) => query.replace(/\s+/g, ' ').trim()).filter((query) => query.length >= 3))).slice(0, MAX_QUERIES)
  if (!apiKey || queries.length === 0 || params.limit <= 0) return { status: 'skipped', queries, photos: [] }
  const settled = await Promise.allSettled(queries.map((query) => searchOnce(apiKey, query, params.limit)))
  const lists = settled.map((result) => (result.status === 'fulfilled' ? result.value : []))
  const seen = new Set<string>()
  const photos: ResolvedSourceImage[] = []
  for (let round = 0; lists.some((list) => list.length > round); round++) {
    for (const list of lists) {
      const photo = list[round]
      if (!photo || seen.has(photo.sourceUrl)) continue
      seen.add(photo.sourceUrl)
      photos.push(photo)
    }
  }
  const reason = (result: PromiseSettledResult<unknown>) => result.status === 'rejected'
    ? String(result.reason instanceof Error ? result.reason.message : result.reason).slice(0, 200)
    : undefined
  const searches = settled.map((result, index) => ({
    query: queries[index],
    photos: result.status === 'fulfilled' ? result.value.length : 0,
    ...(result.status === 'rejected' ? { error: reason(result) } : {}),
  }))
  if (settled.every((result) => result.status === 'rejected')) {
    return { status: 'failed', queries, photos: [], searches, error: reason(settled[0]) }
  }
  return { status: 'completed', queries, photos: photos.slice(0, params.limit), searches }
}
