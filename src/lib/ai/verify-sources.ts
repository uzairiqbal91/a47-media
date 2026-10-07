/**
 * Source verifier (U2) — the security-critical core of source verification.
 *
 * Given already-normalised candidate sources and the topic, this FETCHES each page ourselves,
 * judges (via the U11 grounded judge) whether the page substantiates the topic, and returns the
 * survivors — each with the judged excerpt + final URL — plus a TYPED reason for every rejection so
 * the "nothing survived" caller (U3/U6) can branch on machine-readable outcomes.
 *
 * ─── THREAT MODEL — every input here is hostile ───
 *
 * The candidate URLs come from a web search over an attacker-influenceable topic; the pages they
 * point at are fully attacker-controlled and are fed to a judge whose verdict GATES PUBLICATION.
 * Three properties hold that back:
 *
 *   1. We OWN the extraction path (KTD12). We do NOT call `extractText` from
 *      `src/lib/net/extract-text.ts`: that function silently routes Instagram/Facebook URLs to a
 *      Gemini prompt that answers from MODEL MEMORY — a verifier calling it would "verify" a social
 *      link against a hallucination. Our path has exactly one branch: fetch → confirm HTML
 *      content-type → cheerio text extract. Anything not `text/html`/`text/plain` is rejected as
 *      unverifiable, and the FINAL resolved host is checked against a suffix-matched social denylist
 *      as defence in depth (the content-type gate is the primary control).
 *
 *   2. The fetch is SSRF-hardened at connect time (KTD13). We reuse the audited `safeFetch`
 *      chokepoint (per-hop DNS revalidation + manual redirects) and additionally opt into its
 *      connect-time IP check, closing the DNS-rebinding window that a search-supplied domain can
 *      exploit. Ports are restricted to 80/443, bytes are capped WELL below the 5MB image ceiling on
 *      the STREAMING path (never after buffering) with a batch-wide budget, and the whole per-item
 *      fetch+dns is wrapped in a race — a caller `AbortSignal` does not cover `dns.lookup`.
 *
 *   3. The judge sees the BODY ONLY and FAILS CLOSED (KTD7/KTD14). The URL and outlet name are
 *      attacker-chosen and never reach the judge (that is `judgeGrounded`'s contract). A judge
 *      failure DROPS the source. After the pool, an OUTAGE is declared only when EVERY judged item
 *      returned the fail-closed sentinel (`failed: true`) — a genuinely unanimous verdict (all
 *      'supports' or all 'does_not_support') at temperature:0 is a real result, not an outage.
 *
 * Plan: historical implementation record in Git (U2).
 * Patterns followed: `src/lib/ingest/score-brand-asset.ts` (shared-cursor pool),
 * `src/lib/net/extract-text.ts` (streaming cap + cheerio strip), `src/lib/agent/read-image-url.ts`
 * (typed error code). Judging is NOT reimplemented — it goes through `judgeGrounded` (U11).
 */

import { createHash } from 'node:crypto'
import { safeFetch } from '@/lib/net/safe-fetch'
import { EXCERPT_MAX_CHARS } from '@/lib/content/source-budget'
import { SOCIAL_HOST_SUFFIXES, isSocialHost } from '@/lib/net/social-hosts'
import {
  judgeGrounded,
  type VerdictSchema,
  type GroundedVerdict,
} from '@/lib/ai/grounded-judge'
import { PAID_SCAN_HEAD_CHARS } from '@/lib/ai/source-quality'
import type { SourceClass } from '@/lib/content/sources'
import type { WebSource } from '@/lib/ai/research-topic'

// ── Tunables ────────────────────────────────────────────────────────────────────────────────────

/** Bounded worker pool — mirror `score-brand-asset.ts`. Eight concurrent 5MB buffers alongside an
 *  LLM client in one lambda is not affordable; four bounded workers is. */
export const VERIFY_CONCURRENCY = 4

/**
 * Per-source byte cap. Enforced on the streaming path, and now also up front against a declared
 * `content-length`.
 *
 * ⚠ THIS IS THE ONLY BODY BOUND ON THIS PATH. `MAX_URL_BODY_SIZE` (5 MB) is NOT a second ceiling
 * behind it: `safeFetch` returns the response without reading it, and the only enforcement of that
 * constant lives in `extract-text.ts`, which this module's own header refuses to call. An earlier
 * version of this comment cited it as the safety net this cap sits "well below", which would have
 * let a future raise past 5 MB feel bounded when nothing was bounding it.
 *
 * ⚠ RAISED FROM 1 MB, BECAUSE 1 MB SILENTLY DISQUALIFIED A WHOLE PUBLISHER.
 *
 * A body that streams past this cap is REJECTED, never truncated (see the read loop below, and the
 * reason it gives). For a SEARCHED candidate that is a quiet demotion. For a PINNED one — a URL the
 * operator or the morning run named — it is terminal: `pinned_read_failed` produces no piece at all,
 * because there is no honest way to cite a page we did not read.
 *
 * Measured 2026-09-09, on the article pages the morning run actually pinned:
 *
 *   Gulf News        1.64 MB, 1.65 MB   → over the old cap. REJECTED, every time.
 *   Khaleej Times    0.54 MB            → read, 3,999 chars extracted
 *   What's On Dubai  0.14 MB            → read, 4,000 chars extracted
 *
 * Every Gulf News pick A47 News ever made failed this way — five of five, against six of six
 * successes from every other publisher — and Gulf News is 55% of that workspace's candidate pool.
 * The client-visible symptom was "the run finished without producing a piece", which reads as a
 * glitch; the agent had in fact refused, correctly, for want of a source it could read.
 *
 * 1 MB was not a considered bound for a 2026 news page — it is roughly a third of what a mainstream
 * publisher now ships in markup, ads and inline JSON to deliver 4 KB of article text. The cap's real
 * job is stopping a gzip bomb or a multi-hundred-MB body, and 2.5 MB does that just as well.
 *
 * ⚠ THE MEMORY BOUND IS THE POOL, NOT THE BATCH. {@link VERIFY_CONCURRENCY} workers each buffer up
 * to this much, so peak buffered bytes is `VERIFY_CONCURRENCY × MAX_SOURCE_BYTES` = 10 MB — which is
 * the number that has to stay affordable beside an LLM client in one lambda.
 * {@link MAX_BATCH_BYTES} deliberately did NOT move with it; see there for why.
 */
export const MAX_SOURCE_BYTES = 2_500_000 // 2.5 MB

