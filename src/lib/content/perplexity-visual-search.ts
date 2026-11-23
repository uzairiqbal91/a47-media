import {
  callOpenRouterWithCitations,
  PERPLEXITY_SONAR_MODEL,
  type OpenRouterUrlCitation,
} from '@/lib/ai/openrouter'
import { extractSourcePhoto } from '@/lib/content/source-image'
import { isUsableSourcePhoto } from '@/lib/content/source-photo-validation'

const MAX_VISUAL_SEARCH_RESULTS = 10
/** ENG-891 — pages read at once when a search stops early (`stopAfterUsable`). */
const PAGE_WAVE = 3

export interface VisualSearchSlide {
  position: number
  headline: string
  body?: string
}

export interface VisualSearchCandidate {
  pageUrl: string
  pageTitle?: string
  imageUrl?: string
  /** Publisher host, kept so provenance survives dedup and reaches the audit record. */
  outlet?: string
  /** ENG-891 — the page's own words about its photo (alt text, title, description). */
  pageText?: string
  /** ENG-891 — which of the photo desk's queries found it. */
  focus?: VisualSearchFocus
  status: 'usable' | 'no_share_image' | 'unusable_image'
}

/**
 * ENG-891 — the photo desk searches several SPECIFIC ways, most specific first: the exact occurrence
 * (event + place + date), the named subjects (official sources count), then the story's setting.
 * Absent: the single search every deck without a photo ask runs, unchanged.
 */
export type VisualSearchFocus = 'event' | 'entity' | 'broad' | 'person'

export interface PerplexityVisualSearchResult {
  provider: 'openrouter'
  model: string
  status: 'completed' | 'skipped' | 'failed'
  requestedImages: number
  candidatePages: VisualSearchCandidate[]
  error?: string
  /** ENG-891 — the photo desk's searches and what each returned, when it ran several. */
  searches?: Array<{ focus: VisualSearchFocus; status: 'completed' | 'skipped' | 'failed'; pages: number; error?: string }>
}

const SYSTEM_PROMPT = `You are a photo-research assistant for a factual news carousel.
Search for pages about the exact event in the supplied article and slide copy.
Any web page may qualify — news reports, agency pages, encyclopaedia entries, official sites —
as long as the page is likely to carry a distinct photograph of the same event, named people, or
named place. Exclude maps, ticket/schedule pages, homepages, tag pages, social profiles, pages
whose only image is a logo, chart, or generic topic art.
Do not invent URLs. Cite every recommended page using the web sources returned by search.
Respond concisely; downstream code uses the URL citations, not prose.`

/** ENG-891 — the line that turns the search toward one of the photo desk's angles. */
function focusLines(params: {
  focus?: VisualSearchFocus
  articleTitle: string
  entities: string[]
  eventLabel?: string
  eventDate?: string
}): string[] {
  if (!params.focus) return []
  const occurrence = [params.eventLabel ?? params.articleTitle, params.eventDate ? `(${params.eventDate})` : ''].filter(Boolean).join(' ')
  // ENG-2245 — the named people themselves, on any occasion: the event angles return pages whose lead photo is the
  // event's scene (the bridges), never the person the slide is about.
  if (params.focus === 'person') {
    return [
      `SEARCH ANGLE: pages whose MAIN photograph shows ${params.entities.join(', ')} themselves — a clear photo of the person, on any occasion, not only this story's. Interviews, profiles, official biography or leadership pages, and news reports where they are pictured.`,
      'Never a stock-photo library (Getty Images, Shutterstock, Alamy, iStock, Adobe Stock and the like).',
      '',
    ]
  }
  const lines = params.focus === 'event'
    ? [`SEARCH ANGLE: photographs of the exact occurrence — ${occurrence} — at its place and date. News reports and agency pages first.`]
    : params.focus === 'entity'
      ? [`SEARCH ANGLE: photographs of the named subjects themselves${params.entities.length ? ` — ${params.entities.join(', ')}` : ''}: the people, the organisation's building or site, the place. Official sources count: government sites, company press rooms and newsrooms, official accounts.`]
      : ['SEARCH ANGLE: broader — editorial photographs of the story\'s place, setting or subject from news sites, official sources or Wikimedia Commons.']
  return [...lines, 'Never a stock-photo library (Getty Images, Shutterstock, Alamy, iStock, Adobe Stock and the like).', '']
}

