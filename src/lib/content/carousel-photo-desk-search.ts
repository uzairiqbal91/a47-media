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
import { FIXED_PHOTO_ID_SUFFIX, fixPhoto, type FixablePhoto, type PhotoFixOutcome, type PhotoFixRecipe } from '@/lib/content/carousel-photo-fix'

/** A download that failed for good (4xx, not an image, too small): never retried. */
class DeterministicFetchFailure extends Error {}
import type { ResolvedSourceImage } from '@/lib/content/source-image'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'
import { searchWikimediaCommonsPhotos, type CommonsPhotoSearchResult } from '@/lib/content/wikimedia-commons-photos'
import { searchOpenversePhotos } from '@/lib/content/openverse-photos'
import { searchPexelsPhotos } from '@/lib/content/pexels-photos'
import { searchGoogleImages, type GoogleImagesSearchResult, type SocialPostHit } from '@/lib/content/serper-images'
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
 *     {@link PHOTO_DESK_MAX_CANDIDATES}, with paid stock dropped (the later rounds add bounded extras past the cap:
 *     the social round's posts, the try-harder and the stock rounds' photos);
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
  /** ENG-2444 — each slide's Google Images plan: its own queries and how many of their photos it takes. */
  googlePlan?: GoogleSlidePlan[]
  /** ENG-2444 — every Google photo the desk tried, in the order tried: what became of it is read by {@link googlePhotoFates}. */
  googleTrace?: GooglePhotoTrace[]
  /** ENG-2444 phase 2c — the social-post round for the person slides nothing covered (see {@link SocialRoundRecord}). */
  social?: SocialRoundRecord
  /** ENG-2444 phase 2c — every social post the round read, in order: what became of it is read by {@link googlePhotoFates}. */
  socialTrace?: GooglePhotoTrace[]
  /** ENG-2444 — why each candidate that would not download failed (`http_403`, `network`, …), by candidate id. */
  downloadFailures?: ReadonlyMap<string, string>
  /** ENG-2444 — each round's matcher trouble (a failed batch, unreadable rows): a later round never hides an earlier one's. */
  matcherErrors?: Array<{ round: 'initial' | 'first' | 'social' | 'try_harder' | 'fix' | 'stock'; error: string }>
  /** ENG-2445 phase 3 — the fix round: photos mended with Gemini for the slides still without one (see {@link FixRoundRecord}). */
  fix?: FixRoundRecord
}

/**
 * ENG-2445 (carousel pictures, phase 3) — after the web rounds and before Pexels, the picture slides still without a
 * photo may take a real photo the desk turned down only for what can be mended: an outlet's text, logo or watermark
 * printed on it (cleaned), or too small for the slide (enlarged to 2K). First, the Google photos found for those slides
 * that were too small to download for the pool (400 px wide and up) are read by the matcher, for picking only (never
 * pooled: off the desk nothing checks a photo's size). Then the caller's `fixable`
 * picks at most {@link FIX_MAX_PHOTOS}, one a slide; each is mended and checked against its original
 * (`carousel-photo-fix.ts`), stored, and the mended copy (`<id>-fixed`) is read again by the matcher and measured: it
 * is placed only under every normal check. Bounded by {@link FIX_MAX_MS}; never started with less than
 * {@link FIX_MIN_LEFT_MS} of the render left.
 */
export interface FixRoundRecord {
  status: 'searched' | 'skipped' | 'timed_out' | 'failed'
  reason?: string
  slides: number[]
  /** Too-small Google photos the round had the matcher read for those slides. */
  small?: string[]
  fixes: Array<{ from: string; slide: number; recipe: PhotoFixRecipe; outcome: string; id?: string; ms?: number; faces?: string }>
  added: number
  ms?: number
}

/** ENG-2445 — the most photos one carousel mends (each one Gemini image edit and one small check). */
export const FIX_MAX_PHOTOS = 3
/** ENG-2445 — the most too-small Google photos the round reads, and per slide. */
export const FIX_MAX_SMALL = 4
export const FIX_MAX_SMALL_PER_SLIDE = 2
/** ENG-2445 — the round's own limit: reading the small photos, the edits side by side, and the matcher on the mended ones. */
export const FIX_MAX_MS = 140_000
/** ENG-2445 review — what each mend leaves the round: storing, the matcher's re-read and the measuring of the mended copies. */
export const FIX_REREAD_RESERVE_MS = 40_000
/** ENG-2445 — the render's deadline must be this far off for the round to start: its own time and the painter's reserve. */
export const FIX_MIN_LEFT_MS = FIX_MAX_MS + 180_000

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
/** ENG-2444 review — Google Images' share of the first round, and the deadline it needs left to start. */
export const GOOGLE_MAX_MS = 20_000
export const GOOGLE_MIN_LEFT_MS = 180_000
/**
 * ENG-2444 (staging 90a9918c, 27 Nov: slide 2, about Mattar Al Tayer, got one Google portrait of him and an AI
 * likeness) — a slide briefed `person` takes up to this many Google photos from its own searches: a portrait is the
 * hardest photo to pass (the right face, alone, sharp at its window), so it gets the most tries.
 */
export const GOOGLE_PERSON_SLIDE_PHOTOS = 4
/** Any other briefed slide: this many, or {@link GOOGLE_SLIDE_PHOTOS_MANY} when three or more such slides are searched. */
export const GOOGLE_SLIDE_PHOTOS = 3
export const GOOGLE_SLIDE_PHOTOS_MANY = 2
/** The most Google photos one round adds to the pool. */
export const GOOGLE_MAX_PHOTOS = 12
/** A slide whose photos will not download (a 403, not a photo) tries up to this many further results of its own. */
export const GOOGLE_SPARE_TRIES = 3

/** ENG-2444 — one slide's Google Images searches and how many of their photos it takes. */
export interface GoogleSlidePlan {
  position: number
  person: boolean
  queries: string[]
  limit: number
}

/**
 * ENG-2444 — each briefed slide's Google Images searches, at most `max` in all: every slide's first query, then a
 * person slide's others (its portraits need the tries), then the other slides' in turn. A person slide takes up to
 * {@link GOOGLE_PERSON_SLIDE_PHOTOS} photos, any other {@link GOOGLE_SLIDE_PHOTOS} (two when three or more are
 * searched), {@link GOOGLE_MAX_PHOTOS} in all. A slide briefed `none` is not searched; a query two slides share is
 * searched once, for the first. Returns the plan and the searches in the order they run. PURE.
 */
