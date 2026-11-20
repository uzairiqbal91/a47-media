import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  sanitizeForPrompt,
  GROK_SEARCH_MODEL,
} from '@/lib/ai'
import { RESEARCH_SYNTHESIS_SETTINGS, SMALL_JOB_MODEL } from '@/lib/ai/text-models'
import type { XThreadCache } from '@/lib/ai/x-post'
import { SOCIAL_READ_UNCONFIGURED } from '@/lib/ingest/monid-run'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { TAVILY_ADVANCED_SEARCH_USD } from '@/lib/costs/vendor-rates'
import { topicResearchSystemPrompt, topicSynthesisPrompt } from '@/lib/ai/search-prompts'
import { wrapUserContent } from '@/lib/ai/prompt-safety'
import {
  looksLikeAbsenceReport,
  absenceReportMessage,
  keepNarrationRetry,
  needsNarrationRetry,
  NARRATED_SOURCES_RETRY,
  NO_SOURCES_TITLE,
  synthesisParts,
} from '@/lib/ai/absence-report'
import {
  verifySources,
  createByteBudget,
  EXCERPT_MAX_CHARS,
  MAX_BATCH_BYTES,
  PER_SOURCE_TIMEOUT_MS,
  VERIFY_CONCURRENCY,
  selectRelevantExcerpt,
  type ByteBudget,
  type VerifiedSource,
  type VerifySourcesResult,
} from '@/lib/ai/verify-sources'
import {
  NEWS_DEFAULT_WINDOW_DAYS,
  buildNothingNewMessage,
  formatDateInTimezone,
  isWiderWindow,
  nextLadderStep,
  nextLadderStepWithin,
  resolveTimezone,
  windowStartDate,
  windowStartInstant,
  type WindowDays,
} from '@/lib/ai/recency-window'
// Type-only in the other direction — `research-ranking.ts` imports `SearchedSource` from here with
// `import type`, which is erased, so this pair has no runtime cycle.
import { readConfirmedTier1Outlets } from '@/lib/ai/client-tier1-outlets'
import {
  rankSearchedSurvivors,
  researchRecencySourceRecords,
  undatedDropRecords,
  type RankedSource,
} from '@/lib/ai/research-ranking'
// The cycle here is TYPE-ONLY in the other direction: `read-operator-url.ts` imports `WebSource` from
// this module with `import type`, which is erased, so there is no runtime cycle.
import {
  isPlatformLabelTitle,
  readOperatorUrls,
  rewindowLabelledVideoExcerpt,
  type OperatorReadFailureReason,
  type OperatorBlockedPageReader,
  type OperatorUrlRead,
  type OperatorVideoReader,
} from '@/lib/ai/read-operator-url'
// ENG-276 — the quality gate's primitives. Pure module plus one judge call; no cycle back to here.
import {
  RELEVANCE_JUDGE_FAILED,
  assessSourceQuality,
  deriveSourceClass,
  judgeSourceRelevance,
  scanPaidPlacement,
  type DroppedSourceRecord,
  type RelevanceOutcome,
  type SourceQualityAssessment,
} from '@/lib/ai/source-quality'
import { normalizeSources, sourceClassNote, type SourceClass } from '@/lib/content/sources'
import {
  findReusableResearch,
  claimResearchServe,
  isResearchCacheable,
} from '@/lib/ai/research-cache'
import { generateEmbedding } from '@/lib/ai/embeddings'
import { SOURCE_DROP_REASONS, type SourceDropReason } from '@/lib/ai/source-quality-types'
import type { SourceQualityReport } from '@/lib/agent/source-quality-fields'
import {
  MAX_CITED_SOURCES,
  MAX_PINNED_SOURCES,
  MAX_CITED_SET_SIZE,
  MIN_EXCERPT_CHARS,
  PINNED_EXCERPT_MAX_CHARS,
  TOTAL_EXCERPT_BUDGET,
  perSourceExcerptAllowance,
  pinnedExcerptAllowances,
  waterFillAllowances,
} from '@/lib/content/source-budget'
import { resolveSourceImageUrl } from '@/lib/content/source-image'
import { hasNonSocialSource } from '@/lib/content/content-class'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'
import { writerSearchRung } from '@/lib/ai/writer-search-rung'
import { MAX_BACKGROUND_TOPICS } from '@/lib/agent/research-source-limits'
import { namedSubjects } from '@/lib/content/carousel-subject-requirement'
import { sameSubjectPages } from '@/lib/ai/same-subject'
import type { BackgroundNotResearched } from '@/lib/agent/research-result-notes'

// ENG-513 — the floor and the timeout live with the rung they belong to; re-exported so every
// existing reader is unchanged.
export { RESEARCH_SCORE_FLOOR, RESEARCH_TAVILY_TIMEOUT_MS } from '@/lib/ai/writer-search-rung'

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
    /** ENG-276 R7 — a server-derived label, safe to cross back because it is not page text. */
    source_class?: SourceClass
    pinned?: true
  }>
  /**
   * ENG-335 R12 — the recency window this run actually searched under, present on EVERY success.
   *
   * Not only on widened runs: the agent has to be able to answer "how far back did you look?" on a
   * follow-up turn, and it has to be able to size a `widen_search` request against a real number
   * rather than a guess. A field that appears only when something went unusually is a field the model
   * cannot reason about when nothing did.
   */
  recency: {
    /** Days the operator's words asked for. Null means no window bound this search. */
    requested_days: number | null
    /** Days the search finished on — larger than `requested_days` exactly when it widened. */
    effective_days: number | null
    widened: boolean
    /** Newest publish date seen among the candidates, dated or not. Null when nothing was dated. */
    newest_source_date: string | null
    posture: ResearchPosture
    /** True when the operator's own time words forced news mode over the workspace default (R13). */
    forced_news: boolean
  }
  /**
   * ENG-276 R8/R11 — what the source quality gate did on this run, present on EVERY success.
   *
   * Always present, like `recency` above it and for the same reason: a field that appears only when
   * something unusual happened is a field the model cannot reason about when nothing did, and "did
   * you filter anything out?" is a question an operator asks on an ordinary turn.
   */
  source_quality: SourceQualityReport
  /**
   * ENG-276 — how many searched sources the cited set was aiming for on this run
   * (`MAX_CITED_SOURCES` minus the operator's pinned URLs).
   *
   * Returned rather than re-derived by the marker builder, because the builder cannot see the pinned
   * count and a hardcoded 5 would tell an operator who pasted four URLs that their one-source search
   * fell short of five.
   */
  search_fill_target: number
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
  /**
   * ENG-890 follow-up (PR #1247 review, round 3 findings 7 and 11) — background parts this article does
   * NOT cover, and why: a part the research could not reach (out of time or budget, no source slot
   * left, no subject from the pasted page, pasted posts with no independent source). The main research
   * is kept — paid for and good — and the agent is told the part is not in it.
   */
  background_not_researched?: BackgroundNotResearched[]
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
 *   - `absence_report`     — sources verified, but none were ABOUT the topic, so the synthesiser
 *                            wrote about the gap. A real verdict, not an outage.
 * `ok` stays a BOOLEAN — widening it to a string would make the consumers' `if (!result.ok)` checks
 * always-false and let an outage read as success (crash on `result.article`).
 */
export type ResearchFailureReason =
  | 'invalid_input'
  | 'backend_unavailable'
  | 'no_survivors'
  | 'synthesis_failed'
  | 'persist_failed'
  /**
   * ENG-443 — the synthesiser reported the SEARCH rather than the subject, so there is no article
   * to save. Distinct from `no_survivors`: sources were found and verified, they were simply about
   * something else. Persisting it put four "Search Results Yield No…" rows into `news` as citable
   * articles, and ENG-336's library-first hop can now surface those as stories.
   */
  | 'absence_report'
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
  /**
   * ENG-890 follow-up (PR #1247 review, findings 3, 4 and 12) — a BACKGROUND part found nothing
   * verifiable (no candidates, no survivors, or none left after the cited-set cut). Its own code, so
   * it says nothing about the MAIN search: it never marks the turn's research thin (no widen on the
   * retry) and never `unverified`. The model is told to reword or drop the part.
   */
  | 'background_uncovered'

export type ResearchTopicResult =
  | { ok: true; article: ResearchedArticle }
  | {
    ok: false
    reason: ResearchFailureReason
    error: string
    status: number
    /**
     * ENG-344 R4 — the budget cut this run short before it could look any further.
     *
     * Carried so the inline agent leg can relay it as a stable token instead of leaving the model to
     * infer it from English prose. Not persisted and not on the durable leg's contract (deferred):
     * this is the message's companion, nothing more.
     */
    stoppedEarly?: boolean
    /**
     * ENG-861 — set only on a `no_survivors` that the operator-window ceiling (ENG-848) ended: how
     * many days back the search looked, and the newest coverage that exists anywhere. `error` is
     * written for the agent; the Studio search route rewrites it for a person from these.
     */
    cappedWindow?: { days: number; newestSourceDate: string | null }
  }

const TAVILY_ENDPOINT = 'https://api.tavily.com/search'

/** Bound the Tavily request itself — a bare `fetch` inherits no timeout, so a slow Tavily would add
 *  unbounded latency under the 120s route budget. A timeout aborts to `null` → the Grok fallback. */
const TAVILY_TIMEOUT_MS = 8_000

/** The shipped result count for every ordinary search. Named so the refill's larger ask below reads
 *  as a deliberate deviation from a baseline rather than as two unrelated magic numbers. */
const TAVILY_DEFAULT_MAX_RESULTS = 8

/**
 * ENG-276 KTD9 — the result count the thin-evidence refill asks for.
 *
 * Deeper, not different: same query, same window, same score floor, more of the provider's ranked
 * tail. Bounded well short of unlimited because the refill still has to fetch and judge whatever
 * comes back inside the SAME byte budget and deadline as the round that preceded it — an unbounded
 * ask would simply exhaust the budget before the gate could use any of it.
 */
const REFILL_MAX_RESULTS = 20

/** Bound the Grok `:online` FALLBACK when it runs under the `researchTopicToArticle` route budget.
 *  `callOpenRouter` defaults to a 180s timeout AND 3 retries (~540s worst case); left unbounded, a
 *  Tavily outage that falls through to Grok would blow the 120s route and hard-kill it as a raw 504
 *  instead of returning the graceful `backend_unavailable` (503). Brand deep-research (`searchWeb`)
 *  keeps the generous defaults — it is not under this route budget. */
const GROK_FALLBACK_TIMEOUT_MS = 30_000

/**
 * ENG-344 KTD1 — the smallest time slice a VERIFY PASS may start on.
 *
 * One full-length per-source attempt is `PER_SOURCE_TIMEOUT_MS`. Below that the pass still starts,
 * clamps every fetch to whatever is left, and — overwhelmingly often, though not always — fails all
 * eight candidates PRE-JUDGE. Those failures are indistinguishable from a vendor outage downstream,
 * so the run reports OUR starvation either as a retryable backend fault or, worse, as an editorial
 * verdict about the operator's topic ("no reliable source exists"). The floor consciously trades the
 * occasional sub-floor late success for a stop the operator can act on.
 *
 * It lives INSIDE `canVerifyMore()` rather than beside any one call site, so all three ladder gates
 * and the fallback gates share one owner — a floor outside its consumer gets silently orphaned
 * (`docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md`). The stop log
 * records the milliseconds actually remaining at gate time, so the size of the band this refuses
 * stays observable and the number stays tunable on evidence rather than on taste.
 */
const MIN_VERIFY_MS = 15_000

/**
 * ENG-276 KTD7 — the label a survivor carries into persistence, the writer prompt and the judge.
 *
 * Reads the class the GATE derived where one is present (a searched survivor), and falls back to
 * deriving it from the URL otherwise. The fallback is what covers the operator-pinned path: a pasted
 * URL never enters the gate (R5), so nothing has labelled it — but a pasted press release is still a
 * press release, and the exemption is from BLOCKING and RANKING, not from being described honestly.
 */
function sourceClassOfSurvivor(sv: VerifiedSource): SourceClass | null {
  const gated = (sv as Partial<SearchedSource>).sourceClass
  return gated ?? deriveSourceClass(sv.finalUrl || sv.candidate.url)
}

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
  /**
   * ENG-335 R6 — the window's date floor as `YYYY-MM-DD`. Opt-in per caller and spread in
   * conditionally, so the brand-research request stays byte-for-byte what it was: a soft
   * prompt-level preference for recent coverage is not a substitute for a real date bound, but
   * neither may the bound leak onto a caller that never asked for one.
   */
  startDate?: string | null
  /**
   * ENG-1025 — the window's date CEILING as `YYYY-MM-DD`, for the Daily Editorial replay: a search
   * run today for a past morning must not see what was published after it. Day-granular, so the
   * caller still drops results dated after its exact cut. Omitted keeps every request unchanged.
   */
  endDate?: string | null
  /**
   * ENG-276 KTD9 — how many results to ask for. Opt-in per caller; omitted keeps the shipped default
   * so every existing request is byte-for-byte unchanged.
   *
   * The thin-evidence refill is the only caller that raises it. Asking for a deeper result set is the
   * one way to broaden an UNWINDOWED re-search that does not relax a quality control — the score
   * floor and the window both stay exactly where they were, and every extra candidate still faces the
   * full verify pass and the quality gate.
   */
  maxResults?: number
  /**
   * ENG-704 — per-caller request ceiling. Omitted keeps `TAVILY_TIMEOUT_MS`, so the brand-research
   * request is byte-for-byte and second-for-second what it was.
   */
  timeoutMs?: number
  /**
   * ENG-704 — retry ONCE when the request itself times out (not on a non-2xx, not on a transport
   * error, not on an empty window). A timed-out first attempt has usually primed Tavily's cache, so
   * the second answers in ~1 s; without it a slow first answer is indistinguishable from an outage.
   */
  retryOnTimeout?: boolean
  /** ENG-1141 — the run / workspace / user this search is charged to. */
  attribution?: CostAttribution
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
  return (await tavilySearchWithStatus(query, topic, options)).sources
}

/**
 * Why an outage and an empty window cannot share one `null` (ENG-335 KTD3).
 *
 * `tavilySearch` collapses "no API key", "the request failed", and "the search legitimately matched
 * nothing" into a single `null`. That was harmless while every caller's next move was the same — fall
 * through to Grok — and became load-bearing the moment the widening ladder existed: an EMPTY WINDOW
 * is precisely the ladder's trigger and must widen, while a DOWN PROVIDER must not climb four rungs
 * of a ladder it cannot answer. Same value, opposite correct behaviours.
 *
 * So the status comes out separately and `tavilySearch` stays exactly what it was for every existing
 * caller, including the byte-identical brand-research request.
 */
export type TavilySearchStatus =
  /** Results came back. */
  | 'ok'
  /** The provider answered and matched nothing — for a windowed search, an empty window. */
  | 'empty'
  /** No key, a transport failure, or a non-2xx — the provider did not answer at all. */
  | 'unavailable'

export interface TavilySearchOutcome {
  sources: WebSource[] | null
  status: TavilySearchStatus
}

export async function tavilySearchWithStatus(
  query: string,
  topic: 'general' | 'news' = 'general',
  options: TavilySearchOptions = {},
): Promise<TavilySearchOutcome> {
  const key = process.env.TAVILY_API_KEY
  if (!key) return { sources: null, status: 'unavailable' }
  const timeoutMs = options.timeoutMs ?? TAVILY_TIMEOUT_MS
  const request = () => fetch(TAVILY_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      query,
      search_depth: 'advanced',
      max_results: options.maxResults ?? TAVILY_DEFAULT_MAX_RESULTS,
      topic,
      // Opt-in per caller — omit the key entirely when off so the brand-research request is byte-for-byte unchanged.
      ...(options.includeRawContent ? { include_raw_content: true } : {}),
      ...(options.startDate ? { start_date: options.startDate } : {}),
      ...(options.endDate ? { end_date: options.endDate } : {}),
    }),
    // A slow Tavily must not stall the whole route — abort to `null` (→ Grok fallback) on timeout.
    signal: AbortSignal.timeout(timeoutMs),
  })
  try {
    let resp: Response
    try {
      resp = await request()
    } catch (error) {
      // ENG-704 — only a TIMEOUT earns the second attempt; anything else is the provider not answering.
      if (!options.retryOnTimeout || !isTimeoutError(error)) throw error
      resp = await request()
    }
    if (!resp.ok) return { sources: null, status: 'unavailable' }
    // ENG-1141 — an answered search is billed, empty or not: one advanced search, list price.
    recordVendorCost({
      provider: 'tavily',
      operation: 'research_search',
      costUsd: TAVILY_ADVANCED_SEARCH_USD,
      basis: 'rate_table',
      units: { searches: 1, depth: 'advanced' },
      attribution: options.attribution,
    })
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
    return sources.length > 0
      ? { sources, status: 'ok' }
      : { sources: null, status: 'empty' }
  } catch {
    return { sources: null, status: 'unavailable' }
  }
}

/** `AbortSignal.timeout` rejects with a DOMException named TimeoutError; Node's undici does the same. */
function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError'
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
  options: {
    timeout?: number
    maxRetries?: number
    posture?: ResearchPosture
    /** ENG-335 R6 — the effective window as concrete dates. Null/absent when no window binds. */
    window?: { startDate: string; endDate: string } | null
    /** ENG-1141 — the run / workspace / user this search is charged to. */
    attribution?: CostAttribution
  } = {},
): Promise<WebSource[] | null> {
  const { posture = 'current_news', window, ...completionOptions } = options
  const raw = await callOpenRouter(
    topicResearchSystemPrompt(posture, window),
    `Research this topic thoroughly: ${topic}`,
    // Bounded per-caller: the research route passes a short timeout + a single retry so a Tavily
    // outage that falls through here fails FAST and graceful; brand deep-research passes nothing and
    // keeps callOpenRouter's generous 180s/3-retry defaults.
    { model: GROK_SEARCH_MODEL, temperature: 0.3, maxTokens: 4096, tag: 'search.grok-fallback', ...completionOptions },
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
  /** ENG-335 KTD3 — the caller's absolute deadline, threaded down as an abort + a per-source cap. */
  signal?: AbortSignal
  perSourceTimeoutMs?: number
}) => Promise<VerifySourcesResult>

