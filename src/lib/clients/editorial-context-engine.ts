import { callOpenRouter, sanitizeForPrompt } from '@/lib/ai'
import { searchWeb, type WebSource } from '@/lib/ai/research-topic'

/**
 * ENG-477 — the two research-able parts of the rulebook nothing was filling.
 *
 * ─── What this adds, and why these two ───
 *
 * Andre, sixth run-through: *"what are the other sections in the editorial guidelines that can be
 * supplemented by web research? The goal here is that there should be a button where I can click,
 * and more stuff will fill in for the editorial research as placeholders."*
 *
 * The Refresh already sweeps competitors (§17, `brand-research-engine`) and company facts (§20,
 * `company-facts-engine`). This is the third sweep, and it covers the two remaining fields whose
 * answers are FACTS ABOUT THE WORLD rather than decisions by the client:
 *
 *   §9  region_specific_tier1_sources — which outlets a newsroom in this market treats as
 *       authoritative. It RAISES a source's ranking in research, so the writer cites from it.
 *   §14 review_named_entities / review_keywords — the names and words that must send a story to a
 *       human before it publishes.
 *
 * ─── What is deliberately NOT researched ───
 *
 * §3 banned beats, §4 ignored regions and §10 political alignment are the client's own decisions.
 * A model can guess what a publication in their market usually does; it cannot know what THIS
 * publisher has chosen, and a confident guess in those fields reads as their policy.
 *
 * §15 (things we always/never do, red lines) is excluded for a stronger reason. It is the
 * ENFORCEMENT surface — the writer is held to it, and the rules interact: a permissive clause added
 * to one rule loosens how every other rule is applied. Rewording §15 from a web sweep would change
 * what the client is held to, from sources that know nothing about them.
 *
 * ─── Everything is cited, or it is dropped ───
 *
 * Same rule as the company-facts engine, for the same reason: the citation is what makes a
 * confirm-or-reject decision possible. A finding whose source URL is not one the search actually
 * returned is discarded rather than stored — a model-invented URL looks exactly like a real one to
 * someone skimming a confirm screen, and "cited" would then mean nothing.
 *
 * Every finding lands as `INFERRED_NEEDS_VALIDATION`. Nothing here reaches a writer until a human
 * confirms it.
 */

/** §9's tier-1 entry: an outlet, and where we saw it described as authoritative here. */
export interface TierOneSource {
  outlet: string
  sourceUrl: string
}

export interface EditorialContextFindings {
  /** Outlets a newsroom in this client's market treats as authoritative. */
  tierOneSources: TierOneSource[]
  /** Names whose stories always need a human's eye — their people, their parent, their regulator. */
  reviewNamedEntities: string[]
  /** Words that always need a human's eye, for THIS client's sector. */
  reviewKeywords: string[]
}

export interface EditorialContextResult {
  findings: EditorialContextFindings
  sources: Array<{ url: string; title: string }>
  costUsd: number
  searchesRun: number
  capped: boolean
  /** Findings discarded for citing a URL the search never returned. Reported, never silent. */
  droppedForNoSource: number
}

const SEARCH_COST_USD = 0.02
const SYNTH_COST_USD = 0.03
/** Its own cap, matching the sibling sweeps. The route's per-run total is what the operator sees. */
export const EDITORIAL_CONTEXT_COST_CAP_USD = 0.3

/** Ceilings per field. A list longer than this is not a starting point, it is a document to read. */
const MAX_TIER_ONE = 10
const MAX_ENTITIES = 12
const MAX_KEYWORDS = 12

const SYNTH_SYSTEM_PROMPT = `You are an editorial standards researcher setting up a newsroom's rulebook. From the web search results, answer ONLY what the sources actually support. NEVER invent an outlet, a name, or a source URL.

Return STRICT JSON with exactly these three keys:
{
  "tier_one_sources": [{ "outlet": string, "sourceUrl": string }],
  "review_named_entities": [{ "value": string, "sourceUrl": string }],
  "review_keywords": [{ "value": string, "sourceUrl": string }]
}

What each one means:
- tier_one_sources: news outlets, wires and REGULATORS that a newsroom covering this client's market and beat treats as authoritative. Prefer the outlets that actually own stories in this region over global mastheads — a Western wire list is the wrong answer for a Gulf, Malaysian or Pakistani publication.
- review_named_entities: named people and organisations whose stories should always be read by a human before publishing — this company's own executives, its parent or owner, and its regulator.
- review_keywords: subject words that should always trigger a human read for THIS sector (for example a regulated-finance publication cares about different words than a sports one).

Rules:
- EVERY entry MUST carry a sourceUrl copied EXACTLY from one of the source URLs given below. An entry you cannot cite must be omitted. Do not construct, shorten or guess a URL.
- Return an empty array [] for any key the sources do not support. An honest gap beats a confident guess: everything here is shown to a human as a fact we found.
- Outlet names only in tier_one_sources — no descriptions, no "and others".
- Do not return any other key. What the client covers, avoids, or believes politically is THEIR decision and is not your job.`

