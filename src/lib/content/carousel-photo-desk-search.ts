import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import {
  extendCarouselImageMatch,
  matchCarouselImages,
  type CarouselImageCandidate,
  type CarouselImageMatchResult,
  type CarouselImageMatchSlide,
} from '@/lib/content/carousel-image-matcher'
import {
  isPaidStockUrl,
  measurePhotoDeskCandidates,
  PHOTO_DESK_MAX_CANDIDATES,
  type MeasuredCandidate,
} from '@/lib/content/carousel-photo-desk'
import {
  discoverFocusedVisualSources,
  type PerplexityVisualSearchResult,
  type VisualSearchCandidate,
} from '@/lib/content/perplexity-visual-search'
import { fetchSourcePhotoDetailed } from '@/lib/content/source-photo-validation'

/** A download that failed for good (4xx, not an image, too small): never retried. */
class DeterministicFetchFailure extends Error {}
import type { ResolvedSourceImage } from '@/lib/content/source-image'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'
import { searchWikimediaCommonsPhotos, type CommonsPhotoSearchResult } from '@/lib/content/wikimedia-commons-photos'
import { searchOpenversePhotos } from '@/lib/content/openverse-photos'
import { searchPexelsPhotos } from '@/lib/content/pexels-photos'
import { searchGoogleImages } from '@/lib/content/serper-images'
import type { PictureBrief } from '@/lib/content/carousel-picture-brief'
import { interleaveLibraryQueries, photoLibraryQueries, type PhotoLibraryQueriesResult } from '@/lib/content/photo-library-queries'

/**
 * ENG-891 — the photo desk's search: every candidate the deck's picture slides could take, gathered at once.
 *
 *  1. cited-source (and the operator's) photos are scored and measured first, and the desk's own
 *     checks decide which picture slides they already cover (`coveredSlides`);
 *  2. for the slides left uncovered ONLY (none: no search at all — review, 1 Oct), the web is
 *     searched from three angles (event + place + date, the named subjects, broader), and two free
 *     libraries — Wikimedia Commons and Openverse — with each uncovered slide's own concrete
 *     subjects (ENG-982, `photoLibraryQueries`: "Dubai Metro train", "semiconductor wafer"), then
 *     its places and named subjects;
 *  3. the pool is cited photos first, then the event/entity web photos and the library photos taken
 *     in turn (so neither crowds the other out), then the broader web photos, capped at
 *     {@link PHOTO_DESK_MAX_CANDIDATES}, with paid stock dropped;
 *  4. only the new photos go to the matcher again (`extendCarouselImageMatch`, in batches), while
 *     every candidate is downloaded once and measured (size, dHash, sharpness per window size).
 */

/** A failed candidate download is tried once more after this long. */
const DOWNLOAD_RETRY_MS = 400
/** The web and Commons photos go to the matcher in parallel calls of at most this many (one call of 11 timed out 3x). */
const MATCHER_BATCH_SIZE = 5
const COMMONS_STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'from', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'was', 'with', 'by', 'at', 'as', 'its', 'it', 'this', 'that', 'how', 'why', 'what', 'new'])

export interface PhotoDeskSearchResult {
  initialMatch: CarouselImageMatchResult
  imageMatch: CarouselImageMatchResult
  visualSearch: PerplexityVisualSearchResult
  commons: CommonsPhotoSearchResult
  /** ENG-982 — the Openverse search (Flickr Creative Commons and free stock libraries). */
  openverse: CommonsPhotoSearchResult
  /** ENG-2444 — the Google Images search with the uncovered slides' picture-brief queries (skipped without briefs). */
  google: CommonsPhotoSearchResult
  /** ENG-982 — each uncovered slide's library queries, as the model read its copy. */
  libraryQueries: PhotoLibraryQueriesResult
  candidates: CarouselImageCandidate[]
  measured: Map<string, MeasuredCandidate>
  /** The picture slides the web and Commons were searched for (the ones the cited photos left uncovered). */
  searchedFor: number[]
  /** ENG-1358 — the one wider round for the slides the first search left without a photo. */
  tryHarder?: TryHarderRecord
  /** ENG-2038 — the Pexels round for the slides the web left without a photo. */
  stock?: StockRoundRecord
}

/**
 * ENG-1358 (Andre, 16 Oct: "try harder for real photos") — what the second, wider round did. Bounded:
 * one round only, for the slides still without a photo; at most {@link TRY_HARDER_MAX_CANDIDATES} more
 * photos (the pool may then hold PHOTO_DESK_MAX_CANDIDATES + that many; the first round's photos its
 * budget cut go first); it starts only with {@link TRY_HARDER_MIN_LEFT_MS} of the render's deadline left and is
 * given at most {@link TRY_HARDER_MAX_MS} (its result is dropped after that). Its spend: one more web
 * photo search, one library-query reading, two free library searches and at most two matcher calls.
 */
