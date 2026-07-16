import { callOpenRouter, parseAIResponse, sanitizeForPrompt } from '@/lib/ai'
import { searchWeb, type WebSource } from '@/lib/ai/research-topic'
import { extractWebsiteBrand, type WebsiteBrandSignal } from '@/lib/ingest/website'

/**
 * The brand deep-research engine (O5).
 *
 * A bounded, multi-source sweep of the live web for the things a scrape can NEVER tell us —
 * competitors, differentiation, audience, positioning — with citations. It reuses the same
 * Tavily-primary / Grok-`:online`-fallback backend as `research_topic` (`searchWeb`), then
 * synthesizes the raw results into structured §17/§18 findings the guideline merge can drop in as
 * `INFERRED_NEEDS_VALIDATION`.
 *
 * ─── Cost cap ───
 *
 * Each web search and the one synthesis call carry an estimated cost. The engine stops issuing
 * searches once the next one would exceed the per-run cap, and skips synthesis if the cap is
 * already reached. This is a hard bound on spend per "Run deep research" click — the reason the
 * pass is staff-triggered and re-runnable rather than automatic.
 *
 * ─── Never invents ───
 *
 * The synthesis prompt is grounded STRICTLY in the returned sources and told to leave a field
 * empty when the sources don't support it. Everything it does produce is merged as
 * INFERRED_NEEDS_VALIDATION — a human must confirm it. The web content is UNTRUSTED and wrapped
 * (`sanitizeForPrompt`) before it reaches the model.
 */

export interface BrandResearchFindings {
  /** Similar outlets / publications this brand competes with. */
  competitors: string[]
  /** One or two sentences on what sets this brand apart. */
  differentiation: string
  /** Norms of the brand's category (format, cadence, house conventions). */
  categoryConventions: string[]
  /** Who the brand's audience actually is. */
  primaryAudience: string
  /** Observable signals about the audience (interests, behaviours). */
  audienceSignals: string[]
  /** Where the brand's audience is (platforms). */
  platformMix: string[]
}

export interface BrandResearchSource {
  url: string
  title: string
}

export interface BrandResearchResult {
  findings: BrandResearchFindings
  sources: BrandResearchSource[]
  costUsd: number
  searchesRun: number
  /** True when the cost cap stopped the run short of the full sweep. */
  capped: boolean
}

/** Rough per-operation cost estimates (USD). Tuned conservatively — the cap is the real bound. */
const SEARCH_COST_USD = 0.02
const SYNTH_COST_USD = 0.03
export const BRAND_RESEARCH_COST_CAP_USD = 0.5

const SYNTH_SYSTEM_PROMPT = `You are a brand research analyst. From the web search results about a media/content brand, extract ONLY what the sources actually support. NEVER invent a competitor, an audience, or a fact the sources don't show.

Return STRICT JSON with exactly these keys:
{
  "competitors": string[],            // similar outlets / publications (names)
  "differentiation": string,          // 1-2 sentences: what sets this brand apart
  "categoryConventions": string[],    // norms of its category (format, cadence, conventions)
  "primaryAudience": string,          // who actually reads/follows it
  "audienceSignals": string[],        // observable interests/behaviours of that audience
  "platformMix": string[]             // platforms where the audience is
}

Rules:
- Use an empty array [] or empty string "" for anything the sources do not support. An honest gap beats a confident guess.
- Keep each list to at most 6 concise items.
- Do not include the brand itself in "competitors".`

function emptyFindings(): BrandResearchFindings {
  return {
    competitors: [],
    differentiation: '',
    categoryConventions: [],
    primaryAudience: '',
    audienceSignals: [],
    platformMix: [],
  }
}

function strList(value: unknown, max = 6): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, max)
}

function normalizeFindings(raw: Partial<BrandResearchFindings>): BrandResearchFindings {
  return {
    competitors: strList(raw.competitors),
    differentiation: typeof raw.differentiation === 'string' ? raw.differentiation.trim().slice(0, 600) : '',
    categoryConventions: strList(raw.categoryConventions),
    primaryAudience: typeof raw.primaryAudience === 'string' ? raw.primaryAudience.trim().slice(0, 600) : '',
    audienceSignals: strList(raw.audienceSignals),
    platformMix: strList(raw.platformMix),
  }
}

function buildSynthInput(clientName: string, sources: WebSource[]): string {
  const wrapped = sources
    .slice(0, 16)
    .map(
      (s, i) =>
        `### Source ${i + 1}: ${sanitizeForPrompt(s.title ?? 'Untitled', 200)}
- URL: ${s.url}
- Summary: ${sanitizeForPrompt(s.summary ?? '', 800)}`,
    )
    .join('\n')
  return `Brand: ${sanitizeForPrompt(clientName, 120)}

## Web search results
${wrapped}

Extract the structured brand research as strict JSON per the schema.`
}