export function googleSearchPlan(positions: readonly number[], briefs: ReadonlyMap<number, PictureBrief>, max = GOOGLE_MAX_QUERIES): { slides: GoogleSlidePlan[]; queries: string[] } {
  const briefed = positions.map((position) => briefs.get(position)).filter((brief): brief is PictureBrief => brief !== undefined && brief.kind !== 'none')
  const seen = new Set<string>()
  const lists = briefed.map((brief) => brief.queries.map((query) => query.replace(/\s+/g, ' ').trim()).filter((query) => {
    const key = query.toLowerCase()
    if (query.length < 3 || seen.has(key)) return false
    seen.add(key)
    return true
  }))
  const taken = briefed.map(() => 0)
  const order: string[] = []
  const take = (index: number) => {
    if (order.length >= max || taken[index] >= lists[index].length) return
    order.push(lists[index][taken[index]++])
  }
  briefed.forEach((_, index) => take(index))
  briefed.forEach((brief, index) => { if (brief.kind === 'person') while (order.length < max && taken[index] < lists[index].length) take(index) })
  for (let round = 1; order.length < max && briefed.some((brief, index) => brief.kind !== 'person' && taken[index] < lists[index].length); round++) {
    briefed.forEach((brief, index) => { if (brief.kind !== 'person' && taken[index] <= round) take(index) })
  }
  const others = briefed.filter((brief) => brief.kind !== 'person').length
  const slides = briefed.map((brief, index) => ({
    position: brief.position,
    person: brief.kind === 'person',
    queries: lists[index].slice(0, taken[index]),
    limit: brief.kind === 'person' ? GOOGLE_PERSON_SLIDE_PHOTOS : others >= 3 ? GOOGLE_SLIDE_PHOTOS_MANY : GOOGLE_SLIDE_PHOTOS,
  })).filter((slide) => slide.queries.length > 0)
  // Over the round's limit: the other slides give up photos first, the last slide first, never below one each.
  const total = () => slides.reduce((sum, slide) => sum + slide.limit, 0)
  for (const person of [false, true]) {
    while (total() > GOOGLE_MAX_PHOTOS && slides.some((slide) => slide.person === person && slide.limit > 1)) {
      for (let index = slides.length - 1; index >= 0 && total() > GOOGLE_MAX_PHOTOS; index--) {
        if (slides[index].person === person && slides[index].limit > 1) slides[index].limit--
      }
    }
  }
  return { slides, queries: order }
}

/** ENG-2444 — one Google photo the desk tried for a slide, and where it stopped when that was before the pool. */
export interface GooglePhotoTrace {
  id: string
  /** The slide whose searches found it (absent: the search gave no per-query results). */
  slide?: number
  imageUrl: string
  sourceUrl: string
  /** Set when it never reached the pool: `download_failed:<reason>`, `already_a_candidate` (a cited photo or its page), `paid_stock`. */
  stopped?: string
}

/**
 * ENG-2444 — each planned slide's Google photos, from its own searches, Google's order taken from each search in turn.
 * The person slides choose first, then the others; a photo (or its page) goes to the first slide that tries it, and a
 * slide claims a photo only when it tries it. Each photo is downloaded now (once, shared with the matcher and the
 * measurements); one that will not download is replaced by the slide's next result, up to {@link GOOGLE_SPARE_TRIES}
 * more. Review: nothing new starts after `deadlineAt`, and a download still running then is not waited for — it is
 * picked unread (the matcher and the measurements wait for it, or record its failure). Ids are `<prefix>google-<slide>-<n>`.
 */
export async function pickGooglePhotos(params: {
  plan: GoogleSlidePlan[]
  result: GoogleImagesSearchResult
  idPrefix: string
  /** Why a photo is never tried (`already_a_candidate`: a cited photo, or a page searched before), or null. */
  excluded: (row: ResolvedSourceImage) => string | null
  /** Downloads the photo; returns why it failed, or null when it downloaded. */
  download: (candidate: CarouselImageCandidate & { slide?: number }) => Promise<string | null>
  /** Epoch ms: no wave or spare starts after it, and no download is waited for past it. */
  deadlineAt?: number
}): Promise<{ picked: Array<CarouselImageCandidate & { slide?: number }>; trace: GooglePhotoTrace[] }> {
  const byQuery = params.result.byQuery
  if (!byQuery) {
    // No per-search results: Google's own mix, in order, for no slide in particular.
    const picked = params.result.photos.filter((row) => !params.excluded(row)).slice(0, GOOGLE_MAX_PHOTOS)
      .map((row, index) => ({ ...row, id: `${params.idPrefix}google-${index + 1}` }))
    return { picked, trace: picked.map((row) => ({ id: row.id, imageUrl: row.imageUrl, sourceUrl: row.sourceUrl })) }
  }
  const deadlineAt = params.deadlineAt ?? Number.POSITIVE_INFINITY
  const listFor = new Map(params.result.queries.map((query, index) => [query.toLowerCase(), byQuery[index] ?? []]))
  const claimed = new Set<string>()
  type Wave = Array<{ candidate: CarouselImageCandidate & { slide: number }; excluded: string | null }>
  const states = params.plan.map((slide) => {
    const lists = slide.queries.map((query) => listFor.get(query.toLowerCase()) ?? [])
    const rows: ResolvedSourceImage[] = []
    for (let round = 0; lists.some((list) => list.length > round); round++) for (const list of lists) if (list[round]) rows.push(list[round])
    return { slide, rows, next: 0, tries: 0, picked: [] as Array<CarouselImageCandidate & { slide: number }>, trace: [] as GooglePhotoTrace[], wave: [] as Wave }
  })
  /** The slide's next photos to try, claimed now (one synchronous step: no two slides take one photo). */
  const nextWave = (state: (typeof states)[number]): Wave => {
    const wave: Wave = []
    let tried = 0
    const most = state.slide.limit + GOOGLE_SPARE_TRIES
    while (tried < state.slide.limit - state.picked.length && state.next < state.rows.length && state.tries < most) {
      const row = state.rows[state.next++]
      if (claimed.has(row.imageUrl) || claimed.has(row.sourceUrl)) continue
      claimed.add(row.imageUrl)
      claimed.add(row.sourceUrl)
      const excluded = params.excluded(row)
      wave.push({ candidate: { ...row, id: `${params.idPrefix}google-${state.slide.position}-${state.next}`, slide: state.slide.position }, excluded })
      if (!excluded) {
        tried++
        state.tries++
      }
    }
    return wave
  }
  // The first waves are claimed person slides first, in one go: who gets a shared photo never depends on timing.
  for (const state of [...states].sort((a, b) => Number(b.slide.person) - Number(a.slide.person))) state.wave = nextWave(state)
  const waitFor = async (candidate: CarouselImageCandidate & { slide: number }): Promise<string | null | 'pending'> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const left = Math.max(0, deadlineAt - Date.now())
    return Promise.race([
      params.download(candidate).then((failure) => (failure ? `download_failed:${failure}` : null), () => 'download_failed:error'),
      ...(Number.isFinite(left) ? [new Promise<'pending'>((resolve) => { timer = setTimeout(() => resolve('pending'), left) })] : []),
    ]).finally(() => clearTimeout(timer))
  }
  await Promise.all(states.map(async (state) => {
    while (state.wave.length > 0) {
      const outcomes = await Promise.all(state.wave.map(({ candidate, excluded }) => (excluded ? Promise.resolve(excluded) : waitFor(candidate))))
      state.wave.forEach(({ candidate }, index) => {
        const outcome = outcomes[index]
        const stopped = outcome === 'pending' ? null : outcome
        state.trace.push({ id: candidate.id, slide: state.slide.position, imageUrl: candidate.imageUrl, sourceUrl: candidate.sourceUrl, ...(stopped ? { stopped } : {}) })
        if (!stopped) state.picked.push(candidate)
      })
      state.wave = Date.now() < deadlineAt ? nextWave(state) : []
    }
  }))
  return { picked: states.flatMap((state) => state.picked), trace: states.flatMap((state) => state.trace) }
}

