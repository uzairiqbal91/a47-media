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
 * Plan: docs/plans/2026-07-23-001-feat-source-verification-plan.md (U2).
 * Patterns followed: `src/lib/ingest/score-brand-asset.ts` (shared-cursor pool),
 * `src/lib/net/extract-text.ts` (streaming cap + cheerio strip), `src/lib/agent/read-image-url.ts`
 * (typed error code). Judging is NOT reimplemented — it goes through `judgeGrounded` (U11).
 */

import { createHash } from 'node:crypto'
import { safeFetch } from '@/lib/net/safe-fetch'
import {
  judgeGrounded,
  type VerdictSchema,
  type GroundedVerdict,
} from '@/lib/ai/grounded-judge'
import type { WebSource } from '@/lib/ai/research-topic'

// ── Tunables ────────────────────────────────────────────────────────────────────────────────────

/** Bounded worker pool — mirror `score-brand-asset.ts`. Eight concurrent 5MB buffers alongside an
 *  LLM client in one lambda is not affordable; four bounded workers is. */
export const VERIFY_CONCURRENCY = 4

/** Per-source byte cap, WELL below `MAX_URL_BODY_SIZE` (5MB). Enforced on the streaming path. */
export const MAX_SOURCE_BYTES = 1_000_000 // 1 MB

/** Batch-wide byte budget shared across the pool, so a batch of hostile hosts cannot each spend the
 *  full per-source cap and collectively OOM the function. */
const MAX_BATCH_BYTES = 4_000_000 // 4 MB

/** Per-item timeout covering fetch AND dns.lookup. `init.signal` does not cover `dns.lookup`, so the
 *  work is additionally wrapped in a race against this deadline (a hostile nameserver can stall the
 *  resolve indefinitely otherwise). */
const PER_SOURCE_TIMEOUT_MS = 15_000

/** Bounded excerpt of the JUDGED text persisted for the publish-time claim check (R23). The full
 *  body is NEVER persisted. A few hundred chars is enough to tell what was verified. */
const EXCERPT_MAX_CHARS = 500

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
 * Social-host suffixes rejected on the FINAL resolved URL (KTD12 belt-and-braces). Suffix-matched,
 * NOT the exact-map `detectSocialPlatform` (which misses `m.facebook.com`, `fb.watch`, `instagr.am`).
 * `l.instagram.com`/`m.facebook.com`/`web.facebook.com` are covered by the `.`-subdomain rule on
 * `instagram.com`/`facebook.com`; `instagr.am`, `fb.watch`, `fb.me`, `ig.me` need their own entries.
 * Kept tight so a legitimate news host (the negative control `reuters.com`) is never over-blocked.
 */
const SOCIAL_HOST_SUFFIXES = [
  'facebook.com',
  'fb.com',
  'fb.watch',
  'fb.me',
  'instagram.com',
  'instagr.am',
  'ig.me',
  'tiktok.com',
  'twitter.com',
  'x.com',
] as const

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
  | 'too_large' // body exceeded the per-source cap or the batch budget (rejected, not truncated)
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
  ) {
    super(code)
    this.name = 'SourceRejection'
  }
}

export interface VerifiedSource {
  /** The original candidate, carried through so the caller keeps title/outlet/score. */
  candidate: WebSource
  /** The FINAL URL after every redirect hop (R23). */
  finalUrl: string
  /** A bounded excerpt of the text the judge actually saw (R23). Never the full body. */
  excerpt: string
  /** sha256 hex of `excerpt` — lets a later check tell what was verified without re-fetching. */
  excerptHash: string
  /** The judge's bounded integer support score. */
  score: number
}

export interface RejectedSource {
  /** The original candidate URL. */
  url: string
  /** The final resolved URL if we got that far, else the original URL. */
  finalUrl: string
  /** The machine-readable cause. */
  reason: RejectionReasonCode
  /** The HTTP status when a response was received, else null. */
  httpStatus: number | null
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
}

// ── Internal helpers ──────────────────────────────────────────────────────────────────────────────

/** Shared batch byte budget — one mutable counter across the pool. */
interface ByteBudget {
  used: number
}

/** Suffix-matched social-host check on a resolved URL. Non-throwing; a bad URL is "not social". */
function isSocialHost(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return SOCIAL_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s))
}