export interface TryHarderRecord {
  status: 'searched' | 'skipped' | 'timed_out' | 'failed'
  reason?: string
  slides: number[]
  added: number
  /** The library queries it ran: an operator's later search-again runs others first. */
  queries?: string[]
  ms?: number
}
/** ENG-1358 — the most new photos the wider round adds. */
export const TRY_HARDER_MAX_CANDIDATES = 8
/**
 * ENG-1358 — the wider round's own time limit. Staging, 16 Oct (Torchlight 10, a Gulf News parking
 * story): the first round's three-angle web search took ~98 s, and a 40 s limit dropped every wider
 * round unfinished.
 */
export const TRY_HARDER_MAX_MS = 90_000
/** ENG-1358 — the render's deadline must be at least this far off for the wider round to start (the painter keeps ≥ 210 s). */
export const TRY_HARDER_MIN_LEFT_MS = 300_000

/**
 * ENG-2038 (Andre, 11 Nov: "web search for high-quality real images, then stock images from Pexels,
 * then an AI image") — after the web and the free libraries (and the wider round), the picture slides
 * still without a photo get ONE Pexels round, under the same desk checks. Pexels answers in about a
 * second; the matcher's one call is what the time limit is for.
 */
export interface StockRoundRecord {
  status: 'searched' | 'skipped' | 'timed_out' | 'failed'
  reason?: string
  slides: number[]
  added: number
  queries?: string[]
  ms?: number
}
export const STOCK_MAX_CANDIDATES = 8
export const STOCK_MAX_MS = 30_000
/** The painter still needs most of the window after this round. */
export const STOCK_MIN_LEFT_MS = 150_000

/**
 * The Pexels queries for the slides still without a photo, most wanted first: each slide's own note
 * ("Photo wanted"), then the queries its reading gave, one slide at a time. PURE.
 */
export function stockQueriesFor(positions: readonly number[], bySlide: Map<number, string[]>, subjects?: ReadonlyMap<number, string>): string[] {
  const notes = positions.map((position) => subjects?.get(position)?.trim() ?? '').filter(Boolean)
  const lists = positions.map((position) => bySlide.get(position) ?? [])
  const seen = new Set<string>()
  const out: string[] = []
  const push = (query: string) => {
    const key = query.toLowerCase()
    if (!query || seen.has(key)) return
    seen.add(key)
    out.push(query)
  }
  notes.forEach(push)
  for (let round = 0; lists.some((list) => list.length > round); round++) for (const list of lists) if (list[round]) push(list[round])
  return out
}

/** ENG-2444 — the most Google Images searches one round runs. */
export const GOOGLE_MAX_QUERIES = 8

/**
 * ENG-2444 — the Google Images searches for these slides: each slide's first brief query, then each one's second, so
 * every slide is searched for before any gets a third. A slide briefed `none` is not searched. PURE.
 */
/** ENG-2444 review — Google Images' share of the first round, and the deadline it needs left to start. */
export const GOOGLE_MAX_MS = 20_000
export const GOOGLE_MIN_LEFT_MS = 180_000

export function briefQueriesFor(positions: readonly number[], briefs: ReadonlyMap<number, PictureBrief>, max = GOOGLE_MAX_QUERIES): string[] {
  const lists = positions.map((position) => briefs.get(position)).filter((brief): brief is PictureBrief => brief !== undefined && brief.kind !== 'none').map((brief) => brief.queries)
  const seen = new Set<string>()
  const out: string[] = []
  for (let round = 0; out.length < max && lists.some((list) => list.length > round); round++) {
    for (const list of lists) {
      const query = list[round]
      if (!query || seen.has(query.toLowerCase())) continue
      seen.add(query.toLowerCase())
      out.push(query)
      if (out.length >= max) break
    }
  }
  return out
}

/** Two lists taken one from each in turn, the rest of the longer at the end. */
function alternate<T>(first: T[], second: T[]): T[] {
  const out: T[] = []
  for (let index = 0; index < Math.max(first.length, second.length); index++) {
    if (index < first.length) out.push(first[index])
    if (index < second.length) out.push(second[index])
  }
  return out
}