/**
 * ENG-2444 — what became of each Google photo, compact enough for the render record: `cut_by_pool_cap`,
 * `download_failed:<reason>`, `not_scored` (the matcher never read it), `placed:<slide>`, `desk_refused:<checks>`,
 * `passed_not_placed` (another photo won its slide), `gate_refused:<codes>`, `below_bar:<score>`, `already_a_candidate`,
 * `paid_stock` or `not_considered`. Its own slide's verdict is the one read; a photo found for no slide takes the first. PURE.
 */
export function googlePhotoFates(params: {
  trace: readonly GooglePhotoTrace[]
  /** The candidates of the whole pool, every round. */
  pooled: ReadonlySet<string>
  downloadFailures?: ReadonlyMap<string, string>
  /** The candidates the matcher read. */
  scored: ReadonlySet<string>
  /** The photo placed on each slide (candidate id → slide). */
  placed: ReadonlyMap<string, number>
  verdicts: ReadonlyArray<{ slidePosition: number; candidateId: string; pass: boolean; failed: readonly string[] }>
  screened: ReadonlyArray<{ slidePosition: number; candidateId: string; why: readonly string[] }>
}): Array<{ id: string; slide?: number; image: string; page: string; fate: string }> {
  const hostOf = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return ''
    }
  }
  const mine = <T extends { slidePosition: number; candidateId: string }>(rows: ReadonlyArray<T>, entry: GooglePhotoTrace): T | undefined => {
    const own = rows.filter((row) => row.candidateId === entry.id)
    return own.find((row) => row.slidePosition === entry.slide) ?? (entry.slide === undefined ? own[0] : undefined)
  }
  const fateOf = (entry: GooglePhotoTrace): string => {
    if (entry.stopped) return entry.stopped
    if (!params.pooled.has(entry.id)) return 'cut_by_pool_cap'
    const failure = params.downloadFailures?.get(entry.id)
    if (failure) return `download_failed:${failure}`
    if (!params.scored.has(entry.id)) return 'not_scored'
    const placedOn = params.placed.get(entry.id)
    if (placedOn !== undefined) return `placed:${placedOn}`
    const verdict = mine(params.verdicts, entry)
    if (verdict) return verdict.pass ? 'passed_not_placed' : `desk_refused:${verdict.failed.join('+')}`
    const screened = mine(params.screened, entry)
    if (screened) {
      const below = screened.why.find((why) => why.startsWith('match_score_below_bar:'))
      return below ? `below_bar:${below.slice('match_score_below_bar:'.length)}` : `gate_refused:${screened.why.join('+')}`
    }
    return 'not_considered'
  }
  return params.trace.map((entry) => ({
    id: entry.id,
    ...(entry.slide !== undefined ? { slide: entry.slide } : {}),
    image: hostOf(entry.imageUrl),
    page: hostOf(entry.sourceUrl),
    fate: fateOf(entry),
  }))
}

/**
 * ENG-2444 phase 2c (Andre, 27 Nov) — a person slide with no photo after the first round may take a photo from an
 * Instagram or Facebook PHOTO post Google Images found for its own searches (kept aside by `serper-images.ts`), read
 * through the Apify single-post reader (`resolveSocialPostMedia`) for its full-size image. Bounded: first round only,
 * with {@link SOCIAL_MIN_LEFT_MS} of the render's deadline left; at most {@link SOCIAL_MAX_POSTS} posts a carousel, read
 * side by side, each within {@link SOCIAL_RESOLVE_MS}; the round's result is dropped after {@link SOCIAL_MAX_MS}. A video
 * post (a reel, a Facebook video, TikTok) is never read or taken. Every desk check still decides: an outlet's designed
 * post (a headline, a logo) is refused as watermarked. A post from the person's own account goes first, but whose
 * account it is is never evidence of who is in the photo: only the post's own caption is its source words. Its spend
 * is the reader's own Apify ledger row. Its posts are a bounded extra OUTSIDE {@link PHOTO_DESK_MAX_CANDIDATES} (staging
 * fa6dc9df: the first round fills the cap on most decks). Not run when the cited photos alone fill the cap: that early
 * return searches nothing (a known gap, ENG-2444).
 */
export interface SocialRoundRecord {
  status: 'searched' | 'skipped' | 'timed_out' | 'failed'
  reason?: string
  /** The person slides it was run for. */
  slides: number[]
  /** Each post read: its candidate id, slide, address, whether it is the person's own account, and why it stopped. */
  posts: Array<{ id: string; slide: number; post: string; own_account: boolean; stopped?: string }>
  added: number
  ms?: number
}
/** ENG-2444 phase 2c — the most social posts one carousel reads. */
export const SOCIAL_MAX_POSTS = 2
/** Each post's read, Apify's run and its settling included. */
export const SOCIAL_RESOLVE_MS = 40_000
/** The round's own limit: the reads and the matcher's one call on what they found. */
export const SOCIAL_MAX_MS = 80_000
/** What the later rounds and the painter still need once the round is over. */
export const SOCIAL_PAINT_RESERVE_MS = 180_000
/** Review of PR #2876 — the render's deadline must be this far off for the round to start: its own 80 s and the reserve. */
export const SOCIAL_MIN_LEFT_MS = SOCIAL_MAX_MS + SOCIAL_PAINT_RESERVE_MS