/**
 * ENG-276 — the quality gate as an injected dependency, mirroring `verify`.
 *
 * Injected rather than module-mocked for the reason the ENG-335 tests already settled: a suite that
 * mocks the module cannot also exercise the real ladder, and this gate has to be observed running on
 * BOTH providers' survivors and on the refill round's. One judged source at a time — the caller
 * batches — so a test can drive a per-URL verdict table without stubbing OpenRouter.
 */
type JudgeSourceQuality = (args: {
  excerpt: string
  topic: string
  deadlineAt: number
}) => Promise<RelevanceOutcome>

interface VerifiedResearchFallbackDeps {
  tavily: typeof tavilySearchWithStatus
  grok: typeof grokSearch
  verify: VerifyResearchCandidates
  judgeRelevance: JudgeSourceQuality
}

/**
 * ENG-335 — a survivor plus the two facts the ranking and the audit record need about WHERE it came
 * from (R9, R10 / KTD4).
 *
 * `provider` separates the primary and fallback populations: R9's undated rules bind only the primary
 * provider's results, and ENG-338 has to be able to tell one population from the other in the
 * persisted record. `providerIndex` is captured BEFORE any re-ordering — it is the frozen baseline
 * the study measures our ranking against, so it must be the provider's own position, not ours.
 */
export interface SearchedSource extends VerifiedSource {
  provider: 'tavily' | 'grok'
  providerIndex: number
  /**
   * ENG-276 R1/R12 — what the quality gate learned about this source's topic aboutness.
   *
   * Present on EVERY survivor that reaches the ranking, `judge_failed` included: the gate runs on the
   * whole post-verify batch, so a missing value would mean the gate never ran, not that it found
   * nothing. Blocked sources never appear in this array at all — they are removed before ranking
   * (KTD4), which is what keeps the single cut untouched.
   */
  relevance: RelevanceOutcome
  /** ENG-276 R7/KTD7 — the structured label, derived from the URL. Absent for ordinary reporting. */
  sourceClass?: SourceClass
}

/** What a caller asks the search to run under (R6). Every field is the caller's, none is inferred. */
export interface ResearchWindowRequest {
  /** What the operator's words asked for, in days. Null means no window at all. */
  requestedDays: WindowDays
  /** What the search STARTS at, after the model's widen clamp has been applied. */
  effectiveDays: WindowDays
  /** The IANA zone the date floor is computed in (R14). */
  timezone: string
  /** Injected clock — the whole window is testable at a fixed instant. */
  now: Date
  /**
   * ENG-848 — the widest the ladder (and the thin-set refill) may climb to by itself, in days. Set by
   * the caller from the operator's own time words (`operatorWindowLadderCeiling`); absent or null is
   * today's uncapped ladder.
   */
  ladderCeilingDays?: number | null
  /**
   * ENG-991 — a scheduled run's strict window (`unattendedStrictWindowDays`). The caller also sets
   * `ladderCeilingDays` to the window itself so the ladder never climbs; this flag adds the one rule
   * the ceiling cannot express: the fallback provider's UNDATED results, which R9 normally keeps
   * because Grok dates almost nothing, cannot be shown to be inside the window, so they are dropped.
   */
  strict?: boolean
}

/** What the search reports back about the window it actually ran under (R12). */
export interface ResearchWindowOutcome {
  requestedDays: WindowDays
  effectiveDays: WindowDays
  /** True when the ladder had to climb — the operator must be told (R5, R12). */
  widened: boolean
  /** The newest publish date SEEN, survivor or not. Null when nothing dated was ever returned. */
  newestSourceDate: string | null
  /** The ladder ran all the way to its unbounded rung and still found nothing. */
  ladderExhausted: boolean
  /**
   * ENG-848 — the ladder stopped at the operator-window ceiling rather than its last rung. The run
   * owes the operator an offer to look further back, not older sources.
   */
  ladderCapped?: boolean
  /**
   * The deadline or the byte budget stopped the run before it could look further.
   *
   * ENG-344 — no longer "before its last rung": a stop can now also happen on the FALLBACK leg, after
   * a ladder that exhausted its rungs inside budget. `stoppedEarly` alongside `ladderExhausted` was
   * impossible before that change and is a legal combination now.
   */
  stoppedEarly: boolean
  /**
   * ENG-344 KTD5 — WHICH budget said stop, null when nothing did.
   *
   * The two are not the same event to retry on: a deadline stop is latency luck and often clears on
   * the next attempt, while byte exhaustion is roughly deterministic for the same topic. Both still
   * render as one operator-facing sentence today, consciously; this field is what a future split, and
   * the stop log's tuning evidence, would read.
   */
  stopReason: ResearchStopReason | null
}

/** ENG-344 KTD5 — which half of the research budget stopped the run. */
export type ResearchStopReason = 'deadline' | 'byte_budget'

/** ENG-276 R8/R11 — what the quality gate did to this run, for the operator-facing marker. */
export interface SourceQualityOutcome {
  /** Every removal the gate made, in the order they were made. Never page text (KTD8). */
  dropped: DroppedSourceRecord[]
  /** True when the thin-evidence refill round actually ran (R8). */
  refillRan: boolean
  /**
   * True when survivors were below the fill target but no refill was possible — the deadline or the
   * byte budget was already spent. Disclosed separately from `refillRan` because "we tried and it did
   * not help" and "we could not try" are different things to tell an operator, and collapsing them
   * into one flag is how a budget problem gets reported as a coverage problem.
   */
  refillSkippedNoBudget: boolean
}

export interface VerifiedResearchFallbackResult {
  verified: SearchedSource[]
  /** True when at least one backend returned candidates and verification completed definitively. */
  hadDefinitiveVerdict: boolean
  /**
   * ENG-344 KTD3 — how many candidates this run actually got a COMPLETED judgment on, across every
   * verify pass (both providers, every rung, the refill).
   *
   * The starvation classifier's real counter, and the reason it is not `hadDefinitiveVerdict`: that
   * flag is a lying proxy. `verifySources`' outage canary needs at least one JUDGED item, so a pass
   * whose candidates all failed BEFORE the judge (fetch timeouts on a clamped slice, or `too_large`
   * against a spent byte budget) returns `outage: false` — which flips `hadDefinitiveVerdict` true
   * and makes zero judgments look like a definitive editorial verdict. Zero here means zero.
   */
  judgedCount: number
  window: ResearchWindowOutcome
  /** ENG-276 — the gate's record for this run. Always present; empty when the gate removed nothing. */
  quality: SourceQualityOutcome
  /**
   * ENG-890 follow-up — did any provider ANSWER (Tavily `ok` or `empty`, or Grok with candidates)?
   * An answer with nothing verifiable is a finding about the topic; no answer at all is an outage.
   * Optional so a hand-built result in a test still type-checks; the search always sets it.
   */
  providerAnswered?: boolean
  /**
   * ENG-890 follow-up (PR #1247 review, finding 7) — a verify pass reported a JUDGE outage (the
   * degenerate-batch canary). With no definitive verdict elsewhere, the search learned nothing about
   * its topic: retryable, never a finding. Optional for the same reason as `providerAnswered`.
   */
  judgeOutage?: boolean
}

/**
 * A survivor as it leaves verification, BEFORE the quality gate has anything to say about it.
 *
 * A distinct type rather than a partial `SearchedSource`, so `relevance` can stay REQUIRED on the
 * ranked shape. An optional relevance would let a survivor reach the ranking un-gated and score as
 * `judge_failed` — indistinguishable from a real outage, and exactly the "the gate silently did not
 * run" failure that has no symptom.
 */
type UngatedSearchedSource = Omit<SearchedSource, 'relevance' | 'sourceClass'>

/** The identity two ladder rungs compare candidates on, so a rerun does not re-judge the same page. */
function judgeKey(url: string): string {
  return canonicalizePastedUrl(url) || url
}

/** Newest of two ISO-ish date strings, tolerating the garbage a provider can put in the field. */
function newerDate(a: string | null, b: string | null | undefined): string | null {
  if (!b) return a
  const parsed = Date.parse(b)
  if (Number.isNaN(parsed)) return a
  if (!a) return b
  const current = Date.parse(a)
  return Number.isNaN(current) || parsed > current ? b : a
}

/**
 * Tavily remains the primary search backend, but "returned candidates" is not success: the pages
 * still have to survive our own fetch + grounding judge. If Tavily's candidates all fail that gate,
 * try Grok before reporting no survivors. Both attempts spend the SAME byte budget, preserving the
 * per-invocation network bound.
 *
 * ── ENG-335: the window and the widening ladder (R5, R6 / KTD3) ──
 * The search now runs under a real date bound, and an EMPTY WINDOW WIDENS INSIDE THIS CALL rather
 * than being handed back to the model to retry. Three existing facts make model-driven retry-as-widen
 * unworkable: `checkRateLimit` counts calls (five per minute per user), every successful call
 * persists a new `news` row and moves the turn's recorded article identity, and the model gets no
 * retry signal it could branch on. So the ladder is server-side and bounded here.
 *
 * WHAT EACH RUNG COSTS. A rung re-runs only the SEARCH — cheap, one HTTP call. Verification is the
 * expensive half (up to eight fetches of attacker-chosen pages plus eight judge calls), so it is the
 * half the deadline and the byte budget gate, and a URL judged at one rung is never re-judged at a
 * wider one. That asymmetry is why the ladder can afford to climb at all.
 *
 * WHAT A STOP OWES THE OPERATOR. Stopping early must not degrade into "nothing found": before it
 * reports, the ladder runs ONE unbounded search-only probe purely to learn the newest date that
 * exists. "Nothing in the last 48 hours; the newest coverage is from March 2025" is a usable answer.
 * "No sources" is the answer that let a 17-month-old story pass as recent in the first place.
 *
 * Exported only to make the provider transition independently regression-testable.
 */
