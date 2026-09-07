import { callOpenRouter, parseAIResponse, sanitizeForPrompt } from '@/lib/ai'
import { searchWeb, type WebSource } from '@/lib/ai/research-topic'

/**
 * The brand deep-research engine (O5).
 *
 * A bounded sweep of the live web for the one thing a scrape can NEVER tell us — who a publication
 * competes with — with citations. It reuses the same Tavily-primary / Grok-`:online`-fallback
 * backend as `research_topic` (`searchWeb`), then synthesizes the raw results into the competitor
 * list the guideline merge drops into §17 as `INFERRED_NEEDS_VALIDATION`.
 *
 * ─── ENG-421 U11 / R17a widened it by ONE, and only one ───
 *
 * A second pass reads how those competitors actually publish — recurring topics, the formats they
 * favour, roughly how often. This is the question the competitor NAMES cannot answer and the one an
 * operator actually asks next: knowing a client is measured against three outlets is not the same
 * as knowing those outlets run two explainers and a data piece a week.
 *
 * It is deliberately NOT in the writer's generation view (see `section_17.competitor_patterns` in
 * the schema). These are unverified claims about OTHER companies; they belong in the document a
 * human reads and confirms, not in a prompt that would restate them as fact.
 *
 * ─── COMPETITORS ONLY, otherwise (Andre, 2026-08-10) ───
 *
 * This engine used to run four searches and synthesize five findings: competitors, differentiation,
 * category conventions, audience, and platform mix. ENG-241 deleted §16–§19, which took the fields
 * for four of those five with it — so the sweep kept paying for content that was computed, logged
 * as discarded, and thrown away.
 *
 * The decision was to stop producing them rather than re-home them. Everything cut has a better
 * owner that already exists and is already read: audience, positioning and category conventions
 * belong to the HOUSE LENS (Target Audience, Editorial Perspective, Tone & Style), which is written
 * from the client's own interview rather than inferred from search results about them. Competitors
 * is the only one of the five with no other source and a live field — nothing we scrape and nothing
 * the client says in onboarding reliably names who they are measured against.
 *
 * So: two queries, one synthesis, two fields — and the second field arrived only because R17a
 * could name its reader. If a future ticket wants audience research back, the question to answer
 * first is which READER it has — not whether the model can produce it.
 *
 * ─── Cost cap ───
 *
 * The web search and the synthesis call carry an estimated cost. The engine skips the search once
 * it would exceed the per-run cap, and skips synthesis if the cap is already reached. Two queries
 * plus one synthesis is a worst case of ~$0.07 against a $0.50 cap — the cap is left where it is
 * deliberately, so it stays a bound on any future widening rather than a number that has to be
 * raised alongside every one.
 *
 * ─── Never invents ───
 *
 * The synthesis prompt is grounded STRICTLY in the returned sources and told to return an empty
 * list when the sources don't support one. Everything it does produce is merged as
 * INFERRED_NEEDS_VALIDATION — a human must confirm it. The web content is UNTRUSTED and wrapped
 * (`sanitizeForPrompt`) before it reaches the model.
 */