function emptyFindings(): EditorialContextFindings {
  return { tierOneSources: [], reviewNamedEntities: [], reviewKeywords: [] }
}

interface RawCited {
  value?: unknown
  outlet?: unknown
  sourceUrl?: unknown
}

/**
 * Keep the entries whose citation is real, and count the rest.
 *
 * `allowedUrls` is the set the search returned. Checking membership rather than merely checking
 * "looks like a URL" is the whole control: the alternative accepts a well-formed invention.
 */
function citedList(
  raw: unknown,
  allowedUrls: Set<string>,
  max: number,
  field: 'outlet' | 'value',
): { kept: Array<{ text: string; sourceUrl: string }>; dropped: number } {
  if (!Array.isArray(raw)) return { kept: [], dropped: 0 }

  const kept: Array<{ text: string; sourceUrl: string }> = []
  let dropped = 0
  const seen = new Set<string>()

  for (const entry of raw as RawCited[]) {
    const text = typeof entry?.[field] === 'string' ? (entry[field] as string).trim() : ''
    const sourceUrl = typeof entry?.sourceUrl === 'string' ? entry.sourceUrl.trim() : ''

    if (!text || !sourceUrl || !allowedUrls.has(sourceUrl)) {
      dropped += 1
      continue
    }
    // Case-insensitive de-dupe: the same outlet named by two sources is one entry to confirm, not
    // two identical rows an operator has to tick twice.
    const dedupeKey = text.toLowerCase()
    if (seen.has(dedupeKey)) continue
    // Hitting the per-field ceiling is NOT a citation failure, and must not be counted as one.
    // `dropped` is reported as `droppedForNoSource` and logged beside the finding count, so sharing
    // the counter told an operator that a sweep returning twenty well-cited outlets had fabricated
    // ten of them. Truncation is silent by design; an uncited claim is the thing worth seeing.
    if (kept.length >= max) continue
    seen.add(dedupeKey)
    kept.push({ text, sourceUrl })
  }

  return { kept, dropped }
}

function buildSynthInput(
  clientName: string,
  beat: string | null,
  sources: Array<{ url: string; title: string; summary?: string }>,
): string {
  const wrapped = sources
    .slice(0, 16)
    .map(
      (s, i) =>
        `### Source ${i + 1}: ${sanitizeForPrompt(s.title ?? 'Untitled', 200)}
- URL: ${s.url}
- Summary: ${sanitizeForPrompt(s.summary ?? '', 800)}`,
    )
    .join('\n')

  return `Publication: ${sanitizeForPrompt(clientName, 120)}
${beat ? `Beat and market: ${sanitizeForPrompt(beat, 300)}` : ''}

## Web search results
${wrapped}

## The exact source URLs you may cite
${sources.map((s) => s.url).join('\n')}

Answer as strict JSON per the schema. Cite every entry with one of the URLs above, exactly as written.`
}

async function defaultSynth(input: string): Promise<string> {
  return callOpenRouter(SYNTH_SYSTEM_PROMPT, input, {
    temperature: 0.3,
    maxTokens: 2048,
    responseFormat: { type: 'json_object' },
    tag: 'onboarding.editorial-context',
  })
}

/**
 * Research the sourcing and escalation context for one client.
 *
 * `beat` is what the client covers, taken from their voice guide's Topics Covered. It is what makes
 * the sweep about a *finance publication in the Gulf* rather than about a company name — without
 * it the tier-1 question has no market to be answered for, which is how a search returns Reuters
 * and the NYT for everybody.
 */