/** Best-effort body cancel so a rejected response does not leak its socket. */
function cancelBody(res: Response): void {
  try {
    void res.body?.cancel()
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

/** Strip non-content nodes and return the body text — mirrors `extract-text.ts`. */
async function extractHtmlText(html: string): Promise<string> {
  const cheerio = await import('cheerio')
  const $ = cheerio.load(html)
  $('script, style, noscript, iframe, svg, template, [hidden], nav, header, footer, [class*="cookie"], [id*="cookie"]').remove()
  const body = $('body').length ? $('body').text() : $.root().text()
  return body.replace(/\s+/g, ' ').trim()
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
): Promise<{ finalUrl: string; httpStatus: number; text: string }> {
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
  if (isSocialHost(finalUrl)) {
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
    if (total > MAX_SOURCE_BYTES || budget.used > MAX_BATCH_BYTES) {
      await reader.cancel()
      throw new SourceRejection('too_large', finalUrl, httpStatus)
    }
    chunks.push(value)
  }

  const raw = new TextDecoder().decode(Buffer.concat(chunks))
  const text = mime === 'text/html' ? await extractHtmlText(raw) : raw.replace(/\s+/g, ' ').trim()
  if (!text) throw new SourceRejection('empty_body', finalUrl, httpStatus)

  return { finalUrl, httpStatus, text }
}

/** A per-item outcome, carrying the judge verdict when the judge ran (for the outage canary). */
type ItemResult =
  | { kind: 'verified'; verified: VerifiedSource; verdict: GroundedVerdict }
  | { kind: 'rejected'; rejected: RejectedSource; verdict?: GroundedVerdict }

/** Verify one candidate end-to-end. NEVER throws — every failure becomes a typed rejection. */
async function verifyOne(
  candidate: WebSource,
  question: string,
  model: string,
  callerSignal: AbortSignal | undefined,
  budget: ByteBudget,
  timeoutMs: number,
): Promise<ItemResult> {
  const url = candidate.url

  // URL + port validation (ports 80/443 only). Default ports (empty string) are allowed.
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { kind: 'rejected', rejected: { url, finalUrl: url, reason: 'invalid_url', httpStatus: null } }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { kind: 'rejected', rejected: { url, finalUrl: url, reason: 'invalid_url', httpStatus: null } }
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { kind: 'rejected', rejected: { url, finalUrl: url, reason: 'invalid_url', httpStatus: null } }
  }

  // Per-item deadline covering fetch AND dns.lookup (a caller signal does not cover the resolve).
  const controller = new AbortController()
  const signal = callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal

  let network: { finalUrl: string; httpStatus: number; text: string }
  try {
    network = await raceWithDeadline(
      fetchAndExtract(url, signal, budget),
      timeoutMs,
      url,
      () => controller.abort(),
    )
  } catch (e) {
    if (e instanceof SourceRejection) {
      return { kind: 'rejected', rejected: { url, finalUrl: e.finalUrl || url, reason: e.code, httpStatus: e.httpStatus } }
    }
    // Defensive: any non-typed throw becomes a fetch failure rather than escaping the pool.
    return { kind: 'rejected', rejected: { url, finalUrl: url, reason: 'fetch_failed', httpStatus: null } }
  }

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

  const excerpt = network.text.slice(0, EXCERPT_MAX_CHARS)
  const excerptHash = createHash('sha256').update(excerpt).digest('hex')
  return {
    kind: 'verified',
    verified: { candidate, finalUrl: network.finalUrl, excerpt, excerptHash, score: verdict.score },
    verdict,
  }
}

/** Emit exactly ONE structured server log line per rejected candidate (R7). Carries the typed reason,
 *  the final URL, and the HTTP status ONLY — never page-derived text. */
function logRejection(rejected: RejectedSource, taskId: string | undefined): void {
  console.warn('[verify-sources] source rejected', {
    taskId: taskId ?? null,
    reason: rejected.reason,
    finalUrl: rejected.finalUrl,
    httpStatus: rejected.httpStatus,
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

  const budget: ByteBudget = { used: 0 }
  const results: ItemResult[] = new Array(candidates.length)

  // Bounded worker pool — shared cursor, VERIFY_CONCURRENCY workers, per-item catch so one bad source
  // drops without killing the batch. Mirrors `score-brand-asset.ts`.
  let next = 0
  const worker = async () => {
    while (next < candidates.length) {
      const i = next++
      try {
        results[i] = await verifyOne(candidates[i], question, model, signal, budget, timeoutMs)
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
