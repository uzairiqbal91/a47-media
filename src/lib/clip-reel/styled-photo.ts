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

import { MIN_IMAGE_MATCH_SCORE, type CarouselImageCandidate, type CarouselImageMatchResult, type CarouselImageMatchSlide } from '@/lib/content/carousel-image-matcher'
import { assignWithPhotoDesk, type CandidatePhotoMeasurement, type MeasuredCandidate } from '@/lib/content/carousel-photo-desk'
import { runPhotoDeskSearch } from '@/lib/content/carousel-photo-desk-search'
import { deriveCarouselSubjectRequirements } from '@/lib/content/carousel-subject-requirement'
import { resolveSourceImageUrls } from '@/lib/content/source-image'
import type { Source } from '@/lib/content/sources'

import type { StyledPhoto } from './styled-request'

/** Photos checked per page at most: the story's own and up to four sources'. */
const MAX_CANDIDATES = 5

export type PickedPhoto = { photo: StyledPhoto } | { photo: null; reason: string }

type Deps = { desk?: typeof runPhotoDeskSearch; resolveSources?: typeof resolveSourceImageUrls }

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
  return assignWithPhotoDesk({
    slides: [params.slide], candidates: shown, eligible, analyses: params.match.analyses, measurements,
    windowFor: () => PHOTO_WINDOW, requirements: params.requirements, minScore: MIN_IMAGE_MATCH_SCORE,
  }).assignments[0]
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
  deps?: Deps
}): Promise<PickedPhoto> {
  const { data } = params.newsId
    ? await params.service.from('news').select('image_scrape_url').eq('news_id', params.newsId).maybeSingle()
    : { data: null }
  const own = (data as { image_scrape_url?: string | null } | null)?.image_scrape_url
  // At most four sources are read (each can take a publisher's full timeout).
  const fromSources = await (params.deps?.resolveSources ?? resolveSourceImageUrls)(params.sources.slice(0, MAX_CANDIDATES - 1), MAX_CANDIDATES - 1).catch(() => [])
  const seen = new Set<string>()
  const candidates: CarouselImageCandidate[] = [
    ...(own ? [{ id: 'story', imageUrl: own, sourceUrl: params.sources[0]?.url ?? own }] : []),
    ...fromSources.map((s, i) => ({ ...s, id: `source-${i + 1}` })),
  ].filter((c) => /^https:\/\//i.test(c.imageUrl) && !seen.has(c.imageUrl) && Boolean(seen.add(c.imageUrl))).slice(0, MAX_CANDIDATES)
  const slide = { position: 1, headline: params.headline, body: params.body }
  const requirements = deriveCarouselSubjectRequirements({ articleTitle: params.headline, articleSummary: params.body, slides: [slide], verifiedSources: params.sources.map((s) => ({ title: s.title })) })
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
    coveredSlides: ({ match, measured }) => new Set(deskPick({ slide, match, candidates, measured, requirements }) ? [1] : []),
    ...(params.searchOutside === false ? { outsideSearch: false as const } : {}),
  }).catch(() => null)
  // Never an unchecked photo: a desk that could not run leaves the page as text.
  const matched = desk?.imageMatch
  if (!desk || !matched || matched.status !== 'matched') return { photo: null, reason: 'The photos could not be checked just now, so this page shows text.' }
  const all = desk.candidates
  if (!all.length) return { photo: null, reason: 'No photo of this story was found.' }
  if (!matched.analyses.length) return { photo: null, reason: 'The photos found could not be opened, so this page shows text.' }
  const analysis = new Map(matched.analyses.map((a) => [a.candidateId, a]))
  const chosenScore = deskPick({ slide, match: matched, candidates: all, measured: desk.measured, requirements })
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
  return {
    photo: {
      url: chosen.imageUrl,
      sourceUrl: chosen.sourceUrl,
      ...(credit ? { sourceName: credit } : {}),
      shows: (analysis.get(best.candidateId)?.visualSummary ?? '').slice(0, 300),
    },
  }
}