/**
 * Batch-wide byte budget for one research call, shared across the pool.
 *
 * ⚠ THIS TRACKS `VERIFY_CONCURRENCY × MAX_SOURCE_BYTES`, AND I GOT THAT WRONG TWICE BEFORE LANDING.
 *
 * First I raised it in lockstep on the reasoning "the batch should equal the pool's worst case",
 * which is a memory argument this number does not make. Then I reverted it to 4 MB on the reasoning
 * that it bounds WORK, not memory, and that raising it would make every search-path call fetch
 * proportionally more pages. That second reasoning is true as far as it goes and still missed the
 * interaction that decides the number:
 *
 *   `budget.used` is SHARED and charged per chunk, so when the pool can demand more than the batch
 *   allows (4 workers × 2.5 MB = 10 MB against 4 MB), workers reject each other. A 400 KB page —
 *   a sixth of the per-source cap, entirely readable — dies with `batch_budget_spent`
 *   because two siblings spent the allowance first. At the old 4 × 1 MB = 4 MB the two were exactly equal and a full
 *   concurrent round could always complete; leaving the batch behind made that starvation the
 *   normal case rather than the edge.
 *
 * So the two ARE related, through concurrency, and the honest bound is the product. The work-bound
 * worry that drove the revert is answered by the `content-length` pre-check instead: an over-cap
 * page is now refused at zero cost, so this budget is spent on pages we actually read rather than
 * on junk we were always going to throw away, and `MIN_VERIFY_MS` still bounds the search ladder by
 * time regardless.
 */
export const MAX_BATCH_BYTES = VERIFY_CONCURRENCY * MAX_SOURCE_BYTES // 10 MB

/** Per-item timeout covering fetch AND dns.lookup. `init.signal` does not cover `dns.lookup`, so the
 *  work is additionally wrapped in a race against this deadline (a hostile nameserver can stall the
 *  resolve indefinitely otherwise). */
export const PER_SOURCE_TIMEOUT_MS = 15_000

/**
 * Bounded excerpt of the JUDGED text persisted for the publish-time claim check (R23).
 *
 * The definition MOVED to `src/lib/content/source-budget.ts` in ENG-176 (with its full rationale) and
 * is re-exported here so every existing `import { EXCERPT_MAX_CHARS } from '@/lib/ai/verify-sources'`
 * is unchanged. It had to move because `src/lib/content/sources.ts` now derives its own cap from the
 * same budget and is reachable from client components, which cannot import this server-only module.
 *
 * Cost: ≈20KB per `content_outputs` row at the full cited set, and ≈20.2k of U8's 24k two-block judge
 * budget (which is why `buildVerifiedSet` budgets per source — see claim-check.ts).
 */
export { EXCERPT_MAX_CHARS }

/**
 * Carriage marker written onto every excerpt persisted by THIS version of the verifier (ENG-135 U3).
 * `checkClaims` skips the claim check entirely when no source carries `excerpt_v >= 2`, because a
 * pre-fix row's evidence is a head-500 chrome slice that U8 was never calibrated for and would block
 * forever. Bump this only if the persisted-evidence contract changes again.
 */
export const EXCERPT_VERSION = 2

/**
 * Minimum cleaned-text length a positive article-body candidate must reach before it beats the
 * whole-body fallback (ENG-135 U1). 600 ≈ three or four real paragraphs' worth of prose — high enough
 * that a stub `<article>` wrapping a teaser card or a share widget loses, low enough that a genuinely
 * short news brief still wins. BOTH failure directions are safe: too high and we fall back to today's
 * whole-body text, too low and we select a shorter-but-still-article element. Neither can produce an
 * `empty_body` rejection, because the fallback is the pre-ENG-135 output verbatim.
 */
const MIN_ARTICLE_CHARS = 600

/**
 * Ordered positive main-content selector chain (ENG-135 U1 / KTD1). The FIRST matched element whose
 * cleaned text reaches {@link MIN_ARTICLE_CHARS} wins; if none does, we return the stripped whole-body
 * text — exactly today's behavior, so no page can become unverifiable because of this chain.
 * Ordered most-specific first: a hand-marked article body beats `<main>`, which beats nothing.
 */
const ARTICLE_SELECTORS = [
  'article',
  '[itemprop="articleBody"]',
  '[class*="article-body"]',
  '[class*="story-body"]',
  'main',
] as const

/** Bound on how many elements per selector we probe — a hostile page can carry thousands of
 *  `<article>` cards, and we only need the first one that is actually long enough. */
const MAX_ARTICLE_CANDIDATES = 20

/**
 * Cap on the headline we carry back onto the extracted text. A headline is one line; anything longer
 * is a template abusing `<h1>`, and we are not going to let it spend the excerpt's budget.
 */
const MAX_HEADLINE_CHARS = 300

/**
 * Non-content nodes stripped before any text extraction. The ENG-135 additions (`aside`,
 * `[role="navigation"]`, and the menu/promo/teaser/related/subscribe/newsletter/paywall class
 * patterns) target the chrome that was poisoning the persisted excerpt. Kept deliberately
 * CONSERVATIVE — `[class*="related"]` and `[class*="promo"]` are the two most likely to over-match a
 * real newsroom template, which is why the whole-body fallback must stay provably reachable (see the
 * `reuters` negative control test).
 */
const REMOVE_SELECTOR = [
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'template',
  '[hidden]',
  'nav',
  'header',
  'footer',
  'aside',
  '[role="navigation"]',
  '[class*="cookie"]',
  '[id*="cookie"]',
  '[class*="menu"]',
  '[class*="promo"]',
  '[class*="teaser"]',
  '[class*="related"]',
  '[class*="subscribe"]',
  '[class*="newsletter"]',
  '[class*="paywall"]',
].join(', ')

const VERIFY_UA =
  'Mozilla/5.0 (compatible; A47-SourceVerifier/1.0; +https://a47media.com/bot)'

/**
 * The verdict schema the source judge answers against. Enum + bounded integer ONLY (no free-text
 * field a page could populate — KTD14). A CLOSED failure resolves to `does_not_support`/0, so a
 * judge error drops the source (KTD7).
 */
const VERIFY_VERDICT_SCHEMA: VerdictSchema = {
  verdicts: ['supports', 'does_not_support', 'unclear'],
  closedVerdict: 'does_not_support',
  minScore: 0,
  maxScore: 10,
  closedScore: 0,
}

/**
 * Social-host suffixes rejected on the FINAL resolved URL (KTD12 belt-and-braces).
 *
 * The list and its host test MOVED to `src/lib/net/social-hosts.ts` in ENG-176 so the class
 * derivation can read the SAME list (a host one side calls social and the other does not is the gap
 * either rule exists to close), and are re-exported here so every existing import path is unchanged.
 */
export { SOCIAL_HOST_SUFFIXES, isSocialHost }

// ── Public types ────────────────────────────────────────────────────────────────────────────────

/**
 * The typed rejection taxonomy (R7). U3 and U6 both read this — collapsing distinguishable failures
 * into one silently breaks the outage/no-survivors split, so keep each cause distinct.
 */
export type RejectionReasonCode =
  | 'invalid_url' // not a parseable http(s) URL, or a non-80/443 port
  | 'blocked' // SSRF rejection — private/reserved target (pre-connect or connect-time)
  | 'social_host' // final resolved host is on the social denylist
  | 'fetch_failed' // network error, or a non-2xx HTTP status
  | 'not_html' // content-type is neither text/html nor text/plain
  | 'too_large' // THIS page exceeded the per-source cap (rejected, not truncated)
  | 'batch_budget_spent' // this page fits; siblings in the same call spent the shared allowance
  | 'timeout' // the per-item fetch+dns race exceeded the deadline
  | 'empty_body' // fetched HTML/text but no extractable body text
  | 'off_topic' // the judge returned a real verdict that is not "supports"
  | 'judge_failed' // the judge threw / timed out / returned closed — FAIL CLOSED (KTD7)

