import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  sanitizeForPrompt,
  GROK_SEARCH_MODEL,
  HAIKU_MODEL,
} from '@/lib/ai'
import { topicResearchSystemPrompt, topicSynthesisPrompt } from '@/lib/ai/search-prompts'
import { wrapUserContent } from '@/lib/ai/prompt-safety'
import {
  verifySources,
  createByteBudget,
  EXCERPT_MAX_CHARS,
  type VerifiedSource,
  type VerifySourcesResult,
} from '@/lib/ai/verify-sources'
// The cycle here is TYPE-ONLY in the other direction: `read-operator-url.ts` imports `WebSource` from
// this module with `import type`, which is erased, so there is no runtime cycle.
import { readOperatorUrls, type OperatorUrlRead } from '@/lib/ai/read-operator-url'
import {
  MAX_CITED_SOURCES,
  MAX_PINNED_SOURCES,
  MAX_CITED_SET_SIZE,
  perSourceExcerptAllowance,
} from '@/lib/content/source-budget'
import { resolveSourceImageUrl } from '@/lib/content/source-image'
import { hasNonSocialSource } from '@/lib/content/content-class'
import { assessTopicAdherence } from '@/lib/content/topic-adherence'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'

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
  /**
   * TRUST MARKER — this candidate is a URL the OPERATOR pasted, not one a search returned
   * (ENG-176 U9 / KTD9). It exempts the candidate from the social-host rejection and NOTHING else.
   *
   * ── Why it rides the candidate and never the call ──
   * `verifySources` takes a flat `candidates` array. A call-level flag would exempt every entry in
   * the batch, including searched ones — silently undoing the redirect defence ENG-90 built — and
   * once it existed as a function parameter it would be invisible in review. Per-candidate is the
   * only shape that survives a mixed batch, and it means the exemption travels WITH the thing whose
   * provenance justifies it.
   *
   * ── What the denylist was actually defending ──
   * ENG-90 KTD12 was defending against a SEARCH-SUPPLIED URL redirecting into a social page whose
   * "content" would come from model memory. The hostname list was HOW it did that, not WHAT it was
   * for. An operator who pastes a post has named that exact resource, so the same host arrives under
   * a different trust class. Same code, two trust classes — the distinction is load-bearing and easy
   * to lose to a "simplification" that collapses them back into one rule.
   *
   * A destination reached by FOLLOWING a link inside a post never carries this (KTD27): the operator
   * named the post, not where it points, so a hostile post could otherwise launder a social URL into
   * the exempt class through its own outbound link.
   */
  operator_pinned?: true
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
   *
   * ENG-176 KTD24 keeps that projection exactly as it is. `excerpt_chars` is a COUNT — metadata on
   * KTD21's terms, so the operator can be told a pinned source read thin — and page text is still
   * not carried. `pinned` marks a source the operator supplied rather than one retrieval found.
   */
  sources: Array<{
    url: string
    title: string
    source_name: string
    published_date?: string
    excerpt_chars: number
    pinned?: true
  }>
  /** URLs the operator supplied that were read and pinned, in paste order. Empty for a plain topic. */
  pinned_urls: string[]
  /**
   * Links we FOLLOWED from a pasted post and could not read (ENG-176 A2/A3).
   *
   * A STRUCTURED field, not a sentence, and that is the fix rather than a nicety. On 2026-07-26 the
   * refusal string began "I did read: https://x.com/…" and the agent reported it to the operator as
   * "I wasn't able to read that X/Twitter link directly" — the exact opposite of what happened. A
   * model will compress a two-part result into its more familiar one-part shape; a field it has to
   * read separately will not compress.
   */
  unread_urls?: string[]
  /**
   * Pinned URLs whose page offered no headline and no title, so their excerpt is a head slice
   * (KTD21). REPORTING ONLY — present so the operator can be told a source read thin. Nothing
   * branches on it: ENG-170 KTD5 rejected thinness thresholds, and this does not reintroduce one.
   */
  thin_urls?: string[]
  /**
   * Why this piece will be classified UNVERIFIED and blocked at publish (2026-07-26).
   *
   * `social_only` — every cited source is a social post. The publish gate already blocks this
   * (`derivePipelineContentClass` returns `factual_unverified`), and on 2026-07-26 that worked
   * exactly as designed — but SILENTLY. The operator saw a finished piece and no indication that a
   * single unverified post was the whole of its evidence. A gate that is invisible until publish is
   * a gate the operator plans around too late.
   */
  unverified_reason?: 'social_only'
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
  | 'topic_adherence_failed'
  | 'persist_failed'
  /**
   * ENG-176 R12 — the `topic` argument carried a URL. Refused, never searched: a URL turned into a
   * search query is the silent substitution this whole plan exists to close, and it is invisible to
   * the operator precisely because it looks like a successful research call.
   */
  | 'url_in_topic'
  /**
   * ENG-176 R14/KTD3 — an operator URL (or a destination one pointed at) could not be read. TERMINAL
   * for the turn and deliberately DISTINCT from `no_survivors`: "we could not verify sources for this
   * topic" would be a lie about a URL the operator named, and there is no degraded path. With no
   * excerpt there is no evidence to cite, so no content is produced rather than a piece citing
   * something we did not read.
   */
  | 'pinned_read_failed'
  /** ENG-176 R17 — more URLs than the derived ceiling admits. The excess is NAMED, never dropped. */
  | 'too_many_source_urls'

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
  options: { timeout?: number; maxRetries?: number; posture?: ResearchPosture } = {},
): Promise<WebSource[] | null> {
  const { posture = 'current_news', ...completionOptions } = options
  const raw = await callOpenRouter(
    topicResearchSystemPrompt(posture),
    `Research this topic thoroughly: ${topic}`,
    // Bounded per-caller: the research route passes a short timeout + a single retry so a Tavily
    // outage that falls through here fails FAST and graceful; brand deep-research passes nothing and
    // keeps callOpenRouter's generous 180s/3-retry defaults.
    { model: GROK_SEARCH_MODEL, temperature: 0.3, maxTokens: 4096, ...completionOptions },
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
    // ENG-276 — the OUTLET LABEL COMES FROM THE URL, never from the model. A search result's own
    // `source_name` is arbitrary LLM output (claim-check.ts says so at its own outlet-label read),
    // and measured on prod it was wrong in the worst possible direction: 11 of 620 verified sources
    // carried `google.com` while their URL was apnews.com, pbs.org, bnnbloomberg.ca,
    // thenationalnews.com and seven others. The search engine, recorded as the publisher.
    //
    // That is not cosmetic. `judgeGrounded` runs with `considerSourceLabels: true` for the claim
    // check — it is TOLD outlet identity is meaningful data to match a claim against — so an AP
    // story labelled `google.com` is evidence from an outlet the judge has no reason to credit.
    // It also removes an attacker-influenced channel into that field.
    //
    // The URL is the thing that was actually fetched and verified, so it is the only trustworthy
    // signal available. Dropping the supplied name costs the occasional pretty label ("Reuters"
    // becomes "reuters.com"); 525 of the 620 were already hostname-style, so this makes the labels
    // CONSISTENT as well as correct.
    source.source_name = sourceNameFromUrl(r.url)
    if (typeof r.published_date === 'string') source.published_date = r.published_date
    if (Array.isArray(r.key_facts)) {
      source.key_facts = r.key_facts.filter((f): f is string => typeof f === 'string')
    }
    valid.push(source)
  }
  return valid.length > 0 ? valid : null
}