export function buildVisualSearchPrompt(params: {
  articleTitle: string
  slides: VisualSearchSlide[]
  requestedImages: number
  protectedEntities?: string[]
  eventLabel?: string
  sourceOutlets?: string[]
  /** ENG-891 — one of the photo desk's search angles; absent = the one search as before. */
  focus?: VisualSearchFocus
  eventDate?: string
}): string {
  const { articleTitle, slides, requestedImages } = params
  // The named people, organizations, and places are what the photo has to DEPICT, so they lead the
  // query. Searching the headline alone returned pages about the topic whose photographs showed
  // someone else entirely — on topic, wrong subject.
  const entities = (params.protectedEntities ?? []).filter(Boolean)
  const person = params.focus === 'person'
  return [
    person
      ? `Find up to ${Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages))} pages whose main photograph shows the named people below.`
      : `Find up to ${Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages))} image-rich article pages for this exact event.`,
    '',
    ...focusLines({ focus: params.focus, articleTitle, entities, eventLabel: params.eventLabel, eventDate: params.eventDate }),
    entities.length
      ? `The photographs must depict these named subjects: ${entities.join(', ')}.`
      : '',
    params.eventLabel && !person
      ? `They must show the specific ${params.eventLabel} described below, not the general topic.`
      : '',
    params.sourceOutlets?.length
      ? `Reporting already verified for this story came from: ${params.sourceOutlets.join(', ')}. Prefer comparably reputable outlets covering the same occurrence.`
      : '',
    '',
    'Article title:',
    articleTitle,
    '',
    'Carousel slides:',
    JSON.stringify(slides),
    '',
    `We need ${requestedImages} additional distinct editorial photos. Favor different relevant visual`,
    'angles for the individual slides while staying on the same confirmed event.',
  ].filter((line) => line !== '').join('\n')
}

function citationToCandidate(citation: OpenRouterUrlCitation): VisualSearchCandidate {
  return {
    pageUrl: citation.url,
    pageTitle: citation.title,
    outlet: (() => {
      try { return new URL(citation.url).hostname.replace(/^www\./, '') } catch { return undefined }
    })(),
    status: 'no_share_image',
  }
}