/** Internal typed error carrying the rejection cause + the SSRF-relevant metadata for the R7 log. */
class SourceRejection extends Error {
  constructor(
    public readonly code: RejectionReasonCode,
    public readonly finalUrl: string,
    public readonly httpStatus: number | null,
    /** Bytes counted when a size limit rejected this read. See {@link RejectedSource.observedBytes}. */
    public readonly observedBytes?: number,
    /** The limit those bytes were measured against. See {@link RejectedSource.limitBytes}. */
    public readonly limitBytes?: number,
    /** Server-declared `content-length`, when THAT refused the page. See {@link RejectedSource.declaredBytes}. */
    public readonly declaredBytes?: number,
    /** Shared batch spend at rejection. See {@link RejectedSource.batchBytes}. */
    public readonly batchBytes?: number,
  ) {
    super(code)
    this.name = 'SourceRejection'
  }
}

/**
 * What `extractHtmlText` returns. `text` is the article body exactly as it was before ENG-176 —
 * unchanged byte-for-byte, which is why the search path is provably untouched. `headline` and
 * `docTitle` are the page's OWN statements of its subject, carried out so an operator-pinned read can
 * score its excerpt window against them (KTD26). Both are already bounded by MAX_HEADLINE_CHARS.
 */
interface ExtractedPageText {
  text: string
  headline: string
  docTitle: string
}

/**
 * One successfully fetched, validated and extracted page — the output of the shared fetch path that
 * both the search verifier and the ENG-176 operator reader consume. The two callers differ ONLY in
 * what they do next: the verifier judges the body and scores its excerpt against the caller's topic;
 * the operator reader skips the judge and scores against `headline`/`docTitle` (KTD26).
 */
export interface FetchedSourcePage extends ExtractedPageText {
  finalUrl: string
  httpStatus: number
}

export interface VerifiedSource {
  /** The original candidate, carried through so the caller keeps title/outlet/score. */
  candidate: WebSource
  /** The FINAL URL after every redirect hop (R23). */
  finalUrl: string
  /**
   * A bounded, TOPIC-RELEVANT window of the text the judge saw (R23). Never the full body, and — since
   * ENG-135 — never a blind head slice either (that persisted page chrome; see EXCERPT_MAX_CHARS).
   */
  excerpt: string
  /** sha256 hex of `excerpt` — lets a later check tell what was verified without re-fetching. */
  excerptHash: string
  /**
   * {@link EXCERPT_VERSION} — the evidence-contract marker persisted alongside the excerpt so the
   * publish-time claim check can tell post-fix evidence from a pre-ENG-135 head-500 chrome slice.
   */
  excerptVersion: number
  /** The judge's bounded integer support score. */
  score: number
  /**
   * ENG-276 KTD3 — a bounded slice of the TOP of the cleaned page text, captured here because this
   * is the last moment the full body exists. It feeds the paid-placement scan and NOTHING else.
   *
   * WHY NOT THE EXCERPT. `selectRelevantExcerpt` keeps the topic-densest window, which on the audited
   * APME FX page starts BELOW its "This is a paid press release" notice — so scanning the excerpt
   * would miss the exact case the scan exists for. The scan needs the head; the writer needs the
   * relevant window; they are different strings and both are required.
   *
   * NEVER PERSISTED, NEVER SHOWN TO A MODEL. It is raw attacker-controlled page text riding on a
   * struct that also flows to the writer, the persisted `news.sources` row and the citation
   * projection — each of which builds its output from NAMED fields, so this one is excluded by
   * construction rather than by remembering to strip it. `research-topic.test.ts` asserts that
   * property directly; do not add a spread that would defeat it.
   */
  headSlice: string
  /**
   * ENG-568 — the structured label, when the producer already knows it.
   *
   * `sourceClassOfSurvivor` reads this first and falls back to deriving one from the URL. The video
   * adapter is the case that needs it: nothing about a TikTok URL says "this text is a transcript",
   * so the only honest place to state it is where the transcript was made. Optional and absent for
   * every ordinary fetched page, whose class stays URL-derived exactly as before.
   */
  sourceClass?: SourceClass
  /**
   * ENG-998 — set when the page refused our own reader and the excerpt came from the second reader
   * (Apify's residential proxy). Absent for a direct read. Persisted on the source row as `reader`.
   * ENG-1131 — or from the publisher's own feed (`feed`), or Jina Reader (`jina`).
   */
  readVia?: SourceReader
}

/** ENG-998 / ENG-1131 — which backup reader produced an excerpt when our own fetch was refused. */
export type SourceReader = 'apify' | 'feed' | 'jina'

export interface RejectedSource {
  /** The original candidate URL. */
  url: string
  /** The final resolved URL if we got that far, else the original URL. */
  finalUrl: string
  /** The machine-readable cause. */
  reason: RejectionReasonCode
  /** The HTTP status when a response was received, else null. */
  httpStatus: number | null
  /**
   * Bytes WE COUNTED, decompressed, at the moment a size limit rejected this read — `total` for
   * `too_large`, `budget.used` for `batch_budget_spent`. Absent for every other reason.
   *
   * ENG-592: without this the refusal is undiagnosable. A page measured at 1.65 MB locally was
   * refused as `too_large` in production against a 2.5 MB cap, and because the count was thrown
   * away there was no way to tell 2.6 MB from 26 MB — or to tell a genuinely huge page from a
   * bot-mitigation body we never expected. Never size a cap without this number in hand.
   *
   * ⚠ NEVER SET FROM `content-length` — that is {@link declaredBytes}, and it is a different unit.
   * Putting both in one field would rebuild, in the fix, the exact defect the fix is for: a number
   * that does not say what it measured.
   */
  observedBytes?: number
  /**
   * What the SERVER claimed in `content-length`, when that alone was enough to refuse the page.
   *
   * Kept apart from {@link observedBytes} for two reasons, both of which make it a weaker fact:
   * it is the WIRE size on a compressed response while everything else here counts decompressed
   * bytes, and it is attacker-controlled. We never streamed this body, so no measurement exists.
   */
  declaredBytes?: number
  /** The per-source limit {@link observedBytes} was measured against, so the pair reads as a sentence. */
  limitBytes?: number
  /**
   * The SHARED batch spend at the moment `batch_budget_spent` fired, against {@link MAX_BATCH_BYTES}.
   *
   * Its own field because it is a fact about the whole call, not about this source — and because
   * four pool workers mutate the counter concurrently, so it is the one number here that another
   * request may have moved between the increment and the throw.
   */
  batchBytes?: number
}

