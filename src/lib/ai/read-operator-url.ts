/**
 * Operator-trust source reader (ENG-176 U1).
 *
 * ── What this is for ──
 * When an operator pastes a URL into workspace chat they are making an editorial decision about
 * provenance. Until ENG-176 the platform honoured almost none of them: 13 of 13 news-article pastes
 * were silently discarded, a search query was invented from the URL, and the piece cited whatever
 * retrieval happened to find — once `google.com` and a different outlet, on a named living person's
 * cancer diagnosis. This module is the "read what the operator actually pasted" half of the fix.
 *
 * ── Why it is not a second reader ──
 * It reuses `fetchSourcePage` — the verifier's own fetch → validate → extract path — and returns the
 * same {@link VerifiedSource} shape, so nothing downstream can tell an operator-pinned source from a
 * searched one (KTD13). Corpus parity with the publish-time claim check is a property of THAT path:
 * the same bytes, the same cap, the same extraction, the same hash, the same `EXCERPT_VERSION`. A
 * parallel reader would have to re-earn all of it and would drift the first time either side changed.
 *
 * ── The two deliberate differences from the search path ──
 *
 *  1. THE EXCERPT IS SELECTED AGAINST THE PAGE'S OWN SUBJECT (KTD26). `selectRelevantExcerpt` scores
 *     windows by overlap with the caller's topic and keeps the earliest start on ties, which
 *     verify-sources.ts itself calls "the right default when nothing matches". On the search path the
 *     topic IS the page's subject, so that works. On this path the caller's string is the operator's
 *     instruction — "write a how-to at a grade 10 reading level" — which is about FORMAT: its terms
 *     appear nowhere in the article body, every window scores zero, and the excerpt collapses to a
 *     head slice. A head slice of a news template is menus and bylines: exactly the page-chrome
 *     evidence ENG-135 exists to stop, reintroduced through a different door. So the subject line is
 *     the page's own `<h1>`, falling back to `<title>`, falling back to accepting the head slice and
 *     reporting the source {@link OperatorReadSuccess.thin}.
 *
 *  2. THE LLM RELEVANCE JUDGE IS SKIPPED (KTD26). Its job on the search path is filtering retrieval
 *     filler — "does this page substantiate the topic". An operator who pastes a URL has asserted
 *     relevance, so there is no filler to filter, and judging a page against its own headline would
 *     be vacuous. Skipping it also removes a failure mode that would be indefensible here: the judge
 *     FAILS CLOSED on `judge_failed`, so a provider outage would refuse the operator's own URL and,
 *     under KTD3, produce no content — an outage wearing the mask of "we could not read your link"
 *     (AE15). The evidence contract is untouched and the publish-time claim check still judges
 *     whether the shipped body is grounded in the excerpt, so the real gate is unweakened.
 *
 * ── What is NOT relaxed ──
 * The SSRF boundary, per-hop redirect validation, final-port revalidation, the byte cap, the batch
 * budget, the timeout race and the `not_html` rejection all still apply (R20). `extractSocialViaGemini`
 * in `src/lib/net/extract-text.ts` answers from Gemini's own memory of a brand's social presence; for
 * a post that is fabrication, and nothing reachable from this module may import it (R19/KTD23 — a
 * module-graph test asserts it).
 *
 * Plan: docs/plans/2026-07-25-006-fix-eng176-pasted-url-source-fidelity-plan.md (U1).
 */

import { createHash } from 'node:crypto'
import {
  fetchSourcePage,
  createByteBudget,
  selectRelevantExcerpt,
  EXCERPT_VERSION,
  VERIFY_CONCURRENCY,
  type RejectionReasonCode,
  type VerifiedSource,
  type FetchedSourcePage,
} from '@/lib/ai/verify-sources'
import { EXCERPT_MAX_CHARS, MAX_PINNED_SOURCES } from '@/lib/content/source-budget'
import type { WebSource } from '@/lib/ai/research-topic'

