import { safeFetch } from '@/lib/net/safe-fetch'
import type { ResolvedSourceImage } from '@/lib/content/source-image'
import type { CommonsPhotoSearchResult } from '@/lib/content/wikimedia-commons-photos'

/**
 * ENG-982 — free-licence photos from Openverse (openverse.org, run by WordPress; no key needed) for
 * the photo desk: Flickr's Creative Commons photos and the free stock libraries it indexes (StockSnap,
 * nappy, Rawpixel's public domain set, NASA, museums…). Wikimedia Commons is searched on its own API
 * (`wikimedia-commons-photos.ts`, with thumbnails sized for a slide), so its files are left out here.
 *
 * Only licences that allow commercial reuse with credit are asked for AND re-checked on every result
 * (CC0, the Public Domain Mark, CC BY, CC BY-SA); NonCommercial and NoDerivatives never come back.
 * The credit — author, library, licence and version — rides the candidate's `outlet`, which the post
 * caption prints (ENG-845), as CC BY requires. A ShareAlike photo reads "CC BY-SA" in it, which is
 * what keeps it from ever being redrawn (`isShareAlikePhoto`).
 *
 * Anonymous use is rate limited by Openverse (20 a minute, 200 a day per address): the desk asks a
 * few queries per deck, one at a time, and a refusal fails open to the other sources.
 */

const API = 'https://api.openverse.org/v1/images/'
const USER_AGENT = 'A47NewsroomPhotoDesk/1.0 (https://a47media.com; newsroom photo desk)'
const TIMEOUT_MS = 8_000
const MIN_SHORT_SIDE = 600
/** The caption cuts an outlet at 80 characters (`photo-credits.ts`): the credit, licence included, fits. */
const MAX_CREDIT_CHARS = 80
const MAX_QUERIES = 3

/** Openverse licence code → the name the credit prints. Anything else is refused. */
const LICENCE_NAMES: Record<string, string> = {
  by: 'CC BY',
  'by-sa': 'CC BY-SA',
  cc0: 'CC0',
  pdm: 'Public Domain Mark',
}

/** Openverse source code → the library the credit names (the raw code otherwise). */
const SOURCE_NAMES: Record<string, string> = {
  flickr: 'Flickr',
  stocksnap: 'StockSnap',
  nappy: 'nappy',
  rawpixel: 'Rawpixel',
  nasa: 'NASA',
  europeana: 'Europeana',
  smithsonian: 'Smithsonian',
}

interface OpenverseImage {
  title?: string | null
  url?: string | null
  foreign_landing_url?: string | null
  creator?: string | null
  license?: string | null
  license_version?: string | null
  source?: string | null
  filetype?: string | null
  width?: number | null
  height?: number | null
  mature?: boolean | null
  tags?: Array<{ name?: string | null } | null> | null
  unstable__sensitivity?: unknown[] | null
}

/** The licence as the credit prints it ("CC BY-SA 2.0"), or null when it is not one the desk may use. */
export function openverseLicenceName(licence: string | null | undefined, version: string | null | undefined): string | null {
  const name = LICENCE_NAMES[(licence ?? '').trim().toLowerCase()]
  if (!name) return null
  const v = (version ?? '').trim()
  return /^\d(?:\.\d)?$/.test(v) && name !== 'Public Domain Mark' ? `${name} ${v}` : name
}

