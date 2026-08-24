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
import {
  COMPANY_FACT_FIELDS,
  FACT_NEEDS_VALIDATION,
  type CompanyFact,
  type CompanyFactFieldKey,
} from './company-facts'

/** Per-search cost, mirroring the sibling engine's accounting. */
const SEARCH_COST_USD = 0.005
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

  // Four sweeps, one per field, because a single query returns a single kind of page and the four
  // fields want genuinely different sources: a funding round and a founder biography do not appear
  // in the same result set.
  const queries = [
    site ? `${name} ${site} products services what they offer` : `${name} products services`,
    `${name} founder CEO leadership team executives`,
    `${name} company history founded ownership`,
    `${name} funding round launch award expansion milestone`,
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
  for (const s of allSources) {
    if (s.url && s.title && !seen.has(s.url)) {
      seen.add(s.url)
      sources.push({ url: s.url, title: s.title })
    }
  }

  if (sources.length === 0) {
    return { facts: emptyFacts(), sources: [], costUsd, searchesRun, capped, droppedForNoSource: 0 }
  }

  if (!params.synthFn) {
    // No synthesis available — return the sources without inventing facts from them. Silence is the
    // correct output here; a fact sheet assembled from headlines would be exactly the unverified
    // content this whole unit exists to keep away from the writer.
    return { facts: emptyFacts(), sources, costUsd, searchesRun, capped, droppedForNoSource: 0 }
  }

  const corpus = sources.map((s, i) => `[${i + 1}] ${s.title}\n${s.url}`).join('\n\n')
  let parsed: unknown = []
  try {
    const response = await params.synthFn(corpus)
    parsed = JSON.parse(response)
  } catch (err) {
    console.warn('[company-facts] synthesis failed — reporting sources, storing no facts', {
      error: (err as Error).message,
    })
    return { facts: emptyFacts(), sources, costUsd, searchesRun, capped, droppedForNoSource: 0 }
  }

  const { facts, dropped } = toStorableFacts(parsed, seen)
  return { facts, sources, costUsd, searchesRun, capped, droppedForNoSource: dropped }
}