type VerifyResearchCandidates = (args: {
  candidates: WebSource[]
  topic: string
  model: string
  budget?: Parameters<typeof verifySources>[0]['budget']
}) => Promise<VerifySourcesResult>

interface VerifiedResearchFallbackDeps {
  tavily: typeof tavilySearch
  grok: typeof grokSearch
  verify: VerifyResearchCandidates
}

export interface VerifiedResearchFallbackResult {
  verified: VerifiedSource[]
  /** True when at least one backend returned candidates and verification completed definitively. */
  hadDefinitiveVerdict: boolean
}

/**
 * Tavily remains the primary search backend, but "returned candidates" is not success: the pages
 * still have to survive our own fetch + grounding judge. If Tavily's candidates all fail that gate,
 * try Grok before reporting no survivors. Both attempts spend the SAME byte budget, preserving the
 * per-invocation network bound.
 *
 * Exported only to make the provider transition independently regression-testable.
 */
export async function findVerifiedResearchSources(
  query: string,
  topic: string,
  budget: Parameters<typeof verifySources>[0]['budget'],
  // Posture is REQUIRED, not defaulted. This helper replaced an inline call site that already
  // varied the Tavily search type, the score floor and the Grok prompt by posture; a default here
  // would have let an evergreen request be researched as breaking news with no visible symptom.
  posture: ResearchPosture,
  deps: VerifiedResearchFallbackDeps = {
    tavily: tavilySearch,
    grok: grokSearch,
    verify: verifySources,
  },
): Promise<VerifiedResearchFallbackResult> {
  let hadDefinitiveVerdict = false

  const verifyProvider = async (
    provider: 'tavily' | 'grok',
    candidates: WebSource[] | null,
  ): Promise<VerifiedSource[]> => {
    if (!candidates?.length) {
      console.info('[researchTopic] provider returned no candidates', { provider })
      return []
    }

    const result = await deps.verify({
      candidates,
      topic,
      model: HAIKU_MODEL,
      budget,
    })
    if (!result.outage) hadDefinitiveVerdict = true

    console.info('[researchTopic] provider verification', {
      provider,
      candidates: candidates.length,
      verified: result.verified.length,
      rejected: result.rejected.length,
      outage: result.outage,
      urls: candidates.map((candidate) => candidate.url),
    })
    return result.verified
  }

  const tavilyCandidates = await deps.tavily(
    query,
    posture === 'evergreen' ? 'general' : 'news',
    {
      includeRawContent: true,
      ...(posture === 'current_news' ? { scoreFloor: RESEARCH_SCORE_FLOOR } : {}),
    },
  )
  const tavilyVerified = await verifyProvider('tavily', tavilyCandidates)
  if (tavilyVerified.length > 0) {
    return { verified: tavilyVerified, hadDefinitiveVerdict }
  }

  console.info('[researchTopic] falling back to Grok', {
    reason: tavilyCandidates?.length ? 'zero_verified_survivors' : 'no_candidates',
  })
  let grokCandidates: WebSource[] | null = null
  try {
    grokCandidates = await deps.grok(query, {
      timeout: GROK_FALLBACK_TIMEOUT_MS,
      maxRetries: 1,
      posture,
    })
  } catch (error) {
    console.warn('[researchTopic] Grok fallback failed', {
      error: error instanceof Error ? error.message : 'unknown_error',
    })
  }
  const grokVerified = await verifyProvider('grok', grokCandidates)
  return { verified: grokVerified, hadDefinitiveVerdict }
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
 * How many SEARCHED verified survivors are CITED — persisted to `news.sources` and judged by U8.
 *
 * The definition MOVED to `src/lib/content/source-budget.ts` in ENG-176 (with its full rationale) and
 * is re-exported here so every existing import path is unchanged. Since ENG-176 it bounds the
 * SEARCHED half of the cited set only — operator-pasted URLs are pinned outside it (KTD7).
 */
export { MAX_CITED_SOURCES }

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
 * past the row and judge-budget envelope the evidence budget is sized against.
 *
 * ── ENG-176: two inputs, one cut, and an allowance the excerpts are sliced to ──
 * `pinned` are the operator's own URLs, read by `read-operator-url.ts`. They pass through in PASTE
 * ORDER and can never be displaced (KTD2/R7): retrieval may ADD to the cited set, never remove from
 * it. `searched` fills whatever slots remain up to {@link MAX_CITED_SOURCES}, possibly zero — which
 * is what makes "the operator pasted six URLs" satisfiable at all.
 *
 * The per-source excerpt allowance is then computed from the size of the WHOLE resulting set and
 * every excerpt is sliced to it (KTD17). Two properties this must keep, both of which a reviewer
 * should check before touching it:
 *   - at 1–5 cited sources the allowance is `EXCERPT_MAX_CHARS`, so the slice is the identity and
 *     every piece produced before ENG-176 is byte-identical;
 *   - the slice happens HERE, once, before both synthesis and persistence read the array — a
 *     re-slice on only one side is exactly the divergence ENG-170 R2 closed.
 * A sliced excerpt is RE-HASHED, because `excerpt_hash` must describe the text we actually stored.
 */
export function selectCitedSurvivors(
  searched: VerifiedSource[],
  /** Operator-pinned survivors, in paste order. Defaults to none — the pre-ENG-176 call shape. */
  pinned: VerifiedSource[] = [],
): VerifiedSource[] {
  const citable = (sv: VerifiedSource) => (sv.finalUrl || sv.candidate.url) && sv.candidate.title
  // The persisted identity — the same `finalUrl || candidate.url` that `persistedSources` writes and
  // that `normalizeSources` dedupes on one hop later.
  const identity = (sv: VerifiedSource) => sv.finalUrl || sv.candidate.url

  // DEDUPE ACROSS BOTH INPUTS, pinned winning (ENG-176 / ENG-170 R2). An operator pastes an article
  // and describes its topic; retrieval on that topic routinely returns the very same article, so the
  // collision is ordinary rather than exotic. Left undeduped it is a writer/gate SET divergence, not
  // a cosmetic duplicate: `selectCitedSurvivors` would hand the writer N blocks and persist N rows to
  // `news.sources`, but `normalizeSources` drops the repeat on the copy into `content_outputs.sources`
  // (`if (seen.has(url)) continue`), so the publish-time claim check judges N-1 — the writer drafting
  // from evidence the gate never sees is exactly what ENG-170 closed. It also silently spends a cited
  // slot twice, pushing a genuinely distinct corroborating source out of the set.
  const seen = new Set<string>()
  const pinnedCited: VerifiedSource[] = []
  for (const sv of pinned) {
    if (!citable(sv) || seen.has(identity(sv))) continue
    seen.add(identity(sv))
    pinnedCited.push(sv)
  }

  const remaining = Math.max(0, MAX_CITED_SOURCES - pinnedCited.length)
  const searchedCited: VerifiedSource[] = []
  for (const sv of searched) {
    if (searchedCited.length >= remaining) break
    if (!citable(sv) || seen.has(identity(sv))) continue
    seen.add(identity(sv))
    searchedCited.push(sv)
  }

  const cited = [...pinnedCited, ...searchedCited]
  const allowance = perSourceExcerptAllowance(cited.length)
  return cited.map((sv) => applyExcerptAllowance(sv, allowance))
}

/**
 * Slice one survivor's excerpt to the per-source allowance, re-hashing when it actually changed.
 *
 * The `<=` short-circuit is not an optimisation — it is what guarantees the n ≤ 5 identity. Slicing
 * unconditionally would still produce the same string, but returning the SAME OBJECT makes the
 * "byte-identical to before ENG-176" claim structural rather than something re-derived per call.
 */
function applyExcerptAllowance(sv: VerifiedSource, allowance: number): VerifiedSource {
  if (sv.excerpt.length <= allowance) return sv
  // `.trim()` is load-bearing, not tidiness. `sanitizeForPrompt` TRIMS the wrapped block, so an
  // excerpt ending in whitespace reaches the writer one character shorter than the string we persist
  // — and ENG-170's parity is byte-for-byte equality, not "the same modulo trailing space". A raw
  // slice at an arbitrary offset lands on a space roughly one time in six. `selectRelevantExcerpt`
  // trims at its own cap boundary for exactly this reason; this is the same discipline at the second
  // place an excerpt is cut.
  const excerpt = sv.excerpt.slice(0, allowance).trim()
  return {
    ...sv,
    excerpt,
    excerptHash: createHash('sha256').update(excerpt).digest('hex'),
  }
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

/**
 * Detect a URL in a string the caller believes is a TOPIC (ENG-176 R12).
 *
 * Scheme-anchored on purpose. A topic that merely mentions a domain — "the Reuters report on
 * reuters.com" — is a legitimate topic and must NOT be refused; the guard exists to catch a URL, not
 * to be a domain-word filter. Operators paste full URLs (all 25 measured pastes carried a scheme), so
 * this is the shape that actually occurs, and the turn gate (U6) covers the same-turn case anyway —
 * this second guard is for a URL the model RECONSTRUCTS from an earlier turn, where turn-start
 * detection has nothing to see (KTD16).
 */
export function extractUrls(text: string): string[] {
  const found = text.match(/\bhttps?:\/\/[^\s<>"'`\])}]+/gi) ?? []
  // Strip trailing sentence punctuation a URL almost never really ends with.
  return Array.from(new Set(found.map((u) => u.replace(/[.,;:!?]+$/, ''))))
}

/** Where a read came from. The distinction decides whether its failure is fatal — see below. */
type ReadOrigin = 'operator' | 'followed'

/**
 * The MATCHING KEY for "is this the same pasted URL?" (ENG-176 U6).
 *
 * The turn gate holds two independently-derived spellings of one link: the substring
 * {@link extractUrls} pulled out of the operator's raw message, and whatever string comes back
 * through a tool result (`source_urls` as the model transcribed it, or `args.url`). Comparing those
 * raw meant a turn where the operator ended a sentence — `…/a-story.` — tracked `…/a-story` while
 * the model sent `…/a-story.`, `markTurnUrl` silently no-op'd, and the gate then refused every
 * drafting tool for the rest of the turn with "not read yet" about a page we HAD read and cited.
 * Fail-closed is the right default for this gate, but a deadlock on a source we actually read is
 * not a safe failure — it is a turn that produces nothing and blames the operator's link.
 *
 * Normalisation is deliberately narrow: trailing sentence punctuation (the same tail `extractUrls`
 * strips), case of scheme and host (both case-insensitive per RFC 3986), one trailing slash, and the
 * fragment. Path case, query and port are PRESERVED — those can address different resources, and
 * merging them would let one pasted URL clear the gate for a different one. Unparseable input falls
 * back to the trimmed string rather than throwing.
 *
 * This only ever widens matching WITHIN the already-tracked set: {@link markTurnUrl} still refuses to
 * add a URL the operator never pasted, so nothing the model asserts can clear the gate (AE13).
 */
export function canonicalizePastedUrl(raw: string): string {
  const trimmed = raw.trim().replace(/[.,;:!?]+$/, '')
  try {
    const u = new URL(trimmed)
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}${u.search}`
  } catch {
    return trimmed
  }
}

/**
 * Flatten each read and the one destination it followed into a single ordered list, TAGGED with
 * where it came from (ENG-176 U3 + A2).
 *
 * ── Why the tag is the whole point ──
 * The first cut of this dropped the distinction, and the smoke test found what that costs. An
 * operator pasted `x.com/trq212/status/2080710971228918066`; the post read perfectly — 184 chars of
 * real text, author, timestamp — and then the link it pointed at turned out to be an X Article,
 * which is not publicly readable. Because every entry looked alike, that destination's failure was
 * treated as fatal and the turn produced NOTHING from a post we had successfully read.
 *
 * R14 makes the OPERATOR's pasted URL terminal, and the operator pasted the post, not the article.
 * Following the link was OUR initiative; its failure is ours to REPORT, not the operator's turn to
 * lose. This also restores at the turn level the property U3 already had inside the reader: "a
 * destination that fails to read does not fail the post that pointed at it."
 *
 * This deliberately overrides the ENG-176 plan's F3/AE4 outcome ("nothing is produced"). What that
 * outcome was defending — never writing from a fragment while IMPLYING the whole was read — is
 * defended better by stating plainly what was and was not read, which is what `unread_urls` carries.
 */
function flattenReads(reads: OperatorUrlRead[]): Array<{ origin: ReadOrigin; read: OperatorUrlRead }> {
  const out: Array<{ origin: ReadOrigin; read: OperatorUrlRead }> = []
  for (const read of reads) {
    out.push({ origin: 'operator', read })
    if (read.ok && read.followed) {
      for (const followed of read.followed) out.push({ origin: 'followed', read: followed })
    }
  }
  return out
}

/**
 * The query used to look for sources that CORROBORATE what the operator pasted (2026-07-26).
 *
 * ── Why the caller's topic is the wrong query here ──
 * When an operator pastes a link, the `topic` argument is whatever the model invented to describe
 * it — measured on 2026-07-26 as "X/Twitter post content about practical instructions or guide" for
 * a post about trimming a system prompt. Searching THAT finds nothing, so a piece sourced from a
 * single social post stayed single-sourced and landed `factual_unverified` for want of a usable
 * query rather than for want of corroborating coverage.
 *
 * The pinned excerpt is the post's ACTUAL words, which is what other outlets would also be writing
 * about. Falls back to the caller's topic when there is nothing pinned (the plain-topic path, which
 * must stay byte-identical) or when the excerpt yields nothing usable.
 */
export function buildCorroborationQuery(topic: string, pinned: VerifiedSource[]): string {
  if (pinned.length === 0) return topic
  const first = pinned[0]
  // Strip URLs — a `t.co` link is noise in a search query — then take the opening sentences, which
  // is where a post states its subject.
  const text = (first.excerpt || '')
    .replace(/\bhttps?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length < 20) return topic
  const query = text.slice(0, 180).trim()
  // The page's own headline, when it has one distinct from the body, sharpens the query further.
  const title = (first.candidate.title || '').trim()
  return title && !query.toLowerCase().includes(title.toLowerCase()) && title.length > 12
    ? `${title} ${query}`.slice(0, 200)
    : query
}

export async function researchTopicToArticle(params: {
  topic: string
  posture?: ResearchPosture
  userId: string
  serviceClient: SupabaseClient
  /**
   * Operator-pasted source URLs (ENG-176 U5 / KTD15). Read BEFORE any search runs, pinned into the
   * cited set in paste order, and never displaced by retrieval. Absent for a plain topic request, in
   * which case every line below behaves exactly as it did before ENG-176.
   */
  sourceUrls?: string[]
}): Promise<ResearchTopicResult> {
  // R12 — check the RAW argument, before `sanitizeForPrompt` slices it to 200 chars and could cut a
  // long URL's scheme out of view.
  const topicUrls = extractUrls(params.topic ?? '')
  if (topicUrls.length > 0) {
    return {
      ok: false,
      reason: 'url_in_topic',
      error:
        `The topic argument carried a URL (${topicUrls[0]}). A URL is a SOURCE, not a search query — ` +
        'pass it in `source_urls` so the page is actually read and cited. Do not describe the link or ' +
        'turn it into a search: the piece must cite the page the operator pasted.',
      status: 400,
    }
  }

  const topic = sanitizeForPrompt(params.topic, 200)
  const posture: ResearchPosture = params.posture === 'evergreen' ? 'evergreen' : 'current_news'
  if (topic.length < 3) {
    return {
      ok: false,
      reason: 'invalid_input',
      error: 'Topic must be at least 3 characters',
      status: 400,
    }
  }

  // ── Step 0: read the operator's own URLs (ENG-176 U1/U5) ──────────────────────────────────────
  // These come FIRST, before any search: the operator's paste outranks anything retrieval finds
  // (KTD2), and if one cannot be read the turn produces no content at all (KTD3) — so spending a
  // search call before knowing that would be waste.
  const sourceUrls = Array.from(new Set((params.sourceUrls ?? []).map((u) => u.trim()).filter(Boolean)))

  if (sourceUrls.length > MAX_PINNED_SOURCES) {
    // R17 — NAME the excess. An operator who pasted eleven links and got a piece citing ten would
    // have no way to know which one we ignored.
    const excess = sourceUrls.slice(MAX_PINNED_SOURCES)
    return {
      ok: false,
      reason: 'too_many_source_urls',
      error:
        `That is ${sourceUrls.length} links; ${MAX_PINNED_SOURCES} is the most one piece can be ` +
        `sourced from while each still carries enough text to check claims against. These were NOT ` +
        `read: ${excess.join(', ')}. Send them in a second request, or drop them and re-send.`,
      status: 400,
    }
  }

  // ONE byte budget for the whole call (ENG-176). `MAX_BATCH_BYTES` bounds what a single research
  // invocation may download; with a budget per stage, a call that both reads pinned URLs and then
  // verifies search results would spend the cap twice while each half looked compliant.
  const fetchBudget = createByteBudget()

  let pinned: VerifiedSource[] = []
  let pinnedThin: string[] = []
  /** Followed destinations that did not read. Reported to the operator; never fatal (A2). */
  let unreadUrls: string[] = []
  if (sourceUrls.length > 0) {
    // A post's followed destination (U3) is flattened in right after the post that pointed at it, so
    // the cited set reads in the order the operator would narrate it: "this post, and the article it
    // links to". `followed` entries are PINNED CITATIONS with SEARCH-CLASS trust (KTD27) — the
    // operator's paste is what put them in the set, but they did not name where the post points.
    //
    // The shared `fetchBudget` matters MORE here than on the search path: a post plus the one link
    // it points at is two fetches per pasted URL, so the call-counting rate limit sees even less of
    // the real fan-out and the byte cap is what actually bounds it.
    const reads = flattenReads(await readOperatorUrls(sourceUrls, { budget: fetchBudget }))

    // TERMINAL only for a URL the OPERATOR pasted (R14/R16/KTD3). No search substitute, no partial
    // piece: with no excerpt for a source they named, there is nothing honest to cite.
    const operatorFailures = reads
      .filter((r) => r.origin === 'operator' && !r.read.ok)
      .map((r) => r.read as Extract<OperatorUrlRead, { ok: false }>)
    if (operatorFailures.length > 0) {
      // Origin-filtered, exactly like `operatorFailures` two lines up. Unfiltered, this told the
      // operator "I did read: <a URL they never pasted>" — a link WE chose to follow, presented as
      // one of theirs. That is the same class of false report as the "I did read:" opening this PR
      // already fixed once: the refusal has to speak about the operator's own links.
      const succeeded = reads
        .filter((r) => r.origin === 'operator' && r.read.ok)
        .map((r) => r.read.url)
      return {
        ok: false,
        reason: 'pinned_read_failed',
        error: describePinnedReadFailure(operatorFailures, succeeded),
        status: 422,
      }
    }

    // A FOLLOWED destination that did not read is reported, not fatal (A2). It contributes no
    // excerpt and is cited nowhere — it simply becomes something the operator is told about.
    unreadUrls = reads
      .filter((r) => r.origin === 'followed' && !r.read.ok)
      .map((r) => r.read.url)

    const ok = reads.filter((r) => r.read.ok).map((r) => r.read as Extract<OperatorUrlRead, { ok: true }>)
    // `ok` is the FLATTENED list, so it holds followed destinations as well as pasted URLs — up to
    // two entries per pasted link. `MAX_PINNED_SOURCES` bounds what the OPERATOR may paste, and
    // nothing bounded the total, so six pasted posts with successful follows produced twelve pinned
    // survivors while `normalizeSources` admits `MAX_CITED_SET_SIZE`: the writer drafts from twelve
    // excerpts, the copy hop persists ten, and the publish gate judges a smaller set than the writer
    // read. That is the ENG-170 R2 divergence, arriving through the U3 follow.
    //
    // Truncating from the END keeps every operator-pasted URL and its own destination ahead of a
    // later pair, and `flattenReads` puts each destination immediately after the post that pointed at
    // it, so the cut falls on whole pairs in paste order rather than orphaning a destination.
    pinned = ok.slice(0, MAX_CITED_SET_SIZE).map((r) => r.source)
    pinnedThin = ok.filter((r) => r.thin).map((r) => r.url)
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
  //
  // ENG-176: search now CORROBORATES around the pinned set rather than being the only source of
  // evidence, and it is skipped entirely when the operator's URLs already fill the cited set. When
  // pinned sources exist, a retrieval outage or a zero-survivor verdict is NOT fatal — we already
  // hold evidence the operator chose, and refusing on a Tavily hiccup would be the "outage wearing
  // the mask of a read failure" that KTD26 rejects one layer down.
  const hasPinned = pinned.length > 0
  const searchSlots = Math.max(0, MAX_CITED_SOURCES - pinned.length)

  let searchedSurvivors: VerifiedSource[] = []
  if (searchSlots > 0) {
    // Sanitised before it reaches a search prompt. `buildCorroborationQuery` derives this from the
    // PINNED EXCERPT — attacker-authored post text — and `grokSearch` interpolates its argument into
    // an LLM prompt (`Research this topic thoroughly: ${topic}`), so raw post prose is an injection
    // channel into the step that CHOOSES which pages get fetched and judged. `searchWeb` already
    // sanitises its own query at the same 200-char bound; this is the same discipline on the path
    // where the string is untrusted rather than operator-typed.
    const corroborationQuery = sanitizeForPrompt(buildCorroborationQuery(topic, pinned), 200)
    const searchResult = await findVerifiedResearchSources(
      corroborationQuery,
      topic,
      // Same budget the pinned reads drew from — see `fetchBudget` above.
      fetchBudget,
      posture,
    )
    searchedSurvivors = searchResult.verified
    if (searchedSurvivors.length === 0 && !hasPinned) {
      if (!searchResult.hadDefinitiveVerdict) return outageResult()
      return {
        ok: false,
        reason: 'no_survivors',
        error: "We couldn't verify reliable sources for this topic. Try a more specific description.",
        status: 422,
      }
    }
  }

  // The ONE cited set (R2). Cut here, before synthesis, so the writer and the publish gate see the
  // SAME sources — not just the same string per source. Pinned sources pass through in paste order
  // and searched ones fill what remains (ENG-176 KTD7). See {@link selectCitedSurvivors}.
  const survivors = selectCitedSurvivors(searchedSurvivors, pinned)
  // The SAME question the publish gate asks, asked early enough for the operator to hear the answer
  // while they can still act on it — so it CALLS the gate's predicate rather than mirroring it. The
  // mirrored copy was already drifting: it negated the raw host check, which answers "not
  // social" for anything it cannot parse, so an unparseable URL counted as corroboration here while
  // `isCorroboratingUrl` (which this PR added the protocol check to, for exactly that reason) refused
  // it at the gate. Two answers to one question, and the warning was the permissive one.
  const socialOnly =
    survivors.length > 0 &&
    !hasNonSocialSource(survivors.map((sv) => ({ url: sv.finalUrl || sv.candidate.url })))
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

  const synthesizedArticle = await callOpenRouter(topicSynthesisPrompt(topic, posture), synthesisInput, {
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

  const topicAdherence = assessTopicAdherence({
    protectedTopic: topic,
    posture,
    markdown: synthesizedArticle,
  })
  if (!topicAdherence.ok) {
    return {
      ok: false,
      reason: 'topic_adherence_failed',
      error: `Topic synthesis changed the protected subject (${topicAdherence.reason}); no article was saved.`,
      status: 422,
    }
  }

  // Title = first markdown H1; summary = the Overview section (or the opening paragraph).
  const titleMatch = synthesizedArticle.match(/^#\s+(.+)$/m)
  const articleTitle = posture === 'evergreen' ? topic : (titleMatch ? titleMatch[1].trim() : topic)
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
        // ENG-276 — derived from `url`, which is `sv.finalUrl || s.url`: the page actually fetched
        // after redirects, so a source that redirects is labelled where its content really came
        // from. Never `s.source_name` — see the capture site above for why the model's own label is
        // not trusted.
        source_name: sourceNameFromUrl(url),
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
  //
  // ENG-176 KTD24 keeps that split intact. `excerpt_chars` is the LENGTH of the excerpt, not the
  // excerpt: metadata the operator can be shown so a thin read is visible (KTD21), with nothing
  // branching on it.
  const pinnedUrlSet = new Set(pinned.map((sv) => sv.finalUrl || sv.candidate.url))
  const sources = persistedSources.map((s) => ({
    url: s.url,
    title: s.title,
    source_name: s.source_name,
    // Carried through to the citation chip's freshness label (#360.1); omitted when absent.
    ...(s.published_date ? { published_date: s.published_date } : {}),
    excerpt_chars: s.excerpt.length,
    ...(pinnedUrlSet.has(s.url) ? { pinned: true as const } : {}),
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
    // ENG-176 KTD19. A distinct value makes operator-supplied provenance QUERYABLE, which is how
    // anyone will audit this feature after it ships. It ships in the same change that registers it in
    // `RESEARCH_SOURCE_TYPES` — an unregistered type classifies a source-less run as `creative` and
    // publishes it ungated, which is the fail-open this plan closes, not one it may open.
    source_type: sourceUrls.length > 0 ? 'user_url' : 'user_topic',
    publisher_id: params.userId,
    search_keyword: topic,
    research_posture: posture,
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
      pinned_urls: pinned.map((sv) => sv.candidate.url),
      ...(pinnedThin.length > 0 ? { thin_urls: pinnedThin } : {}),
      ...(unreadUrls.length > 0 ? { unread_urls: unreadUrls } : {}),
      ...(socialOnly ? { unverified_reason: 'social_only' as const } : {}),
    },
  }
}

/**
 * The operator-facing account of a failed pinned read (R5/R15/R16).
 *
 * Two jobs, and both matter: NAME what was and was not reachable — a refusal that says only "I
 * couldn't read that" leaves the operator unable to tell a dead link from a paywall — and offer the
 * two things they can actually do about it. It never mentions searching: falling back to a search is
 * the defect this plan closes, and a refusal that suggests it invites the model to do it anyway.
 */
function describePinnedReadFailure(
  failures: Array<{ url: string; reason: string }>,
  succeeded: string[],
): string {
  const lines = failures.map((f) => `- ${f.url} — ${PINNED_FAILURE_MESSAGES[f.reason] ?? PINNED_FAILURE_MESSAGES.fetch_failed}`)
  const read = succeeded.length > 0 ? `I did read: ${succeeded.join(', ')}. ` : ''
  return (
    `${read}I could not read ${failures.length === 1 ? 'this link' : 'these links'}:\n${lines.join('\n')}\n` +
    'No content was produced, because a piece must cite what we actually read. Paste the text of the ' +
    'page, or send a screenshot, and I will work from that.'
  )
}

/**
 * One operator-facing sentence per typed rejection code (R15). Distinct per cause on purpose: a
 * timeout, a paywall-shaped 403 and a host we cannot read at all call for three different next moves
 * from the operator, and collapsing them into one message throws that away.
 */
const PINNED_FAILURE_MESSAGES: Record<string, string> = {
  invalid_url: 'that is not a URL I can fetch (only http and https on the standard ports).',
  blocked: 'that address is internal or private, so I will not fetch it.',
  social_host: 'that social platform does not let us read posts — paste the text instead.',
  fetch_failed: 'the site refused the request or returned an error.',
  not_html: 'that link is not a web page (it looks like a file or a media asset).',
  too_large: 'the page is too large to read safely.',
  timeout: 'the site did not respond in time.',
  empty_body: 'the page loaded but had no readable article text (it may need JavaScript or a login).',
  off_topic: 'the page had no usable article text.',
  judge_failed: 'the page could not be assessed.',
  fan_out_exceeded: 'too many links in one request for it to be read.',
  unsupported_target: 'that page is not publicly readable — paste the text or send a screenshot.',
}
