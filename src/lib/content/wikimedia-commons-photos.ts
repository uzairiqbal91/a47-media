import { safeFetch } from '@/lib/net/safe-fetch'
import { decodeEntities, type ResolvedSourceImage } from '@/lib/content/source-image'

/**
 * ENG-891 — free-licence photos from Wikimedia Commons for the photo desk (no key needed).
 *
 * The owner's allowed sources (29 Sep): news sites, official sources, and free-licence libraries —
 * Wikimedia Commons always; Unsplash and Pexels only with keys the deployment does not have; no paid
 * stock. Commons is searched with the desk's specific queries (the place, the named entity), and only
 * files under a licence that allows reuse with credit (CC0, public domain, CC BY, CC BY-SA) are kept.
 * The credit — author, "Wikimedia Commons", licence — rides the candidate's `outlet`, which the post
 * caption prints as "Photo: …" (ENG-845), as a CC BY licence requires.
 */

const API = 'https://commons.wikimedia.org/w/api.php'
/** Wikimedia asks every API client to identify itself. */
const USER_AGENT = 'A47NewsroomPhotoDesk/1.0 (https://a47media.com; newsroom photo desk)'
const TIMEOUT_MS = 8_000
/** The file is fetched as a 1600 px-wide thumbnail: big enough for any slide window, under the 5 MB download cap. */
const THUMB_WIDTH = 1600
const MIN_SHORT_SIDE = 600
const MAX_CREDIT_CHARS = 80
/** ENG-982 — one query per uncovered slide's subject (up to three), then a place or a name. */
const MAX_QUERIES = 4
/**
 * The licences the desk may use: CC0, public domain, CC BY and CC BY-SA (any version or port).
 * Anchored at BOTH ends, so "CC BY-NC-SA 4.0", "CC BY-ND" and "Attribution-NonCommercial" are
 * refused (review, 1 Oct: the start-only match let NonCommercial and NoDerivatives through).
 */
const FREE_LICENCE = /^(?:cc0(?:[\s-]1\.0)?|cc[\s-]zero|public[\s-]domain(?:[\s-]mark(?:[\s-][\d.]+)?)?|pd(?:-[\w.-]+)?|cc[\s-]by(?:[\s-]sa)?(?:[\s-]\d(?:\.\d)?)?(?:[\s-][a-z]{2,3})?|attribution(?:[\s-]share[\s-]?alike)?(?:[\s-]\d(?:\.\d)?)?)$/i
/** Never reused, whatever the rest of the name: NonCommercial and NoDerivatives. */
const RESTRICTED_LICENCE = /\b(?:nc|nd)\b|non[\s-]?commercial|no[\s-]?deriv/i

export function isFreeLicence(licence: string): boolean {
  const name = licence.trim()
  return FREE_LICENCE.test(name) && !RESTRICTED_LICENCE.test(name)
}

export interface CommonsPhotoSearchResult {
  status: 'completed' | 'failed' | 'skipped'
  queries: string[]
  photos: ResolvedSourceImage[]
  /** Per query: how many usable photos it gave, or why it failed. */
  searches?: Array<{ query: string; photos: number; error?: string }>
  error?: string
}

interface CommonsImageInfo {
  url?: string
  thumburl?: string
  width?: number
  height?: number
  mime?: string
  descriptionurl?: string
  extmetadata?: Record<string, { value?: unknown } | undefined>
}

