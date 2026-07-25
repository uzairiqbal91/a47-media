import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  sanitizeForPrompt,
  GROK_SEARCH_MODEL,
  HAIKU_MODEL,
  TOPIC_RESEARCH_SYSTEM_PROMPT,
  TOPIC_SYNTHESIS_PROMPT,
} from '@/lib/ai'
import { wrapUserContent } from '@/lib/ai/prompt-safety'
import { verifySources, EXCERPT_MAX_CHARS, type VerifiedSource } from '@/lib/ai/verify-sources'
import { resolveSourceImageUrl } from '@/lib/content/source-image'

/**
 * Research a topic with LIVE web search and persist a synthesized source article.
 *
 * This is the shared engine behind two callers:
 *   - `POST /api/search/topic` (the wizard's "create from a topic"), and
 *   - the agent's `research_topic` tool.
 *
 * It exists because a client's content should be sourced from the live web, not only from the
 * pre-indexed `news` library. A Malaysian news brand has no local wire in our global editorial feed,
 * so "find a trending story" came up empty; researching the topic on demand is the fix. The output
 * lands in `news` exactly like a scraped article (with `deep_research_article` for rich grounding and
 * a `sources` array for citations), so the existing generation pipeline consumes it unchanged.
 *
 * ─── Search backend: Tavily primary, Grok fallback ───
 *
 * Step 1 (find sources) runs on Tavily — a dedicated search API — when `TAVILY_API_KEY` is set, and
 * falls back to Grok's `:online` plugin otherwise. An LLM's built-in search is convenient but brittle:
 * xAI silently deprecated the pinned Grok model and every search path 404'd at once. Tavily is more
 * predictable, and the fallback means the feature keeps working with no key and upgrades the moment
 * one is added.
 */

/** A web source in the shape the synthesis step consumes, from either backend. */
export interface WebSource {
  title: string
  url: string
  summary?: string
  source_name?: string
  /** Publish date (ISO 8601 or RFC 2822), when the backend supplies one. Drives the "· Nh ago"
   *  freshness chip (#360.1). Present for Tavily `news` results and Grok sources that carry a date;
   *  absent for Tavily `general` (which never returns it) — the chip then renders no suffix. */
  published_date?: string
  /** Search-provider bullet facts. Still carried on the candidate, but NO LONGER writer-visible:
   *  ENG-170 U3 dropped it from the synthesis block because it is a provider summary with no
   *  verified counterpart, so a fact reaching the writer through it produced the same false publish
   *  block as `raw_content` did. Do not re-add it to the block — see {@link buildSourceBlock}. */
  key_facts?: string[]
  /** Tavily's per-result relevance score (0–1). Carried through so the source verifier (U2) can
   *  prefilter cheaply before the LLM judge. Absent for Grok sources and any backend that omits it —
   *  a missing score never means "irrelevant", so it is never treated as a drop signal. */
  score?: number
}

/**
 * The relevance floor applied ONLY on the `research_topic` path (`topic:'news'`). When a topic has no
 * genuine match, Tavily's `news` corpus still hands back the day's recent news; those filler results
 * carry a low `score`, so dropping everything below this floor removes them without an LLM call.
 * Deliberately conservative — a real match on `advanced` depth scores well above this, and if
 * measurement (U1/U2) shows the score isn't discriminating this floor is dropped and the judge carries
 * the load (a cost change, not a correctness change; see the plan's Assumptions). Brand deep-research
 * (`searchWeb`, `topic:'general'`) never applies it — its scores are calibrated differently and a
 * news-tuned floor would silently cut recall. Results with NO score are always kept.
 */
export const RESEARCH_SCORE_FLOOR = 0.3

export interface ResearchedArticle {
  news_id: string
  title: string
  summary: string
  deep_research_article: string
  /**
   * CITATION-ONLY (R22/R23 split). What crosses back to the model's next turn and the chat citation
   * chips — url/title/outlet/date, NEVER the fetched page excerpt or its hash. The full survivor
   * shape (with excerpt + hash + final_url) is persisted to `news.sources` for U8; only this bounded
   * projection returns, so attacker-controlled page text never re-enters the model context.
   */
  sources: Array<{ url: string; title: string; source_name: string; published_date?: string }>
}

