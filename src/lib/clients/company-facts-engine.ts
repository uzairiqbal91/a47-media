/**
 * ENG-404 U10 (R17, R19; KD8, KD18, KTD8) — deep research into the client's own business.
 *
 * Produces cited, individually-confirmable claims about what the client sells, who runs it, where it
 * came from and what it has done. NOT editorial policy — facts about a real company, which fail
 * differently: a wrong policy produces off-brand copy, a wrong fact produces a false statement about
 * a real business in published work.
 *
 * ─── The rules this engine will not bend ───
 *
 *   - **No citation, no fact.** A claim whose source could not be identified is DROPPED, never
 *     stored. The person asked to confirm it could not check it, which makes the confirmation
 *     meaningless — they would be vouching for the researcher's memory.
 *   - **Nothing lands confirmed.** Every fact arrives `INFERRED_NEEDS_VALIDATION` and reaches no
 *     prompt until a human says otherwise (R18). The engine has no way to write a confirmed fact.
 *   - **Failure changes nothing.** A failed run leaves the guideline exactly as it was and reports
 *     the failure. A half-written fact sheet is worse than no fact sheet, because the operator
 *     cannot tell which half is missing.
 *
 * ─── Providers (KD18) ───
 *
 * Tavily-primary / Grok-`:online`-fallback via `searchWeb`, and OpenRouter for synthesis — the same
 * backends the competitors research already uses. No new provider receives client material. Any
 * direct HTTP fetch this engine ever performs must go through `src/lib/net/safe-fetch.ts`, which
 * re-validates redirects and rejects private IPs; `website_url` is operator-supplied and steers the
 * request, so it is exactly the input that needs it.
 *
 * The competitors research (`brand-research-engine.ts`) is untouched by this file (R19).
 */
import { randomUUID } from 'node:crypto'
import { searchWeb, type WebSource } from '@/lib/ai/research-topic'
import { callOpenRouter } from '@/lib/ai'
import { wrapUserContent } from '@/lib/ai/prompt-safety'
import {
  COMPANY_FACT_FIELDS,
  FACT_NEEDS_VALIDATION,
  type CompanyFact,
  type CompanyFactFieldKey,
} from './company-facts'

/**
 * The DEFAULT synthesis, and the reason this constant exists at all.
 *
 * `searchFn` has always defaulted to `searchWeb`; `synthFn` defaulted to NOTHING. So every real
 * caller — which is to say the only caller — hit the `!params.synthFn` branch below and got an empty
 * fact sheet back, for every client, always. The engine's own tests passed a stub `synthFn`, so they
 * exercised the path no production call ever took and reported green throughout.
 *
 * Measured against a real company: 30 sources retrieved, its actual About page among them, zero
 * facts produced. The search was never the problem.
 */
const COMPANY_FACTS_SYNTH_PROMPT = `You are building a factual profile of ONE company, for its own staff to check.

You are given search results about the company: a title, a URL, and the search provider's summary for each.

Return ONLY a JSON array. Each element:

  { "field": "<one of the four below>", "value": "<one factual sentence>", "sourceUrl": "<the URL you took it from>" }

The four fields, and nothing else:
  section_20.products    - what the company sells or offers
  section_20.key_people  - named executives, founders, leadership
  section_20.history     - founding, ownership, headquarters, structure
  section_20.milestones  - funding, launches, awards, expansion, notable events

Rules that decide whether this is useful or harmful:

1. \`sourceUrl\` MUST be copied exactly from one of the supplied URLs. Never invent one, never shorten one. A claim whose URL is not in the list is discarded.
2. One claim per element, stated as a plain sentence a person could verify by opening that URL.
3. If the results are about a DIFFERENT company that merely shares a name, or are too thin to support a specific claim, return \`[]\`. An empty array is a correct and useful answer.
4. No marketing language, no adjectives the source does not support, no inference beyond what the summary states.
5. Prefer the company's own site and reputable press over directories and aggregators.

Return \`[]\` rather than guessing. Everything you return is shown to a human for confirmation before it is used anywhere, and a plausible-but-wrong claim wastes their attention and risks reaching print.`