/** Commons metadata as plain text: tags dropped, every entity decoded as page text is (`&#233;`, `&rsquo;`). */
function stripHtml(value: unknown): string {
  return typeof value === 'string'
    ? decodeEntities(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
    : ''
}

function meta(info: CommonsImageInfo, field: string): string {
  return stripHtml(info.extmetadata?.[field]?.value)
}

/** One Commons file as a desk candidate, or null when it is not a usable free-licence photo. */
export function commonsPhotoCandidate(title: string, info: CommonsImageInfo): ResolvedSourceImage | null {
  const mime = info.mime ?? ''
  if (!/^image\/(?:jpeg|png|webp)$/i.test(mime)) return null
  if (!info.width || !info.height || Math.min(info.width, info.height) < MIN_SHORT_SIDE) return null
  const licence = meta(info, 'LicenseShortName')
  if (!isFreeLicence(licence)) return null
  const imageUrl = info.thumburl ?? info.url
  const sourceUrl = info.descriptionurl
  if (!imageUrl?.startsWith('https://') || !sourceUrl?.startsWith('https://')) return null
  const artist = meta(info, 'Artist').replace(/\s*\(talk\)\s*/gi, ' ').trim()
  // The licence name is never cut from the credit (CC BY requires it): only the artist is shortened.
  const tail = ` / Wikimedia Commons, ${licence}`
  const room = Math.max(12, MAX_CREDIT_CHARS - tail.length)
  const shortArtist = artist.length > room ? `${artist.slice(0, room - 1).trim()}…` : artist
  const credit = shortArtist ? `${shortArtist}${tail}` : `Wikimedia Commons, ${licence}`
  const name = meta(info, 'ObjectName') || title.replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '')
  const description = meta(info, 'ImageDescription')
  return {
    imageUrl,
    sourceUrl,
    sourceName: name.slice(0, 200),
    outlet: credit,
    pageText: [name, description].filter(Boolean).join(' — ').slice(0, 1200),
  }
}

async function searchOnce(query: string, limit: number): Promise<ResolvedSourceImage[]> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: `${query} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: String(Math.min(20, Math.max(1, limit * 2))),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(THUMB_WIDTH),
    iiextmetadatafilter: 'ObjectName|ImageDescription|Artist|LicenseShortName',
    origin: '*',
  })
  const res = await safeFetch(`${API}?${params.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`commons search ${res.status}`)
  const body = await res.json() as { query?: { pages?: Record<string, { title?: string; index?: number; imageinfo?: CommonsImageInfo[] }> } }
  const pages = Object.values(body.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  return pages
    .map((page) => (page.imageinfo?.[0] ? commonsPhotoCandidate(page.title ?? '', page.imageinfo[0]) : null))
    .filter((photo): photo is ResolvedSourceImage => photo !== null)
    .slice(0, limit)
}

const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php'
/** ENG-2245 — at most this many people's Wikipedia photos are looked up per search. */
const MAX_PEOPLE = 3

/**
 * ENG-2245 — the photo on a named person's English Wikipedia page, when that photo is a free-licence Commons file:
 * for a public figure, the most dependable real photo of THEM (Commons' word search returns other people). The page
 * is looked up by the exact name (redirects followed); a file local to Wikipedia (fair use) is never taken. Null
 * when there is no page, no photo, or no free Commons file. The person's name leads its page text, so the face
 * check reads who it shows.
 */