/**
 * The typed failure discriminant on the `!ok` arm (KTD8). REQUIRED so tsc enumerates every return
 * site, and so the three research outcomes stay machine-distinguishable at the callers:
 *   - `invalid_input`      — the topic itself was rejected (too short) before any network call.
 *   - `backend_unavailable`— an OUTAGE: retrieval returned nothing from BOTH backends, OR the judge
 *                            was degenerate across the batch. Transient — "try again", not "no story".
 *   - `no_survivors`       — candidates existed but NONE substantiated the topic. A real verdict.
 *   - `synthesis_failed`   — the writer step returned nothing usable.
 *   - `persist_failed`     — the `news` insert failed.
 * `ok` stays a BOOLEAN — widening it to a string would make the consumers' `if (!result.ok)` checks
 * always-false and let an outage read as success (crash on `result.article`).
 */
export type ResearchFailureReason =
  | 'invalid_input'
  | 'backend_unavailable'
  | 'no_survivors'
  | 'synthesis_failed'
  | 'persist_failed'

export type ResearchTopicResult =
  | { ok: true; article: ResearchedArticle }
  | { ok: false; reason: ResearchFailureReason; error: string; status: number }

const TAVILY_ENDPOINT = 'https://api.tavily.com/search'

/** Bound the Tavily request itself — a bare `fetch` inherits no timeout, so a slow Tavily would add
 *  unbounded latency under the 120s route budget. A timeout aborts to `null` → the Grok fallback. */
const TAVILY_TIMEOUT_MS = 8_000

/** Bound the Grok `:online` FALLBACK when it runs under the `researchTopicToArticle` route budget.
 *  `callOpenRouter` defaults to a 180s timeout AND 3 retries (~540s worst case); left unbounded, a
 *  Tavily outage that falls through to Grok would blow the 120s route and hard-kill it as a raw 504
 *  instead of returning the graceful `backend_unavailable` (503). Brand deep-research (`searchWeb`)
 *  keeps the generous defaults — it is not under this route budget. */
const GROK_FALLBACK_TIMEOUT_MS = 30_000

/** A readable source name from a URL host (e.g. `https://www.reuters.com/…` → "reuters.com"). */
function sourceNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'Web'
  }
}

/** Per-caller knobs for `tavilySearch`. Both default OFF so the shared `searchWeb` (brand
 *  deep-research) behaviour is unchanged; only the `research_topic` path opts in. */
interface TavilySearchOptions {
  /** Ask Tavily for the parsed page body (`raw_content`) so it is available for Tavily-sourced
   *  candidates. Inflates the response payload, so only the news path (≤1 query) sets it — not the
   *  brand sweep, which fans out across many queries within a budget this does not model. */
  includeRawContent?: boolean
  /** Drop results whose relevance `score` is below this floor. Results with NO score are kept. */
  scoreFloor?: number
}

/**
 * Tavily search — the PRIMARY backend when `TAVILY_API_KEY` is set. Returns null when the key is
 * absent OR the call fails, so the caller falls back to Grok. Never throws.
 *
 * `topic` is per-caller (#360.1): the agent's `research_topic` tool uses `'news'` — it is a
 * "find a trending story" tool, so a news-biased, recency-focused corpus is the intended shape, and
 * Tavily returns `published_date` on `news` results (verified: 8/8, vs 0/8 on `general`) which drives
 * the freshness chip. Brand deep-research (`searchWeb`) keeps `'general'`: it gathers competitor /
 * audience / positioning pages, where news-only would be wrong. So the recall shift is confined to
 * the research tool, not the whole feature.
 *
 * `options` is likewise per-caller: the score floor and `include_raw_content` are opt-in so the
 * shared brand-research recall is untouched (it passes no options). Never mutate the default here.
 */