/**
 * The support score stamped on a pinned survivor. `VerifiedSource.score` is the JUDGE's bounded
 * integer, and no judge runs here (KTD26) — the operator's paste is the relevance assertion, so this
 * is the top of that scale by construction. Nothing ranks on it (`selectCitedSurvivors` preserves
 * paste order and persistence never writes it); it exists so the two origins share one shape.
 */
export const OPERATOR_SOURCE_SCORE = 10

/**
 * Hard bound on outbound fetches ONE research call may make on this path (KTD25).
 *
 * `executeResearchTopic` is rate-limited at 5 calls/60s per user, which counts CALLS rather than
 * fetches — one call carrying ten pinned URLs, each following an outbound link (U3), is twenty
 * requests that the existing limit does not see at all. Derived from the pinned ceiling so it cannot
 * drift away from it: every pinned URL, plus one followed destination each.
 */
export const MAX_OPERATOR_FETCHES = MAX_PINNED_SOURCES * 2

/** Why a pinned read produced nothing. The verifier's taxonomy, plus this path's own two causes. */
export type OperatorReadFailureReason =
  | RejectionReasonCode
  /** The call asked for more outbound fetches than {@link MAX_OPERATOR_FETCHES} allows. */
  | 'fan_out_exceeded'
  /** A recognised host whose content is not publicly reachable at all (ENG-176 U2 — X Articles). */
  | 'unsupported_target'

export interface OperatorReadSuccess {
  ok: true
  /** The URL as the operator supplied it — the identity the turn gate and the operator both use. */
  url: string
  /** Indistinguishable in shape from a search-path survivor. */
  source: VerifiedSource
  /**
   * The page offered no `<h1>` and no `<title>`, so the excerpt is a head slice rather than a window
   * chosen against the page's own subject. METADATA ONLY (KTD21): reported to the operator, never
   * acted on. ENG-170 KTD5 rejected thinness thresholds and this does not reintroduce one — nothing
   * branches on this flag.
   */
  thin: boolean
  /** Excerpt length. Metadata only, on the same KTD21 terms as {@link thin}. */
  excerptChars: number
  /**
   * Outbound links found in the read content, for the one-hop follow (ENG-176 U3). Always empty for
   * an ordinary web page: only a social POST is a pointer whose destination is the story.
   */
  outboundLinks: string[]
}

export interface OperatorReadFailure {
  ok: false
  url: string
  finalUrl: string
  reason: OperatorReadFailureReason
  httpStatus: number | null
}

export type OperatorUrlRead = OperatorReadSuccess | OperatorReadFailure

export interface ReadOperatorUrlOptions {
  /** Caller abort, threaded into the shared fetch path. */
  signal?: AbortSignal
  /** Shared batch byte budget, so N pinned reads cannot each spend the full per-source cap. */
  budget?: ReturnType<typeof createByteBudget>
  /** Per-item fetch+dns timeout. Defaults to the verifier's. */
  timeoutMs?: number
  /**
   * Excerpt ceiling for this read. The per-source ALLOWANCE is applied later, once the size of the
   * whole cited set is known (U4) — reading at the ceiling here and slicing once at the cut keeps a
   * single place where the persisted string is decided.
   */
  maxExcerptChars?: number
}

/** A readable host label from a URL, mirroring the research path's `sourceNameFromUrl`. */
function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'Web'
  }
}

/**
 * Turn a fetched page into a survivor, choosing the excerpt window against the page's OWN subject.
 *
 * Shared with the U2 adapter path (a post's text arrives here as `page.text` with the author as the
 * subject line), so there is one place where a pinned excerpt is decided, hashed and version-stamped.
 */