export interface VerifySourcesResult {
  verified: VerifiedSource[]
  rejected: RejectedSource[]
  /** True when the judge is degenerate across the batch (an outage), NOT N real rejections. */
  outage: boolean
}

export interface VerifySourcesArgs {
  /** Already-normalised candidates (U1 shape). */
  candidates: WebSource[]
  /** The topic the pages are judged against. NOT attacker-controlled — it is the caller's question. */
  topic: string
  /** The judge model (KTD10 — a measured parameter with NO inherited default; the caller decides). */
  model: string
  /** Task id used only to KEY the R7 log line; never written to `content_outputs`. */
  taskId?: string
  /** Optional caller abort. Combined with the per-item deadline (it does not cover dns.lookup). */
  signal?: AbortSignal
  /** Per-source fetch+dns timeout. Defaults to {@link PER_SOURCE_TIMEOUT_MS}; overridable for tests. */
  perSourceTimeoutMs?: number
  /**
   * Shared batch byte budget (ENG-176). Omit for a fresh one — the pre-ENG-176 shape, and still what
   * every search-only caller wants.
   *
   * It exists because one `researchTopicToArticle` call now fetches on TWO paths: the operator's
   * pinned URLs and then search corroboration. Left with a budget each, that call downloads up to
   * 2 x {@link MAX_BATCH_BYTES} while both halves believe they are honouring the cap — the bound
   * silently becomes per-stage rather than per-invocation, which is not what it was written to mean.
   */
  budget?: ByteBudget
}

// ── Internal helpers ──────────────────────────────────────────────────────────────────────────────

/**
 * Shared batch byte budget — one mutable counter across the pool.
 *
 * EXPORTED for ENG-335's widening ladder, which re-runs the search several times inside one tool call
 * and has to know how much of the per-invocation cap is already spent before it verifies another
 * round. Reading `used` is the only thing outside this module may do with it; the counter is written
 * here alone.
 */
export interface ByteBudget {
  used: number
}


/**
 * The size facts a rejection carries, as a spreadable object — one place, four call sites.
 *
 * ENG-592 review: this conditional-spread was written out four times across two files, and a third
 * size dimension (`declaredBytes`) had already been added to only some of them. Keys are omitted
 * rather than set to `undefined` so a `console.warn` payload stays free of empty fields.
 */
export function rejectionByteFields(source: {
  observedBytes?: number
  declaredBytes?: number
  limitBytes?: number
  batchBytes?: number
}): Record<string, number> {
  return {
    ...(source.observedBytes === undefined ? {} : { observedBytes: source.observedBytes }),
    ...(source.declaredBytes === undefined ? {} : { declaredBytes: source.declaredBytes }),
    ...(source.limitBytes === undefined ? {} : { limitBytes: source.limitBytes }),
    ...(source.batchBytes === undefined ? {} : { batchBytes: source.batchBytes }),
  }
}

/**
 * Best-effort body cancel so a rejected response does not leak its socket.
 *
 * BOTH failure shapes are swallowed, and they are genuinely different: `cancel()` throws
 * SYNCHRONOUSLY on some states and returns a REJECTED PROMISE on others (a locked or already
 * disturbed stream). A bare `try/catch` cannot catch the second — `void` on a rejecting promise is an
 * unhandled rejection, which in a worker pool surfaces as a process-level error unrelated to the
 * request that caused it. Hence the `.catch` as well as the `try`.
 */
/**
 * The same best-effort cancel, for a reader rather than a response.
 *
 * ⚠ NOT `await reader.cancel()`. ENG-592 review: an `await` here propagates a rejecting cancel out
 * of `fetchAndExtract` BEFORE the `SourceRejection` is constructed, so `fetchSourcePage`'s catch
 * sees a plain error and reports `fetch_failed` — "the site refused the request or returned an
 * error", a network sentence for a size event, with none of the byte counts this unit exists to
 * record. Exactly the wrong-vocabulary defect the reason split was written to remove, reintroduced
 * by the cleanup call.
 *
 * Both failure shapes are swallowed for the reason {@link cancelBody} documents: `cancel()` throws
 * synchronously on some states and returns a rejected promise on others.
 */
function cancelReader(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    void reader.cancel().catch(() => {})
  } catch {
    /* already consumed / cancelled */
  }
}

function cancelBody(res: Response): void {
  try {
    void res.body?.cancel().catch(() => {})
  } catch {
    /* already consumed / cancelled */
  }
}

/**
 * Race a promise against a deadline, aborting the underlying work on timeout. The abort covers the
 * fetch; the race covers `dns.lookup` (which the AbortSignal does NOT). Rejects with a `timeout`
 * SourceRejection carrying the original URL (the final URL is unknown when we never got a response).
 */
function raceWithDeadline<T>(work: Promise<T>, ms: number, url: string, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout()
      reject(new SourceRejection('timeout', url, null))
    }, ms)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

/**
 * Strip non-content nodes and return the ARTICLE text — mirrors `extract-text.ts`' cheerio strip, then
 * adds ENG-135's positive main-content selection.
 *
 * Three stages, all code-only (no model in the loop):
 *   1. Capture the `<h1>` BEFORE anything is removed — see the headline note below.
 *   2. Remove {@link REMOVE_SELECTOR} chrome. `html`/`body` are excluded from removal so a template
 *      that puts e.g. `class="menu-open"` on `<body>` cannot delete the entire document and turn a
 *      good page into an `empty_body` rejection.
 *   3. Try {@link ARTICLE_SELECTORS} in order; the first element whose cleaned text reaches
 *      {@link MIN_ARTICLE_CHARS} wins. Otherwise fall back to the stripped whole-body text, which is
 *      byte-for-byte what this function returned before ENG-135.
 *
 * THE HEADLINE CARRY-BACK IS NOT COSMETIC — it is the fix for a measured U2 recall regression (plan
 * risk R-A). Newsroom templates routinely put the article's `<h1>` inside the article's own
 * `<header>` (which the chrome strip removes) and OUTSIDE the element the positive selector wins on.
 * Both effects together silently deleted the single most topic-bearing line on the page. Measured on
 * the ENG-135 repro pages: without the carry-back the ESPN 50-best page flipped
 * `supports/9` → `does_not_support/1` on the same U2 question, i.e. the extraction improvement cost
 * us the source. Re-attaching one headline restores that cue without restoring any nav/teaser text.
 *
 * The carry-back is applied ONLY when the text we are returning has no `<h1>` of its own. Newsroom
 * templates — WordPress themes especially — routinely put the SITE BRAND in an `<h1>` in the
 * masthead, so `$('h1').first()` in document order is the publisher's name, not the article's
 * headline. Carrying that back onto an article that already has its own (different) `<h1>` prepends
 * "The Star " to the excerpt: the `includes` guard cannot catch it, because the brand genuinely is
 * absent from the body. Gating on "the returned text has no h1" keeps the R-A fix pointed at exactly
 * the case it was built for — ESPN, where the article's h1 lived in a stripped `<header>` sibling
 * OUTSIDE the winning element — and makes it inert everywhere else.
 *
 * The `text.includes(headline)` guard makes this a NO-OP whenever the headline already survived,
 * and the `if (!text)` guard keeps the `empty_body` contract exactly as it was — a page with nothing
 * but a headline must still be `empty_body`, or a keyword-matching title alone could satisfy the
 * judge, which is the ENG-135 bug in miniature.
 *
 * The whitespace collapse and the `empty_body` contract (returns '' when there is nothing) are
 * unchanged. This stays the single fetch→HTML→text branch KTD12 requires.
 */