export async function tavilySearch(
  query: string,
  topic: 'general' | 'news' = 'general',
  options: TavilySearchOptions = {},
): Promise<WebSource[] | null> {
  const key = process.env.TAVILY_API_KEY
  if (!key) return null
  try {
    const resp = await fetch(TAVILY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        query,
        search_depth: 'advanced',
        max_results: 8,
        topic,
        // Opt-in per caller — omit the key entirely when off so the brand-research request is byte-for-byte unchanged.
        ...(options.includeRawContent ? { include_raw_content: true } : {}),
      }),
      // A slow Tavily must not stall the whole route — abort to `null` (→ Grok fallback) on timeout.
      signal: AbortSignal.timeout(TAVILY_TIMEOUT_MS),
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as {
      results?: Array<{
        title?: string
        url?: string
        content?: string
        raw_content?: string
        published_date?: string
        score?: number
      }>
    }
    const floor = options.scoreFloor
    const sources: WebSource[] = (data.results ?? [])
      .filter((r) => r.url && r.title)
      // Score floor is opt-in AND absence-tolerant: only drop a result that HAS a numeric score below
      // the floor. A missing score is never a drop signal (don't cut everything when Tavily omits it).
      .filter((r) => floor === undefined || typeof r.score !== 'number' || r.score >= floor)
      .map((r) => ({
        title: r.title as string,
        // Prefer the fuller parsed page body when we asked for it; fall back to the snippet.
        summary: r.raw_content ?? r.content ?? '',
        url: r.url as string,
        source_name: sourceNameFromUrl(r.url as string),
        // Only present on `news` results — omit (not empty-string) so the chip renders no suffix.
        ...(r.published_date ? { published_date: r.published_date } : {}),
        // Carry Tavily's relevance signal through for the verifier; omit when absent.
        ...(typeof r.score === 'number' ? { score: r.score } : {}),
        key_facts: [],
      }))
    return sources.length > 0 ? sources : null
  } catch {
    return null
  }
}

/** True only for a syntactically valid http(s) URL — the model sometimes emits bare titles,
 *  relative paths, or `example.com` placeholders that would poison a citation. */
function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Grok `:online` web research fallback — parses the model's JSON source list. Null if unparseable.
 *
 * The model's output is untrusted: re-validate each entry field-by-field (the house pattern) rather
 * than casting the parsed blob. Drop any entry lacking a title or a valid http(s) URL; keep the rest.
 * Returns null when nothing parses OR nothing survives validation, preserving the "fall through to []"
 * contract its callers rely on.
 */
async function grokSearch(
  topic: string,
  options: { timeout?: number; maxRetries?: number } = {},
): Promise<WebSource[] | null> {
  const raw = await callOpenRouter(
    TOPIC_RESEARCH_SYSTEM_PROMPT,
    `Research this topic thoroughly: ${topic}`,
    // Bounded per-caller: the research route passes a short timeout + a single retry so a Tavily
    // outage that falls through here fails FAST and graceful; brand deep-research passes nothing and
    // keeps callOpenRouter's generous 180s/3-retry defaults.
    { model: GROK_SEARCH_MODEL, temperature: 0.3, maxTokens: 4096, ...options },
  )
  const parsed = parseAIResponse(raw)
  if (!parsed || !Array.isArray(parsed) || parsed.length === 0) return null

  const valid: WebSource[] = []
  for (const entry of parsed as unknown[]) {
    if (!entry || typeof entry !== 'object') continue
    const r = entry as Record<string, unknown>
    if (typeof r.title !== 'string' || !r.title.trim()) continue
    if (!isHttpUrl(r.url)) continue
    const source: WebSource = { title: r.title.trim(), url: r.url }
    if (typeof r.summary === 'string') source.summary = r.summary
    if (typeof r.source_name === 'string') source.source_name = r.source_name
    if (typeof r.published_date === 'string') source.published_date = r.published_date
    if (Array.isArray(r.key_facts)) {
      source.key_facts = r.key_facts.filter((f): f is string => typeof f === 'string')
    }
    valid.push(source)
  }
  return valid.length > 0 ? valid : null
}

