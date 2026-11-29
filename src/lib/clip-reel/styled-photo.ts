/**
 * ENG-1279 (Q2) — a style-matched video's photo, checked against its story BEFORE a person sees the
 * plan. Staging, 13 Oct: the DNB page showed a "Top 5" thumbnail; the maker took the research row's
 * scraped image after approval, unchecked and unseen.
 *
 * Candidates: the story's own image and its sources' lead photos (https only: the plan card shows
 * them). They go to the carousels' photo desk: its matcher scores each against the page's words with
 * the carousels' own gates (the subject gate: a named person or place must be the one shown;
 * watermarked and unsafe photos; the threshold; a representative photo for a page that names no
 * person), and when none passes it searches the web and the free photo libraries for more (staging,
 * 13 Oct: three UAE business stories had 1–3 photos each, none of the story, so every page was text).
 * Its assignment is the page's photo; none passing leaves the page as text, with the reason.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { MIN_IMAGE_MATCH_SCORE, matchCarouselImages, type CarouselImageCandidate, type CarouselImageMatchResult, type CarouselImageMatchSlide } from '@/lib/content/carousel-image-matcher'
import { assignWithPhotoDesk, type CandidatePhotoMeasurement, type MeasuredCandidate } from '@/lib/content/carousel-photo-desk'
import { loadCarouselPhotoViolence } from '@/lib/workspace/carousel-photo-violence'
import { runPhotoDeskSearch } from '@/lib/content/carousel-photo-desk-search'
import { classifyCarouselEntities } from '@/lib/content/carousel-entity-classifier'
import { ARTICLE_PAGE_NAMES_PERSON, carouselSubjectCandidatePhrases, deriveCarouselSubjectRequirements, PERSON_NAMED_BY_SHORT_NAME, REEL_SOURCE_PHOTO_ID_PREFIX, textNamesPerson } from '@/lib/content/carousel-subject-requirement'
import { primarySourcePhotoRow, resolveSourceImageUrls } from '@/lib/content/source-image'
import type { Source } from '@/lib/content/sources'

import type { StyledPhoto } from './styled-request'

/** Photos checked per page at most: the story's own and up to four sources'. */
const MAX_CANDIDATES = 5
/** The story's own scraped photo: the reel's own, as its cited sources' photos are. */
export const STORY_PHOTO_ID = `${REEL_SOURCE_PHOTO_ID_PREFIX}story`

export type PickedPhoto = { photo: StyledPhoto } | { photo: null; reason: string }

type PostRead = { signal?: AbortSignal; sink?: { service: SupabaseClient; workspaceId: string; actorUserId: string } }
type Deps = { desk?: typeof runPhotoDeskSearch; resolveSources?: typeof resolveSourceImageUrls; match?: typeof matchCarouselImages; postImages?: (url: string, read: PostRead) => Promise<string[]>; classify?: typeof classifyCarouselEntities }

const X_POST = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^/]+\/status\/\d+/i

/**
 * The images a pasted post shows, best first: an X post's own photos, else its video's first frame or
 * its card (X pages give no og:image to a plain fetch; staging, 14 Oct); any other link, its page photo.
 */
async function postImagesOf(url: string, how: PostRead): Promise<string[]> {
  if (X_POST.test(url)) {
    // Loaded here: the planner that imports this file must stay importable from anywhere.
    const { fetchXPost } = await import('@/lib/ai/x-post')
    // A paid fallback read is recorded on the workspace's ledger and stops when the page's time is up.
    const read = await fetchXPost(url, { allowMediaOnly: true, ...how })
    return read.ok ? [...read.post.photos, ...read.post.otherPictures] : []
  }
  return (await resolveSourceImageUrls([{ url }], 1)).map((found) => found.imageUrl)
}

/** A style's photo box: a wide panel on a 1080-wide page (what size and sharpness are checked at). */
const PHOTO_WINDOW = { width: 1080, height: 720 }

/**
 * The desk's own pick for the page, as carousels make it: the matcher's gate passes over its bar,
 * then the desk's checks (size and sharpness at the photo box, no upscale past 2x, editorial photo,
 * watermark, paid stock), https only (the plan card shows it). Undefined: none passes. PURE.
 */