export function pinnedSurvivorFromPage(
  originalUrl: string,
  page: FetchedSourcePage,
  opts: { maxExcerptChars?: number; publishedDate?: string; outletLabel?: string } = {},
): { source: VerifiedSource; thin: boolean; excerptChars: number } {
  const maxChars = opts.maxExcerptChars ?? EXCERPT_MAX_CHARS

  // KTD26: the page's own statement of its subject, never the operator's instruction. `headline`
  // first (the article's `<h1>`), then the document `<title>`.
  const subject = page.headline || page.docTitle
  const excerpt = selectRelevantExcerpt(page.text, subject, maxChars)
  const excerptHash = createHash('sha256').update(excerpt).digest('hex')

  const candidate: WebSource = {
    title: page.headline || page.docTitle || hostLabel(page.finalUrl || originalUrl),
    url: originalUrl,
    source_name: opts.outletLabel || hostLabel(page.finalUrl || originalUrl),
    ...(opts.publishedDate ? { published_date: opts.publishedDate } : {}),
  }

  return {
    source: {
      candidate,
      finalUrl: page.finalUrl,
      excerpt,
      excerptHash,
      excerptVersion: EXCERPT_VERSION,
      score: OPERATOR_SOURCE_SCORE,
    },
    // A page with neither an `<h1>` nor a `<title>` gave us no subject to score windows against, so
    // the excerpt fell back to the head slice. Reported, never acted on.
    thin: !subject,
    excerptChars: excerpt.length,
  }
}

/**
 * Read ONE operator-supplied URL. Never throws — every failure is a typed refusal, because under KTD3
 * an unreadable URL must produce a refusal that NAMES what failed, not an exception and not a
 * fallback to searching the topic.
 */
export async function readOperatorUrl(
  url: string,
  opts: ReadOperatorUrlOptions = {},
): Promise<OperatorUrlRead> {
  const fetched = await fetchSourcePage(url, {
    signal: opts.signal,
    budget: opts.budget,
    timeoutMs: opts.timeoutMs,
    // U1 ships NO trust-boundary change: an operator-pasted social host is refused here exactly as a
    // searched one is. The per-candidate exemption arrives in U9 (PR 2), where it can be reviewed on
    // its own diff alongside the corroboration rule that governs it.
  })

  if (!fetched.ok) {
    return {
      ok: false,
      url,
      finalUrl: fetched.rejected.finalUrl,
      reason: fetched.rejected.reason,
      httpStatus: fetched.rejected.httpStatus,
    }
  }

  const { source, thin, excerptChars } = pinnedSurvivorFromPage(url, fetched.page, {
    maxExcerptChars: opts.maxExcerptChars,
  })
  return { ok: true, url, source, thin, excerptChars, outboundLinks: [] }
}

/**
 * Read a batch of operator URLs through a BOUNDED pool.
 *
 * Two separate bounds, because they answer different questions (KTD25): {@link MAX_OPERATOR_FETCHES}
 * bounds how many outbound requests one call may make at all, and `VERIFY_CONCURRENCY` bounds how
 * many run at once. The existing `research:topic` rate limit sees neither — it counts calls.
 *
 * Order is preserved: the result array is index-aligned with `urls`, which is what makes "pinned in
 * paste order" (R9) a property of the data rather than of a later sort.
 */
export async function readOperatorUrls(
  urls: string[],
  opts: ReadOperatorUrlOptions = {},
): Promise<OperatorUrlRead[]> {
  if (urls.length === 0) return []

  const budget = opts.budget ?? createByteBudget()
  const results: OperatorUrlRead[] = new Array(urls.length)

  // Anything past the fan-out bound is REFUSED AND NAMED, never silently dropped (R17).
  const admitted = Math.min(urls.length, MAX_OPERATOR_FETCHES)
  for (let i = admitted; i < urls.length; i++) {
    results[i] = {
      ok: false,
      url: urls[i],
      finalUrl: urls[i],
      reason: 'fan_out_exceeded',
      httpStatus: null,
    }
  }

  let next = 0
  const worker = async () => {
    while (next < admitted) {
      const i = next++
      results[i] = await readOperatorUrl(urls[i], { ...opts, budget })
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(VERIFY_CONCURRENCY, admitted) }, worker),
  )

  return results
}