/**
 * The shared web-search primitive — Tavily primary, Grok `:online` fallback — WITHOUT the
 * news-article persistence `researchTopicToArticle` layers on top. Brand deep-research (O5) reuses
 * exactly this backend (the plan's "web via research_topic, Tavily + GROK_SEARCH_MODEL") to gather
 * competitors / audience / positioning with citations, then merges the findings into the guideline
 * instead of writing a `news` row. Never throws; returns [] when both backends come up empty.
 */
export async function searchWeb(query: string): Promise<WebSource[]> {
  const q = sanitizeForPrompt(query, 200)
  if (q.length < 3) return []
  // `tavilySearch` swallows its own failures (→ null), but `grokSearch` calls the model unguarded,
  // so a provider error there would escape and make the "Never throws" contract above a lie — and
  // its caller (the brand deep-research sweep) would lose every source it had already gathered.
  // Make the contract true here rather than inside `grokSearch`, which a pre-existing caller
  // (`researchTopicToArticle`) relies on for its own error handling.
  try {
    const sources = (await tavilySearch(q)) ?? (await grokSearch(q))
    return sources ?? []
  } catch (err) {
    console.warn('[searchWeb] both backends failed — returning no sources', {
      error: (err as Error).message,
    })
    return []
  }
}

/**
 * Cap on each IDENTIFICATION label in the per-source block (ENG-170 U5).
 *
 * `Title:` and `URL:` are page-controlled and unbounded, and `Source:` falls back to a host we
 * derive but a redirect chain chooses. Framing length is budget the corpus cannot spend
 * ({@link buildSourceBlock} sizes the wrap cap as corpus + framing), so an unbounded label would
 * either starve the corpus or inflate the synthesis prompt without limit — the `MAX_OUTLET_LABEL_CHARS`
 * failure mode from ENG-135, in a new location. 200 is far more than any real masthead, headline or
 * article URL needs.
 */
const MAX_SOURCE_LABEL_CHARS = 200

/**
 * How many verified survivors are CITED — persisted to `news.sources` and therefore judged by U8.
 *
 * This is the same number the `EXCERPT_MAX_CHARS` cost note in verify-sources.ts calls `MAX_SOURCES`,
 * named here because it now bounds BOTH sides of the corpus contract rather than persistence alone.
 * `tavilySearch` asks for 8 results and `verifySources` caps nothing, so the survivor list routinely
 * runs longer than this — see {@link selectCitedSurvivors} for why the writer must be held to the
 * same cut.
 */
export const MAX_CITED_SOURCES = 5

/**
 * The ONE survivor set — what the writer drafts from AND what is persisted for the gate to judge.
 *
 * ── Why this exists (ENG-170 R2, the set-level half of the corpus contract) ──
 * U2 made each block's TEXT the verified excerpt, but parity is a property of the SET as well as the
 * string: a source the writer reads and `news.sources` omits is still evidence U8 never sees, and
 * still produces the false block ENG-170 exists to eliminate. Persistence has always cut the list
 * two ways — drop anything without a citable url/title, then keep the first
 * {@link MAX_CITED_SOURCES} — while synthesis took the full `verification.verified` array. With 6+
 * survivors (Tavily asks for `max_results: 8`; the verifier caps nothing) the writer could draft a
 * verbatim assertion from survivor #6 whose excerpt is in no persisted row at all. Cutting ONCE,
 * here, is what makes "the writer reads the string the gate judges" true of every source rather than
 * of each source the gate happens to have kept.
 *
 * Deliberately cut BEFORE synthesis, not after: trimming the writer's input is the cheap direction
 * (a smaller synthesis prompt), and widening persistence instead would raise `content_outputs.sources`
 * past the ≈20KB/row and 24k-judge-budget envelope `EXCERPT_MAX_CHARS` is sized against.
 */
export function selectCitedSurvivors(survivors: VerifiedSource[]): VerifiedSource[] {
  return survivors
    .filter((sv) => (sv.finalUrl || sv.candidate.url) && sv.candidate.title)
    .slice(0, MAX_CITED_SOURCES)
}