/** Per-search cost, mirroring the sibling engine's accounting. */
const SEARCH_COST_USD = 0.005
/**
 * Five searches (0.025) plus synthesis still sits well inside this. ENG-421 R17a's fifth query did
 * NOT require raising it, which is the check worth doing before adding a pass rather than after.
 */
export const COMPANY_FACTS_COST_CAP_USD = 0.05

/** How many facts one field may hold from a single run. A wall against a runaway synthesis. */
const MAX_FACTS_PER_FIELD = 12

export interface CompanyFactsResult {
  facts: Record<CompanyFactFieldKey, CompanyFact[]>
  sources: Array<{ url: string; title: string }>
  costUsd: number
  searchesRun: number
  capped: boolean
  /** Claims the synthesis produced that were dropped for having no usable citation. */
  droppedForNoSource: number
}

/**
 * The synthesis returns a JSON ARRAY, but `response_format: json_object` makes some providers wrap it
 * in an object. Both shapes are accepted; anything else parses to nothing and the run reports zero
 * facts rather than throwing, because a malformed synthesis is a sweep that found nothing, not a
 * failed one.
 */
function parseSynthesis(response: string): unknown {
  const trimmed = response.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return []
  }
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') {
    for (const v of Object.values(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) return v
    }
  }
  return []
}

function emptyFacts(): Record<CompanyFactFieldKey, CompanyFact[]> {
  return {
    'section_20.products': [],
    'section_20.key_people': [],
    'section_20.history': [],
    'section_20.milestones': [],
  }
}

/** The shape the synthesis is asked for. Anything else is discarded rather than coerced. */
interface RawFact {
  field?: unknown
  value?: unknown
  sourceUrl?: unknown
}

/**
 * Turn synthesized claims into storable facts.
 *
 * Exported for its own tests: this is where the no-citation rule is enforced, and it is a pure
 * function over the model's output — the single place a fabricated claim can be stopped.
 */
export function toStorableFacts(
  raw: unknown,
  allowedSourceUrls: ReadonlySet<string>,
): { facts: Record<CompanyFactFieldKey, CompanyFact[]>; dropped: number } {
  const out = emptyFacts()
  let dropped = 0
  if (!Array.isArray(raw)) return { facts: out, dropped }

  const allowedFields = new Set<string>(COMPANY_FACT_FIELDS)

  for (const item of raw as RawFact[]) {
    const field = typeof item?.field === 'string' ? item.field : ''
    const value = typeof item?.value === 'string' ? item.value.trim() : ''
    const sourceUrl = typeof item?.sourceUrl === 'string' ? item.sourceUrl.trim() : ''

    if (!allowedFields.has(field) || !value) {
      dropped += 1
      continue
    }
    // The citation must be one of the URLs the search actually returned. A model-invented URL looks
    // exactly like a real one to a human skimming the confirm UI, and "cited" would then mean
    // nothing — this is the difference between a citation and a plausible string.
    if (!sourceUrl || !allowedSourceUrls.has(sourceUrl)) {
      dropped += 1
      continue
    }

    const key = field as CompanyFactFieldKey
    if (out[key].length >= MAX_FACTS_PER_FIELD) {
      dropped += 1
      continue
    }
    out[key].push({
      id: randomUUID(),
      value,
      sourceUrl,
      // The engine cannot produce a confirmed fact. There is no branch that writes any other marker.
      marker: FACT_NEEDS_VALIDATION,
    })
  }
  return { facts: out, dropped }
}

/**
 * Research one client's company facts.
 *
 * `websiteUrl` anchors the sweep (KD9/KTD9 put it on Basics for exactly this). It is used as a
 * SEARCH TERM here rather than fetched directly — the searches below go through the same providers
 * the competitors research uses, and no new outbound request is introduced. A future direct crawl
 * must go through safe-fetch; see the module docblock.
 */