export async function runEditorialContextResearch(params: {
  clientName: string
  /** What they cover, in a phrase. From the lens's Topics Covered. */
  beat?: string | null
  costCapUsd?: number
  /** Injectable for tests — defaults to the shared Tavily/Grok backend. */
  searchFn?: (query: string) => Promise<WebSource[]>
  /** Injectable for tests — defaults to a synthesis call. */
  synthFn?: (input: string) => Promise<string>
}): Promise<EditorialContextResult> {
  const cap = params.costCapUsd ?? EDITORIAL_CONTEXT_COST_CAP_USD
  const search = params.searchFn ?? searchWeb
  const name = params.clientName.trim()
  const beat = params.beat?.trim() || null

  /**
   * Three sweeps, because the fields want different pages.
   *
   * The tier-1 queries lead with the BEAT rather than the client's name where we have one: "who is
   * authoritative in this market" is a question about the market, and searching the client's name
   * returns pages about the client. Without a beat we fall back to the name, which is weaker and
   * honestly so — the synthesis will simply find less to cite.
   */
  const queries = [
    beat
      ? `most authoritative news outlets wires regulators for ${beat} journalism`
      : `${name} most authoritative news sources for its market`,
    beat
      ? `${beat} regulator official statistics agency primary sources newsroom`
      : `${name} industry regulator official sources`,
    `${name} executives parent company owner regulator`,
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
    // Guarded per query, for the reason both sibling engines record: `searchWeb`'s Grok fallback
    // calls the model unguarded, so a hiccup on one query would otherwise discard the sweeps that
    // already succeeded and the spend they cost. A dead search is an empty search, not a failed run.
    try {
      const results = await search(q)
      costUsd += SEARCH_COST_USD
      searchesRun += 1
      allSources.push(...results)
    } catch (err) {
      console.warn('[editorial-context] search failed — continuing with the sources we have', {
        query: q,
        error: (err as Error).message,
      })
    }
  }

  const seen = new Set<string>()
  const sources: Array<{ url: string; title: string }> = []
  const withSummaries: Array<{ url: string; title: string; summary?: string }> = []
  for (const s of allSources) {
    if (s.url && s.title && !seen.has(s.url)) {
      seen.add(s.url)
      sources.push({ url: s.url, title: s.title })
      withSummaries.push({ url: s.url, title: s.title, summary: s.summary })
    }
  }

  if (sources.length === 0) {
    return {
      findings: emptyFindings(),
      sources: [],
      costUsd,
      searchesRun,
      capped,
      droppedForNoSource: 0,
    }
  }

  if (costUsd + SYNTH_COST_USD > cap) {
    return { findings: emptyFindings(), sources, costUsd, searchesRun, capped: true, droppedForNoSource: 0 }
  }

  const synth = params.synthFn ?? defaultSynth
  let parsed: Record<string, unknown>
  try {
    const raw = await synth(buildSynthInput(name, beat, withSummaries))
    costUsd += SYNTH_COST_USD
    parsed = JSON.parse(raw) as Record<string, unknown>
  } catch (err) {
    // A synthesis that failed or answered non-JSON is a sweep that found nothing, not a failed run:
    // the caller records it, the operator re-clicks, and nothing was written either way.
    console.warn('[editorial-context] synthesis failed', { error: (err as Error).message })
    return { findings: emptyFindings(), sources, costUsd, searchesRun, capped, droppedForNoSource: 0 }
  }

  const allowedUrls = new Set(sources.map((s) => s.url))
  const tier = citedList(parsed.tier_one_sources, allowedUrls, MAX_TIER_ONE, 'outlet')
  const entities = citedList(parsed.review_named_entities, allowedUrls, MAX_ENTITIES, 'value')
  const keywords = citedList(parsed.review_keywords, allowedUrls, MAX_KEYWORDS, 'value')

  return {
    findings: {
      tierOneSources: tier.kept.map((e) => ({ outlet: e.text, sourceUrl: e.sourceUrl })),
      // §14's fields are `multi_string_list` — plain strings, no citation slot in the payload. The
      // citation still did its job: it was the bar an entry had to clear to be kept at all.
      reviewNamedEntities: entities.kept.map((e) => e.text),
      reviewKeywords: keywords.kept.map((e) => e.text),
    },
    sources,
    costUsd,
    searchesRun,
    capped,
    droppedForNoSource: tier.dropped + entities.dropped + keywords.dropped,
  }
}