/**
 * Bound and flatten one identification label. Newlines/tabs are collapsed so a page cannot FORGE a
 * block field — a title of `NYT\nSummary: <fabricated body>` would otherwise inject a second
 * `Summary:` line the writer reads as verified corpus. Mirrors `scrubStructural` in
 * `src/lib/content/claim-check.ts`, which exists for exactly this attack on the judge's side.
 */
function scrubLabel(value: string | undefined): string {
  return (value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_SOURCE_LABEL_CHARS)
}

/**
 * The per-source synthesis block for one verified survivor — the string BEFORE
 * `wrapUserContent` sanitises and wraps it.
 *
 * `corpus` is the ONLY field that may carry a factual assertion; everything else is identification
 * metadata (KTD4). It is passed in rather than read off `sv` so {@link buildSynthesisInput} can
 * measure the framing exactly — see the budget note there.
 *
 * The corpus is deliberately the LAST field: everything after the first `Summary: ` is the corpus,
 * verbatim, which is what makes the R2 parity assertion exact rather than approximate.
 *
 * ── `Title:` / `Source:` / `URL:` are IDENTIFICATION, never a factual source (ENG-170 KTD4) ──
 * They exist so the writer can tell sources apart and attribute correctly — the thing AE7 tests —
 * and they are the ONLY named exceptions to R1. Do NOT restore symmetry by feeding page-derived
 * SUMMARY text back through them: `Key facts:` was removed here (KTD2) precisely because it was a
 * search-provider summary with no verified counterpart, and re-deriving one would be inventing
 * evidence. A fourth writer-visible field sourced from anywhere but the verified extract is what
 * the sentinel guard in `__tests__/lib/ai/research-topic.test.ts` exists to turn red.
 */
export function buildSourceBlock(sv: VerifiedSource, corpus: string): string {
  const s = sv.candidate
  // R22/prompt-injection: the page title is attacker-controlled, so it must NOT be interpolated
  // raw into the markdown heading outside the wrapper. Carry it as a `Title:` line INSIDE the
  // `web_source` block so it is delimited as data and strip-scrubbed alongside the rest of the
  // page fields (outlet/url/body). The heading is now a fixed, non-attacker string.
  return `Title: ${scrubLabel(s.title) || 'Untitled'}
Source: ${scrubLabel(s.source_name) || 'Unknown'}
URL: ${scrubLabel(sv.finalUrl || s.url) || 'N/A'}
Summary: ${corpus}`
}

