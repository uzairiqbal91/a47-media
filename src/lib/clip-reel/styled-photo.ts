/**
 * ENG-1279 (Q2) — a style-matched video's photo, checked against its story BEFORE a person sees the
 * plan. Staging, 13 Oct: the DNB page showed a "Top 5" thumbnail; the maker took the research row's
 * scraped image after approval, unchecked and unseen.
 *
 * Candidates: the story's own image, then its sources' lead photos (https only: the plan card shows
 * them). The carousel photo matcher scores each against the page's words with the carousels' own
 * gates: the subject gate (a named person or place must be the one shown), watermarked and unsafe
 * photos, and the threshold. Its assignment is the page's photo; none passing leaves the page as
 * text, with the reason for the plan card.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { matchCarouselImages, type CarouselImageCandidate } from '@/lib/content/carousel-image-matcher'
import { deriveCarouselSubjectRequirements } from '@/lib/content/carousel-subject-requirement'
import { resolveSourceImageUrls } from '@/lib/content/source-image'
import type { Source } from '@/lib/content/sources'

import type { StyledPhoto } from './styled-request'

/** Photos checked per page at most: the story's own and up to four sources'. */
const MAX_CANDIDATES = 5

export type PickedPhoto = { photo: StyledPhoto } | { photo: null; reason: string }

type Deps = { match?: typeof matchCarouselImages; resolveSources?: typeof resolveSourceImageUrls }

export async function pickStoryPhoto(params: {
  service: SupabaseClient
  newsId?: string
  headline: string
  body: string
  sources: readonly Source[]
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
  if (!candidates.length) return { photo: null, reason: 'No photo of this story was found.' }

  const slide = { position: 1, headline: params.headline, body: params.body }
  const requirements = deriveCarouselSubjectRequirements({ articleTitle: params.headline, articleSummary: params.body, slides: [slide], verifiedSources: params.sources.map((s) => ({ title: s.title })) })
  const matched = await (params.deps?.match ?? matchCarouselImages)([slide], candidates, requirements).catch(() => null)
  // Never an unchecked photo: a match that could not run leaves the page as text.
  if (!matched || matched.status !== 'matched') return { photo: null, reason: 'The photos could not be checked just now, so this page shows text.' }
  if (!matched.analyses.length) return { photo: null, reason: 'The photos found could not be opened, so this page shows text.' }
  const analysis = new Map(matched.analyses.map((a) => [a.candidateId, a]))
  const chosenScore = matched.assignments.find((a) => a.slidePosition === 1)
  if (!chosenScore) {
    const closest = [...matched.scores].sort((a, b) => b.totalScore - a.totalScore)[0]
    const looked = closest ? analysis.get(closest.candidateId)?.visualSummary : undefined
    return { photo: null, reason: `None of the ${candidates.length} photo${candidates.length === 1 ? '' : 's'} found shows this story${looked ? ` (the closest: ${looked.replace(/\.$/, '')})` : ''}.` }
  }
  const best = chosenScore
  const chosen = candidates.find((c) => c.id === best.candidateId)!
  return {
    photo: {
      url: chosen.imageUrl,
      sourceUrl: chosen.sourceUrl,
      ...(chosen.sourceName ? { sourceName: chosen.sourceName } : {}),
      shows: (analysis.get(best.candidateId)?.visualSummary ?? '').slice(0, 300),
    },
  }
}