export async function discoverPerplexityVisualSources(params: {
  articleTitle: string
  slides: VisualSearchSlide[]
  requestedImages: number
  /** Named subjects the returned photographs must depict (ENG-409). */
  protectedEntities?: string[]
  eventLabel?: string
  /** Outlets already verified for this story, used to steer toward comparable reporting. */
  sourceOutlets?: string[]
  /** ENG-891 — one of the photo desk's search angles (see `discoverFocusedVisualSources`). */
  focus?: VisualSearchFocus
  eventDate?: string
  /**
   * ENG-891 — stop fetching pages once this many carried a usable photo (the desk's search): pages
   * are read a few at a time instead of all at once. Absent: every citation is read, as before.
   */
  stopAfterUsable?: number
}): Promise<PerplexityVisualSearchResult> {
  const requestedImages = Math.max(0, Math.floor(params.requestedImages))
  if (requestedImages === 0 || !process.env.OPENROUTER_API_KEY) {
    return {
      provider: 'openrouter',
      model: PERPLEXITY_SONAR_MODEL,
      status: 'skipped',
      requestedImages,
      candidatePages: [],
      error: requestedImages > 0 ? 'OPENROUTER_API_KEY is unset' : undefined,
    }
  }

  try {
    const response = await callOpenRouterWithCitations(
      SYSTEM_PROMPT,
      buildVisualSearchPrompt({
        articleTitle: params.articleTitle,
        slides: params.slides,
        requestedImages,
        protectedEntities: params.protectedEntities,
        eventLabel: params.eventLabel,
        sourceOutlets: params.sourceOutlets,
        ...(params.focus ? { focus: params.focus } : {}),
        ...(params.eventDate ? { eventDate: params.eventDate } : {}),
      }),
      {
        model: PERPLEXITY_SONAR_MODEL,
        maxResults: Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages)),
        tag: 'search.perplexity-visual',
      },
    )
    const readPage = async (citation: (typeof response.citations)[number]): Promise<VisualSearchCandidate> => {
      const candidate: VisualSearchCandidate = {
        ...citationToCandidate(citation),
        ...(params.focus ? { focus: params.focus } : {}),
      }
      // ENG-2245 — a person search also takes the named portrait on a profile page with no share photo.
      const photo = await extractSourcePhoto(citation.url, params.focus === 'person' && params.protectedEntities?.length ? { people: params.protectedEntities } : {})
      if (!photo) return candidate
      const { imageUrl } = photo
      const found = { ...candidate, imageUrl, ...(photo.pageText ? { pageText: photo.pageText } : {}) }
      if (!(await isUsableSourcePhoto(imageUrl))) {
        return { ...found, status: 'unusable_image' as const }
      }
      return { ...found, status: 'usable' as const }
    }
    const citations = response.citations.slice(0, MAX_VISUAL_SEARCH_RESULTS)
    let candidatePages: VisualSearchCandidate[]
    if (params.stopAfterUsable && params.stopAfterUsable > 0) {
      // ENG-891 — a few pages at a time, stopping once enough carried a usable photo.
      candidatePages = []
      for (let start = 0; start < citations.length; start += PAGE_WAVE) {
        candidatePages.push(...await Promise.all(citations.slice(start, start + PAGE_WAVE).map(readPage)))
        if (candidatePages.filter((page) => page.status === 'usable').length >= params.stopAfterUsable) break
      }
    } else {
      candidatePages = await Promise.all(citations.map(readPage))
    }
    console.info('[carousel-visual-search]', JSON.stringify({
      provider: 'openrouter',
      model: PERPLEXITY_SONAR_MODEL,
      requestedImages,
      citationCount: response.citations.length,
      candidates: candidatePages.map((candidate) => ({
        pageUrl: candidate.pageUrl,
        imageUrl: candidate.imageUrl,
        status: candidate.status,
      })),
    }))
    return {
      provider: 'openrouter',
      model: PERPLEXITY_SONAR_MODEL,
      status: 'completed',
      requestedImages,
      candidatePages,
    }
  } catch (error) {
    console.warn('[carousel-visual-search] failed open:', error)
    return {
      provider: 'openrouter',
      model: PERPLEXITY_SONAR_MODEL,
      status: 'failed',
      requestedImages,
      candidatePages: [],
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * ENG-891 — the photo desk's web search: the same search run from three angles at once (the exact
 * occurrence, the named subjects, then broader), each asked for enough photos to cover EVERY picture
 * slide (not only what the source photos left uncovered), merged in that order with duplicates
 * (same page or same image) dropped. Fails open per search: one failed angle leaves the others.
 */
export async function discoverFocusedVisualSources(params: Omit<Parameters<typeof discoverPerplexityVisualSources>[0], 'focus' | 'stopAfterUsable'> & {
  /**
   * ENG-2245 — the confirmed people the uncovered slides name: one more angle, first, for pages whose main photo is
   * them (their own photos are what a named-person slide needs; the other angles find the event's scene).
   */
  people?: string[]
}): Promise<PerplexityVisualSearchResult> {
  // Scaled to the shortfall (review, 1 Oct): one angle per two photos needed (at most three), each
  // reading pages a few at a time until it has twice what is needed (the desk's checks refuse some).
  const requested = Math.max(0, Math.floor(params.requestedImages))
  const people = Array.from(new Set((params.people ?? []).filter(Boolean)))
  const { people: _people, ...searchParams } = params
  const focuses: VisualSearchFocus[] = [
    ...(people.length > 0 && requested > 0 ? ['person' as const] : []),
    ...(['event', 'entity', 'broad'] as VisualSearchFocus[]).slice(0, Math.min(3, Math.max(1, Math.ceil(requested / 2)))),
  ]
  const results = await Promise.all(focuses.map((focus) => discoverPerplexityVisualSources({
    ...searchParams,
    focus,
    stopAfterUsable: requested * 2,
    ...(focus === 'person' ? { protectedEntities: people } : {}),
  })))
  const seenPages = new Set<string>()
  const seenImages = new Set<string>()
  const candidatePages: VisualSearchCandidate[] = []
  for (const result of results) {
    for (const candidate of result.candidatePages) {
      if (seenPages.has(candidate.pageUrl) || (candidate.imageUrl && seenImages.has(candidate.imageUrl))) continue
      seenPages.add(candidate.pageUrl)
      if (candidate.imageUrl) seenImages.add(candidate.imageUrl)
      candidatePages.push(candidate)
    }
  }
  const status = results.some((result) => result.status === 'completed')
    ? 'completed' as const
    : results.every((result) => result.status === 'skipped') ? 'skipped' as const : 'failed' as const
  const firstError = results.find((result) => result.error)?.error
  return {
    provider: 'openrouter',
    model: PERPLEXITY_SONAR_MODEL,
    status,
    requestedImages: Math.max(0, Math.floor(params.requestedImages)),
    candidatePages,
    ...(status !== 'completed' && firstError ? { error: firstError } : {}),
    searches: results.map((result, index) => ({
      focus: focuses[index],
      status: result.status,
      pages: result.candidatePages.length,
      ...(result.error ? { error: result.error.slice(0, 200) } : {}),
    })),
  }
}