export async function runCompanyFactsResearch(params: {
  clientName: string
  websiteUrl?: string | null
  costCapUsd?: number
  searchFn?: (query: string) => Promise<WebSource[]>
  synthFn?: (input: string) => Promise<string>
}): Promise<CompanyFactsResult> {
  const cap = params.costCapUsd ?? COMPANY_FACTS_COST_CAP_USD
  const search = params.searchFn ?? searchWeb
  const name = params.clientName.trim()
  const site = params.websiteUrl?.trim()

  // Five sweeps, because a single query returns a single kind of page and the fields want genuinely
  // different sources: a funding round and a founder biography do not appear in the same result set.
  //
  // The fifth is ENG-421 R17a's client-news pass. It has no field of its own and deliberately so —
  // a press mention IS a milestone, a launch, a leadership change, and the synthesis already routes
  // claims to the field they belong in. Giving recent news its own field would have created a
  // second place for the same fact to live and disagree with itself.
  const queries = [
    site ? `${name} ${site} products services what they offer` : `${name} products services`,
    `${name} founder CEO leadership team executives`,
    `${name} company history founded ownership`,
    `${name} funding round launch award expansion milestone`,
    `${name} news press announcement latest`,
  ]

  let costUsd = 0
  let searchesRun = 0
  let capped = false
  const allSources: WebSource[] = []

  for (const q of queries) {
    if (costUsd + SEARCH_COST_USD > cap) {
      capped = true
      break
    }
    // Guarded per query, for the reason the sibling engine records: `searchWeb`'s Grok fallback
    // calls the model unguarded, so a hiccup on query 3 would otherwise discard the two sweeps that
    // already succeeded and the spend they cost. A dead search is an empty search, not a failed run.
    try {
      const results = await search(q)
      costUsd += SEARCH_COST_USD
      searchesRun += 1
      allSources.push(...results)
    } catch (err) {
      console.warn('[company-facts] search failed — continuing with the sources we have', {
        query: q,
        error: (err as Error).message,
      })
    }
  }

  const seen = new Set<string>()
  const sources: Array<{ url: string; title: string }> = []
  // The same rows, with the provider summary kept for the prompt. `sources` stays {url,title} because
  // that is what the run record and the caller report; the summary is prompt input only.
  const sourcesWithSummaries: Array<{ url: string; title: string; summary?: string }> = []
  for (const s of allSources) {
    if (s.url && s.title && !seen.has(s.url)) {
      seen.add(s.url)
      sources.push({ url: s.url, title: s.title })
      sourcesWithSummaries.push({ url: s.url, title: s.title, summary: s.summary })
    }
  }

  if (sources.length === 0) {
    return { facts: emptyFacts(), sources: [], costUsd, searchesRun, capped, droppedForNoSource: 0 }
  }

  // The corpus carries the provider's SUMMARY as well as the title and URL. `research-topic.ts`
  // warns that a provider summary has no verified counterpart and must not reach the article writer
  // through the source block — that warning is about a path where the model's output is published.
  // This one is the opposite: everything produced here is inert until a human opens the cited URL
  // and confirms it. Without the summary the model is extracting company facts from headlines, which
  // is how a real company with its own About page in the results yielded nothing at all.
  const corpus = sourcesWithSummaries
    .map((s, i) => `[${i + 1}] ${s.title}\n${s.url}\n${s.summary ?? '(no summary)'}`)
    .join('\n\n')

  const synth =
    params.synthFn ??
    ((input: string) =>
      callOpenRouter(
        COMPANY_FACTS_SYNTH_PROMPT,
        `Company: ${name}${site ? `\nWebsite: ${site}` : ''}\n\n${wrapUserContent('search_results', input)}`,
        { temperature: 0, maxTokens: 4096, responseFormat: { type: 'json_object' }, tag: 'onboarding.company-facts' },
      ))
  let parsed: unknown = []
  try {
    const response = await synth(corpus)
    parsed = parseSynthesis(response)
  } catch (err) {
    console.warn('[company-facts] synthesis failed — reporting sources, storing no facts', {
      error: (err as Error).message,
    })
    return { facts: emptyFacts(), sources, costUsd, searchesRun, capped, droppedForNoSource: 0 }
  }

  const { facts, dropped } = toStorableFacts(parsed, seen)
  return { facts, sources, costUsd, searchesRun, capped, droppedForNoSource: dropped }
}