async function extractHtmlText(html: string): Promise<ExtractedPageText> {
  const cheerio = await import('cheerio')
  const $ = cheerio.load(html)

  const collapse = (t: string) => t.replace(/\s+/g, ' ').trim()

  // BEFORE the strip — the headline is frequently inside a container we are about to remove.
  const headline = collapse($('h1').first().text()).slice(0, MAX_HEADLINE_CHARS)
  // The document `<title>`, captured for the SAME reason and bounded the same way. It is the
  // fallback subject line ENG-176 KTD26 selects a pinned source's excerpt against when a page has no
  // `<h1>`; it is inert on the search path, which scores against the caller's topic.
  const docTitle = collapse($('title').first().text()).slice(0, MAX_HEADLINE_CHARS)

  // `.not('html, body')` keeps the fallback reachable: an over-matching class pattern on the document
  // root would otherwise strip everything and produce a spurious `empty_body`.
  $(REMOVE_SELECTOR).not('html, body').remove()

  /**
   * Re-attach the headline only when the returned text has NO `<h1>` of its own — otherwise the
   * document-order `<h1>` we captured is a different element (typically the site brand in the
   * masthead) and we would prepend the publisher's name to an article that already has its title.
   * Never applied to empty text, so the `empty_body` contract is untouched.
   */
  const withHeadline = (text: string, hasOwnHeadline: boolean) => {
    if (hasOwnHeadline || !text || !headline || text.includes(headline)) return text
    return `${headline} ${text}`
  }

  for (const selector of ARTICLE_SELECTORS) {
    const matches = $(selector)
    const limit = Math.min(matches.length, MAX_ARTICLE_CANDIDATES)
    for (let i = 0; i < limit; i++) {
      const candidate = matches.eq(i)
      const text = collapse(candidate.text())
      if (text.length >= MIN_ARTICLE_CHARS) {
        return { text: withHeadline(text, candidate.find('h1').length > 0), headline, docTitle }
      }
    }
  }

  const body = $('body').length ? $('body').text() : $.root().text()
  return { text: withHeadline(collapse(body), $('h1').length > 0), headline, docTitle }
}

/**
 * Deduped, lowercased content words of the caller's topic, length ≥ 4 (ENG-135 U2).
 *
 * Short words are dropped because they are the ones that match everywhere ("the", "with", "2026") and
 * would flatten the window score. The topic is the CALLER's question — never attacker-controlled — so
 * there is no injection surface here; this is pure string arithmetic used to pick a slice offset.
 * A topic with no qualifying terms (all-short words, or a script without spaces) yields `[]`, which
 * makes {@link selectRelevantExcerpt} deterministically return the head window rather than crash.
 */
export function topicTerms(topic: string): string[] {
  const seen = new Set<string>()
  for (const raw of topic.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length >= 4) seen.add(raw)
  }
  return Array.from(seen)
}

/**
 * Pick the `maxChars` window of `text` with the highest topic-term overlap (ENG-135 U2 / KTD2).
 *
 * This is the fix for the head-500 chrome problem: a news page's claims live in the middle of the
 * body, so a blind head slice persists menus while the window scan persists the paragraphs that
 * actually carry the facts. Deterministic and CODE-ONLY — no model returns a span, so KTD14 (enum +
 * bounded integer verdicts only, no page-populated free text) is untouched.
 *
 * Scan is `maxChars / 4` steps with a strict `>` comparison, so ties keep the EARLIEST start (head
 * bias, which is the right default when nothing matches). The winning start is snapped back to the
 * preceding word boundary so we never persist a mid-token fragment.
 */
export function selectRelevantExcerpt(text: string, topic: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const terms = topicTerms(topic)
  const STEP = Math.max(1, Math.floor(maxChars / 4))
  let best = { start: 0, score: -1 }
  for (let start = 0; start < text.length; start += STEP) {
    const window = text.slice(start, start + maxChars).toLowerCase()
    let score = 0
    for (const t of terms) if (window.includes(t)) score++
    if (score > best.score) best = { start, score }
  }
  const wordStart = best.start === 0 ? 0 : text.lastIndexOf(' ', best.start) + 1
  return text.slice(wordStart, wordStart + maxChars).trim()
}

/**
 * Fetch + validate + extract for one candidate. Throws {@link SourceRejection} on any reject cause;
 * returns the final URL, HTTP status, and extracted text on success. This is the ONLY branch — HTTP(S)
 * to HTML to text — with no model-memory path (KTD12).
 */