/**
 * The full synthesis prompt input — topic + one wrapped block per verified survivor.
 *
 * R22: the per-source block is untrusted page text (U1 widened it from a snippet to a full page
 * body). Wrap each survivor's outlet/url/body through `wrapUserContent('web_source', …)` so it is
 * delimited as DATA — the tag is strip-list-registered, so a page cannot close the wrap and inject
 * instructions into the article-writing prompt. Outlet names are passed IN the block (R6) so the
 * writer attributes from verified data, not from memory.
 *
 * ── ONE corpus: the writer reads what the gate judges (ENG-170 U2 / KTD1) ──
 * `Summary:` carries `sv.excerpt` — the SAME string persisted to `content_outputs.sources[].excerpt`
 * and read at publish time by U8's claim check. It used to carry Tavily's `raw_content`: a different
 * fetch of the same URL, so a paywalled tail or a JS-rendered section could reach the writer and not
 * the gate, and a correctly-sourced piece was refused for evidence the gate never saw (measured 0/4
 * publish rate). Now a *verbatim* factual assertion outside the judged window is structurally
 * impossible. Interpretive prose that lives in no excerpt still is possible — that residual is U8's
 * calibration (ENG-171), not a corpus gap. `verifySources` already runs BEFORE this point, so this
 * costs no extra fetch and no added latency. There is deliberately NO fallback to `raw_content` for
 * a thin excerpt and no thinness threshold (KTD5): falling back would reintroduce divergence on
 * exactly the sources most likely to produce it. A thin source contributes little — that is the
 * intended outcome, not a bug. (An unextractable page never gets here at all: `verify-sources.ts`
 * rejects it as `empty_body`.)
 *
 * ── What "exact" parity rests on, so it is not silently lost ──
 * `wrapUserContent` → `sanitizeForPrompt` does three things to the block: slice, strip tags, collapse
 * any run of 3+ whitespace. The corpus survives all three BYTE-IDENTICAL to the persisted excerpt only
 * because of an upstream property: `extractHtmlText` in verify-sources.ts collapses `\s+` → one space
 * and trims BEFORE `selectRelevantExcerpt` runs, so a persisted excerpt can contain no newline, no tab
 * and no double space, and the `\s{3,}` rule can never fire on it. If that collapse is ever relaxed,
 * this stops being equality and quietly becomes approximation — fix it here, do not weaken the test.
 * (The one accepted divergence: a page whose text literally contains a strip-listed tag keeps it in
 * the persisted excerpt and loses it here. That is the injection defence doing its job, and a tag is
 * not a factual assertion, so the property that matters is unaffected.)
 *
 * ── The wrap cap is COMPUTED, not guessed (ENG-170 U5 / KTD3) ──
 * `wrapUserContent` → `sanitizeForPrompt` slices the WHOLE block, framing included. Under the old
 * flat 4,000 cap the `Title:` / `Source:` / `URL:` lines and the field labels came straight out of
 * the corpus's allowance, so a full-length body silently lost its tail. The cap is therefore
 * `EXCERPT_MAX_CHARS + framing`, where framing is MEASURED as "the block with an empty corpus" —
 * so adding a field to the block cannot silently re-open the gap, and `MAX_SOURCE_LABEL_CHARS`
 * keeps that framing bounded from the page's side.
 *
 * ── Injection posture: unchanged in KIND, larger in VOLUME (ENG-170 R4) ──
 * Raising the cap means MORE attacker-influenced page text reaches the synthesis prompt than before.
 * That is a deliberate consequence of feeding the writer a full excerpt, not an oversight. What
 * carries the safety is unchanged and each property still holds: the per-source text stays inside
 * `wrapUserContent('web_source', …)`; it stays subject to the strip-list, so a page cannot close the
 * wrapper and inject instructions; no new trust boundary appears (the text was already untrusted
 * page content, merely from a different fetch — and it is now text WE fetched and a judge already
 * read); and the page title stays a data field inside the block, never an interpolated heading.
 */
export function buildSynthesisInput(topic: string, survivors: VerifiedSource[]): string {
  return `
Topic: ${topic}

## Web Research Results
${survivors
    .map((sv, i) => {
      // ENG-170 U2 — the writer's corpus is OUR verified excerpt, the same string persisted to
      // `sources[].excerpt`, NOT the search provider's parse of the same URL. See the note above.
      const corpus = sv.excerpt
      const framingChars = buildSourceBlock(sv, '').length
      return `### Source ${i + 1}
${wrapUserContent('web_source', buildSourceBlock(sv, corpus), EXCERPT_MAX_CHARS + framingChars)}`
    })
    .join('\n\n')}

Synthesize the above into a structured reference article about "${topic}".
`.trim()
}

