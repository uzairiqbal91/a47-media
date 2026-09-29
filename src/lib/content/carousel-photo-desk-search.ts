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
import type { CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'
import { searchWikimediaCommonsPhotos, type CommonsPhotoSearchResult } from '@/lib/content/wikimedia-commons-photos'

/**
 * ENG-891 — the photo desk's search: every candidate the deck's picture slides could take, gathered at once.
 *
 *  1. cited-source (and the operator's) photos are scored and measured first, and the desk's own
 *     checks decide which picture slides they already cover (`coveredSlides`);
 *  2. for the slides left uncovered ONLY (none: no search at all — review, 1 Oct), the web is
 *     searched from three angles (event + place + date, the named subjects, broader), and
 *     Wikimedia Commons (free licence);
 *  3. the pool is cited photos first, then the event/entity web photos, then Commons, then the
 *     broader web photos, capped at {@link PHOTO_DESK_MAX_CANDIDATES}, with paid stock dropped;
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
  candidates: CarouselImageCandidate[]
  measured: Map<string, MeasuredCandidate>
  /** The picture slides the web and Commons were searched for (the ones the cited photos left uncovered). */
  searchedFor: number[]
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
  const measureWindows = { window: params.largestWindow, ...(params.windows ? { windows: params.windows } : {}) }
  const [initialMatch, verifiedMeasured] = await Promise.all([
    matchCarouselImages(params.slides, params.verifiedCandidates, params.requirements, { fetchPhoto: fetchBytes }),
    measurePhotoDeskCandidates({ candidates: params.verifiedCandidates, fetchBytes, ...measureWindows }),
  ])
  const covered = params.coveredSlides?.({ match: initialMatch, measured: verifiedMeasured })
    ?? new Set(initialMatch.status === 'matched' ? initialMatch.assignments.map((assignment) => assignment.slidePosition) : [])
  const uncovered = params.slides.filter((slide) => !covered.has(slide.position))
  // The operator's photos are placed by the operator, never by the desk: they do not count against
  // the candidate budget (review, 1 Oct). With no room left for a web photo, nothing is searched.
  const operatorCount = params.verifiedCandidates.filter((candidate) => params.isOperatorCandidate(candidate)).length
  const room = PHOTO_DESK_MAX_CANDIDATES - (params.verifiedCandidates.length - operatorCount)
  if (uncovered.length === 0 || room <= 0) {
    return {
      initialMatch,
      imageMatch: initialMatch,
      visualSearch: { provider: 'openrouter', model: '', status: 'skipped', requestedImages: 0, candidatePages: [] },
      commons: { status: 'skipped', queries: [], photos: [] },
      candidates: params.verifiedCandidates,
      measured: verifiedMeasured,
      searchedFor: [],
    }
  }
  const [visualSearch, commons] = await Promise.all([
    discoverFocusedVisualSources({
      articleTitle: params.articleTitle,
      slides: uncovered,
      // One photo per uncovered picture slide, not per picture slide.
      requestedImages: uncovered.length,
      protectedEntities,
      eventLabel: params.requirements.find((requirement) => requirement.eventLabel)?.eventLabel,
      ...(params.eventDate ? { eventDate: params.eventDate } : {}),
      sourceOutlets: params.sourceOutlets,
    }),
    searchWikimediaCommonsPhotos({
      queries: commonsQueriesFor({
        requirements: params.requirements.filter((requirement) => uncovered.some((slide) => slide.position === requirement.position)),
        articleTitle: params.articleTitle,
      }),
      limit: Math.max(2, Math.min(6, uncovered.length)),
    }).catch((error): CommonsPhotoSearchResult => ({ status: 'failed', queries: [], photos: [], error: error instanceof Error ? error.message : String(error) })),
  ])

  const seenImages = new Set(params.verifiedCandidates.map((candidate) => candidate.imageUrl))
  const seenPages = new Set(params.verifiedCandidates.map((candidate) => candidate.sourceUrl))
  const keep = (row: ResolvedSourceImage) => {
    if (seenImages.has(row.imageUrl) || seenPages.has(row.sourceUrl)) return false
    if (isPaidStockUrl(row.imageUrl) || isPaidStockUrl(row.sourceUrl)) return false
    seenImages.add(row.imageUrl)
    seenPages.add(row.sourceUrl)
    return true
  }
  const usable = visualSearch.candidatePages.filter((page) => page.status === 'usable' && page.imageUrl)
  const specific = usable.filter((page) => page.focus !== 'broad').map(webRow).filter(keep)
  const commonsRows = commons.photos.filter(keep)
  const broad = usable.filter((page) => page.focus === 'broad').map(webRow).filter(keep)
  const webCandidates: CarouselImageCandidate[] = [
    ...specific.map((row, index) => ({ ...row, id: `${params.webIdPrefix}${index + 1}` })),
    ...commonsRows.map((row, index) => ({ ...row, id: `${params.webIdPrefix}commons-${index + 1}` })),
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
        })
      : Promise.resolve(initialMatch),
    measurePhotoDeskCandidates({ candidates: newCandidates, fetchBytes, ...measureWindows }),
  ])
  return {
    initialMatch,
    imageMatch,
    visualSearch,
    commons,
    candidates,
    measured: new Map([...verifiedMeasured, ...webMeasured]),
    searchedFor: uncovered.map((slide) => slide.position),
  }
}