export interface BrandResearchFindings {
  /**
   * Similar outlets / publications this brand competes with. See the header: four other findings
   * were deleted rather than re-homed, because the lens already owns audience, positioning and
   * category conventions.
   */
  competitors: string[]
  /**
   * ENG-421 R17a — how those competitors publish: recurring topics, formats, rough cadence.
   *
   * One short observation per entry, each about a NAMED outlet, so a reader can tell which claim is
   * about whom. An unattributed "publishes weekly explainers" is unconfirmable.
   */
  competitorPatterns: string[]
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

const SYNTH_SYSTEM_PROMPT = `You are a brand research analyst. From the web search results about a media/content brand, name the outlets it competes with AND describe how those outlets publish — using ONLY what the sources actually support. NEVER invent a competitor or a pattern the sources don't show.

Return STRICT JSON with exactly these two keys:
{
  "competitors": string[],            // similar outlets / publications (names)
  "competitor_patterns": string[]     // how they publish: "<Outlet> — recurring topics, formats, rough cadence"
}

Rules:
- Return an empty array [] for either key if the sources do not support it. An honest gap beats a confident guess: an invented competitor reads as research and steers everything downstream.
- At most 6 competitors — publication names, not descriptions.
- At most 8 patterns. EACH ONE MUST NAME THE OUTLET IT IS ABOUT, because a reader has to be able to check it. "Publishes weekly explainers" attributed to nobody cannot be confirmed or refuted.
- State cadence only where a source shows it. "Several times a week" from a source is fine; a number you estimated is not.
- Do not include the brand itself.
- Do not return any other key. Audience, positioning and category conventions are NOT your job — they belong to the client's house lens.`

function emptyFindings(): BrandResearchFindings {
  return { competitors: [], competitorPatterns: [] }
}

function strList(value: unknown, max = 6): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, max)
}

/**
 * The model may still emit the old keys — it is a language model reading a schema, not a compiler.
 * Anything outside the two known keys is dropped here rather than carried as unread payload.
 *
 * `competitor_patterns` is read in BOTH spellings: the prompt asks for snake_case (it reads better
 * in a JSON schema a model is following) while the TypeScript is camelCase, and a model that
 * answers in the shape of the interface rather than the shape of the prompt should not lose its
 * work to a naming convention.
 */
function normalizeFindings(
  raw: Partial<BrandResearchFindings> & { competitor_patterns?: unknown },
): BrandResearchFindings {
  return {
    competitors: strList(raw.competitors),
    competitorPatterns: strList(raw.competitorPatterns ?? raw.competitor_patterns, 8),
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

Name this brand's competitors, and how those competitors publish, as strict JSON per the schema.`
}

async function defaultSynth(input: string): Promise<string> {
  return callOpenRouter(SYNTH_SYSTEM_PROMPT, input, {
    temperature: 0.3,
    maxTokens: 2048,
    responseFormat: { type: 'json_object' },
    tag: 'onboarding.brand-research',
  })
}

export async function runBrandDeepResearch(params: {
  clientName: string
  costCapUsd?: number
  /** Injectable for tests — defaults to the shared Tavily/Grok backend. */
  searchFn?: (query: string) => Promise<WebSource[]>
  /** Injectable for tests — defaults to a Sonnet synthesis call. */
  synthFn?: (input: string) => Promise<string>
}): Promise<BrandResearchResult> {
  const cap = params.costCapUsd ?? BRAND_RESEARCH_COST_CAP_USD
  const search = params.searchFn ?? searchWeb
  const name = params.clientName.trim()

  // ONE query. The audience, positioning and beat-coverage sweeps were removed with the fields
  // they fed (see the header) — a search whose answer has no destination is spend, not research.
  //
  // The client's own website crawl went with them for the same reason and is worth calling out,
  // because it did not cost an API call and so looked free to keep: its documented purpose was
  // "feeds positioning + a cited source", and positioning is gone. A brand's own site does not
  // name its competitors, so it could only pad the source list — which is exactly the shape of
  // thing that survives a cut by looking harmless and is later mistaken for evidence of wiring.
  const queries = [
    `${name} competitors similar publications media outlets`,
    // R17a. Kept as its own query rather than widened into the first: "who competes with X" and
    // "what does X's category publish" return genuinely different pages, and one query answering
    // both returns the union of neither.
    `${name} competitors coverage topics formats publishing frequency editorial`,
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
    const parsed = parseAIResponse<Partial<BrandResearchFindings> & { competitor_patterns?: unknown }>(raw)
    if (parsed) findings = normalizeFindings(parsed)
  } else {
    capped = true
  }

  return { findings, sources, costUsd, searchesRun, capped }
}
