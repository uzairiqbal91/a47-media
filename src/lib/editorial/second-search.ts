import { callOpenRouterWithCitations } from '@/lib/ai/openrouter'
import type { WebSource } from '@/lib/ai/research-topic'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'

import type { SourceSearch } from './two-source-search'

/**
 * A second search engine for the morning's two-source check: Exa, through OpenRouter's web plugin
 * (no new vendor, no new key).
 *
 * Why (Andre, 6 Oct 2026): Khaleej Times's "Salman Khan is coming to Dubai for Kenz De Rasasi launch
 * at Beautyworld 2026" was not in Tavily's index at all — not by the caption, not by its exact
 * title, not restricted to khaleejtimes.com — so no matching could find it. A probe of three engines
 * on that miss and on Snoopy Beats (6 Oct): Exa put the Khaleej Times page FIRST and found What's On
 * for Snoopy Beats; Perplexity returned mostly topic and tag pages; Grok missed Snoopy Beats at four
 * times the price. Exa over 16 queries, 8 at a time: p50 2.9 s, p90 4.4 s, slowest 7.7 s, about
 * $0.008 a search.
 *
 * Exa gives NO publish date. A date in the page's address (`/2026/10/02/`) is used when there is one:
 * a page dated before the window is dropped here, as Tavily's `start_date` would have. An undated page
 * is never trusted on words alone — `findTwoReputableSources` puts every page only this engine found
 * to the same-story judge, which is told today's date and that an earlier occurrence (last year's
 * edition, a previous visit) is not the same event.
 *
 * Never throws: no key, a timeout or a refusal is `unavailable`, and Tavily's answer stands alone.
 */

/** The morning's search round is 8 s (`CORROBORATION_WORST_MS`); this engine fits inside it. */
export const SECOND_SEARCH_TIMEOUT_MS = 8_000
export const SECOND_SEARCH_RESULTS = 10

const URL_DATE = /\/(20\d{2})[/-](0?[1-9]|1[0-2])(?:[/-](0?[1-9]|[12]\d|3[01]))?(?=[/-])/

/**
 * The date in a page's address, if it has one: `{ day }` for `/2026/10/02/`, `{ monthEnd }` (the
 * month's last day) for `/2026/09/`. Both `YYYY-MM-DD`.
 */
export function dateFromUrl(url: string): { day: string } | { monthEnd: string } | null {
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return null
  }
  const match = URL_DATE.exec(path)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const pad = (n: number) => String(n).padStart(2, '0')
  if (match[3]) return { day: `${year}-${pad(month)}-${pad(Number(match[3]))}` }
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return { monthEnd: `${year}-${pad(month)}-${pad(last)}` }
}

function hostName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export const exaWebSearch: SourceSearch = async (query, _topic, options) => {
  if (!process.env.OPENROUTER_API_KEY) return { sources: null, status: 'unavailable' }
  let citations: { url: string; title?: string; content?: string }[]
  try {
    const response = await callOpenRouterWithCitations(
      'Reply with the single word OK.',
      `Web pages reporting: ${query.replace(/\s+/g, ' ').slice(0, 200)}`,
      {
        model: SMALL_JOB_MODEL,
        engine: 'exa',
        maxResults: options.maxResults ?? SECOND_SEARCH_RESULTS,
        maxTokens: 16,
        temperature: 0,
        timeout: SECOND_SEARCH_TIMEOUT_MS,
        tag: 'editorial.second-search',
        ...(options.attribution ? { attribution: options.attribution } : {}),
      },
    )
    citations = response.citations
  } catch {
    return { sources: null, status: 'unavailable' }
  }
  const sources: WebSource[] = []
  for (const citation of citations) {
    const title = citation.title?.trim()
    if (!title) continue
    const dated = dateFromUrl(citation.url)
    if (dated && options.startDate) {
      const latest = 'day' in dated ? dated.day : dated.monthEnd
      if (latest < options.startDate) continue
    }
    if (dated && 'day' in dated && options.endDate && dated.day > options.endDate) continue
    sources.push({
      title,
      url: citation.url,
      summary: citation.content ?? '',
      source_name: hostName(citation.url),
      ...(dated && 'day' in dated ? { published_date: dated.day } : {}),
      key_facts: [],
    })
  }
  return sources.length > 0 ? { sources, status: 'ok' } : { sources: null, status: 'empty' }
}