export async function findVerifiedResearchSources(
  query: string,
  topic: string,
  budget: ByteBudget,
  // Posture is REQUIRED, not defaulted. This helper replaced an inline call site that already
  // varied the Tavily search type, the score floor and the Grok prompt by posture; a default here
  // would have let an evergreen request be researched as breaking news with no visible symptom.
  posture: ResearchPosture,
  // The window and the deadline are required for the same reason, one ticket later: a defaulted
  // window is an unwindowed search wearing the shape of a windowed one, and a defaulted deadline is
  // a ladder that does not know which route's ceiling it is climbing under.
  window: ResearchWindowRequest,
  deadlineAt: number,
  /**
   * ENG-276 R8 — how many searched slots the cited set has to fill (`MAX_CITED_SOURCES` minus the
   * operator's pinned sources). The refill's trigger, and the ONLY thing that makes "thin" a defined
   * word here: a run with four pinned URLs needs one searched source, not five.
   */
  fillTarget: number,
  deps: VerifiedResearchFallbackDeps = {
    tavily: tavilySearchWithStatus,
    grok: grokSearch,
    verify: verifySources,
    judgeRelevance: judgeSourceRelevance,
  },
  /** ENG-1141 — the run / workspace / user every search here is charged to. */
  attribution?: CostAttribution,
): Promise<VerifiedResearchFallbackResult> {
  let hadDefinitiveVerdict = false
  let judgeOutage = false
  /** ENG-344 KTD3 — completed judgments across every verify pass. See {@link VerifiedResearchFallbackResult.judgedCount}. */
  let judgedCount = 0
  let newestSourceDate: string | null = null
  const judged = new Set<string>()
  /** ENG-276 KTD8 — every removal this run made, accumulated across providers and rungs. */
  const dropped: DroppedSourceRecord[] = []

  const noteDates = (candidates: readonly WebSource[]): void => {
    for (const candidate of candidates) {
      newestSourceDate = newerDate(newestSourceDate, candidate.published_date)
    }
  }

  const verifyProvider = async (
    provider: 'tavily' | 'grok',
    candidates: WebSource[] | null,
    indexOf: (candidate: WebSource) => number | undefined,
  ): Promise<SearchedSource[]> => {
    if (!candidates?.length) {
      console.info('[researchTopic] provider returned no candidates', { provider })
      return []
    }

    // The verify half is the only half that spends real money and real wall clock, so it is the only
    // half the deadline binds. `verifySources` already accepts both knobs (an abort signal that does
    // not cover dns.lookup, plus a per-source deadline that does).
    const remainingMs = deadlineAt - Date.now()
    const result = await deps.verify({
      candidates,
      topic,
      // ENG-571 — 1.16x faster, 0.28x the cost, agrees 87%, and the ONLY candidate no stricter than
      // Haiku (+2/-1 on 30 real sources). Strictness is the axis that matters here: this check drops
      // a source when it is unsure, so a harsher model quietly loses research nobody sees. ~$60/mo,
      // the largest of the small-job wins.
      model: SMALL_JOB_MODEL,
      budget,
      signal: AbortSignal.timeout(Math.max(1_000, remainingMs)),
      ...(remainingMs < PER_SOURCE_TIMEOUT_MS
        ? { perSourceTimeoutMs: Math.max(1_000, remainingMs) }
        : {}),
    })
    if (!result.outage) hadDefinitiveVerdict = true
    else judgeOutage = true
    // ENG-344 KTD3 — count the judgments that actually COMPLETED, read off the rejection taxonomy
    // rather than off a proxy. A survivor was judged 'supports'; an `off_topic` rejection is, by that
    // taxonomy's own definition, "the judge returned a real verdict that is not supports". Everything
    // else is a judgment that never happened: `judge_failed` is the fail-closed sentinel (so a judge
    // outage can never masquerade as a verdict), and every other code is a PRE-JUDGE fetch failure.
    // `verify-sources.ts` keeps those causes distinct precisely so this split stays readable — do not
    // collapse a new completed-verdict outcome into an existing pre-judge code without counting it here.
    judgedCount += result.verified.length
      + result.rejected.filter((r) => r.reason === 'off_topic').length

    console.info('[researchTopic] provider verification', {
      provider,
      candidates: candidates.length,
      verified: result.verified.length,
      rejected: result.rejected.length,
      outage: result.outage,
      urls: candidates.map((candidate) => candidate.url),
    })
    // The provider's own position where we can identify the candidate, and otherwise the position it
    // came back in. NOT `?? 0`: zero is a REAL position, so a fallback of zero silently collides with
    // the provider's first result and reorders the set around it.
    const searched = result.verified.map((sv, index) => ({
      ...sv,
      provider,
      providerIndex: indexOf(sv.candidate) ?? index,
    }))

    // ENG-276 KTD4 — the quality gate, HERE: after verify, before anything ranks or cuts.
    //
    // This is the shared post-verify path, so the Grok fallback's survivors and the ladder's later
    // rungs pass through it identically — a gate wired at the Tavily call site alone would have left
    // the fallback ungated with no visible symptom. Pinned sources never reach this function at all
    // (they are read on a separate path and joined only at `selectCitedSurvivors`), which is what
    // satisfies R5 by construction rather than by a rule this code has to remember.
    return await gateSearchedSurvivors(searched)
  }

  /**
   * ENG-276 R3/R6/R12 — remove the junk, mark the unjudged, record every removal.
   *
   * BATCHED, bounded by the same `VERIFY_CONCURRENCY` the verify pass uses: one relevance call per
   * survivor, at most four in flight. The judge calls are independent, so serialising them would add
   * (survivors x latency) to a route that already has no deadline slack.
   */
  const gateSearchedSurvivors = async (
    searched: UngatedSearchedSource[],
  ): Promise<SearchedSource[]> => {
    if (searched.length === 0) return []

    // Bounded worker pool — shared cursor, the same VERIFY_CONCURRENCY the verify pass runs at, a
    // per-item catch so one failure cannot kill the batch. Mirrors `verifySources`' pool exactly; the
    // per-item catch resolves to keep-and-mark, never to a drop (KTD5).
    const assessed: SourceQualityAssessment[] = new Array(searched.length)
    let next = 0
    const worker = async () => {
      while (next < searched.length) {
        const i = next++
        const sv = searched[i]
        try {
          // The deterministic scan first and unconditionally. It has no failure mode, no cost and no
          // latency, and the audited paid placement was maximally ON TOPIC — so a run that skipped it
          // whenever the judge was unavailable would miss the exact case it exists for. When it hits,
          // the judge call is skipped: the source is already blocked and its verdict unreadable, so
          // spending a Sonnet call on it would buy nothing.
          const paid = scanPaidPlacement(sv.headSlice)
          const relevance: RelevanceOutcome = paid.paid
            ? { verdict: RELEVANCE_JUDGE_FAILED, score: null }
            // The judge reads the SAME excerpt the writer will read and the claim check will judge,
            // per the gate-evidence convention: a verdict about a different string than the one the
            // decision acts on is evidence about a different thing.
            : await deps.judgeRelevance({ excerpt: sv.excerpt, topic, deadlineAt })
          assessed[i] = assessSourceQuality(relevance, paid)
        } catch {
          // KTD5 all the way down. A thrown gate is an outage on OUR side, and the adverse action
          // here is deleting evidence that already cleared the fail-closed substantiation gate.
          assessed[i] = assessSourceQuality(
            { verdict: RELEVANCE_JUDGE_FAILED, score: null },
            { paid: false, phrase: null },
          )
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(VERIFY_CONCURRENCY, searched.length) }, worker),
    )

    const kept: SearchedSource[] = []
    for (const [index, sv] of searched.entries()) {
      const assessment = assessed[index]
      if (assessment.blocked && assessment.blockReason) {
        dropped.push({
          url: sv.finalUrl || sv.candidate.url,
          provider: sv.provider,
          reason: assessment.blockReason,
        })
        // Page text NEVER enters the persisted record (KTD8), but the matched phrase is OUR string
        // from a closed list, so it is safe in a server log and is the only thing that makes a paid
        // block explicable after the fact.
        console.info('[source-quality] source blocked before the cut', {
          provider: sv.provider,
          finalUrl: sv.finalUrl || sv.candidate.url,
          reason: assessment.blockReason,
          phrase: assessment.paid.phrase,
        })
        continue
      }
      // ENG-276 KTD7 — derived from the FINAL url (post-redirect), the page we actually read, so a
      // release that redirects through a wire is labelled by where its content really came from.
      const sourceClass = deriveSourceClass(sv.finalUrl || sv.candidate.url)
      kept.push({
        ...sv,
        relevance: assessment.relevance,
        ...(sourceClass ? { sourceClass } : {}),
      })
    }
    return kept
  }

  // ENG-513 — the rung's arguments are the writer's, spelled once in `writerSearchRung` and shared
  // with the onboarding picker. Raw content is this caller's own addition: it reads the pages.
  const searchAt = async (days: WindowDays, extra: { maxResults?: number } = {}) => {
    const rung = writerSearchRung(posture, days, window.timezone, window.now)
    return await deps.tavily(query, rung.topic, { includeRawContent: true, ...rung.options, ...extra, ...(attribution ? { attribution } : {}) })
  }

  /**
   * Is there budget left to VERIFY another round? Search itself is never gated on this.
   *
   * ENG-344 R2 — the time half asks for at least {@link MIN_VERIFY_MS}, not merely for a deadline in
   * the future. "Not yet expired" admitted a pass with one millisecond left, which is how a run spent
   * eight page fetches to arrive at zero judgments and then reported that as a verdict.
   */
  const canVerifyMore = () =>
    budget.used < MAX_BATCH_BYTES && deadlineAt - Date.now() >= MIN_VERIFY_MS

  /**
   * ENG-276 R8/KTD9 — ONE broader search round when the gate leaves the cited set short.
   *
   * ── Why it lives inside this call ──
   * Handing "the set is thin" back to the model as a retry signal is the shape ENG-335 already
   * rejected for widening, for three reasons that all still hold: `checkRateLimit` counts calls, every
   * successful research call persists a new `news` row and moves the turn's article identity, and the
   * model gets no signal it could branch on. So recovery is server-side and bounded here.
   *
   * ── What "broader" means, and why it differs by window (the plan's open question, resolved) ──
   * WINDOWED: the ladder's own next rung. KTD9 is explicit that the recency contract is never relaxed
   * outside its own ladder, and the ladder is exactly the sanctioned way to look further back.
   * UNWINDOWED (evergreen, or a ladder already at its unbounded rung): there is no next rung, and
   * re-running the identical query returns only pages the shared `judged` set already excludes — the
   * refill would silently do nothing. So the query is re-run asking the provider for MORE RESULTS.
   * That is the one axis that produces genuinely new candidates without relaxing a quality control:
   * the Tavily score floor stays where it is (KTD11), the window stays where it is, and every new
   * candidate faces the same verify pass and the same gate. Deepening the pool is not the same thing
   * as lowering the bar, and lowering the bar to fix a quality gate's output would be self-defeating.
   *
   * ── What it never does ──
   * Never extends the deadline or the byte budget: both are checked through the SAME `canVerifyMore()`
   * the ladder uses, and the round is skipped outright when either is spent. A skipped refill is still
   * disclosed (R8) — `refillSkippedNoBudget` is why the marker can say "we could not look further"
   * rather than implying we looked and found nothing.
   */
  const refillIfThin = async (
    current: SearchedSource[],
    atDays: WindowDays,
  ): Promise<{ added: SearchedSource[]; ran: boolean; skippedNoBudget: boolean }> => {
    if (current.length >= fillTarget) return { added: [], ran: false, skippedNoBudget: false }
    // GATED ON A DROP, not merely on thinness. R8's trigger is causal — "when BLOCKING leaves fewer
    // usable sources than the target" — and every acceptance example is a gate-thinned run.
    //
    // The looser reading (refill any thin set) would change behaviour for runs this ticket never
    // touched: ENG-335's ladder deliberately STOPS at the first rung that yields a survivor, and a
    // thinness-triggered refill would climb one rung further on every small-result search, adding a
    // search, up to eight fetches and eight judge calls to runs where nothing was removed and nothing
    // is wrong. A quiet news day is not a defect this gate should be spending the deadline on.
    if (dropped.length === 0) return { added: [], ran: false, skippedNoBudget: false }
    // A run whose primary provider never answered has nothing to re-ask. Reported as "no budget"
    // rather than as a refill that found nothing: both leave the set thin, but only one of them is a
    // statement about what exists to find.
    if (providerUnavailable) return { added: [], ran: false, skippedNoBudget: true }
    if (!canVerifyMore()) return { added: [], ran: false, skippedNoBudget: true }

    // ENG-848 — the refill's broader rung obeys the same ceiling as the ladder.
    const nextRung = nextLadderStepWithin(atDays, window.ladderCeilingDays)
    const broaderDays = nextRung === undefined ? atDays : nextRung
    const outcome = nextRung === undefined
      ? await searchAt(atDays, { maxResults: REFILL_MAX_RESULTS })
      : await searchAt(broaderDays)

    if (outcome.status !== 'ok' || !outcome.sources?.length) {
      return { added: [], ran: true, skippedNoBudget: false }
    }
    noteDates(outcome.sources)

    // The SHARED dedupe set, which is the whole reason a second round costs anything less than a
    // second run: a URL judged at any earlier rung is never fetched or judged again.
    const positions = new Map(outcome.sources.map((candidate, index) => [candidate.url, index]))
    const fresh = outcome.sources.filter((candidate) => !judged.has(judgeKey(candidate.url)))
    if (fresh.length === 0) return { added: [], ran: true, skippedNoBudget: false }
    for (const candidate of fresh) judged.add(judgeKey(candidate.url))

    console.info('[source-quality] refilling a thin searched set', {
      have: current.length,
      fillTarget,
      broaderDays,
      freshCandidates: fresh.length,
    })
    // The refill's candidates go through the SAME verify + gate path — `verifyProvider` is that path.
    // A refill round that bypassed the gate would refill a set the gate had just cleaned with exactly
    // the junk it removed.
    const added = await verifyProvider('tavily', fresh, (c) => positions.get(c.url))
    return { added, ran: true, skippedNoBudget: false }
  }

  let effectiveDays = window.effectiveDays
  let widened = false
  let stoppedEarly = false
  let stopReason: ResearchStopReason | null = null
  let ladderExhausted = false
  let ladderCapped = false
  let providerUnavailable = false
  let providerAnswered = false
  let verified: SearchedSource[] = []

  /**
   * ENG-344 KTD5 — the ONE way this function records a budget stop. Every stop site calls it.
   *
   * A stop that only sets a boolean is a stop nobody can tune: the floor above is a judgement call
   * about a band of slices we now refuse, and without the remaining milliseconds at gate time there
   * is no evidence for moving it. One line, at every site — the two ladder gates and the three
   * fallback gates — so no stop path is silent.
   *
   * `byte_budget` wins when both halves are spent at the same check: byte exhaustion is roughly
   * deterministic for a given topic while a deadline stop is latency luck, and the deterministic
   * cause is the more useful thing to have named.
   */
  const noteStop = (site: string): void => {
    const remainingMs = deadlineAt - Date.now()
    stoppedEarly = true
    stopReason = budget.used >= MAX_BATCH_BYTES ? 'byte_budget' : 'deadline'
    console.info('[researchTopic] research budget stop', {
      site,
      stopReason,
      judgedCount,
      effectiveDays,
      remainingMs,
      bytesUsed: budget.used,
    })
  }

  /**
   * ENG-344 R1/R6 — what a stopped run hands back: a well-formed EMPTY result.
   *
   * Well-formed rather than a throw or a null because search starvation is only fatal for a run with
   * nothing else: `researchTopicToArticle` guards its empty-survivors refusal on `!hasPinned`, so a
   * run holding operator-pasted URLs must be able to fall straight through this into a pinned-only
   * article. `verified` is always empty at a stop by construction — a rung that produced survivors
   * left the loop through the success path several branches earlier — so this can never discard one.
   */
  const stoppedResult = (): VerifiedResearchFallbackResult => ({
    verified: [],
    hadDefinitiveVerdict,
    judgedCount,
    providerAnswered,
    judgeOutage,
    window: {
      requestedDays: window.requestedDays,
      effectiveDays,
      widened,
      newestSourceDate,
      ladderExhausted,
      stoppedEarly: true,
      stopReason,
    },
    quality: {
      dropped,
      refillRan: false,
      // A stop is exactly the case this flag exists to distinguish (R8): we did not look and find
      // nothing, we could not look. Reporting it as a coverage result would be the substitution the
      // flag was added to prevent.
      refillSkippedNoBudget: true,
    },
  })

  for (;;) {
    const outcome = await searchAt(effectiveDays)
    if (outcome.status === 'unavailable') {
      // The provider did not answer. Climbing a ladder it cannot answer would spend four rungs to
      // learn the same thing, so hand straight to the fallback at the window we are on (KTD3).
      providerUnavailable = true
      break
    }
    providerAnswered = true
    const candidates = outcome.sources ?? []
    if (candidates.length > 0) {
      noteDates(candidates)
      const positions = new Map(candidates.map((candidate, index) => [candidate.url, index]))
      const fresh = candidates.filter((candidate) => !judged.has(judgeKey(candidate.url)))
      if (fresh.length > 0) {
        if (!canVerifyMore()) {
          noteStop('ladder_verify_gate')
          break
        }
        for (const candidate of fresh) judged.add(judgeKey(candidate.url))
        verified = await verifyProvider('tavily', fresh, (c) => positions.get(c.url))
        if (verified.length > 0) break
      }
    }

    const next = nextLadderStepWithin(effectiveDays, window.ladderCeilingDays)
    if (next === undefined) {
      ladderExhausted = true
      // ENG-848 — stopped at the operator-window ceiling, not at the ladder's last rung.
      if (nextLadderStep(effectiveDays) !== undefined) ladderCapped = true
      break
    }
    if (!canVerifyMore()) {
      noteStop('ladder_widen_gate')
      break
    }
    effectiveDays = next
    widened = true
  }

  // R5's honesty clause. A stop that never reached the unbounded rung still owes the operator the
  // date of the newest thing that exists — one search, no verification, no budget spent on fetches.
  if (verified.length === 0 && effectiveDays !== null && !providerUnavailable) {
    const probe = await searchAt(null)
    if (probe.sources?.length) noteDates(probe.sources)
  }


  if (verified.length > 0) {
    // ENG-276 R8/KTD9 — one refill round when the gate left the set thin. Inside the SAME invocation,
    // on the SAME byte budget and the SAME deadline; it never extends either.
    const refill = await refillIfThin(verified, effectiveDays)
    return {
      verified: [...verified, ...refill.added],
      hadDefinitiveVerdict,
      judgedCount,
      providerAnswered,
      judgeOutage,
      window: {
        requestedDays: window.requestedDays,
        effectiveDays,
        widened,
        newestSourceDate,
        ladderExhausted: false,
        stoppedEarly: false,
        stopReason: null,
      },
      quality: {
        dropped,
        refillRan: refill.ran,
        refillSkippedNoBudget: refill.skippedNoBudget,
      },
    }
  }

  // ENG-344 R1/KTD2 — STOP MEANS STOP. Everything below this line is more provider work: a 30s Grok
  // search, a Grok verify pass, and a refill — ~46s that a run whose budget already said stop used to
  // spend anyway, blowing the 120s route ceiling it was climbing under. The newest-date probe above
  // deliberately survives the stop (it is budget-free by design, ≤8s, no page fetches, and the only
  // supplier of the date the honest refusal quotes); the Grok legs are the part that does not.
  //
  // PLACED BETWEEN THE TWO, and both halves of that position carry weight.
  //
  // AFTER the success return, so a stop can never discard a survivor by construction rather than by
  // argument. It cannot happen today — a rung that produces survivors breaks out of the loop before
  // any later gate runs — but "cannot happen" is a claim about code that will be edited, and the
  // cheap ordering makes it a property instead.
  //
  // BEFORE the fallback entry gate, so the stop is filed where it happened. That gate would refuse
  // this run too (time only shrinks and bytes only grow, so a gate shut at the ladder is still shut
  // here), but it would record a SECOND stop and overwrite the site with `fallback_entry_gate` —
  // and the site is the part of the log that makes the floor tunable.
  if (stoppedEarly) return stoppedResult()

  // ENG-344 KTD4 — the fallback leg is gated on the SAME budget as the ladder, on EVERY path into it.
  //
  // Reaching here without a stop means the ladder exhausted its rungs (or the primary provider never
  // answered) — which says nothing about whether the budget survived. A ladder can run out of rungs
  // on its last millisecond, or with the byte cap spent by the fetches that got it here, and the
  // pre-ENG-344 code read "not stopped" as "may spend freely" and started a fresh provider anyway.
  if (!canVerifyMore()) {
    noteStop('fallback_entry_gate')
    return stoppedResult()
  }
  // And the search must FIT. `GROK_FALLBACK_TIMEOUT_MS` is what this call is allowed to take, so
  // starting it with less than that left is starting work we have already decided not to wait for.
  if (deadlineAt - Date.now() < GROK_FALLBACK_TIMEOUT_MS) {
    noteStop('grok_search_window')
    return stoppedResult()
  }

  console.info('[researchTopic] falling back to Grok', {
    reason: providerUnavailable ? 'provider_unavailable' : 'zero_verified_survivors',
    effectiveDays,
  })
  let grokCandidates: WebSource[] | null = null
  try {
    grokCandidates = await deps.grok(query, {
      timeout: GROK_FALLBACK_TIMEOUT_MS,
      maxRetries: 1,
      posture,
      // R6 — the fallback gets the window as CONCRETE DATES in its prompt, not the soft "prefer
      // recent" line it used to carry. A prompt-level preference is not a date bound; that is the
      // whole finding this ticket rests on.
      window: grokWindowInstruction(effectiveDays, window),
      ...(attribution ? { attribution } : {}),
    })
  } catch (error) {
    console.warn('[researchTopic] Grok fallback failed', {
      error: error instanceof Error ? error.message : 'unknown_error',
    })
  }
  if (grokCandidates?.length) {
    noteDates(grokCandidates)
    providerAnswered = true
  }

  // The fallback has no date parameter, so the window is enforced on its RESULTS: a dated result
  // outside the window is dropped. An UNDATED one survives (R9's explicit exemption) — Grok returns
  // almost nothing dated, so dropping undated results here would delete the fallback entirely and
  // turn every Tavily miss into a refusal.
  //
  // ENG-991 — except under a STRICT (scheduled-run) window: there an undated page is exactly the
  // "old material written up as current" the window exists to keep out (the MENA Fintech run cited
  // two undated Grok pages, one a months-old press release). A strict run that loses its fallback to
  // this ends as "nothing new today", which is the honest outcome when nothing dated is in the window.
  const windowFloor = windowStartInstant(effectiveDays, window.now)
  const inWindow = grokCandidates?.filter((candidate) => {
    if (!windowFloor) return true
    if (!candidate.published_date) return window.strict !== true
    const published = Date.parse(candidate.published_date)
    if (Number.isNaN(published)) return window.strict !== true
    return published >= windowFloor.getTime()
  }) ?? null

  // The search itself has now spent up to 30s of the slice that was checked before it started, so the
  // verify pass is gated again rather than on the entry check's word. Same gate, same floor: a Grok
  // pass started under the floor fails pre-judge exactly the way a ladder pass does.
  if (!canVerifyMore()) {
    noteStop('grok_verify_gate')
    return stoppedResult()
  }

  const grokPositions = new Map((inWindow ?? []).map((candidate, index) => [candidate.url, index]))
  const grokVerified = await verifyProvider('grok', inWindow, (c) => grokPositions.get(c.url))
  // The fallback's survivors get the same thin-set treatment. The refill searches the PRIMARY
  // provider — the fallback ran because the primary found nothing verifiable at this window, and a
  // second Grok call would re-ask a model that has already answered, while a Tavily call at a wider
  // rung or a bigger result set genuinely has somewhere new to look.
  const grokRefill = await refillIfThin(grokVerified, effectiveDays)
  return {
    verified: [...grokVerified, ...grokRefill.added],
    hadDefinitiveVerdict,
    judgedCount,
    providerAnswered,
    judgeOutage,
    window: {
      requestedDays: window.requestedDays,
      effectiveDays,
      widened,
      newestSourceDate,
      ladderExhausted: grokVerified.length === 0 && ladderExhausted,
      ladderCapped: grokVerified.length === 0 && ladderCapped,
      // ENG-344 — reported as it is, not masked behind `grokVerified.length === 0`. Every stop now
      // takes the early return above, so this is structurally false here; reading the flag rather
      // than writing `false` keeps that true by construction if a later stop site forgets to return.
      stoppedEarly,
      stopReason,
    },
    quality: {
      dropped,
      refillRan: grokRefill.ran,
      refillSkippedNoBudget: grokRefill.skippedNoBudget,
    },
  }
}

/**
 * The window as two concrete dates for the fallback's prompt, or null when nothing binds.
 *
 * Dates rather than "the last N days" because the model has no reliable idea what today is — the
 * same root cause this whole ticket addresses, one layer along.
 */