async function fetchAndExtract(
  url: string,
  signal: AbortSignal,
  budget: ByteBudget,
  /** ENG-176 U9 — see {@link FetchSourcePageOptions.exemptSocialHost}. Defaults to the search-path
   *  behaviour, so every existing caller keeps the rejection exactly as it was. */
  exemptSocialHost = false,
): Promise<FetchedSourcePage> {
  let finalUrl = url

  let res: Response
  try {
    res = await safeFetch(
      url,
      { signal, headers: { 'user-agent': VERIFY_UA, accept: 'text/html,text/plain;q=0.9,*/*;q=0.1' } },
      { connectTimeIpCheck: true, onFinalUrl: (u) => { finalUrl = u } },
    )
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // safeFetch throws for an SSRF rejection (pre-connect DNS OR connect-time lookup) and for
    // "Too many redirects"; anything else is a network failure.
    if (/not allowed|private address|Blocked/i.test(msg)) throw new SourceRejection('blocked', finalUrl, null)
    throw new SourceRejection('fetch_failed', finalUrl, null)
  }

  const httpStatus = res.status

  // FINAL-port revalidation (SSRF defence-in-depth). The pre-connect port allowlist (80/443) only
  // saw the ORIGINAL candidate URL; safeFetch follows up to 8 redirects and never re-checks the port
  // per hop, so a candidate can 302 to `http://host:6379/` (Redis) etc. Re-validate the port on the
  // FINAL resolved URL — reject any non-empty port that isn't 80/443 — BEFORE reading the body.
  const finalPort = (() => { try { return new URL(finalUrl).port } catch { return '' } })()
  if (finalPort && finalPort !== '80' && finalPort !== '443') {
    cancelBody(res)
    throw new SourceRejection('invalid_url', finalUrl, httpStatus)
  }

  // FINAL-host social denylist (KTD12 belt-and-braces) — BEFORE reading any body, so a redirect to a
  // social host never reaches extraction or the judge.
  //
  // ENG-176 KTD9 splits this by TRUST CLASS, not by host. What ENG-90's KTD12 was defending against is
  // a SEARCH-SUPPLIED URL redirecting into a social page whose "content" would be a model-memory
  // answer; the hostname list was how it did that, not what it was for. An operator who pastes a post
  // has named that exact resource, so the same host arrives under a different trust class and the
  // check is skipped for THAT CANDIDATE ONLY. The flag rides the individual candidate, never the
  // batch — see {@link FetchSourcePageOptions.exemptSocialHost}.
  if (!exemptSocialHost && isSocialHost(finalUrl)) {
    cancelBody(res)
    throw new SourceRejection('social_host', finalUrl, httpStatus)
  }

  if (!res.ok) {
    cancelBody(res)
    throw new SourceRejection('fetch_failed', finalUrl, httpStatus)
  }

  // Content-type gate — the PRIMARY KTD12 control. Only real HTML/plaintext is verifiable.
  const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (mime !== 'text/html' && mime !== 'text/plain') {
    cancelBody(res)
    throw new SourceRejection('not_html', finalUrl, httpStatus)
  }

  // Stream the body with a HARD running cap enforced ON the stream (never after buffering — a
  // gzip-bomb or multi-hundred-MB body would OOM before an after-the-fact check ran). A body that
  // streams PAST the cap is REJECTED, never judged truncated: a silently-judged partial page is a
  // false verdict.
  /**
   * Refuse a page that DECLARES itself over the cap, before a byte is streamed or charged.
   *
   * Without this, an over-cap body is streamed to `MAX_SOURCE_BYTES` and every one of those bytes
   * permanently charges the SHARED batch budget before the rejection fires — so one junk page taxes
   * every sibling read in the same call and its siblings start being refused
   * `batch_budget_spent` for an allowance THIS page spent. Checking the declared length costs nothing and
   * removes that whole class.
   *
   * ⚠ IT MAY ONLY EVER REJECT, NEVER ADMIT. The header is attacker-controlled, and on a compressed
   * response it describes the WIRE size while the loop below counts DECOMPRESSED bytes — so a page
   * can declare 300 KB and decompress past the cap. A missing, unparseable or dishonestly small
   * value therefore falls straight through to the streaming check, which is still the real bound.
   */
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) {
    cancelBody(res)
    // `declared`, not `observedBytes`: nothing was streamed, so there is no measurement — only
    // the server's (attacker-controlled, wire-size) claim. See RejectedSource.declaredBytes.
    throw new SourceRejection('too_large', finalUrl, httpStatus, undefined, MAX_SOURCE_BYTES, declared)
  }

  const reader = res.body?.getReader()
  if (!reader) throw new SourceRejection('empty_body', finalUrl, httpStatus)
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.length
    budget.used += value.length
    /**
     * TWO LIMITS, TWO CAUSES, TWO CODES — they were one `too_large` until ENG-592.
     *
     * The per-source arm says "this page is bigger than we will ever read". The batch arm says
     * "this page is fine; its siblings already spent the shared allowance". Collapsing them told
     * the operator the page was too large when the page was 1.65 MB against a 2.5 MB cap, which
     * sent a whole investigation at the wrong number. The docblock on {@link MAX_BATCH_BYTES}
     * predicted exactly this ("a 400 KB page … dies with `batch_budget_spent` because two siblings
     * spent the allowance first"); it just had no code to say it with.
     *
     * ⚠ PER-SOURCE IS TESTED FIRST, AND THAT ORDER IS NOT A GUARANTEE. Both counters advance by the
     * same chunk, so the per-source arm can only win while the batch still has more than
     * `MAX_SOURCE_BYTES` of room. Once siblings have spent past `MAX_BATCH_BYTES - MAX_SOURCE_BYTES`
     * (7.5 MB of 10 MB today), a genuinely enormous page trips the BATCH arm first and is reported
     * as "the page itself is fine". The ordering makes the right code more likely, not certain —
     * an earlier draft of this comment claimed the unconditional form, which was simply false.
     * `declaredBytes` from the content-length pre-check is the only thing that names a huge page
     * with certainty, and only for hosts that declare a length.
     */
    if (total > MAX_SOURCE_BYTES) {
      cancelReader(reader)
      /**
       * ⚠ THE BYTES STAY CHARGED, AND THAT IS DELIBERATE. Reviewed and declined, ENG-592.
       *
       * The review proposed `budget.used -= total` here, on the reasoning that a rejected page
       * contributed nothing the batch should be billed for. The observation behind it is real:
       * four chunked over-cap pages (no `content-length`, so the zero-cost pre-check cannot fire)
       * can spend the entire 10 MB batch and leave a readable 400 KB article refused
       * `batch_budget_spent` — told "the page itself is fine" while the actual culprit is a
       * different link the operator is never shown.
       *
       * But {@link MAX_BATCH_BYTES} bounds WORK, not memory, and those bytes were genuinely
       * fetched. Refunding them makes the bound refundable: a widening ladder that refills to 20
       * results could stream 20 × 2.5 MB while the counter reports it never passed 10 MB, on a
       * path that is paid for and time-bounded. Trading a misleading message for an unbounded
       * fetch is the wrong trade, and it is not one an observability change should make quietly.
       *
       * What this unit does instead is make the situation legible: `batch_budget_spent` now
       * carries both this page's size and the batch spend, so the log says which of the two facts
       * is doing the work. Filed as its own decision rather than smuggled in here.
       */
      throw new SourceRejection('too_large', finalUrl, httpStatus, total, MAX_SOURCE_BYTES)
    }
    if (budget.used > MAX_BATCH_BYTES) {
      cancelReader(reader)
      /**
       * `observedBytes` is THIS PAGE, not the batch — the operator sentence for this code says
       * "the page itself is fine", and a number about everyone else's spend cannot substantiate
       * that. The shared counter travels beside it under its own name, so the two facts the
       * message asserts ("this page was small" / "the allowance was gone") each carry their own
       * measurement. `budget.used` is also mutated concurrently by the other pool workers, which
       * is a second reason it must never be the field named after this source.
       */
      throw new SourceRejection(
        'batch_budget_spent',
        finalUrl,
        httpStatus,
        total,
        MAX_SOURCE_BYTES,
        undefined,
        budget.used,
      )
    }
    chunks.push(value)
  }

  const raw = new TextDecoder().decode(Buffer.concat(chunks))
  const extracted: ExtractedPageText =
    mime === 'text/html'
      ? await extractHtmlText(raw)
      : { text: raw.replace(/\s+/g, ' ').trim(), headline: '', docTitle: '' }
  if (!extracted.text) throw new SourceRejection('empty_body', finalUrl, httpStatus)

  return { finalUrl, httpStatus, ...extracted }
}

// ── Shared per-candidate fetch path (ENG-176 KTD13) ───────────────────────────────────────────────