function webRow(page: VisualSearchCandidate): ResolvedSourceImage {
  return {
    imageUrl: page.imageUrl!,
    sourceUrl: page.pageUrl,
    sourceName: page.pageTitle,
    outlet: page.outlet,
    ...(page.pageText ? { pageText: page.pageText } : {}),
  }
}

/** Commons queries, most specific first: the places and organisations, then a person, then the title. */
export function commonsQueriesFor(params: {
  requirements: Pick<CarouselSubjectRequirement, 'protectedEntities' | 'identityEntities'>[]
  articleTitle: string
}): string[] {
  const people = new Set(params.requirements.flatMap((requirement) => requirement.identityEntities ?? []))
  const entities = Array.from(new Set(params.requirements.flatMap((requirement) => requirement.protectedEntities)))
  const places = entities.filter((entity) => !people.has(entity))
  // A file search matches words in titles and descriptions: the title's first content words, no
  // stop words or figures ("Dubai International Airport from a sand…" found nothing on 29 Sep).
  const title = params.articleTitle.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/)
    .filter((word) => word && !COMMONS_STOP_WORDS.has(word.toLowerCase()) && !/^\d+$/.test(word))
    .slice(0, 4)
    .join(' ')
  return Array.from(new Set([...places.slice(0, 2), ...[...people].slice(0, 1), title].filter(Boolean))).slice(0, 3)
}

/** ENG-921 — a wider search, asked for in chat (see `runPhotoDeskSearch`'s `again`). */
export interface PhotoDeskSearchAgain {
  /** What the photo should show, from the operator's words. */
  subject?: string
  /** ENG-2038 — each slide's own note when a round carries several ("Fix slides"): all lead the searches. */
  subjects?: string[]
  /** Page addresses the last search turned down for these slides: never candidates again. */
  excludePages: string[]
  /** The library queries the last search ran: other queries go first. */
  triedQueries: string[]
}