function grokWindowInstruction(
  days: WindowDays,
  window: ResearchWindowRequest,
): { startDate: string; endDate: string } | null {
  const startDate = windowStartDate(days, window.timezone, window.now)
  if (!startDate) return null
  return { startDate, endDate: formatDateInTimezone(window.now, window.timezone) }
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

  // ENG-1023 — the operator's link is read IN FULL FIRST (Andre, 5 Oct). The reverse order (searched
  // first, pinned takes the remainder) passed on staging and failed on production: four full searched
  // pages left the 7,233-char Khaleej Times guide 4,592 characters, and the car and taxi prices fell
  // outside it.
  //
  // Pinned sources water-fill the budget less a RESERVE: every searched page keeps at least
  // `MIN_EXCERPT_CHARS` (or its whole text, if shorter). Without the reserve a long paste squeezed the
  // searched half out entirely, and two callers need it present: a background part is covered only by
  // its searched page (an empty share is a false `background_uncovered` 422), and a social-only paste
  // is corroborated only by one (an empty share saves the piece `social_only`, which the publish gate
  // blocks). The searched pages then water-fill what the pinned ones left, shortest-first.
  const allowance = perSourceExcerptAllowance(pinnedCited.length + searchedCited.length)
  const searchedWanted = searchedCited.map((sv) => Math.min(sv.excerpt.length, allowance))
  const reserve = searchedWanted.reduce((sum, len) => sum + Math.min(len, MIN_EXCERPT_CHARS), 0)
  const pinnedAllowances = pinnedExcerptAllowances(pinnedCited.map((sv) => sv.excerpt.length), reserve)
  const pinnedOut = pinnedCited.map((sv, i) => applyExcerptAllowance(sv, pinnedAllowances[i], pinnedReadSubject(sv)))
  const pinnedChars = pinnedOut.reduce((sum, sv) => sum + sv.excerpt.length, 0)
  const searchedAllowances = waterFillAllowances(searchedWanted, TOTAL_EXCERPT_BUDGET - pinnedChars)
  const searchedOut = searchedCited.map((sv, i) => applyExcerptAllowance(sv, searchedAllowances[i]))
  return [...pinnedOut, ...searchedOut]
}

/**
 * ENG-1023 — the subject `pinnedSurvivorFromPage` scored this page's windows against: its headline or
 * document title, or `''` when it had neither. `candidate.title` falls back to the bare host in that
 * case, and scoring against the host would steer the window to a footer that names the domain.
 */
function pinnedReadSubject(sv: VerifiedSource): string {
  const title = sv.candidate.title || ''
  try {
    if (title === new URL(sv.finalUrl || sv.candidate.url).hostname.replace(/^www\./, '')) return ''
  } catch {
    // An unparseable URL cannot have produced a host-label title.
  }
  return title
}

/**
 * Slice one survivor's excerpt to the per-source allowance, re-hashing when it actually changed.
 *
 * The `<=` short-circuit is not an optimisation — it is what guarantees the n ≤ 5 identity. Slicing
 * unconditionally would still produce the same string, but returning the SAME OBJECT makes the
 * "byte-identical to before ENG-176" claim structural rather than something re-derived per call.
 */
function applyExcerptAllowance(
  sv: VerifiedSource,
  allowance: number,
  /**
   * ENG-1023 — a pinned excerpt arrives at up to the whole budget, so a head slice would keep the
   * page's opening (often chrome) rather than the window `pinnedSurvivorFromPage` would have chosen.
   * Re-selecting against the page's own title keeps a page ≤ the read ceiling byte-identical to a
   * direct `selectRelevantExcerpt(page, subject, allowance)`.
   */
  subject?: string,
): VerifiedSource {
  if (sv.excerpt.length <= allowance) return sv
  // ENG-1216 — a spoken video keeps its caption and speech labels through the cut.
  const labelled = sv.sourceClass === 'video'
    ? rewindowLabelledVideoExcerpt(sv.excerpt, subject ?? '', allowance)
    : null
  if (labelled !== null) {
    return { ...sv, excerpt: labelled, excerptHash: createHash('sha256').update(labelled).digest('hex') }
  }
  if (subject !== undefined) {
    const excerpt = selectRelevantExcerpt(sv.excerpt, subject, allowance)
    return { ...sv, excerpt, excerptHash: createHash('sha256').update(excerpt).digest('hex') }
  }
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
  // ENG-276 R7/KTD7 — the FIFTH named field, and a deliberate named exception to R1 rather than a
  // drift from it. Its content is a constant this codebase authored, selected by a closed enum the
  // SERVER derived from the URL: a fetched page cannot populate it, cannot influence which value is
  // chosen beyond the host it is served from, and cannot inject through it. That is exactly the test
  // the other four named fields pass and the removed `Key facts:` line failed — that one carried a
  // search provider's SUMMARY OF THE PAGE, which is page-derived assertion wearing a label.
  //
  // Emitted only when a class applies, so an ordinary source's block is byte-identical to before.
  const sourceClass = sourceClassOfSurvivor(sv)
  const noteLine = sourceClass ? `Note: ${sourceClassNote(sourceClass)}\n` : ''
  return `Title: ${scrubLabel(s.title) || 'Untitled'}
Source: ${scrubLabel(s.source_name) || 'Unknown'}
URL: ${scrubLabel(sv.finalUrl || s.url) || 'N/A'}
${noteLine}Summary: ${corpus}`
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
export function buildSynthesisInput(
  topic: string,
  survivors: VerifiedSource[],
  /**
   * ENG-781 — the operator's own words when `topic` was DERIVED from a pinned source. "Make me a
   * carousel based on this video" is an angle and a format, not a subject; it rides along so the
   * writer can honour it, and it is never the thing the article is about.
   */
  operatorRequest?: string | null,
  /** ENG-890 follow-up — background parts researched alongside the topic; each must be covered. */
  backgroundTopics: readonly string[] = [],
): string {
  const request = (operatorRequest ?? '').trim()
  const background = backgroundTopics.length > 0
    ? `\nBackground the article must also cover: ${backgroundTopics.join('; ')}`
    : ''
  return `
Topic: ${topic}${request ? `\nOperator request: ${request}` : ''}${background}

## Web Research Results
${survivors
    .map((sv, i) => {
      // ENG-170 U2 — the writer's corpus is OUR verified excerpt, the same string persisted to
      // `sources[].excerpt`, NOT the search provider's parse of the same URL. See the note above.
      const corpus = sv.excerpt
      const framingChars = buildSourceBlock(sv, '').length
      // ENG-1023 — a pinned excerpt may exceed `EXCERPT_MAX_CHARS`; the cap follows the excerpt
      // (bounded by the total budget) or the writer would be cut back to 4,000 while the gate judged more.
      const corpusCap = Math.min(TOTAL_EXCERPT_BUDGET, Math.max(EXCERPT_MAX_CHARS, corpus.length))
      return `### Source ${i + 1}
${wrapUserContent('web_source', buildSourceBlock(sv, corpus), corpusCap + framingChars)}`
    })
    .join('\n\n')}

Synthesize the above into a structured reference article about "${topic}".
`.trim()
}

/** The synthesis call's own cap (see its call site). */
const SYNTHESIS_TIMEOUT_MS = 40_000
/** ENG-915 — the shortest clock the one narrated-sources retry runs on (a single attempt, never retried). */
const NARRATION_RETRY_MIN_MS = 25_000
/**
 * ENG-915 — `deadlineAt` is the end of the SEARCH half: every caller keeps 60 s after it for synthesis,
 * the insert and the hero backfill (`RESEARCH_TAIL_RESERVE_SECONDS` in the Studio route,
 * `RESEARCH_TAIL_RESERVE_MS` in agent-tools). The retry may spend that tail, less what the insert and
 * the hero still need after it.
 */
const CALLER_TAIL_RESERVE_MS = 60_000
const AFTER_SYNTHESIS_RESERVE_MS = 40_000 // the hero cascade (25 s budget, checked per source, + a 12 s page fetch) and the insert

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
  const text = pinnedLeadText(first)
  if (text.length < 20) return topic
  const query = text.slice(0, 180).trim()
  // The page's own headline, when it has one distinct from the body, sharpens the query further.
  // ENG-781 — but never one of our own labels ("A video on YouTube"), which sharpens nothing.
  const title = (first.candidate.title || '').trim()
  return title && !query.toLowerCase().includes(title.toLowerCase()) && title.length > 12 && !isPlatformLabelTitle(title)
    ? `${title} ${query}`.slice(0, 200)
    : query
}

/** The pinned source's body with URLs stripped (a `t.co` link is noise) and whitespace collapsed. */
function pinnedLeadText(source: VerifiedSource): string {
  // ENG-1023 — a pinned excerpt may now be the whole page, head chrome included; lead with the
  // window a 4,000-char read would have kept so the query and the subject are unchanged.
  return selectRelevantExcerpt(source.excerpt || '', pinnedReadSubject(source), EXCERPT_MAX_CHARS)
    .replace(/\bhttps?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The most subject a derived line may carry. Under `sanitizeForPrompt`'s 200 and short enough to read as one. */
const PINNED_SUBJECT_MAX_CHARS = 140

/**
 * ENG-781 — what the FIRST pinned source says it is about, for a run where the operator's `topic`
 * cannot be the subject.
 *
 * "Make me a carousel based on this video" gives the model nothing to put in `topic` but a guess,
 * made before anything was read ("YouTube video analysis"). The writer then wrote about the guess,
 * and `search_keyword` carried it into every generation stage as the protected topic. The subject
 * of such a run is what the link says it is: its headline when it has one of its own, else the
 * opening of its text. Null when the read gave neither (a thin page, a label-only video with no
 * caption) — the caller then keeps the operator's topic, which is the pre-ENG-781 behaviour.
 *
 * Pure. Same first-source, URL-stripped text `buildCorroborationQuery` searches on; the caller
 * sanitises the result before it reaches a prompt or a row.
 */
export function pinnedSubject(pinned: VerifiedSource[]): string | null {
  if (pinned.length === 0) return null
  const first = pinned[0]
  const title = (first.candidate.title || '').replace(/\s+/g, ' ').trim()
  if (title.length > 12 && !isPlatformLabelTitle(title)) return title.slice(0, 200)
  const text = pinnedLeadText(first)
  if (text.length < 20) return null
  if (text.length <= PINNED_SUBJECT_MAX_CHARS) return text
  // Cut at a sentence end when one falls inside the window, else at a word.
  const head = text.slice(0, PINNED_SUBJECT_MAX_CHARS)
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '))
  const cut = sentenceEnd >= 40 ? sentenceEnd + 1 : head.lastIndexOf(' ')
  return head.slice(0, cut > 20 ? cut : PINNED_SUBJECT_MAX_CHARS).trim()
}

/**
 * R5's terminal message: the ladder ran out and nothing survived.
 *
 * NAMES TWO THINGS the old string named neither of: how far back we actually looked, and the date of
 * the newest thing that exists on the topic. "We couldn't verify reliable sources" is true of a
 * genuinely uncovered subject and equally true of a subject whose coverage is simply older than the
 * operator asked for — and only the second is something they can act on. This is the same shape as
 * the pinned-read refusal above: say what happened, then say what they can do.
 */
function describeEmptyWindow(outcome: ResearchWindowOutcome, topic: string): string {
  const looked = outcome.effectiveDays === null
    ? 'with no date limit at all'
    : `going back ${outcome.effectiveDays} day${outcome.effectiveDays === 1 ? '' : 's'}`
  const widened = outcome.widened && outcome.requestedDays !== null
    ? ` (widened from the ${outcome.requestedDays}-day window you asked for)`
    : ''
  // ENG-848 — the ceiling, not the world, ended the search: say so, and hand the choice back.
  const capped = outcome.ladderCapped === true
    ? ' I stopped there on purpose: you asked for recent coverage, so I did not reach further back'
      + ' than that on my own.'
    : ''
  const newest = outcome.newestSourceDate
    ? ` The newest coverage I could find anywhere is dated ${outcome.newestSourceDate}.`
    : ' Nothing dated came back at all, so I cannot say how old the available coverage is.'
  // ENG-344 R4 — a stopped run must not describe itself as a completed sweep. Everything else in this
  // string implies one ("I searched N days back and found nothing"), which reads as a statement about
  // the world when it is a statement about our own budget. A run that judged nothing never reaches
  // here (it is the 503 outage now); this covers the run that judged some candidates and was then cut
  // off, where the verdict is real but the coverage claim behind it is not.
  //
  // "its search budget", not "time": this same branch is reached by a BYTE stop, which is what a run
  // that judged its candidates and then exhausted the fetch cap looks like. Naming the clock there
  // would be a second small lie inside the sentence added to stop the first one. Which half ran out
  // is on `window.stopReason` for anything that needs to tell them apart.
  const cutShort = outcome.stoppedEarly
    ? ' I did not finish that search — it ran out of its search budget before it could look any'
      + ' further back, so this is what I got through, not everything that exists.'
    : ''
  if (capped) {
    // ENG-848 — a `widen_search` in THIS turn cannot lift an operator window past a week (see
    // `guardWidenSearch`), so offering it here would promise what the server then refuses. The
    // operator's next message can: "look further back" lifts the ceiling, and a reply with no time
    // words carries no window at all.
    return (
      `I searched ${looked}${widened} and could not verify a single reliable source on "${topic}".`
      + `${capped}${cutShort}`
      + `${newest} Tell the operator that plainly — do NOT present older coverage as recent — and ask`
      + ' them IN YOUR REPLY (not with ask_operator) whether they want you to look further back; their'
      + ' next message saying so lifts this limit. Or offer a more specific description of the subject.'
    )
  }
  return (
    `I searched ${looked}${widened} and could not verify a single reliable source on "${topic}".`
    + `${cutShort}`
    + `${newest} Tell the operator that plainly — do NOT present older coverage as recent — and offer `
    + 'either a wider window (`widen_search`) or a more specific description of the subject.'
  )
}

/** `news.news_id` is a uuid; anything else in `fromLibraryArticleId` is not a library claim. */
const LIBRARY_ARTICLE_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── Background topics (ENG-890 follow-up) ────────────────────────────────────────────────────────
//
// Staging, 29 Sept 2026 (run ffaf47da): "Top Glove — its origin story and its business outlook". The
// agent's first call put every part in one topic ("founding history annual report financial results
// production capacity and business outlook"). Each page is judged against the WHOLE topic, and each
// excerpt window is the one densest in the whole topic's words, so the one survivor (Wikipedia) was
// cut to its references section and the founding never reached the article. The agent then
// researched "latest results" on its own — and a second call REPLACES the first as the article
// generation uses (last research wins, KD8), so the origin story was dropped without a word.
//
// A background topic is searched and judged ON ITS OWN, with no date window (an operator's "latest"
// bounds the news, never the founding), and its survivors join the ONE cited set through the same
// `selectCitedSurvivors` cut the main search goes through — so the writer, the stored sources and
// the claim gate still share one source-selection result.

export { MAX_BACKGROUND_TOPICS }
const BACKGROUND_TOPIC_MAX_CHARS = 120
const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu

/**
 * GPT-6 Sol fills every optional field with its "nothing" ("none", "N/A — none", "No background",
 * "none needed", "not applicable"). These words, and the function words, are no topic: a part that
 * has nothing else is no part (PR #1247 review, finding 13).
 */
const BACKGROUND_FILLER_WORDS = new Set([
  'none', 'no', 'n', 'a', 'na', 'not', 'applicable', 'needed', 'required', 'necessary', 'nothing',
  'empty', 'null', 'nil', 'unused', 'omit', 'omitted', 'tbd', 'placeholder', 'skip', 'skipped',
  'background', 'backgrounds', 'topic', 'topics', 'part', 'parts', 'additional', 'extra', 'other',
  'the', 'an', 'of', 'and', 'or', 'for', 'to', 'in', 'on', 'with', 'about', 'is', 'are', 'be', 'it',
])

/** Does a part carry any word that is not filler? CJK text is read as content. */
function hasBackgroundContent(text: string): boolean {
  if ((text.match(CJK_SCRIPT) ?? []).length > 0) return true
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).some((word) => !BACKGROUND_FILLER_WORDS.has(word))
}

/**
 * The model's `background_topics`, cleaned: sanitised, and filler dropped (a part with no content
 * word once "none" / "not applicable" / "background" are set aside). Deduping and the cap come
 * AFTER anchoring ({@link anchorBackgroundTopics}), when two parts that differ only by the subject
 * they borrow can be seen to be one (PR #1247 review, finding 6). A URL is NOT cleaned here —
 * `researchTopicToArticle` refuses it as it refuses one in `topic`.
 */
export function normalizeBackgroundTopics(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const topics: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const text = sanitizeForPrompt(entry, BACKGROUND_TOPIC_MAX_CHARS).replace(/\s+/g, ' ').trim()
    if (!text || !hasBackgroundContent(text)) continue
    topics.push(text)
    // Bounded work: the cap after dedupe is MAX_BACKGROUND_TOPICS; a few spares cover the dupes.
    if (topics.length >= MAX_BACKGROUND_TOPICS * 3) break
  }
  return topics
}

/**
 * Platform names are where a link lives, never what it is about (PR #1247 review, finding 4): a
 * pasted reel's topic is "a carousel about this YouTube video", and "YouTube" is no subject.
 */
const PLATFORM_NAMES = new Set([
  'youtube', 'instagram', 'tiktok', 'x', 'twitter', 'facebook', 'linkedin', 'reddit', 'threads', 'whatsapp', 'telegram',
])

/** A phrase's words, bare and lowercased, for set tests. */
const phraseTokens = (phrase: string): string[] =>
  phrase.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * The named subjects a part can be anchored to, from `namedSubjects` (the proper-noun cutter the
 * carousel subject check uses — PR #1247 review, findings 3 and 15): a word carrying a digit
 * ("FY2026") and a hyphenated word's lowercase tail ("Malaysia-listed") are cut, and a phrase that is
 * or holds a platform name is dropped.
 */
export function anchorSubjects(text: string): string[] {
  const subjects = new Set<string>()
  const keep = (words: string[]) => {
    const cleaned = words.join(' ').trim()
    if (cleaned && !phraseTokens(cleaned).some((token) => PLATFORM_NAMES.has(token))) subjects.add(cleaned)
  }
  for (const phrase of namedSubjects(text)) {
    // A word with a digit, or a hyphenated word's lowercase tail, ends a name: "Bursa Malaysia-listed
    // Top Glove FY2026" is "Bursa Malaysia" and "Top Glove".
    let words: string[] = []
    for (const word of phrase.split(/\s+/)) {
      if (/\d/.test(word)) {
        keep(words)
        words = []
        continue
      }
      const [head, ...tail] = word.split('-')
      if (tail.some((part) => /^\p{Ll}/u.test(part))) {
        keep([...words, head])
        words = []
        continue
      }
      words.push(word)
    }
    keep(words)
  }
  return [...subjects]
}

/**
 * PR #1247 review, finding 8 — does `text` hold `phrase` as whole words? A Unicode word boundary on
 * both sides, case aside: "US" is not in "industry", "AI" not in "Malaysia", "EU" not in "Europe".
 */
export function containsWords(text: string, phrase: string): boolean {
  const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  if (!escaped) return false
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text)
}