export async function wikipediaPersonPhoto(name: string): Promise<ResolvedSourceImage | null> {
  const page = new URLSearchParams({
    action: 'query', format: 'json', titles: name, redirects: '1', prop: 'pageimages', piprop: 'name', origin: '*',
  })
  const pageRes = await safeFetch(`${WIKIPEDIA_API}?${page.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!pageRes.ok) throw new Error(`wikipedia page ${pageRes.status}`)
  const pageBody = await pageRes.json() as { query?: { pages?: Record<string, { title?: string; missing?: string; pageimage?: string }> } }
  const found = Object.values(pageBody.query?.pages ?? {}).find((entry) => entry.missing === undefined && entry.pageimage)
  if (!found?.pageimage) return null
  const file = new URLSearchParams({
    action: 'query', format: 'json', titles: `File:${found.pageimage}`, prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata', iiurlwidth: String(THUMB_WIDTH),
    iiextmetadatafilter: 'ObjectName|ImageDescription|Artist|LicenseShortName', origin: '*',
  })
  const fileRes = await safeFetch(`${API}?${file.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!fileRes.ok) throw new Error(`commons file ${fileRes.status}`)
  const fileBody = await fileRes.json() as { query?: { pages?: Record<string, { title?: string; missing?: string; imageinfo?: CommonsImageInfo[] }> } }
  // A Wikipedia-only (fair use) file is "missing" on Commons: never reused.
  const info = Object.values(fileBody.query?.pages ?? {}).find((entry) => entry.missing === undefined && entry.imageinfo?.[0])
  const photo = info?.imageinfo?.[0] ? commonsPhotoCandidate(info.title ?? '', info.imageinfo[0]) : null
  if (!photo) return null
  return { ...photo, sourceName: `${found.title ?? name}`.slice(0, 200), pageText: [`${found.title ?? name} (Wikipedia)`, photo.pageText].filter(Boolean).join(' — ').slice(0, 1200) }
}

/**
 * Search Commons with each query (most specific first) and return up to `limit` distinct photos,
 * the queries' results taken in turn. Fails open: a Commons outage leaves the desk with the other sources.
 * ENG-2245 — `people`: the named people's own Wikipedia photos come first (searched as `wikipedia:<name>`).
 */
export async function searchWikimediaCommonsPhotos(params: { queries: string[]; limit: number; people?: string[] }): Promise<CommonsPhotoSearchResult> {
  const queries = Array.from(new Set(params.queries.map((query) => query.replace(/\s+/g, ' ').trim()).filter((query) => query.length >= 3))).slice(0, MAX_QUERIES)
  const people = Array.from(new Set((params.people ?? []).map((name) => name.replace(/\s+/g, ' ').trim()).filter((name) => name.length >= 3))).slice(0, MAX_PEOPLE)
  if ((queries.length === 0 && people.length === 0) || params.limit <= 0) return { status: 'skipped', queries, photos: [] }
  const portraits: ResolvedSourceImage[] = []
  const portraitSearches: Array<{ query: string; photos: number; error?: string }> = []
  for (const name of people) {
    try {
      const photo = await wikipediaPersonPhoto(name)
      if (photo) portraits.push(photo)
      portraitSearches.push({ query: `wikipedia:${name}`, photos: photo ? 1 : 0 })
    } catch (error) {
      portraitSearches.push({ query: `wikipedia:${name}`, photos: 0, error: String(error instanceof Error ? error.message : error).slice(0, 200) })
    }
  }
  // One query at a time: Commons refused parallel connections from one client in testing (29 Sep,
  // "fetch failed" on 2 of 3 concurrent searches, 0 of 3 sequential). Each answers in under a second.
  const settled: Array<PromiseSettledResult<ResolvedSourceImage[]>> = []
  for (const query of queries) {
    try {
      settled.push({ status: 'fulfilled', value: await searchOnce(query, params.limit) })
    } catch (error) {
      settled.push({ status: 'rejected', reason: error })
    }
  }
  // ENG-982 — the queries' photos taken in turn (each query's best first), so one query's results
  // never fill every place: each query is one slide's subject.
  const lists = settled.map((result) => (result.status === 'fulfilled' ? result.value : []))
  const seen = new Set<string>(portraits.map((photo) => photo.sourceUrl))
  const photos: ResolvedSourceImage[] = [...portraits]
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
  const searches = [...portraitSearches, ...settled.map((result, index) => ({
    query: queries[index],
    photos: result.status === 'fulfilled' ? result.value.length : 0,
    ...(result.status === 'rejected' ? { error: reason(result) } : {}),
  }))]
  if (settled.length > 0 && settled.every((result) => result.status === 'rejected') && portraits.length === 0) {
    return { status: 'failed', queries, photos: [], searches, error: reason(settled[0]) }
  }
  return { status: 'completed', queries, photos: photos.slice(0, params.limit), searches }
}