/** One Openverse result as a desk candidate, or null when it is not a usable free-licence photo. */
export function openversePhotoCandidate(image: OpenverseImage): ResolvedSourceImage | null {
  const licence = openverseLicenceName(image.license, image.license_version)
  if (!licence) return null
  if (image.mature === true || (Array.isArray(image.unstable__sensitivity) && image.unstable__sensitivity.length > 0)) return null
  const imageUrl = image.url ?? ''
  const sourceUrl = image.foreign_landing_url ?? ''
  if (!imageUrl.startsWith('https://') || !sourceUrl.startsWith('https://')) return null
  const filetype = (image.filetype ?? imageUrl.split('?')[0].split('.').pop() ?? '').toLowerCase()
  if (filetype && !['jpg', 'jpeg', 'png', 'webp'].includes(filetype)) return null
  // A size Openverse knows must be big enough; an unknown one is measured by the desk.
  if (image.width && image.height && Math.min(image.width, image.height) < MIN_SHORT_SIDE) return null
  const source = (image.source ?? '').trim().toLowerCase()
  // An unmapped source prints its own code, kept short so the licence always fits (review, round 2).
  const library = SOURCE_NAMES[source] ?? (source.replace(/_/g, ' ').slice(0, 24).trim() || 'Openverse')
  // The licence is never cut from the credit (CC BY requires it): only the author is shortened.
  const tail = ` / ${library} via Openverse, ${licence}`
  const creator = (image.creator ?? '').replace(/\s+/g, ' ').trim()
  const room = Math.max(12, MAX_CREDIT_CHARS - tail.length)
  const shortCreator = creator.length > room ? `${creator.slice(0, room - 1).trim()}…` : creator
  const title = (image.title ?? '').replace(/\s+/g, ' ').trim()
  const tags = (image.tags ?? []).map((tag) => tag?.name?.trim()).filter((tag): tag is string => Boolean(tag)).slice(0, 12)
  return {
    imageUrl,
    sourceUrl,
    sourceName: (title || library).slice(0, 200),
    outlet: shortCreator ? `${shortCreator}${tail}` : `${library} via Openverse, ${licence}`,
    pageText: [title, tags.join(', ')].filter(Boolean).join(' — ').slice(0, 1200),
  }
}

async function searchOnce(query: string, limit: number): Promise<ResolvedSourceImage[]> {
  const params = new URLSearchParams({
    q: query,
    license: 'by,by-sa,cc0,pdm',
    excluded_source: 'wikimedia',
    mature: 'false',
    page_size: String(Math.min(20, Math.max(4, limit * 3))),
  })
  const res = await safeFetch(`${API}?${params.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`openverse search ${res.status}`)
  const body = await res.json() as { results?: OpenverseImage[] }
  const creators = new Set<string>()
  const photos: ResolvedSourceImage[] = []
  for (const image of body.results ?? []) {
    const photo = openversePhotoCandidate(image)
    if (!photo) continue
    // One photo per photographer: a burst of near-identical frames shares one.
    const key = (image.creator ?? '').replace(/\s+/g, ' ').trim().toLowerCase() || photo.sourceUrl
    if (creators.has(key)) continue
    creators.add(key)
    photos.push(photo)
    if (photos.length >= limit) break
  }
  return photos
}

/**
 * Search Openverse with each query (in order, one at a time) and return up to `limit` distinct
 * photos, interleaved so every query is represented. Fails open: an outage or a rate-limit refusal
 * leaves the desk with the other sources.
 */
export async function searchOpenversePhotos(params: { queries: string[]; limit: number }): Promise<CommonsPhotoSearchResult> {
  const queries = Array.from(new Set(params.queries.map((query) => query.replace(/\s+/g, ' ').trim()).filter((query) => query.length >= 3))).slice(0, MAX_QUERIES)
  if (queries.length === 0 || params.limit <= 0) return { status: 'skipped', queries, photos: [] }
  const perQuery = Math.max(1, Math.ceil(params.limit / queries.length))
  const settled: Array<PromiseSettledResult<ResolvedSourceImage[]>> = []
  for (const query of queries) {
    try {
      settled.push({ status: 'fulfilled', value: await searchOnce(query, perQuery + 1) })
    } catch (error) {
      settled.push({ status: 'rejected', reason: error })
      // A rate-limit refusal answers every later query the same way.
      if (error instanceof Error && /\b429\b/.test(error.message)) break
    }
  }
  const lists = settled.map((result) => (result.status === 'fulfilled' ? result.value : []))
  const seen = new Set<string>()
  const photos: ResolvedSourceImage[] = []
  for (let round = 0; photos.length < params.limit && lists.some((list) => list.length > round); round++) {
    for (const list of lists) {
      const photo = list[round]
      if (!photo || seen.has(photo.sourceUrl) || seen.has(photo.imageUrl)) continue
      seen.add(photo.sourceUrl)
      seen.add(photo.imageUrl)
      photos.push(photo)
      if (photos.length >= params.limit) break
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
  return { status: 'completed', queries, photos, searches }
}