export function deskPick(params: {
  slide: CarouselImageMatchSlide
  match: CarouselImageMatchResult
  candidates: CarouselImageCandidate[]
  measured: Map<string, MeasuredCandidate>
  requirements: Parameters<typeof assignWithPhotoDesk>[0]['requirements']
  /** ENG-2444 phase 2c — the workspace allows game and film violence (Agent Config); absent: a violent frame is refused. */
  allowViolence?: boolean
}) {
  if (params.match.status !== 'matched') return undefined
  const gate = new Map(params.match.gateResults.map((g) => [`${g.slidePosition}:${g.candidateId}`, g]))
  const shown = params.candidates.filter((c) => /^https:\/\//i.test(c.imageUrl))
  const ids = new Set(shown.map((c) => c.id))
  const eligible = params.match.scores.filter((s) => {
    const g = gate.get(`${s.slidePosition}:${s.candidateId}`)
    return ids.has(s.candidateId) && (!g || g.passed) && s.totalScore >= MIN_IMAGE_MATCH_SCORE
  })
  const measurements = new Map<string, CandidatePhotoMeasurement>([...params.measured].map(([id, entry]) => [id, entry.measurement]))
  const deal = (pairs: typeof eligible) => assignWithPhotoDesk({
    slides: [params.slide], candidates: shown, eligible: pairs, analyses: params.match.analyses, measurements,
    windowFor: () => PHOTO_WINDOW, requirements: params.requirements, minScore: MIN_IMAGE_MATCH_SCORE,
    ...(params.allowViolence ? { allowViolence: true } : {}),
  })
  const first = deal(eligible)
  // ENG-2402 — a photo whose page names the person only by a short form of their name waits for a person on a carousel;
  // a reel has no such check, so it never takes one: the next photo, or the reel's usual fallback.
  const shortNamed = new Set(first.verdicts.filter((verdict) => verdict.checks.right_person === PERSON_NAMED_BY_SHORT_NAME).map((verdict) => verdict.candidateId))
  if (shortNamed.size === 0) return first.assignments[0]
  return deal(eligible.filter((score) => !shortNamed.has(score.candidateId))).assignments[0]
}

const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }

export async function pickStoryPhoto(params: {
  service: SupabaseClient
  newsId?: string
  headline: string
  body: string
  sources: readonly Source[]
  /** False: only the story's own photos (too little time left for a web and library search). */
  searchOutside?: boolean
  /** ENG-2444 phase 2c — the reel's workspace: its Agent Config says whether game and film violence may be shown. */
  workspaceId?: string | null
  deps?: Deps
}): Promise<PickedPhoto> {
  const slide = { position: 1, headline: params.headline, body: params.body }
  const subjectInput = { articleTitle: params.headline, articleSummary: params.body, slides: [slide], verifiedSources: params.sources.map((s) => ({ title: s.title })) }
  // ENG-2478 — the carousels' one entity classification, beside the source reads, with the cited sources' titles' names too
  // (a reel's page is short): without it a team's name read off a frame ("Atlanta Falcons" on a jersey) is taken for a
  // person's, and the story's own article photo of Tua Tagovailoa was refused as someone else. Unavailable: the word lists.
  const phrases = Array.from(new Set([
    ...carouselSubjectCandidatePhrases(subjectInput),
    ...params.sources.flatMap((s) => (s.title ? carouselSubjectCandidatePhrases({ articleTitle: s.title, slides: [] }) : [])),
  ]))
  const classification = (params.deps?.classify ?? classifyCarouselEntities)({ phrases, articleTitle: params.headline, articleSummary: params.body })
    .catch(() => ({ status: 'unavailable' as const, reason: 'entity classifier failed' }))
  const [{ data }, allowViolence] = await Promise.all([
    params.newsId
      ? params.service.from('news').select('image_scrape_url').eq('news_id', params.newsId).maybeSingle()
      : Promise.resolve({ data: null }),
    loadCarouselPhotoViolence(params.service, params.workspaceId),
  ])
  const violence = allowViolence ? { allowViolence: true } : {}
  const own = (data as { image_scrape_url?: string | null } | null)?.image_scrape_url
  // At most four sources are read (each can take a publisher's full timeout).
  const fromSources = await (params.deps?.resolveSources ?? resolveSourceImageUrls)(params.sources.slice(0, MAX_CANDIDATES - 1), MAX_CANDIDATES - 1).catch(() => [])
  // The scraped photo is the first cited source's that has one. Its page's words only when that page, read again here,
  // still shows this same photo: another photo's words (its og:image:alt) never describe it. Else the article's title.
  const samePhoto = own ? fromSources.filter((row) => row.imageUrl === own) : []
  const ownSource = params.sources.find((source) => source.url === samePhoto[0]?.sourceUrl) ?? params.sources[0]
  const ownRow = own ? primarySourcePhotoRow(own, ownSource, samePhoto) : undefined
  const seen = new Set<string>()
  const candidates: CarouselImageCandidate[] = [
    // ENG-2437 — with its page's words, as a carousel's own photo (ENG-2385): without them the right-person check found no
    // page naming the person and refused the article's own photo of them. Named by its publisher, never the headline
    // (ENG-2401): the matcher is told its source name, and a headline naming the person is no reading of the frame (ENG-2444).
    // With no cited source it has no name: its image host is no publisher.
    ...(ownRow ? [{ ...ownRow, sourceName: ownSource ? ownSource.source_name || ownRow.outlet : undefined, id: STORY_PHOTO_ID }] : []),
    ...fromSources.map((s, i) => ({ ...s, id: `${REEL_SOURCE_PHOTO_ID_PREFIX}${i + 1}` })),
  ].filter((c) => /^https:\/\//i.test(c.imageUrl) && !seen.has(c.imageUrl) && Boolean(seen.add(c.imageUrl))).slice(0, MAX_CANDIDATES)
  const classified = await classification
  const requirements = deriveCarouselSubjectRequirements({ ...subjectInput, ...(classified.status === 'classified' ? { entityKinds: classified.kinds } : {}) })
  const desk = await (params.deps?.desk ?? runPhotoDeskSearch)({
    articleTitle: params.headline,
    slides: [slide],
    verifiedCandidates: candidates,
    requirements,
    sourceOutlets: Array.from(new Set(params.sources.map((s) => hostOf(s.url)).filter(Boolean))),
    largestWindow: PHOTO_WINDOW,
    // Andre, 14 Oct: a product or company story may show the product's own logo, screenshots or images.
    ownMaterial: true,
    webIdPrefix: 'web-',
    isOperatorCandidate: () => false,
    // The web and the libraries are searched only when the story's own photos pass no check.
    coveredSlides: ({ match, measured }) => new Set(deskPick({ slide, match, candidates, measured, requirements, ...violence }) ? [1] : []),
    ...(params.searchOutside === false ? { outsideSearch: false as const } : {}),
  }).catch(() => null)
  // Never an unchecked photo: a desk that could not run leaves the page as text.
  const matched = desk?.imageMatch
  if (!desk || !matched || matched.status !== 'matched') return { photo: null, reason: 'The photos could not be checked just now, so this page shows text.' }
  const all = desk.candidates
  if (!all.length) return { photo: null, reason: 'No photo of this story was found.' }
  if (!matched.analyses.length) return { photo: null, reason: 'The photos found could not be opened, so this page shows text.' }
  const analysis = new Map(matched.analyses.map((a) => [a.candidateId, a]))
  const chosenScore = deskPick({ slide, match: matched, candidates: all, measured: desk.measured, requirements, ...violence })
  if (!chosenScore) {
    const closest = [...matched.scores].sort((a, b) => b.totalScore - a.totalScore)[0]
    const looked = closest ? analysis.get(closest.candidateId)?.visualSummary : undefined
    return { photo: null, reason: `None of the ${all.length} photo${all.length === 1 ? '' : 's'} found shows this story${looked ? ` (the closest: ${looked.replace(/\.$/, '')})` : ''}.` }
  }
  const best = chosenScore
  const chosen = all.find((c) => c.id === best.candidateId)
  if (!chosen) return { photo: null, reason: 'The photo found could not be shown, so this page shows text.' }
  // A web or library photo is credited by its outlet: for Commons and Openverse that is the author
  // and licence their CC terms require ("Artist / Wikimedia Commons, CC BY-SA 4.0"); its `sourceName`
  // is the page or file title. The story's own photos keep their source's name.
  const credit = chosen.id.startsWith('web-') ? chosen.outlet || chosen.sourceName : chosen.sourceName || chosen.outlet
  // ENG-2478 — placed by its article page's name over the matcher's face guess: the matcher's own words name the person it
  // guessed ("Marcus Mariota smiling…"), so the page's person is said instead.
  const pageNamed = best.reasonCodes?.includes(ARTICLE_PAGE_NAMES_PERSON)
    ? (requirements[0]?.identityEntities ?? []).filter((person) => textNamesPerson(chosen.pageText, person))
    : []
  const shows = pageNamed.length > 0
    ? `The article's own photo of ${pageNamed.join(' and ')}.`
    : analysis.get(best.candidateId)?.visualSummary ?? ''
  return {
    photo: {
      url: chosen.imageUrl,
      sourceUrl: chosen.sourceUrl,
      ...(credit ? { sourceName: credit } : {}),
      shows: shows.slice(0, 300),
    },
  }
}

/**
 * ENG-1294 (Andre, 14 Oct) — the post the operator pasted as the story: its own image (the picture the
 * platform shows for it) is the page's photo, without the relevance and "is it a photograph" checks
 * that refused the Videoclaw logo one run in two. Still refused when it is unsafe or carries a mark;
 * the post's own name printed on it is not a mark. Null: no usable image, or refused (the desk runs).
 */
export async function pickPastedPostPhoto(params: { postUrl: string; headline: string; body: string } & PostRead & { deps?: Deps }): Promise<StyledPhoto | null> {
  const read = { ...(params.signal ? { signal: params.signal } : {}), ...(params.sink ? { sink: params.sink } : {}) }
  const imageUrl = (await (params.deps?.postImages ?? postImagesOf)(params.postUrl, read).catch(() => [] as string[])).find((u) => /^https:\/\//i.test(u))
  if (!imageUrl) return null
  // No outlet name on the candidate: the account's own name printed on its image is not a watermark.
  const slide = { position: 1, headline: params.headline, body: params.body }
  const match = await (params.deps?.match ?? matchCarouselImages)([slide], [{ id: 'post', imageUrl, sourceUrl: params.postUrl }], [], { ownMaterial: true }).catch(() => null)
  const analysis = match?.status === 'matched' ? match.analyses.find((a) => a.candidateId === 'post') : undefined
  if (!analysis || analysis.unsafe || analysis.watermarked) return null
  return { url: imageUrl, sourceUrl: params.postUrl, shows: analysis.visualSummary.slice(0, 300) }
}