export interface FetchSourcePageOptions {
  /** Optional caller abort. Combined with the per-item deadline (it does not cover dns.lookup). */
  signal?: AbortSignal
  /** Shared batch byte budget. Omit for a fresh single-item budget. */
  budget?: ByteBudget
  /** Per-item fetch+dns timeout. Defaults to {@link PER_SOURCE_TIMEOUT_MS}. */
  timeoutMs?: number
  /**
   * Skip the FINAL-host social denylist for THIS candidate (ENG-176 U9 / KTD9).
   *
   * The marker is deliberately PER CANDIDATE and never per call. `verifySources` takes a flat array
   * and a mixed batch — operator-pinned URLs plus searched corroboration — is the normal case once
   * search fills the remaining cited slots. A call-level flag would exempt the searched candidates
   * too, silently undoing the redirect defence ENG-90 built, and it would be invisible in review once
   * it existed as a function signature.
   *
   * It skips {@link isSocialHost} and NOTHING else: the SSRF boundary, per-hop redirect validation,
   * final-port revalidation, byte cap, batch budget, timeout race and content-type gate all still
   * apply. A followed destination (ENG-176 U3) is search-class and never carries it — the operator
   * named the post, not where it points (KTD27).
   */
  exemptSocialHost?: boolean
}

export type FetchSourcePageResult =
  | { ok: true; page: FetchedSourcePage }
  | { ok: false; rejected: RejectedSource }

/** A fresh shared byte budget for one batch of fetches. */
export function createByteBudget(): ByteBudget {
  return { used: 0 }
}

/**
 * Fetch + validate + extract ONE candidate, with every guard, and NEVER throw.
 *
 * This is the exact path `verifyOne` has always run — URL/port validation, the deadline race that
 * covers `dns.lookup`, `safeFetch` with connect-time IP checking, final-port revalidation, the social
 * denylist, the content-type gate, the streaming byte cap, and cheerio extraction — lifted out
 * verbatim so the ENG-176 operator reader can reuse it instead of growing a second reader (KTD13).
 * Corpus parity with the claim check is a property of THIS path; a parallel reader would have to
 * re-earn it and would drift the first time either side changed.
 *
 * What it deliberately does NOT do is judge. The judge is the one step the two callers disagree
 * about, so it stays in {@link verifyOne} rather than becoming a flag here.
 */
export async function fetchSourcePage(
  url: string,
  opts: FetchSourcePageOptions = {},
): Promise<FetchSourcePageResult> {
  const budget = opts.budget ?? createByteBudget()
  const timeoutMs = opts.timeoutMs ?? PER_SOURCE_TIMEOUT_MS

  // URL + port validation (ports 80/443 only). Default ports (empty string) are allowed.
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, rejected: { url, finalUrl: url, reason: 'invalid_url', httpStatus: null } }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, rejected: { url, finalUrl: url, reason: 'invalid_url', httpStatus: null } }
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { ok: false, rejected: { url, finalUrl: url, reason: 'invalid_url', httpStatus: null } }
  }

  // Per-item deadline covering fetch AND dns.lookup (a caller signal does not cover the resolve).
  const controller = new AbortController()
  const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal

  try {
    const page = await raceWithDeadline(
      fetchAndExtract(url, signal, budget, opts.exemptSocialHost === true),
      timeoutMs,
      url,
      () => controller.abort(),
    )
    return { ok: true, page }
  } catch (e) {
    if (e instanceof SourceRejection) {
      return {
        ok: false,
        rejected: {
          url,
          finalUrl: e.finalUrl || url,
          reason: e.code,
          httpStatus: e.httpStatus,
          ...rejectionByteFields(e),
        },
      }
    }
    // Defensive: any non-typed throw becomes a fetch failure rather than escaping the caller's pool.
    return { ok: false, rejected: { url, finalUrl: url, reason: 'fetch_failed', httpStatus: null } }
  }
}

/**
 * ENG-998 — turn HTML that a SECOND reader fetched (a residential-proxy read of a page that refused
 * our server) into the same {@link FetchedSourcePage} this module's own fetch produces.
 *
 * Same per-source byte cap, same shared batch budget, same `extractHtmlText`, same `empty_body`
 * rule — so the excerpt chosen from it, hashed and persisted, is decided exactly as a direct read's
 * would be, and the publish-time claim check reads that persisted excerpt as it always has. What
 * this does NOT re-run is the network half (SSRF, redirects, content-type): our server never
 * connected to the page; the proxy did.
 */
export async function pageFromProxiedHtml(
  html: string,
  finalUrl: string,
  opts: { url: string; budget?: ByteBudget },
): Promise<FetchSourcePageResult> {
  const reject = (reason: RejectionReasonCode, extra: Partial<RejectedSource> = {}): FetchSourcePageResult => ({
    ok: false,
    rejected: { url: opts.url, finalUrl, reason, httpStatus: 200, ...extra },
  })
  const bytes = Buffer.byteLength(html)
  if (bytes > MAX_SOURCE_BYTES) return reject('too_large', { observedBytes: bytes, limitBytes: MAX_SOURCE_BYTES })
  if (opts.budget) {
    opts.budget.used += bytes
    if (opts.budget.used > MAX_BATCH_BYTES) {
      return reject('batch_budget_spent', { observedBytes: bytes, limitBytes: MAX_SOURCE_BYTES, batchBytes: opts.budget.used })
    }
  }
  const extracted = await extractHtmlText(html)
  if (!extracted.text) return reject('empty_body')
  return { ok: true, page: { finalUrl, httpStatus: 200, ...extracted } }
}

/** A per-item outcome, carrying the judge verdict when the judge ran (for the outage canary). */
type ItemResult =
  | { kind: 'verified'; verified: VerifiedSource; verdict: GroundedVerdict }
  | { kind: 'rejected'; rejected: RejectedSource; verdict?: GroundedVerdict }