async function defaultSynth(input: string): Promise<string> {
  return callOpenRouter(SYNTH_SYSTEM_PROMPT, input, {
    temperature: 0.3,
    maxTokens: 2048,
    responseFormat: { type: 'json_object' },
  })
}

export async function runBrandDeepResearch(params: {
  clientName: string
  beats?: string[]
  costCapUsd?: number
  /** The client's own website — crawled (free, SSRF-safe) to feed positioning + a cited source. */
  websiteUrl?: string | null
  /** Injectable for tests — defaults to the shared Tavily/Grok backend. */
  searchFn?: (query: string) => Promise<WebSource[]>
  /** Injectable for tests — defaults to a Sonnet synthesis call. */
  synthFn?: (input: string) => Promise<string>
  /** Injectable for tests — defaults to the revived website crawler. */
  websiteFn?: (url: string) => Promise<WebsiteBrandSignal>
}): Promise<BrandResearchResult> {
  const cap = params.costCapUsd ?? BRAND_RESEARCH_COST_CAP_USD
  const search = params.searchFn ?? searchWeb
  const name = params.clientName.trim()
  const beats = (params.beats ?? []).filter(Boolean).slice(0, 5)

  const queries = [
    `${name} competitors similar publications media outlets`,
    `${name} audience readership who reads demographics`,
    `${name} about positioning mission editorial focus`,
  ]
  if (beats.length) queries.push(`${name} ${beats.join(' ')} recent coverage`)

  let costUsd = 0
  let searchesRun = 0
  let capped = false
  const allSources: WebSource[] = []

  // The revived website crawl (O5): the brand's OWN words about itself are the best signal for
  // differentiation/positioning, and the site is a citable source. It's a plain fetch (no API
  // cost), SSRF-guarded inside extractWebsiteBrand, and best-effort — a dead site never fails the
  // run. Only run it when we're actually going to synthesize (a non-zero cap).
  if (params.websiteUrl && cap >= SEARCH_COST_USD) {
    try {
      const site = await (params.websiteFn ?? extractWebsiteBrand)(params.websiteUrl)
      allSources.push({
        url: params.websiteUrl,
        title: site.title ?? params.websiteUrl,
        summary: [site.description, site.tokens && Object.keys(site.tokens).length ? 'brand tokens declared' : '']
          .filter(Boolean)
          .join(' — '),
      })
    } catch {
      /* best-effort — a site that 404s or blocks us is not a run failure */
    }
  }

  for (const q of queries) {
    if (costUsd + SEARCH_COST_USD > cap) {
      capped = true
      break
    }
    // `searchWeb` documents "Never throws; returns [] when both backends come up empty", but its
    // Grok fallback calls the model unguarded — so a provider hiccup on query 3 escapes and
    // discards the two sweeps that already succeeded (and the spend they cost). Guard per query,
    // the way the sibling website crawl above already is: a dead search is an empty search, not a
    // failed run. Cost still accrues only on the success path.
    let results: WebSource[] = []
    try {
      results = await search(q)
      costUsd += SEARCH_COST_USD
      searchesRun += 1
    } catch (err) {
      console.warn('[brand-research] search failed — continuing with the sources we have', {
        query: q,
        error: (err as Error).message,
      })
      continue
    }
    allSources.push(...results)
  }

  // Dedupe sources by URL, keep only well-formed ones.
  const seen = new Set<string>()
  const sources: BrandResearchSource[] = []
  for (const s of allSources) {
    if (s.url && s.title && !seen.has(s.url)) {
      seen.add(s.url)
      sources.push({ url: s.url, title: s.title })
    }
  }

  // Nothing to synthesize from (out of budget, or empty results).
  if (sources.length === 0) {
    return { findings: emptyFindings(), sources: [], costUsd, searchesRun, capped }
  }

  let findings = emptyFindings()
  if (costUsd + SYNTH_COST_USD <= cap) {
    const synth = params.synthFn ?? defaultSynth
    const raw = await synth(buildSynthInput(name, allSources))
    costUsd += SYNTH_COST_USD
    const parsed = parseAIResponse<Partial<BrandResearchFindings>>(raw)
    if (parsed) findings = normalizeFindings(parsed)
  } else {
    capped = true
  }

  return { findings, sources, costUsd, searchesRun, capped }
}