/** The search-again query order: the operator's subject, then queries not tried before, then the rest. */
export function searchAgainQueries(queries: string[], again: PhotoDeskSearchAgain, max: number): string[] {
  const tried = new Set(again.triedQueries.map((query) => query.toLowerCase()))
  const fresh = queries.filter((query) => !tried.has(query.toLowerCase()))
  const stale = queries.filter((query) => tried.has(query.toLowerCase()))
  const seen = new Set<string>()
  return [...(again.subject ? [again.subject] : []), ...(again.subjects ?? []), ...fresh, ...stale]
    .filter((query) => {
      const key = query.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, max)
}

export async function runPhotoDeskSearch(params: {
  articleTitle: string
  slides: CarouselImageMatchSlide[]
  /** The operator's photos, then the cited sources' photos, with their ids. */
  verifiedCandidates: CarouselImageCandidate[]
  requirements: CarouselSubjectRequirement[]
  eventDate?: string
  sourceOutlets: string[]
  /** The largest photo window of the deck, in slide pixels: what each candidate is measured against. */
  largestWindow: { width: number; height: number }
  /** A product story may show the product's own logo, screenshots or images (styled video only). */
  ownMaterial?: boolean
  /** ENG-2385 — a carousel: a slide naming a person and an event may take a portrait of them, after the search. */
  portraits?: boolean
  /** ENG-1141 — the run and workspace the matcher's calls are spent on. */
  attribution?: CostAttribution
  /** Every window size of the deck: each candidate's sharpness is measured at each. */
  windows?: Array<{ width: number; height: number }>
  /**
   * The picture slides the verified (operator + cited) photos already cover, under the desk's own
   * checks. Absent: the matcher's assignments. The web and Commons search only for the rest.
   */
  coveredSlides?: (verified: { match: CarouselImageMatchResult; measured: Map<string, MeasuredCandidate> }) => Set<number>
  /** Id prefix of a web-found candidate (Commons included): it is credited and relaxed as a web photo. */
  webIdPrefix: string
  isOperatorCandidate: (candidate: CarouselImageCandidate) => boolean
  /**
   * ENG-921 — the operator asked to search again for these slides: a subject from their words leads
   * the searches, the library queries the last search did not run go first, each library and the web
   * are asked for twice as many photos, and the pages the last search already turned down are left out.
   */
  again?: PhotoDeskSearchAgain
  /** ENG-977 fix-up — false: the operator ruled out outside material; the web and the libraries are not searched. */
  outsideSearch?: false
  /**
   * ENG-1358 — after the first search, the picture slides still without a photo get ONE wider round
   * (the search-again widening, automatically: other library queries, more web photos, the pages
   * already turned down left out). `coveredAfter` says which slides the whole pool covers, under the
   * desk's own checks. Absent, or on an operator's search-again: no second round.
   */
  /**
   * ENG-2038 — the Pexels round (see {@link StockRoundRecord}). `coveredAfter` says which slides the
   * whole pool covers, under the desk's own checks; `subjects` are the operator's per-slide notes.
   */
  stock?: {
    coveredAfter: (pool: { match: CarouselImageMatchResult; candidates: CarouselImageCandidate[]; measured: Map<string, MeasuredCandidate> }) => Set<number>
    deadlineAt?: number
    subjects?: ReadonlyMap<number, string>
  }
  tryHarder?: {
    coveredAfter: (pool: { match: CarouselImageMatchResult; candidates: CarouselImageCandidate[]; measured: Map<string, MeasuredCandidate> }) => Set<number>
    /** Epoch ms the render must end by. */
    deadlineAt?: number
  }
  /** ENG-2444 — each slide's picture brief: its Google Images searches run in the first round, beside the others. */
  briefs?: ReadonlyMap<number, PictureBrief>
}): Promise<PhotoDeskSearchResult> {
  const fetchOnce = async (candidate: Pick<CarouselImageCandidate, 'id' | 'imageUrl'>): Promise<Buffer | null> => {
    if (params.isOperatorCandidate(candidate as CarouselImageCandidate)) {
      const downloaded = await downloadImageAsBase64(candidate.imageUrl).catch(() => null)
      return downloaded && !downloaded.mime.includes('svg') ? Buffer.from(downloaded.base64, 'base64') : null
    }
    const fetched = await fetchSourcePhotoDetailed(candidate.imageUrl)
    if ('bytes' in fetched) return fetched.bytes
    // A deterministic refusal (a 4xx, a page that is not an image, too small) is not tried again.
    if (!fetched.retryable) throw new DeterministicFetchFailure(fetched.failure)
    return null
  }
  // One download per candidate, shared by the matcher and the measurements, with one retry: in the
  // first real run (29 Sep) Commons thumbnails failed intermittently ("fetch failed") and were
  // neither scored nor measured.
  const downloads = new Map<string, Promise<Buffer | null>>()
  const fetchBytes = (candidate: Pick<CarouselImageCandidate, 'id' | 'imageUrl'>): Promise<Buffer | null> => {
    let pending = downloads.get(candidate.id)
    if (!pending) {
      pending = (async () => {
        let deterministic = false
        const first = await fetchOnce(candidate).catch((error) => {
          deterministic = error instanceof DeterministicFetchFailure
          return null
        })
        if (first) return first
        if (deterministic) return null
        await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_RETRY_MS))
        return fetchOnce(candidate).catch(() => null)
      })()
      downloads.set(candidate.id, pending)
    }
    return pending
  }
  const protectedEntities = Array.from(new Set(params.requirements.flatMap((requirement) => requirement.protectedEntities)))
  /** ENG-2245 — the confirmed people these slides name (a named-person slide's own, or its picture note's). */
  const confirmedPeople = (slides: ReadonlyArray<{ position: number }>): string[] => Array.from(new Set(params.requirements
    .filter((requirement) => requirement.kind === 'named_person' && slides.some((slide) => slide.position === requirement.position))
    .flatMap((requirement) => requirement.personEntities ?? [])))
  const withPeople = (people: string[]) => (people.length > 0 ? { people } : {})
  const measureWindows = { window: params.largestWindow, ...(params.windows ? { windows: params.windows } : {}) }
  const [initialMatch, verifiedMeasured] = await Promise.all([
    // ENG-982 — the desk scores a representative photo (the airline's plane, the metro's train) as fit
    // for a slide that names no person, the cited photos included.
    matchCarouselImages(params.slides, params.verifiedCandidates, params.requirements, { fetchPhoto: fetchBytes, representative: true, ...(params.portraits ? { portraits: true } : {}), ...(params.ownMaterial ? { ownMaterial: true } : {}), attribution: params.attribution }),
    measurePhotoDeskCandidates({ candidates: params.verifiedCandidates, fetchBytes, ...measureWindows }),
  ])
  const covered = params.coveredSlides?.({ match: initialMatch, measured: verifiedMeasured })
    ?? new Set(initialMatch.status === 'matched' ? initialMatch.assignments.map((assignment) => assignment.slidePosition) : [])
  const uncovered = params.slides.filter((slide) => !covered.has(slide.position))
  // The operator's photos are placed by the operator, never by the desk: they do not count against
  // the candidate budget (review, 1 Oct). With no room left for a web photo, nothing is searched.
  const operatorCount = params.verifiedCandidates.filter((candidate) => params.isOperatorCandidate(candidate)).length
  const room = PHOTO_DESK_MAX_CANDIDATES - (params.verifiedCandidates.length - operatorCount)
  if (uncovered.length === 0 || room <= 0 || params.outsideSearch === false) {
    return {
      initialMatch,
      imageMatch: initialMatch,
      visualSearch: { provider: 'openrouter', model: '', status: 'skipped', requestedImages: 0, candidatePages: [] },
      commons: { status: 'skipped', queries: [], photos: [] },
      openverse: { status: 'skipped', queries: [], photos: [] },
      google: { status: 'skipped', queries: [], photos: [] },
      libraryQueries: { status: 'skipped', bySlide: new Map() },
      candidates: params.verifiedCandidates,
      measured: verifiedMeasured,
      searchedFor: [],
    }
  }
  const libraryFallback = commonsQueriesFor({
    requirements: params.requirements.filter((requirement) => uncovered.some((slide) => slide.position === requirement.position)),
    articleTitle: params.articleTitle,
  })
  // ENG-982 — about two library photos per uncovered slide from each library (ENG-921: four, searching again).
  const libraryLimit = params.again ? Math.max(4, Math.min(12, uncovered.length * 4)) : Math.max(2, Math.min(8, uncovered.length * 2))
  const again = params.again
  const libraryQueriesFor = (bySlide: Map<number, string[]>, max: number) => (again
    // Every query the slide's reading gave, and the fallbacks, re-ordered: max + 2 to reach past the tried ones.
    ? searchAgainQueries(interleaveLibraryQueries(bySlide, libraryFallback, max + 4), again, max + 2)
    : interleaveLibraryQueries(bySlide, libraryFallback, max))
  const failedLibrary = (error: unknown): CommonsPhotoSearchResult => ({ status: 'failed', queries: [], photos: [], error: error instanceof Error ? error.message : String(error) })
  const searchLibraries = async () => {
    const libraryQueries = await photoLibraryQueries({ articleTitle: params.articleTitle, slides: uncovered })
    // The slides' own subjects first; the places, a person and the title only fill what is left.
    const [commons, openverse] = await Promise.all([
      // ENG-2245 — the named people's own Wikipedia photos first.
      searchWikimediaCommonsPhotos({ queries: libraryQueriesFor(libraryQueries.bySlide, 4), limit: libraryLimit, ...withPeople(confirmedPeople(uncovered)) }).catch(failedLibrary),
      searchOpenversePhotos({ queries: libraryQueriesFor(libraryQueries.bySlide, 3), limit: libraryLimit }).catch(failedLibrary),
    ])
    return { libraryQueries, commons, openverse }
  }
  // ENG-2444 — Google Images, searched as a picture editor would: each uncovered slide's own subject, about three photos a slide.
  // Review: never with too little of the render's deadline left (the painter needs most of it), and within 20 s.
  const deskDeadline = params.stock?.deadlineAt ?? params.tryHarder?.deadlineAt
  const googleTime = deskDeadline === undefined || deskDeadline - Date.now() >= GOOGLE_MIN_LEFT_MS
  const googleQueries = params.briefs && googleTime ? briefQueriesFor(uncovered.map((slide) => slide.position), params.briefs) : []
  const searchGoogle = (): Promise<CommonsPhotoSearchResult> => (googleQueries.length > 0
    ? searchGoogleImages({ queries: googleQueries, limit: Math.max(3, Math.min(12, uncovered.length * 3)), maxMs: GOOGLE_MAX_MS }).catch(failedLibrary)
    : Promise.resolve({ status: 'skipped', queries: [], photos: [] }))
  const [visualSearch, { libraryQueries, commons, openverse }, google] = await Promise.all([
    discoverFocusedVisualSources({
      articleTitle: params.articleTitle,
      // ENG-921 — the operator's subject is already on the slide the caller hands in ("Photo wanted: …").
      slides: uncovered,
      // One photo per uncovered picture slide, not per picture slide. Searching again, at least five:
      // all three angles (event, named subjects, broader) run, and each reads more pages.
      requestedImages: again ? Math.max(5, uncovered.length * 2) : uncovered.length,
      protectedEntities,
      // ENG-2245 — and pages whose main photo is the named people themselves.
      ...withPeople(confirmedPeople(uncovered)),
      eventLabel: params.requirements.find((requirement) => requirement.eventLabel)?.eventLabel,
      ...(params.eventDate ? { eventDate: params.eventDate } : {}),
      sourceOutlets: params.sourceOutlets,
    }),
    searchLibraries(),
    searchGoogle(),
  ])

  const seenImages = new Set(params.verifiedCandidates.map((candidate) => candidate.imageUrl))
  // ENG-921 — a page the last search turned down is not a candidate again.
  const seenPages = new Set([...params.verifiedCandidates.map((candidate) => candidate.sourceUrl), ...(again?.excludePages ?? [])])
  const keep = (row: ResolvedSourceImage) => {
    if (seenImages.has(row.imageUrl) || seenPages.has(row.sourceUrl)) return false
    if (isPaidStockUrl(row.imageUrl) || isPaidStockUrl(row.sourceUrl)) return false
    seenImages.add(row.imageUrl)
    seenPages.add(row.sourceUrl)
    return true
  }
  const usable = visualSearch.candidatePages.filter((page) => page.status === 'usable' && page.imageUrl)
  // ENG-2444 — first: a photo of the slide's own subject is the one a picture editor would have picked.
  const googleCandidates = google.photos.filter(keep).map((row, index) => ({ ...row, id: `${params.webIdPrefix}google-${index + 1}` }))
  const specific = usable.filter((page) => page.focus !== 'broad').map(webRow).filter(keep)
  const commonsRows = commons.photos.filter(keep)
  const openverseRows = openverse.photos.filter(keep)
  const broad = usable.filter((page) => page.focus === 'broad').map(webRow).filter(keep)
  const specificCandidates = specific.map((row, index) => ({ ...row, id: `${params.webIdPrefix}${index + 1}` }))
  // The two libraries in turn, Commons first.
  const libraryCandidates = alternate(
    commonsRows.map((row, index) => ({ ...row, id: `${params.webIdPrefix}commons-${index + 1}` })),
    openverseRows.map((row, index) => ({ ...row, id: `${params.webIdPrefix}openverse-${index + 1}` })),
  )
  // ENG-982 — the news photos and the library photos in turn: on the 2 Oct baseline the web search
  // alone filled the budget, so the library photos (the ones an everyday subject needs) were cut.
  // ENG-2444 — the Google Images photos lead, every other place: the others keep their order behind them.
  const webCandidates: CarouselImageCandidate[] = [
    ...alternate(googleCandidates, alternate(specificCandidates, libraryCandidates)),
    ...broad.map((row, index) => ({ ...row, id: `${params.webIdPrefix}broad-${index + 1}` })),
  ]
  const candidates = [...params.verifiedCandidates, ...webCandidates.slice(0, room)]
  const verifiedIds = new Set(params.verifiedCandidates.map((candidate) => candidate.id))
  const newCandidates = candidates.filter((candidate) => !verifiedIds.has(candidate.id))
  const [imageMatch, webMeasured] = await Promise.all([
    newCandidates.length > 0
      ? extendCarouselImageMatch({
          slides: params.slides,
          previous: initialMatch,
          previousCandidates: params.verifiedCandidates,
          newCandidates,
          requirements: params.requirements,
          fetchPhoto: fetchBytes,
          batchSize: MATCHER_BATCH_SIZE,
          representative: true,
          ...(params.portraits ? { portraits: true } : {}),
          ...(params.ownMaterial ? { ownMaterial: true } : {}),
          attribution: params.attribution,
        })
      : Promise.resolve(initialMatch),
    measurePhotoDeskCandidates({ candidates: newCandidates, fetchBytes, ...measureWindows }),
  ])
  const measured = new Map([...verifiedMeasured, ...webMeasured])
  const first: PhotoDeskSearchResult = {
    initialMatch,
    imageMatch,
    visualSearch,
    commons,
    openverse,
    google,
    libraryQueries,
    candidates,
    measured,
    searchedFor: uncovered.map((slide) => slide.position),
  }
  // ENG-2038 — Pexels, for what the web rounds left without a photo.
  const stockRound = async (result: PhotoDeskSearchResult): Promise<PhotoDeskSearchResult> => {
    const stock = params.stock
    if (!stock) return result
    const coveredNow = stock.coveredAfter({ match: result.imageMatch, candidates: result.candidates, measured: result.measured })
    const bare = uncovered.filter((slide) => !coveredNow.has(slide.position))
    const bareSlides = bare.map((slide) => slide.position)
    if (bare.length === 0) return result
    const leftMs = stock.deadlineAt === undefined ? Number.POSITIVE_INFINITY : stock.deadlineAt - Date.now()
    if (leftMs < STOCK_MIN_LEFT_MS) return { ...result, stock: { status: 'skipped', reason: 'no_time_left', slides: bareSlides, added: 0 } }
    const startedAt = Date.now()
    let late = false
    const queries = stockQueriesFor(bareSlides, result.libraryQueries.bySlide, stock.subjects)
    const search = async () => {
      const found = await searchPexelsPhotos({ queries, limit: Math.min(STOCK_MAX_CANDIDATES, Math.max(3, bare.length * 3)) })
      if (found.status === 'skipped') return { skipped: found.queries.length === 0 ? 'no_queries' : 'no_key' }
      if (found.status === 'failed') return { error: found.error ?? 'pexels failed' }
      const added: CarouselImageCandidate[] = found.photos.filter(keep).slice(0, STOCK_MAX_CANDIDATES)
        .map((row, index) => ({ ...row, id: `${params.webIdPrefix}pexels-${index + 1}` }))
      if (added.length === 0 || late) return { added: [] as CarouselImageCandidate[], match: result.imageMatch, measuredMore: new Map<string, MeasuredCandidate>() }
      const [match, measuredMore] = await Promise.all([
        extendCarouselImageMatch({
          slides: params.slides,
          previous: result.imageMatch,
          previousCandidates: result.candidates,
          newCandidates: added,
          requirements: params.requirements,
          fetchPhoto: fetchBytes,
          batchSize: MATCHER_BATCH_SIZE,
          representative: true,
          ...(params.portraits ? { portraits: true } : {}),
          ...(params.ownMaterial ? { ownMaterial: true } : {}),
          attribution: params.attribution,
        }),
        measurePhotoDeskCandidates({ candidates: added, fetchBytes, ...measureWindows }),
      ])
      return { added, match, measuredMore }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      search().catch((error: unknown) => ({ error: error instanceof Error ? error.message.slice(0, 200) : String(error) })),
      new Promise<'timed_out'>((resolve) => { timer = setTimeout(() => { late = true; resolve('timed_out') }, STOCK_MAX_MS) }),
    ]).finally(() => clearTimeout(timer))
    const ms = Date.now() - startedAt
    if (outcome === 'timed_out') return { ...result, stock: { status: 'timed_out', slides: bareSlides, added: 0, queries, ms } }
    if ('skipped' in outcome) return { ...result, stock: { status: 'skipped', reason: outcome.skipped, slides: bareSlides, added: 0, queries, ms } }
    if ('error' in outcome) return { ...result, stock: { status: 'failed', reason: outcome.error, slides: bareSlides, added: 0, queries, ms } }
    if (outcome.added.length === 0) return { ...result, stock: { status: 'searched', reason: 'nothing_new', slides: bareSlides, added: 0, queries, ms } }
    const matched = outcome.match.status === 'matched' || result.imageMatch.status !== 'matched' ? outcome.match : result.imageMatch
    return {
      ...result,
      imageMatch: matched,
      candidates: [...result.candidates, ...outcome.added],
      measured: new Map([...result.measured, ...outcome.measuredMore]),
      stock: { status: 'searched', slides: bareSlides, added: outcome.added.length, queries, ms },
    }
  }
  if (!params.tryHarder || again) return stockRound(first)
  // ENG-1358 — the slides the whole first pool still leaves without a photo.
  const stillCovered = params.tryHarder.coveredAfter({ match: imageMatch, candidates, measured })
  const bare = uncovered.filter((slide) => !stillCovered.has(slide.position))
  const bareSlides = bare.map((slide) => slide.position)
  if (bare.length === 0) return stockRound({ ...first, tryHarder: { status: 'skipped', reason: 'every_slide_has_a_photo', slides: [], added: 0 } })
  const leftMs = params.tryHarder.deadlineAt === undefined ? Number.POSITIVE_INFINITY : params.tryHarder.deadlineAt - Date.now()
  if (leftMs < TRY_HARDER_MIN_LEFT_MS) return stockRound({ ...first, tryHarder: { status: 'skipped', reason: 'no_time_left', slides: bareSlides, added: 0 } })
  const startedAt = Date.now()
  // The round's result is dropped after its time limit; its paid steps not yet started never start.
  let late = false
  // Photos the first round found but its budget cut (review): free, so they go first.
  const leftOver = webCandidates.slice(room)
  const wider = async () => {
    const moreFallback = commonsQueriesFor({
      requirements: params.requirements.filter((requirement) => bare.some((slide) => slide.position === requirement.position)),
      articleTitle: params.articleTitle,
    })
    const tried = { excludePages: [], triedQueries: [...commons.queries, ...openverse.queries] }
    const moreLimit = Math.max(4, Math.min(12, bare.length * 4))
    // The web search and the libraries' reading run side by side (review), as in the first round.
    const [moreVisual, moreLibraries] = await Promise.all([
      discoverFocusedVisualSources({
        articleTitle: params.articleTitle,
        slides: bare,
        // All three angles (event, named subjects, broader), each reading more pages, as a search-again.
        requestedImages: Math.max(5, bare.length * 2),
        protectedEntities,
        ...withPeople(confirmedPeople(bare)),
        eventLabel: params.requirements.find((requirement) => requirement.eventLabel)?.eventLabel,
        ...(params.eventDate ? { eventDate: params.eventDate } : {}),
        sourceOutlets: params.sourceOutlets,
      }),
      (async () => {
        const moreQueries = await photoLibraryQueries({ articleTitle: params.articleTitle, slides: bare })
        const widerQueries = (max: number) => searchAgainQueries(interleaveLibraryQueries(moreQueries.bySlide, moreFallback, max + 4), tried, max + 2)
        const [moreCommons, moreOpenverse] = await Promise.all([
          searchWikimediaCommonsPhotos({ queries: widerQueries(4), limit: moreLimit }).catch(failedLibrary),
          searchOpenversePhotos({ queries: widerQueries(3), limit: moreLimit }).catch(failedLibrary),
        ])
        return { moreCommons, moreOpenverse }
      })(),
    ])
    const { moreCommons, moreOpenverse } = moreLibraries
    const queries = [...new Set([...moreCommons.queries, ...moreOpenverse.queries])]
    const moreUsable = moreVisual.candidatePages.filter((page) => page.status === 'usable' && page.imageUrl)
    const moreSpecific = moreUsable.filter((page) => page.focus !== 'broad').map(webRow).filter(keep)
    const moreLibrary = alternate(moreCommons.photos.filter(keep), moreOpenverse.photos.filter(keep))
    const moreBroad = moreUsable.filter((page) => page.focus === 'broad').map(webRow).filter(keep)
    const more: CarouselImageCandidate[] = [
      ...leftOver,
      ...[...alternate(moreSpecific, moreLibrary), ...moreBroad].map((row, index) => ({ ...row, id: `${params.webIdPrefix}more-${index + 1}` })),
    ].slice(0, TRY_HARDER_MAX_CANDIDATES)
    if (more.length === 0 || late) return { added: [] as CarouselImageCandidate[], match: imageMatch, measuredMore: new Map<string, MeasuredCandidate>(), queries }
    const [match, measuredMore] = await Promise.all([
      extendCarouselImageMatch({
        slides: params.slides,
        previous: imageMatch,
        previousCandidates: candidates,
        newCandidates: more,
        requirements: params.requirements,
        fetchPhoto: fetchBytes,
        batchSize: MATCHER_BATCH_SIZE,
        representative: true,
        ...(params.portraits ? { portraits: true } : {}),
        ...(params.ownMaterial ? { ownMaterial: true } : {}),
        attribution: params.attribution,
      }),
      measurePhotoDeskCandidates({ candidates: more, fetchBytes, ...measureWindows }),
    ])
    return { added: more, match, measuredMore, queries }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const outcome = await Promise.race([
    wider().catch((error: unknown) => ({ error: error instanceof Error ? error.message.slice(0, 200) : String(error) })),
    new Promise<'timed_out'>((resolve) => { timer = setTimeout(() => { late = true; resolve('timed_out') }, TRY_HARDER_MAX_MS) }),
  ]).finally(() => clearTimeout(timer))
  const ms = Date.now() - startedAt
  if (outcome === 'timed_out') return stockRound({ ...first, tryHarder: { status: 'timed_out', slides: bareSlides, added: 0, ms } })
  if ('error' in outcome) return stockRound({ ...first, tryHarder: { status: 'failed', reason: outcome.error, slides: bareSlides, added: 0, ms } })
  if (outcome.added.length === 0) return stockRound({ ...first, tryHarder: { status: 'searched', reason: 'nothing_new', slides: bareSlides, added: 0, queries: outcome.queries, ms } })
  // A matcher that failed on the new photos keeps the first round's matches.
  const matched = outcome.match.status === 'matched' || imageMatch.status !== 'matched' ? outcome.match : imageMatch
  return stockRound({
    ...first,
    imageMatch: matched,
    candidates: [...candidates, ...outcome.added],
    measured: new Map([...measured, ...outcome.measuredMore]),
    tryHarder: { status: 'searched', slides: bareSlides, added: outcome.added.length, queries: outcome.queries, ms },
  })
}