/** Verify one candidate end-to-end. NEVER throws — every failure becomes a typed rejection. */
async function verifyOne(
  candidate: WebSource,
  question: string,
  /** The RAW caller topic (not the judge question) — scores the persisted excerpt window (U2). */
  topic: string,
  model: string,
  callerSignal: AbortSignal | undefined,
  budget: ByteBudget,
  timeoutMs: number,
): Promise<ItemResult> {
  const url = candidate.url

  // Every guard — URL/port validation, the dns-covering deadline race, SSRF, the social denylist, the
  // content-type gate, the streaming byte cap — lives in the shared path (ENG-176 KTD13).
  //
  // The exemption is read OFF THE CANDIDATE, never off a call argument (U9/KTD9). `candidates` is a
  // flat array, so a call-level flag would exempt the searched entries in a mixed batch too and
  // silently undo ENG-90's redirect defence. A search-supplied candidate never carries the marker —
  // nothing on the retrieval path sets it — so its rejection is unchanged by construction.
  const fetched = await fetchSourcePage(url, {
    signal: callerSignal,
    budget,
    timeoutMs,
    exemptSocialHost: candidate.operator_pinned === true,
  })
  if (!fetched.ok) return { kind: 'rejected', rejected: fetched.rejected }
  const network = fetched.page

  // Judge the BODY ONLY (never the URL or outlet name — KTD14). Fail closed (KTD7). `judgeGrounded`
  // already never throws for a call/parse failure, but a throw here (a programming/contract error)
  // must STILL drop the source, never admit it — so wrap and resolve to the closed sentinel.
  let verdict: GroundedVerdict
  try {
    verdict = await judgeGrounded({
      untrustedText: network.text,
      question,
      verdictSchema: VERIFY_VERDICT_SCHEMA,
      model,
      tag: 'judge.source-verify',
    })
  } catch {
    verdict = { verdict: VERIFY_VERDICT_SCHEMA.closedVerdict, score: VERIFY_VERDICT_SCHEMA.closedScore, failed: true }
  }

  if (verdict.failed) {
    // The judgment itself did not complete — DROP the source (fail closed). Distinguishable from a
    // real "does_not_support" so the batch canary can tell an outage from genuine rejections.
    return {
      kind: 'rejected',
      rejected: { url, finalUrl: network.finalUrl, reason: 'judge_failed', httpStatus: network.httpStatus },
      verdict,
    }
  }

  if (verdict.verdict !== 'supports') {
    return {
      kind: 'rejected',
      rejected: { url, finalUrl: network.finalUrl, reason: 'off_topic', httpStatus: network.httpStatus },
      verdict,
    }
  }

  // Persist the TOPIC-RELEVANT window, not the head (ENG-135). The hash covers the excerpt we actually
  // return — hashing the old head slice here would make `excerpt_hash` describe text nobody stored.
  const excerpt = selectRelevantExcerpt(network.text, topic, EXCERPT_MAX_CHARS)
  const excerptHash = createHash('sha256').update(excerpt).digest('hex')
  return {
    kind: 'verified',
    verified: {
      candidate,
      finalUrl: network.finalUrl,
      excerpt,
      excerptHash,
      excerptVersion: EXCERPT_VERSION,
      score: verdict.score,
      // ENG-276 KTD3 — captured HERE, while `network.text` still holds the whole page. Anywhere later
      // the only page string in scope is the excerpt, and the excerpt cannot answer this question.
      headSlice: network.text.slice(0, PAID_SCAN_HEAD_CHARS),
    },
    verdict,
  }
}

/** Emit exactly ONE structured server log line per rejected candidate (R7). Carries the typed reason,
 *  the final URL, the HTTP status, and — for a size rejection — the byte counts. Never page-derived
 *  text: a byte COUNT is metadata, the bytes themselves are not, and only the count is logged. */
function logRejection(rejected: RejectedSource, taskId: string | undefined): void {
  console.warn('[verify-sources] source rejected', {
    taskId: taskId ?? null,
    reason: rejected.reason,
    finalUrl: rejected.finalUrl,
    httpStatus: rejected.httpStatus,
    ...rejectionByteFields(rejected),
  })
}

// ── Public entry point ────────────────────────────────────────────────────────────────────────────

/**
 * Verify a batch of candidate sources against a topic. Fetches each page ourselves, judges the body,
 * and returns survivors + typed rejections + an outage flag. Never throws.
 */
export async function verifySources(args: VerifySourcesArgs): Promise<VerifySourcesResult> {
  const { candidates, topic, model, taskId, signal } = args
  const timeoutMs = args.perSourceTimeoutMs ?? PER_SOURCE_TIMEOUT_MS

  if (candidates.length === 0) return { verified: [], rejected: [], outage: false }

  // The judge's QUESTION is the caller's, not attacker-controlled (KTD14). The body is joined in by
  // judgeGrounded; outlet/URL are never included.
  const question = `Does the SOURCE TEXT substantiate this topic? Answer "supports" only if it clearly does. Topic: ${topic}`

  const budget: ByteBudget = args.budget ?? createByteBudget()
  const results: ItemResult[] = new Array(candidates.length)

  // Bounded worker pool — shared cursor, VERIFY_CONCURRENCY workers, per-item catch so one bad source
  // drops without killing the batch. Mirrors `score-brand-asset.ts`.
  let next = 0
  const worker = async () => {
    while (next < candidates.length) {
      const i = next++
      try {
        results[i] = await verifyOne(candidates[i], question, topic, model, signal, budget, timeoutMs)
      } catch {
        results[i] = {
          kind: 'rejected',
          rejected: { url: candidates[i].url, finalUrl: candidates[i].url, reason: 'fetch_failed', httpStatus: null },
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(VERIFY_CONCURRENCY, candidates.length) }, worker))

  // Outage canary: an outage is when EVERY judged item returned the FAIL-CLOSED SENTINEL
  // (`failed: true`), not merely when the verdicts are identical. At temperature:0 a unanimous
  // GENUINE verdict is EXPECTED and is a real result — all 'supports' → those pages verify; all
  // 'does_not_support' → a real no_survivors verdict the U3 caller reframes on. Only a unanimous
  // fail-closed sentinel (judge threw / timed out / returned closed) means the judge never actually
  // ran — that is the transient outage the U3 caller must retry, NOT reframe. Using identical
  // verdicts here would misread genuine unanimity as an outage, permanently blocking valid research
  // and making the no_survivors→reframe path unreachable. `isDegenerateBatch` stays exported for
  // other callers; it is just not the signal for THIS decision.
  //
  // The floor is ONE judged item, not two: a `failed: true` sentinel is UNAMBIGUOUSLY a judgment
  // that did not complete (unlike `isDegenerateBatch`, which needs ≥2 to distinguish genuine
  // unanimity from a stuck model, there is no such ambiguity for the fail-closed flag). Requiring ≥2
  // let a lone judged item that fail-closed (e.g. 7 of 8 candidates rejected pre-judge, the 8th hit
  // a judge outage) fall through as a real `no_survivors` — nudging the U3 caller to abandon or
  // reframe-to-opinion a topic that may well be verifiable, the exact split U3 exists to preserve.
  const judged = results.filter((r): r is ItemResult & { verdict: GroundedVerdict } => !!r.verdict).map((r) => r.verdict)
  const outage = judged.length >= 1 && judged.every((v) => v.failed)

  const verified: VerifiedSource[] = []
  const rejected: RejectedSource[] = []

  if (outage) {
    // No survivors. Judged items become `judge_failed`; pre-judge rejections keep their real cause.
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      if (r.kind === 'verified') {
        // Was a genuine "supports", but the batch is degenerate → judge outage, not a real pass.
        rejected.push({ url: candidates[i].url, finalUrl: r.verified.finalUrl, reason: 'judge_failed', httpStatus: null })
      } else if (r.verdict) {
        // Rejected AND the judge ran → reclassify as judge_failed (part of the outage).
        rejected.push({ url: candidates[i].url, finalUrl: r.rejected.finalUrl, reason: 'judge_failed', httpStatus: r.rejected.httpStatus })
      } else {
        // Pre-judge rejection (social/not_html/blocked/…) keeps its real cause.
        rejected.push(r.rejected)
      }
    }
  } else {
    for (const r of results) {
      if (r.kind === 'verified') verified.push(r.verified)
      else rejected.push(r.rejected)
    }
  }

  for (const rj of rejected) logRejection(rj, taskId)

  return { verified, rejected, outage }
}