/** Letters, and none of them cased — Arabic, Hebrew, Thai, Devanagari, CJK. Capitals mean nothing there. */
function isCaselessText(text: string): boolean {
  return /\p{L}/u.test(text) && !/[\p{Lu}\p{Ll}]/u.test(text)
}

/**
 * PR #1247 review, round 3 finding 1 — words a capitalised run can hold without naming anyone: the
 * organisation and place markers the proper-noun cutter treats as names ("Company", "Group", "Bank"),
 * and the background words a Title-Case part is made of ("Origin Story", "History").
 */
const GENERIC_ENTITY_WORDS = new Set([
  'company', 'companies', 'group', 'bank', 'berhad', 'bhd', 'corporation', 'corp', 'inc', 'ltd', 'limited',
  'holdings', 'firm', 'business', 'brand', 'industry', 'sector', 'market', 'origin', 'origins', 'story',
  'stories', 'history', 'background', 'founding', 'founder', 'founders', 'profile', 'timeline', 'growth',
  'early', 'years', 'journey', 'biography', 'backstory', 'heritage', 'beginnings', 'rise', 'overview',
])

/** A part's own named entities that are real names: not a generic marker or background word alone. */
function realEntities(text: string): string[] {
  return anchorSubjects(text).filter((phrase) => phraseTokens(phrase).some((token) => !GENERIC_ENTITY_WORDS.has(token)))
}