/** What the desk needs from a read post (`SocialPostMedia`). */
export interface SocialPostRead {
  imageUrl: string
  caption?: string
  authorHandle?: string
  kind: 'image' | 'carousel' | 'video'
}

const OWN_ACCOUNT_AFFIX = /^(?:official|real|the|hh|he|dr|sheikh|excellency|office|of)*\d*$/

/**
 * ENG-2444 phase 2c — the account is the person's own: its handle or page name, letters and digits only, is one of the
 * names run together ("mattaraltayer", "Mattar Al Tayer"), with nothing else round it but an honorific or "official"
 * ("hhmattaraltayer", "mattaraltayerofficial"). A fan page, an outlet or a relative ("mattaraltayerfans",
 * "rashidmattaraltayer") is not. PURE.
 */
export function isOwnAccount(handle: string | undefined, names: readonly string[]): boolean {
  const key = (handle ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (key.length < 4) return false
  return names.some((name) => {
    const full = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
    if (full.length < 6) return false
    const at = key.indexOf(full)
    if (at < 0) return false
    return OWN_ACCOUNT_AFFIX.test(key.slice(0, at)) && OWN_ACCOUNT_AFFIX.test(key.slice(at + full.length))
  })
}

/**
 * ENG-2444 phase 2c — which social posts to read: each bare person slide's own searches' posts, in Google's order, one
 * post a slide in turn, a Facebook post whose address names the person's own page first; at most `max`, one read per
 * post. PURE.
 */
export function pickSocialPosts(params: {
  slides: ReadonlyArray<{ position: number; queries: readonly string[]; people: readonly string[] }>
  queries: readonly string[]
  socialByQuery: ReadonlyArray<readonly SocialPostHit[]>
  /** A post already a candidate (its page): never read again. */
  excluded?: (postUrl: string) => boolean
  max?: number
}): Array<{ slide: number; hit: SocialPostHit; people: readonly string[] }> {
  const max = params.max ?? SOCIAL_MAX_POSTS
  const listFor = new Map(params.queries.map((query, index) => [query.toLowerCase(), params.socialByQuery[index] ?? []]))
  const perSlide = params.slides.map((slide) => {
    const lists = slide.queries.map((query) => listFor.get(query.toLowerCase()) ?? [])
    const hits: SocialPostHit[] = []
    for (let round = 0; lists.some((list) => list.length > round); round++) for (const list of lists) if (list[round]) hits.push(list[round])
    const own = hits.filter((hit) => isOwnAccount(hit.ownerHint, slide.people))
    return { slide, hits: [...own, ...hits.filter((hit) => !own.includes(hit))] }
  })
  const seen = new Set<string>()
  const out: Array<{ slide: number; hit: SocialPostHit; people: readonly string[] }> = []
  const next = perSlide.map(() => 0)
  // The own-account posts of every slide first, then one post a slide in turn.
  for (const ownFirst of [true, false]) {
    for (let progressed = true; progressed && out.length < max;) {
      progressed = false
      perSlide.forEach((entry, index) => {
        while (out.length < max && next[index] < entry.hits.length) {
          const hit = entry.hits[next[index]]
          if (ownFirst && !isOwnAccount(hit.ownerHint, entry.slide.people)) return
          next[index]++
          if (seen.has(hit.postUrl) || params.excluded?.(hit.postUrl)) continue
          seen.add(hit.postUrl)
          out.push({ slide: entry.slide.position, hit, people: entry.slide.people })
          progressed = true
          return
        }
      })
    }
  }
  return out
}

/**
 * ENG-2444 phase 2c — a read post as a desk candidate, or why not: `video_post` (a reel or a video), `no_image`. Its
 * credit names the account and the platform; its source words are the post's own caption only. Whose account it is
 * (`ownAccount`) orders the posts and is recorded, but is never written into the source words: an own account's post
 * of someone else ("Welcoming our guests") must never read as the person (review of PR #2876). PURE.
 */
export function socialPostCandidate(params: {
  id: string
  hit: SocialPostHit
  media: SocialPostRead
  people: readonly string[]
}): { candidate: CarouselImageCandidate; ownAccount: boolean } | { stopped: string; ownAccount: boolean } {
  const handle = params.media.authorHandle?.trim() || params.hit.ownerHint || ''
  const ownAccount = isOwnAccount(handle, params.people)
  if (params.media.kind === 'video') return { stopped: 'video_post', ownAccount }
  const imageUrl = params.media.imageUrl?.trim() ?? ''
  if (!imageUrl.startsWith('https://')) return { stopped: 'no_image', ownAccount }
  const platform = params.hit.platform === 'instagram' ? 'Instagram' : 'Facebook'
  // The post's own words: its caption as read, else the words Google showed for it.
  const caption = (params.media.caption ?? params.hit.title).replace(/\s+/g, ' ').trim()
  const who = handle || `a ${platform} account`
  return {
    ownAccount,
    candidate: {
      id: params.id,
      imageUrl,
      sourceUrl: params.hit.postUrl,
      sourceName: (caption || `${platform} post`).slice(0, 200),
      outlet: `${who} on ${platform}`.slice(0, 80),
      ...(caption ? { pageText: caption.slice(0, 1200) } : {}),
    },
  }
}

/** Lists taken one from each in turn: every list's first, then every list's second. */
function inTurn<T>(lists: T[][]): T[] {
  const out: T[] = []
  for (let round = 0; lists.some((list) => list.length > round); round++) for (const list of lists) if (round < list.length) out.push(list[round])
  return out
}

/**
 * ENG-2444 review — the order the Google photos join the pool in, so the cap never leaves a searched slide out: first
 * every slide's first photo (the person slides first), then each person slide's second; those `lead` the pool. The
 * `rest` follow slide by slide in turn (person slides first in each turn), every other place among the other sources;
 * photos found for no slide come last. PURE.
 */
export function googlePoolOrder<C extends { id: string }>(candidates: C[], picked: ReadonlyArray<{ id: string; slide?: number }>, plan: readonly GoogleSlidePlan[]): { lead: C[]; rest: C[] } {
  const slideOf = new Map(picked.map((row) => [row.id, row.slide]))
  const ordered = [...plan.filter((slide) => slide.person), ...plan.filter((slide) => !slide.person)]
  const bySlide = ordered.map((slide) => candidates.filter((candidate) => slideOf.get(candidate.id) === slide.position))
  const lead = [
    ...bySlide.flatMap((list) => list.slice(0, 1)),
    ...ordered.flatMap((slide, index) => (slide.person ? bySlide[index].slice(1, 2) : [])),
  ]
  const leading = new Set(lead.map((candidate) => candidate.id))
  const rest = [
    ...inTurn(bySlide.map((list) => list.filter((candidate) => !leading.has(candidate.id)))),
    ...candidates.filter((candidate) => slideOf.get(candidate.id) === undefined),
  ]
  return { lead, rest }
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
  /**
   * ENG-2444 phase 2c — reads one Instagram or Facebook photo post (the Apify single-post reader, its spend on the
   * run's ledger) within `deadlineAt`; null when it could not be read. Absent: no social round.
   */
  socialPosts?: { read: (postUrl: string, deadlineAt: number) => Promise<SocialPostRead | null> }
  /** ENG-2446 — the briefs' Google Images searches only: no web pages read, no free libraries (a likeness's reference). */
  googleOnly?: true
  /**
   * ENG-2445 phase 3 — the fix round (see {@link FixRoundRecord}). `coveredAfter` says which slides the pool covers under
   * the desk's checks; `fixable` picks the photos to mend for the bare slides (best first); `store` saves a mended photo
   * and returns its address (null: not stored, not used). Absent: no fix round.
   */
  fix?: {
    coveredAfter: (pool: { match: CarouselImageMatchResult; candidates: CarouselImageCandidate[]; measured: Map<string, MeasuredCandidate> }) => Set<number>
    fixable: (pool: { match: CarouselImageMatchResult; candidates: CarouselImageCandidate[]; measured: Map<string, MeasuredCandidate> }, bare: number[]) => FixablePhoto[]
    store: (bytes: Buffer, candidateId: string) => Promise<string | null>
    deadlineAt?: number
    /** Tests: the mend itself (default {@link fixPhoto}). */
    mend?: (bytes: Buffer, recipe: PhotoFixRecipe, deadlineAt: number, overlayText?: string) => Promise<PhotoFixOutcome>
  }
}): Promise<PhotoDeskSearchResult> {
  /** ENG-2444 — why each download failed (the last try's reason), for the record. */
  const downloadFailures = new Map<string, string>()
  /** ENG-2445 — photos too small for the pool but big enough to enlarge, by candidate id (the fix round's). */
  const smallBytes = new Map<string, Buffer>()
  const fetchOnce = async (candidate: Pick<CarouselImageCandidate, 'id' | 'imageUrl'>): Promise<Buffer | null> => {
    if (params.isOperatorCandidate(candidate as CarouselImageCandidate)) {
      const downloaded = await downloadImageAsBase64(candidate.imageUrl).catch(() => null)
      const bytes = downloaded && !downloaded.mime.includes('svg') ? Buffer.from(downloaded.base64, 'base64') : null
      if (bytes) downloadFailures.delete(candidate.id)
      else downloadFailures.set(candidate.id, 'operator_photo_unreadable')
      return bytes
    }
    const fetched = await fetchSourcePhotoDetailed(candidate.imageUrl)
    if ('bytes' in fetched) {
      downloadFailures.delete(candidate.id)
      return fetched.bytes
    }
    downloadFailures.set(candidate.id, fetched.failure)
    if (fetched.small) smallBytes.set(candidate.id, fetched.small)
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
      downloadFailures,
      ...(initialMatch.error ? { matcherErrors: [{ round: 'initial' as const, error: initialMatch.error.slice(0, 300) }] } : {}),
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
  // ENG-2444 — each slide's own searches and share: a person slide up to four photos of its person.
  const googlePlan = params.briefs && googleTime ? googleSearchPlan(uncovered.map((slide) => slide.position), params.briefs) : { slides: [], queries: [] }
  const seenImages = new Set(params.verifiedCandidates.map((candidate) => candidate.imageUrl))
  // ENG-921 — a page the last search turned down is not a candidate again.
  const seenPages = new Set([...params.verifiedCandidates.map((candidate) => candidate.sourceUrl), ...(again?.excludePages ?? [])])
  /** ENG-2445 — the Google photos too small for the pool, each with the slide it was found for. */
  const smallGoogle: Array<CarouselImageCandidate & { slide: number }> = []
  const searchGoogle = async (): Promise<{ google: GoogleImagesSearchResult; picked: Array<CarouselImageCandidate & { slide?: number }>; trace: GooglePhotoTrace[] }> => {
    if (googlePlan.queries.length === 0) return { google: { status: 'skipped', queries: [], photos: [] }, picked: [], trace: [] }
    // Review: the search and the picks' downloads share Google's one budget.
    const startedAt = Date.now()
    const limit = Math.min(GOOGLE_MAX_PHOTOS, googlePlan.slides.reduce((sum, slide) => sum + slide.limit, 0))
    const google = await searchGoogleImages({ queries: googlePlan.queries, limit, maxMs: GOOGLE_MAX_MS }).catch(failedLibrary)
    if (google.status !== 'completed') return { google, picked: [], trace: [] }
    // Each photo is downloaded as it is picked, beside the other searches: one that will not download gives its
    // place to the slide's next result (staging 90a9918c: Arabian Business answered 403 for Mattar Al Tayer).
    const { picked, trace } = await pickGooglePhotos({
      plan: googlePlan.slides,
      result: google,
      idPrefix: params.webIdPrefix,
      excluded: (row) => (seenImages.has(row.imageUrl) || seenPages.has(row.sourceUrl)
        ? 'already_a_candidate'
        : isPaidStockUrl(row.imageUrl) || isPaidStockUrl(row.sourceUrl) ? 'paid_stock' : null),
      download: async (candidate) => {
        if (await fetchBytes(candidate)) return null
        // ENG-2445 — too small for the pool, big enough to enlarge: kept for the fix round, for its slide.
        if (smallBytes.has(candidate.id) && candidate.slide !== undefined) smallGoogle.push(candidate as CarouselImageCandidate & { slide: number })
        return downloadFailures.get(candidate.id) ?? 'unreadable'
      },
      deadlineAt: startedAt + GOOGLE_MAX_MS,
    })
    return { google, picked, trace }
  }
  const [visualSearch, { libraryQueries, commons, openverse }, { google, picked: googlePicked, trace: googleTrace }] = await Promise.all([
    params.googleOnly
      ? Promise.resolve<PerplexityVisualSearchResult>({ provider: 'openrouter', model: '', status: 'skipped', requestedImages: 0, candidatePages: [] })
      : discoverFocusedVisualSources({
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
    params.googleOnly
      ? Promise.resolve({ libraryQueries: { status: 'skipped', bySlide: new Map() } as PhotoLibraryQueriesResult, commons: { status: 'skipped', queries: [], photos: [] } as CommonsPhotoSearchResult, openverse: { status: 'skipped', queries: [], photos: [] } as CommonsPhotoSearchResult })
      : searchLibraries(),
    searchGoogle(),
  ])

  const keep = (row: ResolvedSourceImage) => {
    if (seenImages.has(row.imageUrl) || seenPages.has(row.sourceUrl)) return false
    if (isPaidStockUrl(row.imageUrl) || isPaidStockUrl(row.sourceUrl)) return false
    seenImages.add(row.imageUrl)
    seenPages.add(row.sourceUrl)
    return true
  }
  const usable = visualSearch.candidatePages.filter((page) => page.status === 'usable' && page.imageUrl)
  // ENG-2444 — first: a photo of the slide's own subject is the one a picture editor would have picked.
  const googleCandidates: CarouselImageCandidate[] = googlePicked.filter(keep).map(({ slide: _slide, ...candidate }) => candidate)
  const { lead: googleLead, rest: googleRest } = googlePoolOrder(googleCandidates, googlePicked, googlePlan.slides)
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
    ...googleLead,
    ...alternate(googleRest, alternate(specificCandidates, libraryCandidates)),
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
  /** ENG-2444 — a round's matcher trouble, kept: the next round's `webPhotoMatch` replaces this one's. */
  const matcherErrors: NonNullable<PhotoDeskSearchResult['matcherErrors']> = []
  const noteMatcher = (round: 'first' | 'social' | 'try_harder' | 'fix' | 'stock', match: CarouselImageMatchResult) => {
    const error = match.webPhotoMatch?.error ?? (match.webPhotoMatch?.status === 'vision_unavailable' ? 'vision_unavailable' : undefined)
    if (error) matcherErrors.push({ round, error: error.slice(0, 300) })
  }
  // Review — the cited photos' own call: a failure, or the photos and scores its reply left unread.
  if (initialMatch.error) matcherErrors.push({ round: 'initial', error: initialMatch.error.slice(0, 300) })
  if (newCandidates.length > 0) noteMatcher('first', imageMatch)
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
    ...(googlePlan.slides.length > 0 ? { googlePlan: googlePlan.slides } : {}),
    ...(googleTrace.length > 0 ? { googleTrace } : {}),
    downloadFailures,
    matcherErrors,
  }
  // ENG-2444 phase 2c — the person slides the first round left bare may take a social post's photo (see SocialRoundRecord).
  const socialRound = async (result: PhotoDeskSearchResult): Promise<PhotoDeskSearchResult> => {
    const reader = params.socialPosts
    const coveredAfter = params.tryHarder?.coveredAfter ?? params.stock?.coveredAfter
    const socialByQuery = google.status === 'completed' ? google.socialByQuery : undefined
    const personPlans = googlePlan.slides.filter((slide) => slide.person)
    if (!reader || !coveredAfter || !socialByQuery || personPlans.length === 0) return result
    const coveredNow = coveredAfter({ match: result.imageMatch, candidates: result.candidates, measured: result.measured })
    const bare = personPlans.filter((slide) => !coveredNow.has(slide.position))
    const bareSlides = bare.map((slide) => slide.position)
    if (bare.length === 0) return result
    if (deskDeadline !== undefined && deskDeadline - Date.now() < SOCIAL_MIN_LEFT_MS) {
      return { ...result, social: { status: 'skipped', reason: 'no_time_left', slides: bareSlides, posts: [], added: 0 } }
    }
    const peopleOf = (position: number) => {
      const confirmed = confirmedPeople([{ position }])
      return confirmed.length > 0 ? confirmed : params.briefs?.get(position)?.people ?? []
    }
    // Staging 27 Nov (variant fa6dc9df): the first round fills the pool's cap on most decks, so a cap on this round made
    // it skip as `no_room` exactly where it is for (a bare person slide). Its posts are a bounded extra outside the cap:
    // at most SOCIAL_MAX_POSTS a carousel, read only for person slides still without a photo.
    const picks = pickSocialPosts({
      slides: bare.map((slide) => ({ position: slide.position, queries: slide.queries, people: peopleOf(slide.position) })),
      queries: google.queries,
      socialByQuery,
      excluded: (postUrl) => seenPages.has(postUrl),
      max: SOCIAL_MAX_POSTS,
    })
    if (picks.length === 0) return { ...result, social: { status: 'skipped', reason: 'no_social_posts', slides: bareSlides, posts: [], added: 0 } }
    const startedAt = Date.now()
    let late = false
    const posts: SocialRoundRecord['posts'] = []
    const trace: GooglePhotoTrace[] = []
    const run = async () => {
      const read = await Promise.all(picks.map(async (pick, index) => {
        const id = `${params.webIdPrefix}social-${pick.slide}-${index + 1}`
        let timer: ReturnType<typeof setTimeout> | undefined
        const media = await Promise.race([
          reader.read(pick.hit.postUrl, Date.now() + SOCIAL_RESOLVE_MS).catch(() => null),
          new Promise<'timed_out'>((resolve) => { timer = setTimeout(() => resolve('timed_out'), SOCIAL_RESOLVE_MS) }),
        ]).finally(() => clearTimeout(timer))
        if (media === 'timed_out' || media === null) {
          return { pick, id, stopped: media === 'timed_out' ? 'read_timed_out' : 'read_failed', ownAccount: isOwnAccount(pick.hit.ownerHint, pick.people) }
        }
        const made = socialPostCandidate({ id, hit: pick.hit, media, people: pick.people })
        return { pick, id, ...made }
      }))
      // The person's own account first.
      const ordered = [...read].sort((a, b) => Number(b.ownAccount) - Number(a.ownAccount))
      const added: CarouselImageCandidate[] = []
      // Review — after the round's time is up nothing more is pooled, recorded or paid for.
      if (late) return { added, match: result.imageMatch, measuredMore: new Map<string, MeasuredCandidate>() }
      for (const entry of ordered) {
        const candidate = 'candidate' in entry ? entry.candidate : undefined
        let stopped = 'stopped' in entry ? entry.stopped : undefined
        if (candidate && !keep(candidate)) stopped = 'already_a_candidate'
        if (candidate && !stopped) added.push(candidate)
        posts.push({ id: entry.id, slide: entry.pick.slide, post: entry.pick.hit.postUrl, own_account: entry.ownAccount, ...(stopped ? { stopped } : {}) })
        trace.push({ id: entry.id, slide: entry.pick.slide, imageUrl: candidate?.imageUrl ?? '', sourceUrl: entry.pick.hit.postUrl, ...(stopped ? { stopped } : {}) })
      }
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
      if (!late) noteMatcher('social', match)
      return { added, match, measuredMore }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      run().catch((error: unknown) => ({ error: error instanceof Error ? error.message.slice(0, 200) : String(error) })),
      new Promise<'timed_out'>((resolve) => { timer = setTimeout(() => { late = true; resolve('timed_out') }, SOCIAL_MAX_MS) }),
    ]).finally(() => clearTimeout(timer))
    const ms = Date.now() - startedAt
    // Copies: a read still running after the time-out never changes the record.
    const traced = trace.length > 0 ? { socialTrace: [...trace] } : {}
    if (outcome === 'timed_out') return { ...result, ...traced, social: { status: 'timed_out', slides: bareSlides, posts: [...posts], added: 0, ms } }
    if ('error' in outcome) return { ...result, ...traced, social: { status: 'failed', reason: outcome.error, slides: bareSlides, posts, added: 0, ms } }
    if (outcome.added.length === 0) return { ...result, ...traced, social: { status: 'searched', reason: 'nothing_usable', slides: bareSlides, posts, added: 0, ms } }
    const matched = outcome.match.status === 'matched' || result.imageMatch.status !== 'matched' ? outcome.match : result.imageMatch
    return {
      ...result,
      ...traced,
      imageMatch: matched,
      candidates: [...result.candidates, ...outcome.added],
      measured: new Map([...result.measured, ...outcome.measuredMore]),
      social: { status: 'searched', slides: bareSlides, posts, added: outcome.added.length, ms },
    }
  }
  // ENG-2445 phase 3 — the bare slides' photos that can be mended (see FixRoundRecord).
  const fixRound = async (result: PhotoDeskSearchResult): Promise<PhotoDeskSearchResult> => {
    const fix = params.fix
    if (!fix || again) return result
    const pool = (from: PhotoDeskSearchResult) => ({ match: from.imageMatch, candidates: from.candidates, measured: from.measured })
    const coveredNow = fix.coveredAfter(pool(result))
    const bareSlides = uncovered.filter((slide) => !coveredNow.has(slide.position)).map((slide) => slide.position)
    if (bareSlides.length === 0) return result
    const roundDeadline = Math.min(Date.now() + FIX_MAX_MS, fix.deadlineAt ?? Number.POSITIVE_INFINITY)
    if (fix.deadlineAt !== undefined && fix.deadlineAt - Date.now() < FIX_MIN_LEFT_MS) {
      return { ...result, fix: { status: 'skipped', reason: 'no_time_left', slides: bareSlides, fixes: [], added: 0 } }
    }
    const startedAt = Date.now()
    let late = false
    const fixes: FixRoundRecord['fixes'] = []
    let smallRead: string[] = []
    const mend = fix.mend ?? ((bytes: Buffer, recipe: PhotoFixRecipe, deadlineAt: number, overlayText?: string) => fixPhoto({ bytes, recipe, deadlineAt, ...(overlayText ? { overlayText } : {}), ...(params.attribution ? { attribution: params.attribution } : {}) }))
    const run = async () => {
      /**
       * Review — the pool the picks are made from: the round's pool with the small photos read in. They never stay in
       * the pool itself: off the desk nothing checks a photo's size, so an unmended 420 px photo could be placed.
       */
      let picking = result
      // 1. The bare slides' too-small Google photos, read and measured like any other (the desk refuses them for size).
      const pooledIds = new Set(picking.candidates.map((candidate) => candidate.id))
      const perSlide = new Map<number, number>()
      const small = smallGoogle.filter((candidate) => {
        if (!bareSlides.includes(candidate.slide) || pooledIds.has(candidate.id)) return false
        const count = perSlide.get(candidate.slide) ?? 0
        if (count >= FIX_MAX_SMALL_PER_SLIDE) return false
        perSlide.set(candidate.slide, count + 1)
        return true
      }).slice(0, FIX_MAX_SMALL).map(({ slide: _slide, ...candidate }) => candidate)
      if (small.length > 0) {
        for (const candidate of small) {
          const bytes = smallBytes.get(candidate.id)
          if (bytes) downloads.set(candidate.id, Promise.resolve(bytes))
        }
        smallRead = small.map((candidate) => candidate.id)
        const [match, measuredMore] = await Promise.all([
          extendCarouselImageMatch({
            slides: params.slides,
            previous: picking.imageMatch,
            previousCandidates: picking.candidates,
            newCandidates: small,
            requirements: params.requirements,
            fetchPhoto: fetchBytes,
            batchSize: MATCHER_BATCH_SIZE,
            representative: true,
            ...(params.portraits ? { portraits: true } : {}),
            ...(params.ownMaterial ? { ownMaterial: true } : {}),
            attribution: params.attribution,
          }),
          measurePhotoDeskCandidates({ candidates: small, fetchBytes, ...measureWindows }),
        ])
        if (late) return result
        noteMatcher('fix', match)
        picking = {
          ...picking,
          imageMatch: match.status === 'matched' || picking.imageMatch.status !== 'matched' ? match : picking.imageMatch,
          candidates: [...picking.candidates, ...small],
          measured: new Map([...picking.measured, ...measuredMore]),
        }
      }
      // 2. What to mend, one photo a slide; 3. mended side by side, each checked against its original and stored.
      const picks = fix.fixable(pool(picking), bareSlides).slice(0, FIX_MAX_PHOTOS)
      const byId = new Map(picking.candidates.map((candidate) => [candidate.id, candidate]))
      const mended = await Promise.all(picks.map(async (pick) => {
        const original = byId.get(pick.candidateId)
        const bytes = picking.measured.get(pick.candidateId)?.bytes
        const entry: FixRoundRecord['fixes'][number] = { from: pick.candidateId, slide: pick.slide, recipe: pick.recipe, outcome: 'no_photo' }
        fixes.push(entry)
        if (!original || !bytes) return null
        // Review — each mend leaves the round time to store, re-read and measure what it made.
        const outcome = await mend(bytes, pick.recipe, roundDeadline - FIX_REREAD_RESERVE_MS, pick.overlayText)
        entry.ms = outcome.ms
        if ('check' in outcome) entry.faces = outcome.check.faces
        if (outcome.status !== 'fixed') {
          entry.outcome = outcome.status === 'refused' ? `refused:${outcome.reason}` : `failed:${outcome.reason}`
          return null
        }
        if (late) return null
        const id = `${pick.candidateId}${FIXED_PHOTO_ID_SUFFIX}`
        const stored = await fix.store(outcome.bytes, id).catch(() => null)
        if (!stored) {
          entry.outcome = 'store_failed'
          return null
        }
        entry.outcome = 'mended'
        entry.id = id
        downloads.set(id, Promise.resolve(outcome.bytes))
        const candidate: CarouselImageCandidate = { ...original, id, imageUrl: stored, photoFix: { recipe: pick.recipe, from: original.id, originalImageUrl: original.imageUrl, ...(pick.soft ? { soft: true } : {}) } }
        return candidate
      }))
      const added = mended.filter((candidate): candidate is CarouselImageCandidate => candidate !== null)
      if (added.length === 0 || late) return result
      // 4. The mended copies, read again and measured: placed only under every normal check.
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
      if (late) return result
      noteMatcher('fix', match)
      return {
        ...result,
        imageMatch: match.status === 'matched' || result.imageMatch.status !== 'matched' ? match : result.imageMatch,
        candidates: [...result.candidates, ...added],
        measured: new Map([...result.measured, ...measuredMore]),
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const outcome = await Promise.race([
      run().catch((error: unknown) => ({ error: error instanceof Error ? error.message.slice(0, 200) : String(error) })),
      new Promise<'timed_out'>((resolve) => { timer = setTimeout(() => { late = true; resolve('timed_out') }, Math.max(0, roundDeadline - Date.now())) }),
    ]).finally(() => clearTimeout(timer))
    const ms = Date.now() - startedAt
    const record = (status: FixRoundRecord['status'], extra: Partial<FixRoundRecord> = {}): FixRoundRecord => ({
      status,
      slides: bareSlides,
      ...(smallRead.length > 0 ? { small: [...smallRead] } : {}),
      fixes: fixes.map((entry) => ({ ...entry })),
      added: 0,
      ms,
      ...extra,
    })
    if (outcome === 'timed_out') return { ...result, fix: record('timed_out') }
    if ('error' in outcome) return { ...result, fix: record('failed', { reason: outcome.error }) }
    const added = outcome.candidates.filter((candidate) => candidate.photoFix).length
      - result.candidates.filter((candidate) => candidate.photoFix).length
    return { ...outcome, fix: record('searched', { added, ...(fixes.length === 0 ? { reason: 'nothing_fixable' } : {}) }) }
  }
  // ENG-2038 — Pexels, for what the web rounds left without a photo.
  const pexelsRound = async (result: PhotoDeskSearchResult): Promise<PhotoDeskSearchResult> => {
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
      if (!late) noteMatcher('stock', match)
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
  // ENG-2445 — the fix round runs before Pexels: a mended real photo of the story beats a stock picture.
  const stockRound = async (result: PhotoDeskSearchResult): Promise<PhotoDeskSearchResult> => pexelsRound(await fixRound(result))
  // ENG-2444 phase 2c — the social round belongs to the first round: the rounds after it build on what it added.
  const base = await socialRound(first)
  if (!params.tryHarder || again) return stockRound(base)
  // ENG-1358 — the slides the whole first pool still leaves without a photo.
  const stillCovered = params.tryHarder.coveredAfter({ match: base.imageMatch, candidates: base.candidates, measured: base.measured })
  const bare = uncovered.filter((slide) => !stillCovered.has(slide.position))
  const bareSlides = bare.map((slide) => slide.position)
  if (bare.length === 0) return stockRound({ ...base, tryHarder: { status: 'skipped', reason: 'every_slide_has_a_photo', slides: [], added: 0 } })
  const leftMs = params.tryHarder.deadlineAt === undefined ? Number.POSITIVE_INFINITY : params.tryHarder.deadlineAt - Date.now()
  if (leftMs < TRY_HARDER_MIN_LEFT_MS) return stockRound({ ...base, tryHarder: { status: 'skipped', reason: 'no_time_left', slides: bareSlides, added: 0 } })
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
    if (more.length === 0 || late) return { added: [] as CarouselImageCandidate[], match: base.imageMatch, measuredMore: new Map<string, MeasuredCandidate>(), queries }
    const [match, measuredMore] = await Promise.all([
      extendCarouselImageMatch({
        slides: params.slides,
        previous: base.imageMatch,
        previousCandidates: base.candidates,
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
    if (!late) noteMatcher('try_harder', match)
    return { added: more, match, measuredMore, queries }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const outcome = await Promise.race([
    wider().catch((error: unknown) => ({ error: error instanceof Error ? error.message.slice(0, 200) : String(error) })),
    new Promise<'timed_out'>((resolve) => { timer = setTimeout(() => { late = true; resolve('timed_out') }, TRY_HARDER_MAX_MS) }),
  ]).finally(() => clearTimeout(timer))
  const ms = Date.now() - startedAt
  if (outcome === 'timed_out') return stockRound({ ...base, tryHarder: { status: 'timed_out', slides: bareSlides, added: 0, ms } })
  if ('error' in outcome) return stockRound({ ...base, tryHarder: { status: 'failed', reason: outcome.error, slides: bareSlides, added: 0, ms } })
  if (outcome.added.length === 0) return stockRound({ ...base, tryHarder: { status: 'searched', reason: 'nothing_new', slides: bareSlides, added: 0, queries: outcome.queries, ms } })
  // A matcher that failed on the new photos keeps the first round's matches.
  const matched = outcome.match.status === 'matched' || base.imageMatch.status !== 'matched' ? outcome.match : base.imageMatch
  return stockRound({
    ...base,
    imageMatch: matched,
    candidates: [...base.candidates, ...outcome.added],
    measured: new Map([...base.measured, ...outcome.measuredMore]),
    tryHarder: { status: 'searched', slides: bareSlides, added: outcome.added.length, queries: outcome.queries, ms },
  })
}
