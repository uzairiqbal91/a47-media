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
Prioritize reputable news reports whose pages are likely to contain distinct editorial photographs
of the same event, named people, or named place. Exclude Wikipedia, maps, ticket/schedule pages,
homepages, tag pages, social profiles, stock-photo libraries, logos, charts, and generic topic art.
Do not invent URLs. Cite every recommended page using the web sources returned by search.
Respond concisely; downstream code uses the URL citations, not prose.`

function buildPrompt(articleTitle: string, slides: VisualSearchSlide[], requestedImages: number): string {
  return `Find up to ${Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages))} image-rich article pages for this exact event.

Article title:
${articleTitle}

Carousel slides:
${JSON.stringify(slides)}

We need ${requestedImages} additional distinct editorial photos. Favor different relevant visual
angles for the individual slides while staying on the same confirmed event.`
}

function citationToCandidate(citation: OpenRouterUrlCitation): VisualSearchCandidate {
  return {
    pageUrl: citation.url,
    pageTitle: citation.title,
    status: 'no_share_image',
  }
}

export async function discoverPerplexityVisualSources(params: {
  articleTitle: string
  slides: VisualSearchSlide[]
  requestedImages: number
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
      buildPrompt(params.articleTitle, params.slides, requestedImages),
      {
        model: PERPLEXITY_SONAR_MODEL,
        maxResults: Math.min(MAX_VISUAL_SEARCH_RESULTS, Math.max(requestedImages * 3, requestedImages)),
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