export async function researchTopicToArticle(params: {
  topic: string
  userId: string
  serviceClient: SupabaseClient
}): Promise<ResearchTopicResult> {
  const topic = sanitizeForPrompt(params.topic, 200)
  if (topic.length < 3) {
    return {
      ok: false,
      reason: 'invalid_input',
      error: 'Topic must be at least 3 characters',
      status: 400,
    }
  }

  // The shared outage result — retrieval came up empty on BOTH backends, or the judge was degenerate.
  // Transient by nature, so the message says "try again", NOT "no story for this topic" (KTD8). Kept
  // distinct from `no_survivors` so callers never conflate an outage with a real "nothing verified".
  const outageResult = (): ResearchTopicResult => ({
    ok: false,
    reason: 'backend_unavailable',
    error: 'Research is temporarily unavailable. Please try again in a moment.',
    status: 503,
  })

  // ── Step 1: live web research — Tavily primary (news topic → dated results), Grok :online fallback ──
  // Research-only knobs: prefilter by relevance score and pull raw page bodies. Both are scoped to
  // THIS caller — `searchWeb` (brand deep-research) passes no options, so its recall is unchanged.
  const webSources =
    (await tavilySearch(topic, 'news', {
      includeRawContent: true,
      scoreFloor: RESEARCH_SCORE_FLOOR,
    })) ?? (await grokSearch(topic, { timeout: GROK_FALLBACK_TIMEOUT_MS, maxRetries: 1 }))
  // Retrieval-empty is an OUTAGE, not a no-survivors verdict (KTD8): we never got to judge anything,
  // so "we couldn't verify sources" would be a lie — both backends simply failed to return.
  if (!webSources || webSources.length === 0) {
    return outageResult()
  }

  // ── Step 1.5: verify the candidates — fetch each page OURSELVES and judge the body (U2). Three
  // outcomes flow out of one call: an outage (retry), no survivors (real verdict), or the survivors
  // that synthesis is then allowed to see. Only VERIFIED survivors reach the writer and persistence.
  const verification = await verifySources({
    candidates: webSources,
    topic,
    model: HAIKU_MODEL,
  })
  if (verification.outage) {
    // Judge degenerate across the batch — an outage, NOT N genuine rejections (KTD8).
    return outageResult()
  }
  if (verification.verified.length === 0) {
    // Candidates existed but NONE substantiated the topic — a real "nothing verified" verdict. No
    // `news` row is written; the writer never runs on unverified retrieval.
    return {
      ok: false,
      reason: 'no_survivors',
      error: "We couldn't verify reliable sources for this topic. Try a more specific description.",
      status: 422,
    }
  }

  // The ONE cited set (R2). Cut here, before synthesis, so the writer and the publish gate see the
  // SAME sources — not just the same string per source. See {@link selectCitedSurvivors}.
  const survivors = selectCitedSurvivors(verification.verified)
  if (survivors.length === 0) {
    // Every survivor lacked a citable url/title, so nothing can be persisted for U8 to judge. Writing
    // an article from them would ship a factual piece with an empty `sources` array — unpublishable
    // by design. Same verdict as "none substantiated the topic": a real result, not an outage.
    return {
      ok: false,
      reason: 'no_survivors',
      error: "We couldn't verify reliable sources for this topic. Try a more specific description.",
      status: 422,
    }
  }

  // ── Step 2: synthesize a structured reference article — from the VERIFIED survivors only ──
  const synthesisInput = buildSynthesisInput(topic, survivors)

  const synthesizedArticle = await callOpenRouter(TOPIC_SYNTHESIS_PROMPT, synthesisInput, {
    temperature: 0.4,
    maxTokens: 2048,
    // Deadline safety: this runs under a 120s route AFTER verifySources (~60s worst case). The
    // default 180s timeout + default retries could blow the route budget, so cap synthesis well
    // under it. Deeper deadline-threading into verifySources is a separate follow-up.
    timeout: 40_000,
  })

  if (!synthesizedArticle || synthesizedArticle.length < 100) {
    return {
      ok: false,
      reason: 'synthesis_failed',
      error: 'Topic synthesis failed. Please try again.',
      status: 500,
    }
  }

  // Title = first markdown H1; summary = the Overview section (or the opening paragraph).
  const titleMatch = synthesizedArticle.match(/^#\s+(.+)$/m)
  const articleTitle = titleMatch ? titleMatch[1].trim() : topic
  const afterTitle = synthesizedArticle.replace(/^#\s+.+$/m, '').trim()
  const overviewMatch = afterTitle.match(/## Overview\s*\n([\s\S]*?)(?=\n##|\n$)/i)
  const summary = overviewMatch ? overviewMatch[1].trim().slice(0, 300) : afterTitle.slice(0, 300)

  // Persist only the VERIFIED survivors. The `news.sources` row carries the FULL survivor shape —
  // citation fields PLUS the bounded excerpt, its hash, and the final (post-redirect) URL (R23) — so
  // the publish-time claim check (U8) can read what was verified without re-fetching. `finalUrl` is
  // the canonical url. `normalizeSources` (widened in U3) preserves excerpt/hash/final_url on the
  // copy into `content_outputs.sources`.
  // `survivors` IS the cited set — already filtered and capped by `selectCitedSurvivors` above, which
  // is the same array `buildSynthesisInput` read. Do NOT re-introduce a filter or a cap here: a cut
  // applied on only one side of that call is precisely the writer/gate set divergence R2 closes.
  const persistedSources = survivors
    .map((sv) => {
      const s = sv.candidate
      const url = sv.finalUrl || s.url
      return {
        url,
        title: s.title,
        source_name: s.source_name || sourceNameFromUrl(url),
        ...(s.published_date ? { published_date: s.published_date } : {}),
        excerpt: sv.excerpt,
        excerpt_hash: sv.excerptHash,
        // Evidence-contract marker (ENG-135 U3). `checkClaims` SKIPS the claim check when no source
        // carries `excerpt_v >= 2`, so a pre-fix row (head-500 page chrome) is not blocked forever.
        // It must survive `normalizeSources` — a dropped marker would route every NEW row down that
        // legacy skip and silently disable U8 entirely.
        excerpt_v: sv.excerptVersion,
        final_url: sv.finalUrl,
      }
    })

  // CITATION-ONLY projection for the return value (R22): url/title/outlet/date only. This is what
  // crosses back to the model's next turn and the chat chips — the fetched page excerpt/hash MUST NOT
  // ride along, or attacker-controlled page text re-enters the model context.
  const sources = persistedSources.map((s) => ({
    url: s.url,
    title: s.title,
    source_name: s.source_name,
    // Carried through to the citation chip's freshness label (#360.1); omitted when absent.
    ...(s.published_date ? { published_date: s.published_date } : {}),
  }))

  // ── Step 3: persist as a `news` source article ──
  // Persist FIRST, then backfill the source hero photo below. The source-image cascade can take real
  // wall-clock (bounded, but still seconds), and this runs inside a request with a serverless ceiling
  // (e.g. POST /api/search/topic, maxDuration=120). Saving the just-synthesized article before the
  // cascade guarantees a slow/hostile source set can never strand the paid LLM work unsaved.
  const newsId = crypto.randomUUID()
  const safeId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)

  const { error: insertError } = await params.serviceClient.from('news').insert({
    id: safeId,
    news_id: newsId,
    title: articleTitle,
    summary,
    deep_research_article: synthesizedArticle,
    category: 'Business', // default — the generation pipeline doesn't gate on it
    'Geo region': 'Global',
    sources: persistedSources,
    date: new Date().toISOString(),
    trending_velocity: 'medium',
    editor_approved: true,
    source_type: 'user_topic',
    publisher_id: params.userId,
    search_keyword: topic,
  })

  if (insertError) {
    return {
      ok: false,
      reason: 'persist_failed',
      error: 'Failed to save the researched article',
      status: 500,
    }
  }

  // Source hero photo (#hero-from-source): the article is now safely saved, so backfill best-effort.
  // Walk the cited sources for the first real share photo (og:image) and set `image_scrape_url` — the
  // hero-image step prefers this real photo (watermarked) over an AI illustration and falls back to AI
  // when it's null. A failure/timeout here never affects the saved article.
  try {
    const imageScrapeUrl = await resolveSourceImageUrl(sources)
    if (imageScrapeUrl) {
      await params.serviceClient
        .from('news')
        .update({ image_scrape_url: imageScrapeUrl })
        .eq('id', safeId)
    }
  } catch (err) {
    console.warn('[research-topic] source-image backfill failed (non-fatal):', err)
  }

  return {
    ok: true,
    article: {
      news_id: newsId,
      title: articleTitle,
      summary,
      deep_research_article: synthesizedArticle,
      sources,
    },
  }
}