/** Capitalised words, sentence start included, for "does the part share a name with the topic". */
function capitalTokens(text: string): string[] {
  return (text.match(/[\p{L}\p{N}'’&.-]+/gu) ?? [])
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/['’]s$/u, ''))
    .filter((word) => /^\p{Lu}/u.test(word) && word.length > 1 && !PLATFORM_NAMES.has(word.toLocaleLowerCase())
      && !BACKGROUND_FILLER_WORDS.has(word.toLocaleLowerCase()) && !GENERIC_ENTITY_WORDS.has(word.toLocaleLowerCase()))
}

/** A text's content words (any script): lowercased, filler and function words aside. */
function contentWordSet(text: string): Set<string> {
  return new Set(phraseTokens(text).filter((word) => word.length > 1 && !BACKGROUND_FILLER_WORDS.has(word)))
}

/** The dedupe key: case, punctuation and spacing aside. */
const partKey = (text: string): string => phraseTokens(text).join(' ')

/**
 * PR #1247 review, findings 3, 4, 6, 8 and 9 — a background part is judged ON ITS OWN, so "founding
 * history and origin story" with no name in it lets any company's founding in. Each part is anchored
 * to the piece's subject: `subject` (the pasted page's own subject when the research started from a
 * link — resolved AFTER the pinned read) and the model's `topic`.
 *
 * - A part that names one of their subjects (whole words) or shares a capitalised name with them is
 *   kept as written; any other part, when they have a subject, gets it prefixed. A part's own name
 *   ("Lim Wee Chai biography") stands alone only when they name no one, and a generic marker or
 *   background word ("Company", "Origin Story") is never a name.
 * - In a caseless script (Arabic, Hebrew, Thai, Devanagari, CJK) capitals prove nothing: a part that
 *   shares a content word with the subject is kept; any other gets the subject's first four words.
 *   Never refused on script alone.
 * - A part with no real name under a subject that names no one is returned in `unanchored`: the
 *   caller refuses it before any read, or — when only a pasted page could have named the subject —
 *   leaves it out and says so (`background_not_researched`).
 *
 * Then parts are deduped on their anchored text, against the subject, the topic and each other, and
 * capped at {@link MAX_BACKGROUND_TOPICS}.
 */
export function anchorBackgroundTopics(
  parts: readonly string[],
  source: { topic: string; subject?: string | null },
): { anchored: string[]; unanchored: string[] } {
  const subjectText = source.subject?.trim() || source.topic
  const texts = [...new Set([subjectText, source.topic].filter(Boolean))]
  const subjects = [...new Set(texts.flatMap(anchorSubjects))]
  const sharedCapitals = new Set(texts.flatMap(capitalTokens).map((word) => word.toLocaleLowerCase()))
  const subjectWords = new Set(texts.flatMap((text) => [...contentWordSet(text)]))
  const caselessSubject = texts.every(isCaselessText)
  const leadWords = (subjectText.match(/[\p{L}\p{N}][\p{L}\p{N}'’&.-]*/gu) ?? []).slice(0, 4).join(' ')

  const candidates: string[] = []
  const unanchored: string[] = []
  for (const part of parts) {
    const namesSubject = subjects.some((subject) => containsWords(part, subject))
      || capitalTokens(part).some((word) => sharedCapitals.has(word.toLocaleLowerCase()))
    if (namesSubject) {
      candidates.push(part)
    } else if (isCaselessText(part) || caselessSubject) {
      const sharesWord = [...contentWordSet(part)].some((word) => subjectWords.has(word))
      candidates.push(sharesWord || !leadWords ? part : `${leadWords} ${part}`)
    } else if (subjects.length > 0) {
      // PR #1247 review, round 3 finding 1 — the piece HAS a subject: a part that does not name it is
      // about it, whatever else it names ("Company founding history", "Origin Story", "History of the
      // company in Malaysia"), so it is searched and judged with the subject in front.
      candidates.push(`${subjects.slice(0, 3).join(' ').slice(0, 60)} ${part}`)
    } else if (realEntities(part).length > 0) {
      // No subject to borrow: a part stands on a real name of its own, never on a generic word.
      candidates.push(part)
    } else {
      unanchored.push(part)
    }
  }

  const seen = new Set(texts.map(partKey))
  const anchored: string[] = []
  for (const part of candidates) {
    const key = partKey(part)
    if (!key || seen.has(key)) continue
    seen.add(key)
    anchored.push(part)
    if (anchored.length >= MAX_BACKGROUND_TOPICS) break
  }
  return { anchored, unanchored }
}

/** A search's list, tagged with where it came from: -1 is the main search, 0.. the background parts. */
export interface TaggedSearchList<T> {
  origin: number
  list: readonly T[]
}

/**
 * Several ranked searches as ONE searched list, round-robin — each search's best, then each one's
 * second, and so on — so the cited-set cut keeps a share of every part instead of filling up from the
 * first. A page two searches both found appears once, where it first came up; `origins` names EVERY
 * search that found it (PR #1247 review, finding 5), so a page cited once covers each of them.
 */
export function interleaveSearchedSurvivors<T extends VerifiedSource>(
  lists: ReadonlyArray<TaggedSearchList<T>>,
): { woven: T[]; origins: Map<string, Set<number>> } {
  const origins = new Map<string, Set<number>>()
  for (const { origin, list } of lists) {
    for (const sv of list) {
      const found = origins.get(searchedIdentity(sv)) ?? new Set<number>()
      found.add(origin)
      origins.set(searchedIdentity(sv), found)
    }
  }
  const seen = new Set<string>()
  const woven: T[] = []
  const longest = Math.max(0, ...lists.map(({ list }) => list.length))
  for (let rank = 0; rank < longest; rank++) {
    for (const { list } of lists) {
      const sv = list[rank]
      if (!sv || seen.has(searchedIdentity(sv))) continue
      seen.add(searchedIdentity(sv))
      woven.push(sv)
    }
  }
  return { woven, origins }
}

/** The persisted identity of a searched page — what `selectCitedSurvivors` dedupes on. */
function searchedIdentity(sv: VerifiedSource): string {
  return sv.finalUrl || sv.candidate.url
}

/**
 * PR #1247 review, finding 10 — how many of the searched slots each search gets when their lists are
 * woven in `order`: slot k goes to `order[k % n]`. Each search's fill target (its refill trigger)
 * and its share of the byte budget follow its share.
 */
export function searchSlotShares(order: readonly number[], searchSlots: number): Map<number, number> {
  const shares = new Map<number, number>(order.map((origin) => [origin, 0]))
  if (order.length === 0) return shares
  for (let slot = 0; slot < searchSlots; slot++) {
    const origin = order[slot % order.length]
    shares.set(origin, (shares.get(origin) ?? 0) + 1)
  }
  return shares
}

/** What the model is told when a background part found nothing it could verify. */
export function backgroundUncoveredMessage(uncovered: readonly string[], options: { outOfTime?: readonly string[] } = {}): string {
  const parts = uncovered.map((part) => `"${part}"`).join(' and ')
  const outOfTime = options.outOfTime?.length
    ? ` ${options.outOfTime.map((part) => `"${part}"`).join(' and ')} could not be researched in time after the main `
      + 'topic: leave it out and tell the operator the piece does not cover it.'
    : ''
  return (
    `Research found no verified source for ${uncovered.length === 1 ? 'this background part' : 'these background parts'} `
    + `of the request: ${parts}. The main topic was not the problem. No article was made, because a piece `
    + 'that silently left out part of what the operator asked for is the failure this check exists for. '
    + 'Call research_topic again with that part reworded in `background_topics` — or without it, and then '
    + `tell the operator plainly that the piece will not cover it.${outOfTime}`
  )
}

// ENG-1609 — every vendor call of this search (the relevance and source judges, the page reads, the
// synthesis) is recorded under its one research id, with its workspace and user, unless the call
// names its own. The id is minted here so the scope and the search's explicit attribution agree.
export async function researchTopicToArticle(
  params: Parameters<typeof researchTopicToArticleInScope>[0],
): ReturnType<typeof researchTopicToArticleInScope> {
  const attribution: CostAttribution = {
    ...params.attribution,
    workspaceId: params.attribution?.workspaceId ?? params.workspaceId ?? null,
    publisherId: params.attribution?.publisherId ?? params.userId,
    runId: params.attribution?.runId ?? randomUUID(),
  }
  return withCostAttribution(attribution, () => researchTopicToArticleInScope({ ...params, attribution }))
}

async function researchTopicToArticleInScope(params: {
  topic: string
  posture?: ResearchPosture
  userId: string
  serviceClient: SupabaseClient
  /**
   * ENG-335 KTD3 — an ABSOLUTE epoch-ms deadline, set by each caller from its OWN route cap.
   *
   * Required, and deliberately not defaulted: the widening ladder re-runs the search several times
   * inside one call, so "how long may this take" stops being a property of the pipeline and becomes a
   * property of the surface calling it (agent chat's 180s tool timeout under a 300s route; the Studio
   * search route's 120s). A default here would be one of those numbers silently applied to the other.
   */
  deadlineAt: number
  /**
   * ENG-335 R3/R6 — the window to search under.
   *
   * OMITTED and EXPLICITLY NULL mean different things. Omitted (no operator message to read time
   * words from) falls back to the posture default — 7 days for news, none for evergreen. A present
   * object with `requestedDays: null` is a caller stating that NO window binds, which is what the
   * Studio search box does for a topic carrying no time words (R16).
   */
  recency?: {
    requestedDays: WindowDays
    effectiveDays: WindowDays
    timezone: string
    /** R13 — the operator's own time words forced news mode for this call. Recorded, not decided here. */
    forcedNews?: boolean
    /**
     * ENG-848 — the widest the engine's own ladder may climb, from the operator's time words
     * (`operatorWindowLadderCeiling`). Absent/null = uncapped, today's behaviour.
     */
    ladderCeilingDays?: number | null
    /**
     * ENG-991 — a scheduled run's strict window (`unattendedStrictWindowDays`): the caller passes the
     * window as `ladderCeilingDays` too. Nothing verified inside it ends in the "nothing new" refusal.
     */
    strictWindow?: boolean
    /**
     * ENG-848 — the caller let the model's `widen_search` start this search past the window the
     * operator's words set (`effectiveDays` wider than `requestedDays`). Reported as `widened`, so the
     * agent is told to say how far back it looked — the ladder's own wording, the same obligation.
     */
    discloseLift?: boolean
    /** Injected clock. */
    now?: Date
  }
  /**
   * Operator-pasted source URLs (ENG-176 U5 / KTD15). Read BEFORE any search runs, pinned into the
   * cited set in paste order, and never displaced by retrieval. Absent for a plain topic request, in
   * which case every line below behaves exactly as it did before ENG-176.
   */
  sourceUrls?: string[]
  /**
   * ENG-336 — the library article the pinned URLs were taken from, for PROVENANCE ONLY.
   *
   * Set by the agent after `search_articles`, and never trusted as given: the row is looked up and
   * the pinned URLs must actually be among its sources before the claim is honoured. A wrong or
   * invented id changes nothing — the run records `user_url` exactly as it would have.
   *
   * It affects one field, `source_type`, so "did this piece come from our own library or from a link
   * the operator pasted" is answerable in SQL. It must never affect gating: `library_url` is
   * registered alongside `user_url` in `RESEARCH_SOURCE_TYPES`, and both gate identically.
   *
   * Undercounting is the accepted failure mode. If the model omits the id, a genuinely
   * library-sourced run records as `user_url` and the measurement is low — which is the safe
   * direction for a metric, and far better than trusting an unverified claim.
   */
  fromLibraryArticleId?: string | null
  /**
   * ENG-442 — the client workspace this research is being run for, so a second operator on the same
   * client gets the same sources rather than a second search.
   *
   * OPTIONAL because one caller genuinely has none: `POST /api/search/topic` runs outside any
   * conversation (see its own ENG-335 R16 note). Those runs still reuse the operator's OWN research —
   * `find_reusable_research` unions the two pools — they simply cannot share across a workspace.
   *
   * Never read from a request body. Both agent callers take it from the same server-resolved
   * `workspaceId` every other tool on that path is scoped by, so it cannot be spoofed into reading
   * another client's research.
   */
  workspaceId?: string | null
  /**
   * ENG-568 — the video adapter for pasted TikTok / Instagram reel / YouTube links.
   *
   * OPTIONAL, and its absence is the pre-ENG-568 behaviour: those hosts are refused by the
   * social-host rule with the honest "attach a screenshot" message. Only the agent chat path
   * supplies one, because reading a video is METERED and needs an actor to bill — the automation
   * pipeline and the Studio search route pass none and are unchanged.
   */
  videoReader?: OperatorVideoReader
  /**
   * ENG-890 follow-up — the BACKGROUND parts of the ask ("its founding history"), each searched and
   * judged on its own with no date window and folded into this ONE article (see
   * {@link normalizeBackgroundTopics}). Absent for every caller but agent chat.
   */
  backgroundTopics?: readonly string[]
  /**
   * ENG-1218 — the operator's own words kept the piece to the links they pasted ("from this video
   * only, no web search"). Then those links are the WHOLE cited set: no corroboration search fills the
   * empty slots, and no earlier article is reused (it may carry searched sources). Decided by the
   * agent producers from the operator's words (`pasted-sources-only.ts`), never by a model argument.
   * Means nothing without `sourceUrls`.
   */
  pastedSourcesOnly?: boolean
  /** ENG-792 — the turn's X thread cache, threaded to the pinned read. Agent chat only. */
  threadCache?: XThreadCache
  /**
   * ENG-843 — the workspace cost ledger for the paid reads a pinned URL can start (the X thread
   * lookup). Agent chat only; a caller without one records nothing, as before.
   */
  costSink?: CostSink
  /**
   * ENG-998 — the second reader for a pasted page that refuses our server with a bot wall. Agent chat
   * only (both producers), like the video reader: it is a paid run and needs a workspace to bill.
   */
  blockedPageReader?: OperatorBlockedPageReader
  /**
   * ENG-1141 — the task / plan item this research serves. Its searches and model calls are recorded
   * under one research id (`runId`) so a search's cost can be read whole; given none, one is minted.
   */
  attribution?: CostAttribution
}): Promise<ResearchTopicResult> {
  const researchAttribution: CostAttribution = {
    workspaceId: params.workspaceId ?? null,
    publisherId: params.userId,
    ...params.attribution,
    runId: params.attribution?.runId ?? randomUUID(),
  }
  // R12 — check the RAW argument, before `sanitizeForPrompt` slices it to 200 chars and could cut a
  // long URL's scheme out of view.
  // ENG-890 follow-up — a background part is a topic too, so a URL in one is refused the same way.
  const topicUrls = [params.topic ?? '', ...(params.backgroundTopics ?? [])]
    .flatMap((text) => (typeof text === 'string' ? extractUrls(text) : []))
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
  // ENG-890 follow-up — the background parts, cleaned of filler here. They are anchored to the piece's
  // subject once it is known: before anything is fetched when the research starts from a topic, and
  // after the pinned read when it starts from a link, whose own page names the subject (PR #1247
  // review, finding 4). Anchored, deduped and capped, they are `backgroundTopics`.
  const cleanedBackground = normalizeBackgroundTopics(params.backgroundTopics)
  let backgroundTopics: string[] = []
  /**
   * PR #1247 review, round 3 findings 2, 7 and 11 — parts this article will NOT cover, and why. Once a
   * paid read or the main search has run, a part the research cannot reach is left out and SAID, never
   * a refusal that would make the retry pay for the same work again.
   */
  const notResearched: BackgroundNotResearched[] = []
  const unanchoredRefusal = (parts: readonly string[]): ResearchTopicResult => ({
    ok: false,
    reason: 'invalid_input',
    error:
      `The background part${parts.length === 1 ? '' : 's'} ${parts.map((part) => `"${part}"`).join(' and ')} `
      + 'name no subject, and neither the topic nor the pasted page names one to borrow, so the search '
      + 'would take any company\'s story. Name the subject in each part ("Top Glove founding history"), '
      + 'then call research_topic again.',
    status: 400,
  })
  const posture: ResearchPosture = params.posture === 'evergreen' ? 'evergreen' : 'current_news'
  // ENG-335 — resolve the window once, here, so every path below (search, ranking, the persisted
  // audit record, the report back to the model) reads the SAME numbers. A caller that supplied no
  // recency block gets the posture default; one that supplied `requestedDays: null` gets no window.
  const now = params.recency?.now ?? new Date()
  const recencyTimezone = resolveTimezone(params.recency?.timezone)
  const requestedWindowDays: WindowDays = params.recency
    ? params.recency.requestedDays
    : (posture === 'evergreen' ? null : NEWS_DEFAULT_WINDOW_DAYS)
  const startingWindowDays: WindowDays = params.recency
    ? params.recency.effectiveDays
    : requestedWindowDays
  const forcedNews = params.recency?.forcedNews === true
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
  // ENG-848 — a library claim counts only when it is shaped like a library id (`news.news_id` is a
  // uuid). GPT-6 Sol filled this optional field on every replayed research call — "none", "omit?",
  // ".", "unused", an id it made up — and ANY non-empty claim switches off ENG-781's
  // subject-from-the-link below, so the piece would be written about the model's placeholder topic.
  const fromLibraryArticleId = typeof params.fromLibraryArticleId === 'string'
    && LIBRARY_ARTICLE_ID_SHAPE.test(params.fromLibraryArticleId.trim())
    ? params.fromLibraryArticleId.trim()
    : null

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

  if (cleanedBackground.length > 0 && sourceUrls.length === 0) {
    const anchoring = anchorBackgroundTopics(cleanedBackground, { topic })
    if (anchoring.unanchored.length > 0) return unanchoredRefusal(anchoring.unanchored)
    backgroundTopics = anchoring.anchored
  }
  // With pasted links the parts are anchored after the read; at most this many will be researched.
  const expectedBackground = sourceUrls.length === 0
    ? backgroundTopics.length
    : Math.min(cleanedBackground.length, MAX_BACKGROUND_TOPICS)
  // ENG-890 follow-up (PR #1247 review, finding 11) — every background part needs a searched slot, and
  // the operator's links take theirs first. Checked HERE, from the links the operator pasted, before
  // any paid read (a watched video, an Apify scrape) is spent on a call that cannot succeed.
  if (expectedBackground > 0 && MAX_CITED_SOURCES - sourceUrls.length < expectedBackground) {
    const named = (backgroundTopics.length > 0 ? backgroundTopics : cleanedBackground.slice(0, MAX_BACKGROUND_TOPICS))
    return {
      ok: false,
      reason: 'invalid_input',
      error:
        `The ${sourceUrls.length} pasted link${sourceUrls.length === 1 ? '' : 's'} leave no source slot for `
        + `${named.map((part) => `"${part}"`).join(' and ')}: a piece cites at most `
        + `${MAX_CITED_SOURCES} sources. Nothing was read. Call research_topic again with fewer links, or `
        + 'without `background_topics` — and then tell the operator the piece will not cover that background.',
      status: 400,
    }
  }

  // ── Step 0.5: reuse an equivalent recent run instead of researching again (ENG-442) ───────────
  //
  // BEFORE the byte budget and before any fetch, because the whole point is to spend neither. After
  // the `sourceUrls` validation above, because a pasted-URL ask is matched on those URLs too.
  //
  // SILENT BY DESIGN (Andre, 2026-08-31): nothing is added to the returned article to say it was
  // reused, and the model is told nothing. `claimResearchServe` is what keeps that safe — see its
  // docblock for why an operator's second ask always gets a real search.
  //
  // Every failure path here falls through to the ordinary research below. A cache that cannot decide
  // must research, never guess.
  //
  // ENG-890 follow-up — never with background topics: a cached article on the main topic alone does
  // not carry the other parts, and serving it would drop them exactly as a second research call did.
  //
  // ENG-991 — never to a strict (scheduled) window either: a cached article may have been made by a
  // chat run whose ladder widened to a month, and reuse does not check the window it was made under.
  //
  // ENG-1218 — never when only the pasted links may be cited: a cached article for the same link may
  // have been corroborated by a search the operator has now ruled out.
  const pastedSourcesOnly = params.pastedSourcesOnly === true && sourceUrls.length > 0
  const reuse = expectedBackground > 0 || params.recency?.strictWindow === true || pastedSourcesOnly ? null : await findReusableResearch({
    topic,
    posture,
    actorUserId: params.userId,
    workspaceId: params.workspaceId,
    serviceClient: params.serviceClient,
    sourceUrls,
    now,
  })
  if (reuse) {
    const reused = await loadReusableArticle(params.serviceClient, reuse.newsId, sourceUrls)
    // `loadReusableArticle` returns null for a row it cannot report honestly — most often a
    // pre-ENG-335 row with no stored window. Researching fresh is the correct outcome there: the
    // alternative is inventing a recency claim for a run we did not make.
    if (reused && await claimResearchServe(params.serviceClient, reuse.newsId, params.userId)) {
      if (reuse.publisherId === params.userId) return { ok: true, article: reused }
      // A workspace-mate's row. It must be COPIED under this operator or the id we hand back fails
      // the `news` privacy predicate on the very next read — see the migration's docblock.
      const copied = await copyResearchForActor(params.serviceClient, reused, {
        userId: params.userId,
        workspaceId: params.workspaceId ?? null,
        topic,
        posture,
        sourceUrls,
        reusedFrom: reuse.newsId,
      })
      if (copied) return { ok: true, article: copied }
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
    const reads = flattenReads(await readOperatorUrls(sourceUrls, {
      budget: fetchBudget,
      // ENG-568 — absent for every caller but agent chat, which is what keeps a pasted video a
      // refusal everywhere it has always been one.
      ...(params.videoReader ? { videoReader: params.videoReader } : {}),
      ...(params.threadCache ? { threadCache: params.threadCache } : {}),
      ...(params.costSink ? { costSink: params.costSink } : {}),
      ...(params.blockedPageReader ? { blockedPageReader: params.blockedPageReader } : {}),
      // ENG-998 fix-up — a paywall or cookie page is never read as the article.
      refuseBarrierPages: true,
      // ENG-1131 — a free backup reader is not started if it could run past the search half.
      deadlineAt: params.deadlineAt,
      // ENG-1023 — read at the whole budget; `selectCitedSurvivors` cuts it to this source's share.
      maxExcerptChars: PINNED_EXCERPT_MAX_CHARS,
    }))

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

  // ── ENG-781: for a pasted link, the SUBJECT is what the link says, not what the model guessed ──
  //
  // The model must fill `topic` before it has read anything, so for "make a carousel based on this
  // video" it wrote a placeholder ("YouTube video analysis") and the piece was written about the
  // placeholder. From here on `subject` is what the writer is told the piece is about, what the
  // relevance judge scores against, the title fallback and the protected topic; the operator's own
  // words ride along as the request line. NOT for a library-first run: there the model passed a
  // library article's `source_urls` plus the operator's real subject, and source #1's headline is
  // one story among several, not the ask.
  const derivedSubject =
    sourceUrls.length > 0 && !fromLibraryArticleId
      ? pinnedSubject(pinned)
      : null
  const subject = derivedSubject && derivedSubject.length >= 3 ? sanitizeForPrompt(derivedSubject, 200) : topic
  const subjectDerived = subject !== topic
  const operatorRequest = subjectDerived ? topic : null
  // ENG-890 follow-up (PR #1247 review, finding 4) — a link's background parts borrow the subject the
  // pasted page names (its headline), with the operator's own words beside it: never "YouTube".
  if (cleanedBackground.length > 0 && sourceUrls.length > 0) {
    const anchoring = anchorBackgroundTopics(cleanedBackground, { topic, subject })
    // PR #1247 review, round 3 finding 11 — the page was read (and may have been paid for): a part it
    // gave no subject for is left out and said so, never refused into a retry that reads it again.
    for (const part of anchoring.unanchored) notResearched.push({ part, reason: 'needs_subject' })
    backgroundTopics = anchoring.anchored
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
  // ENG-1218 — "from this video only, no web search": the pasted links are the whole cited set, so no
  // search runs at all (a thin read is reported as thin, never topped up from the web).
  const searchSlots = pastedSourcesOnly && hasPinned ? 0 : Math.max(0, MAX_CITED_SOURCES - pinned.length)

  let searchedSurvivors: VerifiedSource[] = []
  /**
   * The MAIN search's ranked survivors, carrying their component scores for the audit record (R10).
   * With background parts the cut reads `searchedSurvivors` (every search, woven); this stays the
   * main search's alone, as do `qualityOutcome` and `windowOutcome` — so the turn's thinness and
   * widen state describe the search the operator's window applies to (PR #1247 review, finding 4).
   */
  let rankedSearched: RankedSource[] = []
  /** ENG-890 follow-up — EVERY search that found each page (-1 main, 0.. a background part). */
  let pageOrigins = new Map<string, Set<number>>()
  /** ENG-890 follow-up — each background part's own search, for the coverage check after the cut. */
  let backgroundResults: VerifiedResearchFallbackResult[] = []
  /** ENG-890 follow-up — each part's audit, kept apart from the main search's (`research_recency.background`). */
  let backgroundAudit: Array<{ topic: string; dropped: DroppedSourceRecord[]; sources: ReturnType<typeof researchRecencySourceRecords> }> = []
  /** The main search's share of the searched slots — its fill target and the report's `search_fill_target`. */
  let mainFillTarget = searchSlots
  /**
   * ENG-276 — what the quality gate did, for the persisted audit (R6) and the operator marker (R11).
   *
   * Defaults to the no-search case: a run whose cited set was filled entirely by the operator's
   * pasted URLs never ran the gate at all, and reporting zero drops from a gate that never ran is the
   * honest answer — pasted URLs are exempt by design (R5), not cleared by inspection.
   */
  let qualityOutcome: SourceQualityOutcome = {
    dropped: [],
    refillRan: false,
    refillSkippedNoBudget: false,
  }
  /**
   * What the window actually did. Defaults to the un-searched case — a run whose cited set was
   * filled entirely by the operator's pasted URLs never searched at all, so its window neither bound
   * anything nor widened, and reporting a widening that never happened would be a lie about the run.
   */
  let windowOutcome: ResearchWindowOutcome = {
    requestedDays: requestedWindowDays,
    effectiveDays: startingWindowDays,
    widened: false,
    newestSourceDate: null,
    ladderExhausted: false,
    stoppedEarly: false,
    stopReason: null,
  }
  // PR #1247 review, round 3 finding 2 — pasted posts that are ALL social need the corroboration search:
  // it always runs, first in the weave, and only its pages (never a background part's) count as the
  // independent source for them.
  const pinnedSocialOnly = hasPinned && !hasNonSocialSource(pinned.map((sv) => ({
    url: sv.finalUrl || sv.candidate.url,
    source_class: sourceClassOfSurvivor(sv),
  })))
  const MAIN_SEARCH = -1
  // The pasted links were checked up front, but a post's FOLLOWED destination can still take a slot: a
  // part the pasted pages leave no slot for is left out and said so (round 3, finding 11).
  if (searchSlots === 0) {
    const reason = pastedSourcesOnly ? 'pasted_sources_only' : 'no_slot'
    for (const part of backgroundTopics) notResearched.push({ part, reason })
    backgroundTopics = []
  }
  if (searchSlots > 0) {
    // Sanitised before it reaches a search prompt. `buildCorroborationQuery` derives this from the
    // PINNED EXCERPT — attacker-authored post text — and `grokSearch` interpolates its argument into
    // an LLM prompt (`Research this topic thoroughly: ${topic}`), so raw post prose is an injection
    // channel into the step that CHOOSES which pages get fetched and judged. `searchWeb` already
    // sanitises its own query at the same 200-char bound; this is the same discipline on the path
    // where the string is untrusted rather than operator-typed.
    const corroborationQuery = sanitizeForPrompt(buildCorroborationQuery(topic, pinned), 200)
    // ENG-890 follow-up — how the searched slots are shared when background parts ride along: the
    // weave takes each search's best in turn (with pasted links the main search only corroborates
    // them, so the parts go first — unless the pasted links are all social, when the corroboration
    // search goes first so it always runs), and each search's fill target — its refill trigger — is
    // the share of the slots the weave will give it (PR #1247 review, finding 10).
    const weaveFor = (parts: readonly string[]) => (hasPinned && !pinnedSocialOnly
      ? [...parts.map((_, index) => index), MAIN_SEARCH]
      : [MAIN_SEARCH, ...parts.map((_, index) => index)])
    let shares = searchSlotShares(weaveFor(backgroundTopics), searchSlots)
    // A part the weave gives no slot could never be cited: it is not searched, and it is said.
    const unslotted = backgroundTopics.filter((_, index) => (shares.get(index) ?? 0) === 0)
    if (unslotted.length > 0) {
      for (const part of unslotted) notResearched.push({ part, reason: 'no_slot' })
      backgroundTopics = backgroundTopics.filter((_, index) => (shares.get(index) ?? 0) > 0)
      shares = searchSlotShares(weaveFor(backgroundTopics), searchSlots)
    }
    const weaveOrder = weaveFor(backgroundTopics)
    if (backgroundTopics.length > 0) mainFillTarget = shares.get(MAIN_SEARCH) ?? 0
    // ENG-339 — the client's own CONFIRMED tier-1 outlets, if they have any. Read here rather than
    // inside the ranker so `rankSearchedSurvivors` stays a pure function of its inputs and a clock,
    // which is the property ENG-338's study depends on to import the exact production scorer.
    //
    // Empty for every workspace in production as of 2026-08-31 (all 12 populated lists carry
    // `INFERRED`, none confirmed), and empty for a run with no workspace at all — so this line
    // changes no ordering today, by design. It is what makes the feature live the moment an AM
    // confirms a list, instead of needing a deploy then.
    const declaredOutlets = await readConfirmedTier1Outlets(params.workspaceId, params.serviceClient)
    // PR #1247 review, finding 12 — a main search the weave gives no slot (pasted links fill the rest,
    // the parts take theirs) is not run: its fetches and judge calls would buy nothing.
    if (mainFillTarget > 0) {
      // PR #1247 review, finding 1 — the main search runs FIRST, on the ONE byte budget (ENG-176) at
      // full size, exactly as it did before background parts existed: the timely search the operator's
      // window applies to never gives up bytes to a part.
      const searchResult = await findVerifiedResearchSources(
        corroborationQuery,
        // ENG-781 — judged against the SUBJECT: a searched page about the video's own story must not be
        // dropped for being off "YouTube video analysis".
        subject,
        // Same budget the pinned reads drew from — see `fetchBudget` above.
        fetchBudget,
        posture,
        {
          requestedDays: requestedWindowDays,
          effectiveDays: startingWindowDays,
          timezone: recencyTimezone,
          now,
          ladderCeilingDays: params.recency?.ladderCeilingDays ?? null,
          strict: params.recency?.strictWindow === true,
        },
        params.deadlineAt,
        // ENG-276 R8 — the searched slots the cited set has to fill. `searchSlots`, not
        // `MAX_CITED_SOURCES`: a run whose operator pasted four URLs needs one searched source to be
        // full, and calling that run thin would refill against a target it can never reach. With
        // background parts, the main search's share of them.
        mainFillTarget,
        undefined,
        researchAttribution,
      )
      windowOutcome = searchResult.window
      // ENG-848 — the ladder only reports ITS OWN climb; a start the caller already lifted past the
      // operator's window (a guard-allowed widen) would otherwise read as "found coverage inside it".
      if (
        params.recency?.discloseLift === true
        && !windowOutcome.widened
        && requestedWindowDays !== null
        && isWiderWindow(windowOutcome.effectiveDays, requestedWindowDays)
      ) {
        windowOutcome = { ...windowOutcome, widened: true }
      }
      // ENG-335 R7/R9/R11 — the ONE re-ordering, on the searched array only, BEFORE the cut below.
      // Nothing after `selectCitedSurvivors` may reorder, re-filter or re-cap: array position is how
      // the writer's `[n]` and the reader's `n.` line up (#601), so a later reorder desynchronises them.
      const rankingOptions = {
        posture,
        effectiveDays: searchResult.window.effectiveDays,
        now,
        declaredOutlets,
      }
      rankedSearched = rankSearchedSurvivors(searchResult.verified, rankingOptions)
      // ENG-1303 — corroboration of a social post must be about the post's own subject (the same
      // company, product, person or event), never just its general topic (staging, 14 Oct: a generic
      // AI-video page "corroborated" Videoclaw's launch post). Dropped before the cut and the writer.
      let notSameSubject: DroppedSourceRecord[] = []
      if (pinnedSocialOnly && rankedSearched.length > 0) {
        // Every pasted post: a page backing any of them stays (review of #1696). Inside the run's own
        // deadline, leaving the writer its time.
        const verdict = await sameSubjectPages(
          pinned.map((post) => ({ author: post.candidate.source_name || post.candidate.title || '', text: pinnedLeadText(post).slice(0, 600) })),
          rankedSearched.map((sv) => ({ url: sv.finalUrl || sv.candidate.url, title: sv.candidate.title || '', excerpt: (sv.excerpt || '').slice(0, 600) })),
          undefined,
          params.deadlineAt ? Math.min(30_000, params.deadlineAt - Date.now() - 60_000) : 30_000,
        )
        notSameSubject = rankedSearched.filter((_, index) => !verdict.same[index]).map((sv) => ({ url: sv.finalUrl || sv.candidate.url, provider: sv.provider, reason: 'off_topic' as const }))
        rankedSearched = rankedSearched.filter((_, index) => verdict.same[index])
      }
      // ENG-276 KTD8 — R9's undated drop has always been silent. It removes a survivor INSIDE the
      // ranker, so nothing downstream could tell an article that cited three sources because only three
      // existed from one that cited three because two were dropped for being undated. Recording it here
      // closes that blind spot in the same pass that opens the record.
      qualityOutcome = {
        dropped: [
          ...searchResult.quality.dropped,
          ...undatedDropRecords(searchResult.verified, rankingOptions),
          ...notSameSubject,
        ],
        refillRan: searchResult.quality.refillRan,
        refillSkippedNoBudget: searchResult.quality.refillSkippedNoBudget,
      }
      searchedSurvivors = rankedSearched
      if (searchedSurvivors.length === 0 && !hasPinned) {
        // ENG-848 — a CAPPED ladder that the provider answered at every rung with nothing is a real
        // finding ("nothing within a month"), not an outage: it takes the no-results path, which tells
        // the agent to offer a look further back. A capped ladder only exists when every rung answered
        // (an unavailable provider leaves the loop before it can reach the ceiling).
        const cappedEmpty = windowOutcome.ladderCapped === true && !searchResult.window.stoppedEarly
        if (!searchResult.hadDefinitiveVerdict && !cappedEmpty) return outageResult()
        // ENG-344 R3 — OUR starvation is not an editorial finding about the operator's topic.
        //
        // A run the budget stopped before ANY candidate got a completed judgment has learned nothing
        // about whether reliable sources exist; it has only learned that it ran out of time or bytes.
        // Saying "I could not verify a single reliable source on this topic" there is a definitive
        // verdict backed by zero verdicts — and it is terminal for the operator, who is told to
        // rephrase or widen a window that was never the problem. The existing 503 says the true thing
        // and is retryable. A stopped run that DID judge candidates keeps its 422: a real rejection
        // happened, and R4's cut-short sentence is what makes that message honest about the sweep.
        if (searchResult.window.stoppedEarly && searchResult.judgedCount === 0) return outageResult()
        return {
          ok: false,
          reason: 'no_survivors',
          stoppedEarly: searchResult.window.stoppedEarly,
          // R5's terminal case: a refusal that names the ladder outcome and the newest thing that
          // exists is actionable ("nothing this week; the newest is from March 2025"); a bare "no
          // sources" is the answer that let a 17-month-old story pass as recent.
          // `windowOutcome`, not `searchResult.window`: it carries a disclosed guard lift (ENG-848).
          // ENG-991 — a strict (scheduled) window that found nothing says "nothing new", in the one
          // shape the unattended finish line recognises; it never offers a wider window.
          error: params.recency?.strictWindow === true && cappedEmpty && requestedWindowDays !== null
            ? buildNothingNewMessage({ topic, days: requestedWindowDays, newestSourceDate: windowOutcome.newestSourceDate })
            : describeEmptyWindow(windowOutcome, topic),
          status: 422,
          ...(cappedEmpty && windowOutcome.effectiveDays !== null
            ? { cappedWindow: { days: windowOutcome.effectiveDays, newestSourceDate: windowOutcome.newestSourceDate } }
            : {}),
        }
      }
    }
    // PR #1247 review, round 3 finding 2 — pasted posts that are all social and a corroboration search
    // that found no independent page: a background page must never stand in as their corroboration
    // (the publish gate counts every cited page), so no background is added, and that is said.
    if (backgroundTopics.length > 0 && pinnedSocialOnly && !hasNonSocialSource(rankedSearched.map((sv) => ({
      url: sv.finalUrl || sv.candidate.url,
      source_class: sourceClassOfSurvivor(sv),
    })))) {
      for (const part of backgroundTopics) notResearched.push({ part, reason: 'uncorroborated_social' })
      backgroundTopics = []
    }
    if (backgroundTopics.length > 0) {
      // ENG-890 follow-up — each background part, searched AFTER the main search on what it left of
      // the same budget (PR #1247 review, finding 1; the parts share that remainder first-come): its
      // own query, already anchored to the piece's subject, judged against ITSELF so the relevance
      // judge and the excerpt window read the founding story rather than every part's words at once,
      // with NO date window (the operator's "latest" bounds the news, never the history), under the
      // same deadline. A part the budget leaves nothing for is left out and said (below), never a 503.
      backgroundResults = await Promise.all(backgroundTopics.map((part, index) => findVerifiedResearchSources(
        part,
        part,
        fetchBudget,
        'evergreen',
        { requestedDays: null, effectiveDays: null, timezone: recencyTimezone, now, ladderCeilingDays: null },
        params.deadlineAt,
        Math.max(1, shares.get(index) ?? 0),
        undefined,
        researchAttribution,
      )))
      // Ranked as the evergreen searches they are, then woven with the main search's list so the ONE
      // cut below keeps a share of every part. Coverage is decided after that cut.
      const backgroundRanking = { posture: 'evergreen' as const, effectiveDays: null, now, declaredOutlets }
      const rankedBackground = backgroundResults.map((result) => rankSearchedSurvivors(result.verified, backgroundRanking))
      const lists = [
        { origin: MAIN_SEARCH, list: rankedSearched },
        ...rankedBackground.map((list, index) => ({ origin: index, list })),
      ]
      const { woven, origins } = interleaveSearchedSurvivors(
        weaveOrder.map((origin) => lists.find((entry) => entry.origin === origin)!),
      )
      searchedSurvivors = woven
      pageOrigins = origins
      backgroundAudit = backgroundTopics.map((part, index) => ({
        topic: part,
        dropped: [
          ...backgroundResults[index].quality.dropped,
          ...undatedDropRecords(backgroundResults[index].verified, backgroundRanking),
        ],
        sources: researchRecencySourceRecords(rankedBackground[index]),
      }))
    }
  }

  // The ONE cited set (R2). Cut here, before synthesis, so the writer and the publish gate see the
  // SAME sources — not just the same string per source. Pinned sources pass through in paste order
  // and searched ones fill what remains (ENG-176 KTD7). See {@link selectCitedSurvivors}.
  const survivors = selectCitedSurvivors(searchedSurvivors, pinned)
  // ENG-890 follow-up (PR #1247 review, round 1 findings 3 and 12, round 2 findings 1, 5 and 7, round 3
  // finding 7) — every background part must reach the cited set: a page is counted for EVERY search that
  // found it, pasted or searched. Each uncovered part keeps its OWN reason:
  // - its search reached no provider, or its judge was down with no verdict → the retryable outage;
  // - it found nothing verifiable → the call fails for that part (reword or drop it);
  // - the budget left it nothing (the main search runs first, so a retry would fail the same way) → the
  //   main research is KEPT and the part is listed as not researched, never a futile "try again".
  if (backgroundTopics.length > 0) {
    const covered = new Set<number>()
    for (const sv of survivors) {
      for (const origin of pageOrigins.get(sv.finalUrl || sv.candidate.url) ?? []) covered.add(origin)
    }
    const uncoveredIndexes = backgroundTopics.flatMap((_, index) => (covered.has(index) ? [] : [index]))
    if (uncoveredIndexes.length > 0) {
      const learnedNothing = uncoveredIndexes.some((index) => {
        const result = backgroundResults[index]
        if (!result) return false
        return result.providerAnswered === false || (result.judgeOutage === true && !result.hadDefinitiveVerdict)
      })
      if (learnedNothing) return outageResult()
      const outOfBudget = (index: number) => {
        const result = backgroundResults[index]
        return Boolean(result?.window.stoppedEarly && result.judgedCount === 0)
      }
      const nothingFound = uncoveredIndexes.filter((index) => !outOfBudget(index)).map((index) => backgroundTopics[index])
      const outOfTime = uncoveredIndexes.filter(outOfBudget).map((index) => backgroundTopics[index])
      if (nothingFound.length > 0) {
        return {
          ok: false,
          reason: 'background_uncovered',
          error: backgroundUncoveredMessage(nothingFound, { outOfTime }),
          status: 422,
        }
      }
      for (const part of outOfTime) notResearched.push({ part, reason: 'out_of_time' })
      backgroundTopics = backgroundTopics.filter((_, index) => covered.has(index))
    }
  }
  // The SAME question the publish gate asks, asked early enough for the operator to hear the answer
  // while they can still act on it — so it CALLS the gate's predicate rather than mirroring it. The
  // mirrored copy was already drifting: it negated the raw host check, which answers "not
  // social" for anything it cannot parse, so an unparseable URL counted as corroboration here while
  // `isCorroboratingUrl` (which this PR added the protocol check to, for exactly that reason) refused
  // it at the gate. Two answers to one question, and the warning was the permissive one.
  // PR #1247 review, round 3 finding 2 — only the pasted pages and the corroboration (main) search's
  // pages can corroborate: a page found only by a background part is never counted.
  const pinnedIdentities = new Set(pinned.map((sv) => sv.finalUrl || sv.candidate.url))
  const corroborating = survivors.filter((sv) => {
    const identity = sv.finalUrl || sv.candidate.url
    const origins = pageOrigins.get(identity)
    return pinnedIdentities.has(identity) || !origins || origins.has(MAIN_SEARCH)
  })
  const socialOnly =
    survivors.length > 0 &&
    // ENG-568 — the class travels with the URL here, or this warning and the publish gate would
    // answer the same question differently: the gate reads `content_outputs.sources`, which carries
    // `source_class`, so a video-only set would be flagged at publish while the chat said nothing.
    !hasNonSocialSource(corroborating.map((sv) => ({
      url: sv.finalUrl || sv.candidate.url,
      source_class: sourceClassOfSurvivor(sv),
    })))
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
  const synthesisInput = buildSynthesisInput(subject, survivors, operatorRequest, backgroundTopics)

  const synthesisPrompt = topicSynthesisPrompt(subject, posture, { exactTitle: !subjectDerived, backgroundTopics })
  const synthesize = (systemPrompt: string, overrides: { timeout?: number; maxRetries?: number; tag?: string } = {}) => callOpenRouter(systemPrompt, synthesisInput, {
    temperature: 0.4,
    maxTokens: 2048,
    // Deadline safety: this runs under a 120s route AFTER verifySources (~60s worst case). The
    // default 180s timeout + default retries could blow the route budget, so cap synthesis well
    // under it. Deeper deadline-threading into verifySources is a separate follow-up.
    timeout: SYNTHESIS_TIMEOUT_MS,
    tag: 'research.synthesis',
    attribution: researchAttribution,
    // ENG-848 — GPT-6 Sol, thinking off: half the time and far fewer unsupported claims.
    ...RESEARCH_SYNTHESIS_SETTINGS,
    ...overrides,
  })
  let synthesizedArticle = await synthesize(synthesisPrompt)

  // ENG-915 — an article written about its SOURCES ("Latest Supplied Figures Cover Saudi Bilateral
  // Flows") grounds every writer downstream in the gap, and the deck comes back about what the
  // sources do not say. The sources still support a story, so this is no refusal: the article is
  // asked for ONCE more, about what they report — ONE attempt, inside what is left of the caller's
  // clock. A retry that fails, still narrates or comes back "No sources on…" leaves the first draft;
  // the slide and caption checks after the writer still catch the wording. Evergreen keeps the topic
  // as its title (below), so only its Overview is read there. A first draft that is an ABSENCE report
  // is never retried: the ENG-443 guard below refuses it, and a retry told "write what the sources DO
  // report" would turn off-topic sources into a story filed under this topic.
  const titleKept = subjectDerived || posture !== 'evergreen'
  if (synthesizedArticle && synthesizedArticle.length >= 100) {
    const remainingMs = params.deadlineAt + CALLER_TAIL_RESERVE_MS - AFTER_SYNTHESIS_RESERVE_MS - Date.now()
    if (needsNarrationRetry(synthesizedArticle, { titleKept }) && remainingMs >= NARRATION_RETRY_MIN_MS) {
      const retried = await synthesize(synthesisPrompt + NARRATED_SOURCES_RETRY, {
        timeout: Math.min(SYNTHESIS_TIMEOUT_MS, remainingMs),
        maxRetries: 1,
        tag: 'research.synthesis.renarrate',
      }).catch((err: unknown) => {
        console.warn('[research-topic] narrated-sources retry failed:', err instanceof Error ? err.message : err)
        return null
      })
      if (keepNarrationRetry(retried, { titleKept })) synthesizedArticle = retried!
      else console.warn('[research-topic] article still narrates its sources after one retry:', synthesisParts(synthesizedArticle).title.slice(0, 120))
    }
  }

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
  // ENG-781 — a derived subject is never forced as the H1 (a video title or a page's opening line
  // makes a poor headline); the article's own H1 wins, the subject is the fallback.
  const articleTitle = subjectDerived
    ? (titleMatch ? titleMatch[1].trim() : subject)
    : posture === 'evergreen' ? topic : (titleMatch ? titleMatch[1].trim() : topic)
  /**
   * ENG-443 — refuse an article that is about the SEARCH rather than the subject.
   *
   * Placed here deliberately: after the title exists, before the `news` insert. The four rows on
   * production that motivated this each carried FIVE verified sources, so `survivors.length === 0`
   * above never fired and no source-count guard ever could. Retrieval worked; relevance did not,
   * and the synthesiser honestly said so.
   *
   * The synthesis is already paid for at this point. Refusing wastes that spend, which is the
   * correct trade: a persisted absence report is a permanent falsehood in the library, and since
   * ENG-336 made the library a first hop it can now be handed back to an operator as a story.
   *
   * Evergreen keeps the operator's topic as its H1 by construction (see `articleTitle` above), so
   * the check cannot fire there — it only ever reads a title the model chose.
   */
  // ENG-915 — the synthesis prompt asks for "# No sources on <topic>" when no source is about the
  // topic at all, whatever its title rule says. Evergreen's H1 is the topic by construction, so the
  // model's own H1 is read for that one phrase only (an evergreen topic such as "Research gap in
  // malaria vaccines" would trip the wider patterns).
  const modelTitle = titleMatch ? titleMatch[1].trim() : ''
  if (looksLikeAbsenceReport(articleTitle) || (modelTitle !== articleTitle && NO_SOURCES_TITLE.test(modelTitle))) {
    console.warn('[research-topic] refusing an absence report:', articleTitle.slice(0, 120))
    return {
      ok: false,
      reason: 'absence_report',
      error: absenceReportMessage(topic),
      status: 422,
    }
  }

  const summary = synthesisParts(synthesizedArticle).overview.slice(0, 300)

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
        // ENG-998 — which reader produced this excerpt, when it was not our own direct fetch.
        ...(sv.readVia ? { reader: sv.readVia } : {}),
        // ENG-276 R7/KTD7 — the structured label, on the row rather than folded into `source_name`.
        //
        // NOT `source_name: "Reuters (press release)"`. Three reasons, and each is a real consumer:
        // `source_name` renders VERBATIM in the reader-facing citation chip; the claim-check judge
        // weighs it as outlet IDENTITY when matching attributions (`considerSourceLabels`), so a
        // parenthetical would corrupt the match; and a string suffix cannot be read by anything
        // programmatically. Omitted entirely for ordinary reporting, so a legacy row and an
        // unlabelled new row parse identically — absent-field semantics, not a migration.
        ...(sourceClassOfSurvivor(sv) ? { source_class: sourceClassOfSurvivor(sv) } : {}),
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
    // ENG-276 KTD7 — EMITTED, not merely declared. The schemas downstream mark `source_class`
    // optional (a legacy row legitimately has none), so a producer that omits it fails SILENTLY: the
    // field simply never reaches the agent or the chat chip while every schema claims to carry it.
    // The durable-parity twin is `citationOnlySource` in `effects/handlers/content.ts`; the two must
    // emit the same fields or one runtime path shows a label the other does not.
    ...(s.source_class ? { source_class: s.source_class } : {}),
    ...(pinnedUrlSet.has(s.url) ? { pinned: true as const } : {}),
  }))

  // ── Step 3: persist as a `news` source article ──
  // Persist FIRST, then backfill the source hero photo below. The source-image cascade can take real
  // wall-clock (bounded, but still seconds), and this runs inside a request with a serverless ceiling
  // (e.g. POST /api/search/topic, maxDuration=120). Saving the just-synthesized article before the
  // cascade guarantees a slow/hostile source set can never strand the paid LLM work unsaved.
  const newsId = crypto.randomUUID()
  const safeId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)

  /**
   * ENG-336 — verify the library-provenance claim rather than recording it.
   *
   * Only runs when the agent named an article AND URLs were actually pinned, so a plain topic search
   * never pays for the lookup. Everything about it fails toward `user_url`: a missing row, a read
   * error, or a pinned URL that is not among that article's sources all leave the value exactly as it
   * was before this change. The claim is only honoured when at least one pinned URL is demonstrably a
   * source of the named article — which is true by construction when the agent really did chain from
   * `search_articles`, and false when it guessed.
   */
  let pinnedProvenance: 'user_url' | 'library_url' = 'user_url'
  if (sourceUrls.length > 0 && fromLibraryArticleId) {
    const { data: libraryRow, error: libraryError } = await params.serviceClient
      .from('news')
      .select('sources')
      .eq('news_id', fromLibraryArticleId)
      .maybeSingle()
    if (libraryError) {
      // Provenance is a metric; a failed read must never cost the operator their article.
      console.warn('[research-topic] library provenance lookup failed:', libraryError.message)
    } else if (libraryRow) {
      const librarySourceUrls = new Set(normalizeSources(libraryRow.sources).map((s) => s.url))
      if (sourceUrls.some((u) => librarySourceUrls.has(u))) pinnedProvenance = 'library_url'
    }
  }

  // ENG-442 — computed here rather than at the top of the call so a run that never reaches the
  // insert (a refused pinned read, an empty window) does not pay for an embedding it will not store.
  // ENG-781 — a run whose subject was derived from a pasted link is never a reuse candidate: its
  // `search_keyword` is not the operator's ask, so keying the cache on either string would match
  // the wrong things. No embedding, `research_cacheable` false, nothing to spend.
  // ENG-890 follow-up — nor is an article with background parts: it answers a composite ask, and a
  // later ask on the main topic alone should get its own search, not this one's extra sections.
  // ENG-1218 (review round 1) — nor a pasted-only article: it was never corroborated, so a later ask
  // for the same link without the rule must get its own search.
  const topicEmbedding = subjectDerived || backgroundTopics.length > 0 || pastedSourcesOnly ? null : await embedResearchTopic(topic)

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
    source_type: sourceUrls.length > 0 ? pinnedProvenance : 'user_topic',
    publisher_id: params.userId,
    // ENG-781 — the PROTECTED TOPIC every generation stage keeps (`protectedTopicContext` in
    // pipeline.ts reads this column first). For a derived run it is the article's own headline,
    // never the placeholder the model typed before reading the link.
    // ENG-890 follow-up (PR #1247 review, finding 2) — the MAIN topic only, whatever background was
    // researched: this is the run's protected topic, an evergreen article's exact title and the
    // library card's. The background parts are recorded in `research_recency.background`.
    search_keyword: subjectDerived ? articleTitle : topic,
    // ENG-890 follow-up (PR #1247 review, round 2 finding 13) — the background parts this article was
    // researched with, as CONTENT the later stages may read (the deck's arc): never in the advisory
    // `research_recency` audit, which no reader may act on (ENG-335 R10).
    ...(backgroundTopics.length > 0 ? { article_detail_json: { background_topics: backgroundTopics } } : {}),
    research_posture: posture,
    // ENG-442 — what makes this row reusable later.
    //
    // `research_cacheable` is the CLASSIFIER'S verdict on this topic, stored because the measured
    // rule disqualifies a pair when either side is a sweep or a beat: the incoming ask is classified
    // in app code, but the candidates have to be filtered in SQL.
    //
    // The AND with a non-null embedding is not redundant belt-and-braces. A row flagged cacheable
    // with no embedding is invisible to `find_reusable_research` anyway (it requires both), so
    // letting the flag disagree with reality would leave a column that says "reusable" about rows
    // that never can be — exactly the kind of quietly-false field an audit later trusts.
    client_workspace_id: params.workspaceId ?? null,
    research_topic_embedding: topicEmbedding,
    research_cacheable: topicEmbedding !== null && isResearchCacheable(topic),
    // ENG-335 R10/KTD6 — the audit record: the window this run searched under plus every searched
    // source's component scores and the provider's own ordering position.
    //
    // ITS OWN COLUMN, never inside `news.sources`. Three separate layers would eat it there: the
    // `normalizeSources` whitelist silently drops unknown keys on the copy into
    // `content_outputs.sources`, `message-store.ts`'s strict source schema THROWS on them, and
    // `pipeline.ts` stringifies `news.sources` straight into generation prompts — so a score would
    // reach the writer as if it were evidence.
    //
    // ADVISORY BY CONSTRUCTION: nothing may gate on this column. It exists so ENG-338 can run its
    // ranking study on real production data, and so any citation's position can be explained after
    // the fact.
    research_recency: {
      window: {
        requested_days: windowOutcome.requestedDays,
        effective_days: windowOutcome.effectiveDays,
        widened: windowOutcome.widened,
        newest_source_date: windowOutcome.newestSourceDate,
        posture,
        forced_news: forcedNews,
      },
      sources: researchRecencySourceRecords(rankedSearched),
      // ENG-276 R6/KTD8 — every removal this run made, as a third top-level key.
      //
      // WRITING HERE IS SANCTIONED, and the distinction matters. The advisory-flag convention
      // (`docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`)
      // constrains READS of this column — no gate may ever branch on it — not writes to it. The
      // column exists so a run can be explained after the fact, and "which sources were removed, and
      // why" is precisely that.
      //
      // Page text NEVER enters this record: url, provider and a closed reason enum only. The matched
      // paid-placement phrase stays in the server log, where it explains a block to an engineer
      // without persisting attacker-influenced text to a row that ships to a browser.
      dropped: qualityOutcome.dropped,
      // ENG-890 follow-up — each background part: what was searched and what its own search dropped
      // and ranked, kept apart from the main search's record above. Advisory like the rest of it.
      ...(backgroundAudit.length > 0 ? { background: backgroundAudit } : {}),
    },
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
      recency: {
        requested_days: windowOutcome.requestedDays,
        effective_days: windowOutcome.effectiveDays,
        widened: windowOutcome.widened,
        newest_source_date: windowOutcome.newestSourceDate,
        posture,
        forced_news: forcedNews,
      },
      // ENG-276 R8/R11 — the gate's report, built from the SAME `qualityOutcome` the persisted audit
      // was written from, so the operator-facing count and the queryable row cannot disagree.
      //
      // `final_searched_count` is `rankedSearched.length`, deliberately: that is the array the cut
      // reads, so it is post-gate AND post-R9-undated-drop. Counting `searchResult.verified` instead
      // would report sources the article does not have. With background parts it stays the MAIN
      // search's count (the parts' own records are in `research_recency.background`), so the turn's
      // thinness and widen state never read a background part's search as the operator's.
      source_quality: {
        dropped_count: qualityOutcome.dropped.length,
        reasons: Array.from(new Set(qualityOutcome.dropped.map((d) => d.reason))),
        refill_ran: qualityOutcome.refillRan,
        refill_skipped_no_budget: qualityOutcome.refillSkippedNoBudget,
        final_searched_count: rankedSearched.length,
      },
      // ENG-890 follow-up — the main search's share when background parts took the rest, so "thin"
      // is measured against what the main search was asked to find.
      search_fill_target: mainFillTarget,
      pinned_urls: pinned.map((sv) => sv.candidate.url),
      ...(pinnedThin.length > 0 ? { thin_urls: pinnedThin } : {}),
      ...(unreadUrls.length > 0 ? { unread_urls: unreadUrls } : {}),
      ...(socialOnly ? { unverified_reason: 'social_only' as const } : {}),
      ...(notResearched.length > 0 ? { background_not_researched: notResearched } : {}),
    },
  }
}

/**
 * ENG-442 — rebuild a `ResearchedArticle` from a saved `news` row, or null if it cannot be rebuilt
 * HONESTLY.
 *
 * The null arm is the important one. `recency` and `source_quality` are on the success contract
 * because the agent has to be able to answer "how far back did you look?" and "did you filter
 * anything out?" on a follow-up turn — so a reused article that made those numbers up would be worse
 * than no cache at all, and would be undetectable. A row whose `research_recency.window` predates
 * ENG-335 (45% of the last 90 days' rows, 0% of new ones) therefore is not reusable, and the caller
 * researches instead.
 *
 * The one field this run states about ITSELF rather than about the original is `refill_ran`, and
 * `false` is literally true: no search ran, so no refill ran. Everything else describes the run that
 * produced the article being served, which is the run whose sources the operator is being given.
 */
async function loadReusableArticle(
  serviceClient: SupabaseClient,
  newsId: string,
  sourceUrls: string[],
): Promise<ResearchedArticle | null> {
  const { data, error } = await serviceClient
    .from('news')
    .select('news_id, title, summary, deep_research_article, sources, research_recency')
    .eq('news_id', newsId)
    .maybeSingle()
  if (error || !data) return null

  const window = (data.research_recency as { window?: Record<string, unknown> } | null)?.window
  if (!window || typeof window.posture !== 'string') return null
  const audit = data.research_recency as {
    sources?: unknown[]
    dropped?: Array<{ reason: string }>
  }

  const stored = normalizeSources(data.sources)
  if (stored.length === 0) return null
  const pinnedSet = new Set(sourceUrls)
  // The SAME citation-only projection the fresh path returns (R22/R23): url/title/outlet/date and a
  // LENGTH, never the excerpt itself. Reuse must not become a second door through which fetched page
  // text re-enters the model context.
  const sources = stored.map((s) => ({
    url: s.url,
    title: s.title ?? '',
    source_name: s.source_name ?? '',
    ...(s.published_date ? { published_date: s.published_date } : {}),
    excerpt_chars: typeof s.excerpt === 'string' ? s.excerpt.length : 0,
    ...(s.source_class ? { source_class: s.source_class as SourceClass } : {}),
    ...(pinnedSet.has(s.url) ? { pinned: true as const } : {}),
  }))

  const dropped = Array.isArray(audit?.dropped) ? audit.dropped : []
  // VALIDATED against the closed enum rather than cast. `reasons` is a closed set on the success
  // contract and this one comes out of a jsonb column, so a legacy or hand-edited row could carry a
  // string the schemas downstream reject — `message-store.ts`'s strict source schema THROWS on one.
  // Filtering here costs an unrecognised reason its line in the report rather than the whole turn.
  const reasons = Array.from(new Set(dropped.map((d) => d.reason)))
    .filter((r): r is SourceDropReason => (SOURCE_DROP_REASONS as readonly string[]).includes(r))
  return {
    news_id: data.news_id,
    title: String(data.title ?? ''),
    summary: String(data.summary ?? ''),
    deep_research_article: String(data.deep_research_article ?? ''),
    sources,
    recency: {
      requested_days: (window.requested_days as number | null) ?? null,
      effective_days: (window.effective_days as number | null) ?? null,
      widened: window.widened === true,
      newest_source_date: (window.newest_source_date as string | null) ?? null,
      posture: window.posture === 'evergreen' ? 'evergreen' : 'current_news',
      forced_news: window.forced_news === true,
    },
    source_quality: {
      dropped_count: dropped.length,
      reasons,
      refill_ran: false,
      refill_skipped_no_budget: false,
      final_searched_count: Array.isArray(audit?.sources) ? audit.sources.length : 0,
    },
    search_fill_target: Math.max(0, MAX_CITED_SOURCES - sourceUrls.length),
    pinned_urls: sourceUrls,
    // ENG-176 U8 / ENG-568 — RECOMPUTED here, from the same persisted rows the publish gate reads.
    //
    // Reuse is not skipped for pinned URLs: a pasted-URL ask is matched on those URLs too. So the
    // SECOND time anyone asks for a piece from the same video, this rebuild is what the caller gets
    // — and without this line it came back with no `unverified_reason` at all, which reads as
    // "corroborated". The first ask was correctly unverified and the identical second one published
    // as verified fact. Everything needed is already in hand two statements above.
    ...(sources.length > 0 && !hasNonSocialSource(sources.map((src) => ({
      url: src.url,
      ...(src.source_class ? { source_class: src.source_class } : {}),
    })))
      ? { unverified_reason: 'social_only' as const }
      : {}),
  }
}

/**
 * ENG-442 — copy a workspace-mate's research under the requesting operator.
 *
 * Runs ONLY on a cross-operator hit, and exists because of the `news` privacy predicate rather than
 * for any editorial reason: `source_type = 'editorial' OR publisher_id = actor` is enforced in app
 * code with no RLS backstop, so an id whose `publisher_id` is someone else resolves to nothing on the
 * next read and the generation silently loses its sources. See the migration for the two alternatives
 * that were rejected.
 *
 * The copy carries the ORIGINAL's body and sources byte-for-byte — that identity IS the brand
 * consistency win, and any re-derivation here would reopen the gap it closes. What it does not carry
 * is the original's `research_topic_embedding` or `research_cacheable`: those are recomputed from
 * THIS operator's topic string, so the copy is matched on the words that produced it.
 *
 * Returns null on any write failure, which sends the caller to a real search — the same fail-toward-
 * research rule as everything else on this path.
 */
async function copyResearchForActor(
  serviceClient: SupabaseClient,
  article: ResearchedArticle,
  ctx: {
    userId: string
    workspaceId: string | null
    topic: string
    posture: ResearchPosture
    sourceUrls: string[]
    reusedFrom: string
  },
): Promise<ResearchedArticle | null> {
  const { data: original, error: readError } = await serviceClient
    .from('news')
    .select('sources, research_recency, image_scrape_url, category, "Geo region"')
    .eq('news_id', ctx.reusedFrom)
    .maybeSingle()
  if (readError || !original) return null

  const embedding = await embedResearchTopic(ctx.topic)
  const newsId = crypto.randomUUID()
  const safeId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)
  const { error: insertError } = await serviceClient.from('news').insert({
    id: safeId,
    news_id: newsId,
    title: article.title,
    summary: article.summary,
    deep_research_article: article.deep_research_article,
    category: original.category ?? 'Business',
    'Geo region': original['Geo region'] ?? 'Global',
    // The FULL persisted survivor shape from the original row, not the citation-only projection on
    // `article` — the publish-time claim check reads excerpts and hashes from here, and a copy
    // carrying only citations would be unpublishable.
    sources: original.sources,
    date: new Date().toISOString(),
    trending_velocity: 'medium',
    editor_approved: true,
    source_type: ctx.sourceUrls.length > 0 ? 'user_url' : 'user_topic',
    publisher_id: ctx.userId,
    client_workspace_id: ctx.workspaceId,
    search_keyword: ctx.topic,
    research_posture: ctx.posture,
    research_recency: original.research_recency,
    research_topic_embedding: embedding,
    research_cacheable: embedding !== null && isResearchCacheable(ctx.topic),
    research_reused_from: ctx.reusedFrom,
    image_scrape_url: original.image_scrape_url ?? null,
  })
  if (insertError) {
    console.warn('[research-topic] reuse copy failed, researching fresh:', insertError.message)
    return null
  }
  return { ...article, news_id: newsId }
}

/**
 * The topic's meaning fingerprint for the reuse index (ENG-442), or null.
 *
 * Null is a supported permanent state, not a gap to close: `find_reusable_research` requires the
 * column to be non-null, so an embedding outage costs future reuse of this row and can never cause a
 * wrong one. It must therefore never fail the research call that produced the article.
 */
async function embedResearchTopic(topic: string): Promise<string | null> {
  if (!isResearchCacheable(topic)) return null
  try {
    const vec = await generateEmbedding(topic.trim(), 'embed.research-cache-store')
    // pgvector's text input form. PostgREST sends this straight through to the `vector` column.
    return JSON.stringify(vec)
  } catch (err) {
    console.warn('[research-topic] topic embedding failed (non-fatal):', (err as Error).message)
    return null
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
  failures: Array<{ url: string; reason: OperatorReadFailureReason }>,
  succeeded: string[],
): string {
  /**
   * ENG-592 — `reason` is the typed code, and {@link PINNED_FAILURE_MESSAGES} is total over it, so
   * a new code is a compile error here rather than a silent `fetch_failed`. It was `Record<string,
   * string>` with a `??` fallback, which meant a code added anywhere in the taxonomy would have
   * described itself to the operator as "the site refused the request" — a sentence about a
   * network error, for a failure that was not one.
   */
  const lines = failures.map(
    // The `Record<OperatorReadFailureReason, string>` above makes a MISSING entry a compile error,
    // which is the real guard. The `??` stays as a runtime floor because totality is a compile-time
    // property only: a reason that arrives through an `as` cast, an injected `OperatorVideoReader`,
    // or a value read back from a durable record would otherwise render the literal string
    // "undefined" into a refusal a CLIENT reads. A vague sentence is a bad outcome; a broken one is
    // a different and worse thing.
    (f) => `- ${f.url} — ${PINNED_FAILURE_MESSAGES[f.reason] ?? 'that link could not be read.'}`,
  )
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
export const PINNED_FAILURE_MESSAGES: Record<OperatorReadFailureReason, string> = {
  invalid_url: 'that is not a URL I can fetch (only http and https on the standard ports).',
  blocked: 'that address is internal or private, so I will not fetch it.',
  social_host: 'that social platform does not let us read posts — paste the text instead.',
  fetch_failed: 'the site refused the request or returned an error.',
  not_html: 'that link is not a web page (it looks like a file or a media asset).',
  too_large: 'the page is too large to read safely.',
  // ENG-592 — NOT a fact about this page. The page was within its own limit and was abandoned
  // because other sources in the same request had already spent the shared reading allowance.
  // Saying "too large" here sent a production investigation at the wrong number for a day.
  batch_budget_spent: 'I ran out of reading allowance on the other sources in this request before '
    + 'I finished that one — the page itself is fine. Ask again with fewer links.',
  timeout: 'the site did not respond in time.',
  empty_body: 'the page loaded but had no readable article text (it may need JavaScript or a login).',
  off_topic: 'the page had no usable article text.',
  judge_failed: 'the page could not be assessed.',
  fan_out_exceeded: 'too many links in one request for it to be read.',
  unsupported_target: 'that page is not publicly readable — paste the text or send a screenshot.',
  video_too_long: 'that video is longer than the 2½-hour limit for watching a YouTube video, so it was not '
    + 'read. Nothing was charged for it.',
  not_configured: `${SOCIAL_READ_UNCONFIGURED} Nothing was charged for a backup read.`,
  // ENG-577 — we watched it; there was simply nothing written or spoken in it. Deliberately does NOT
  // mention JavaScript, a login, or the page failing to load: no page was fetched, the watch
  // succeeded, and a refusal that describes the wrong event sends the agent off retrying a fetch
  // that never happens.
  safety_blocked: 'the video model\'s safety filter blocked that video, twice — nothing was read. Try '
    + 'again in a minute, or attach the file instead of the link.',
  // ENG-998 — both readers were tried. Says so, and names the two next moves that work: the text,
  // or the same story from a site we can read. Never "I'll search for it" (KTD3).
  blocked_both_readers: 'the site blocked our reader, and the backup reader couldn’t open it either. '
    + 'Paste the article text, or send a link to the same story on another site.',
  // ENG-998 fix-up — the page answered with a paywall, sign-in or cookie screen (or scrambled text)
  // instead of the article. Same two next moves as above; never a search (KTD3).
  barrier_page: 'the page showed a paywall, a sign-in or a cookie screen instead of the article, so there '
    + 'was nothing to read. Paste the article text, or send a link to the same story on another site.',
  backup_read_unfinished: 'the site blocked our reader, and the backup reader did not finish in time, so I '
    + 'stopped rather than pay for a second try. Ask again in a minute, or paste the article text.',
  empty_video: 'I read that post and it has no words in it — no speech, no caption and no text '
    + 'on screen — so there is nothing in it to quote or cite. I can still describe what is in it; '
    + 'to write a piece from it, give me a source that has words.',
}
