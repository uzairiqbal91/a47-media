import {
  callOpenRouterWithCitations,
  PERPLEXITY_SONAR_MODEL,
  type OpenRouterUrlCitation,
} from '@/lib/ai/openrouter'
import { extractSourceImageUrl } from '@/lib/content/source-image'
import { isUsableSourcePhoto } from '@/lib/content/source-photo-validation'

const MAX_VISUAL_SEARCH_RESULTS = 10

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
  status: 'usable' | 'no_share_image' | 'unusable_image'
}

export interface PerplexityVisualSearchResult {
  provider: 'openrouter'
  model: string
  status: 'completed' | 'skipped' | 'failed'
  requestedImages: number
  candidatePages: VisualSearchCandidate[]
  error?: string
}

const SYSTEM_PROMPT = `You are a photo-research assistant for a factual news carousel.
Search for pages about the exact event in the supplied article and slide copy.
Any web page may qualify — news reports, agency pages, encyclopaedia entries, official sites —
as long as the page is likely to carry a distinct photograph of the same event, named people, or
named place. Exclude maps, ticket/schedule pages, homepages, tag pages, social profiles, pages
whose only image is a logo, chart, or generic topic art.
Do not invent URLs. Cite every recommended page using the web sources returned by search.
Respond concisely; downstream code uses the URL citations, not prose.`

export function buildVisualSearchPrompt(params: {
  articleTitle: string
  slides: VisualSearchSlide[]
  requestedImages: number
  protectedEntities?: string[]
  eventLabel?: string
  sourceOutlets?: string[]
}): string {
  const { articleTitle, slides, requestedImages } = params
  // The named people, organizations, and places are what the photo has to DEPICT, so they lead the
  // query. Searching the headline alone returned pages about the topic whose photographs showed
  // someone else entirely — on topic, wrong subject.
  const entities = (params.protectedEntities ?? []).filter(Boolean)
  return [
    `Find up to ${Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages))} image-rich article pages for this exact event.`,
    '',
    entities.length
      ? `The photographs must depict these named subjects: ${entities.join(', ')}.`
      : '',
    params.eventLabel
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
      }),
      {
        model: PERPLEXITY_SONAR_MODEL,
        maxResults: Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages)),
        tag: 'search.perplexity-visual',
      },
    )
    const candidatePages = await Promise.all(
      response.citations.slice(0, MAX_VISUAL_SEARCH_RESULTS).map(async (citation) => {
        const candidate = citationToCandidate(citation)
        const imageUrl = await extractSourceImageUrl(citation.url)
        if (!imageUrl) return candidate
        if (!(await isUsableSourcePhoto(imageUrl))) {
          return { ...candidate, imageUrl, status: 'unusable_image' as const }
        }
        return { ...candidate, imageUrl, status: 'usable' as const }
      }),
    )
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
