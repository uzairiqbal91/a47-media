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
 * Plan: historical implementation record in Git (U1).
 */

import { formatQuoteBank, VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL, type BankQuote } from '@/lib/ingest/youtube-quote-bank-format'
import { alignNamesToTitle } from '@/lib/ingest/title-name-spelling'
import { createHash } from 'node:crypto'
import {
  fetchSourcePage,
  pageFromProxiedHtml,
  createByteBudget,
  selectRelevantExcerpt,
  EXCERPT_VERSION,
  VERIFY_CONCURRENCY,
  rejectionByteFields,
  type RejectionReasonCode,
  type SourceReader,
  type VerifiedSource,
  type FetchedSourcePage,
} from '@/lib/ai/verify-sources'
import { PAID_SCAN_HEAD_CHARS } from '@/lib/ai/source-quality'
import { EXCERPT_MAX_CHARS, MAX_PINNED_SOURCES } from '@/lib/content/source-budget'
import { VIDEO_CAPTION_LABEL, VIDEO_SPOKEN_LABEL } from '@/lib/content/sources'
import { fetchXPost, fetchXThread, isXHost, isXArticle, threadText, type XThreadCache } from '@/lib/ai/x-post'
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { fetchThreadsPost, isThreadsHost } from '@/lib/ai/threads-post'
import { isSocialHost } from '@/lib/net/social-hosts'
import type { WebSource } from '@/lib/ai/research-topic'
import type { ProxiedPageRead } from '@/lib/ingest/proxied-page-read'
import { barrierPageKind } from '@/lib/ai/barrier-page'
import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'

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
  /**
   * Syndication missed and neither Apify nor Monid is configured. Named so the operator hears
   * that the server cannot try the backup, rather than that the post was deleted.
   */
  | 'not_configured'
  /**
   * ENG-577 — we WATCHED the video and it carries no words at all: no speech, no caption, no text
   * on screen.
   *
   * Its own reason rather than `empty_body`, because the two are not the same event and the operator
   * cannot act on them the same way. `empty_body` says a page was fetched and had no article text,
   * so it renders as "it may need JavaScript or a login" — advice about an HTTP request that never
   * happened here. Reported that way, a successful watch of a wordless clip looked like an outage,
   * and the agent relayed it as "the research tool encountered an issue" and retried.
   */
  | 'empty_video'
  /** ENG-779 — the video model's safety filter refused the clip twice. Named so the operator is
   *  told to retry or attach the file, not that "the site refused the request". */
  | 'safety_blocked'
  /**
   * ENG-998 — the site refused our reader (401/403/429) AND the second reader could not open it
   * either. Its own reason, not `fetch_failed`, so the operator is told both readers were tried and
   * what to do next, rather than "the site refused the request" as if nothing else had been tried.
   */
  | 'blocked_both_readers'
  /**
   * ENG-998 — the site refused our reader and the second reader's paid run did not finish in time.
   * It may still have been charged, so nothing tries again on its own.
   */
  | 'backup_read_unfinished'
  /**
   * ENG-998 fix-up — the page answered, but with a paywall, a sign-in or cookie screen, a bot check
   * or scrambled text instead of the article ({@link barrierPageKind}). Nothing in it can be
   * written from or cited. (A page that is too SHORT to be an article stays `empty_body`.)
   */
  | 'barrier_page'
  /**
   * ENG-1953 — a YouTube video longer than the watch's 2½-hour limit (`MAX_YOUTUBE_SECONDS`). Refused
   * before any charge. Its own reason so the operator hears the length, not "not publicly readable".
   */
  | 'video_too_long'

/**
 * ENG-998 — HTTP answers that mean "we are being kept out", not "the link is wrong". Only these
 * start the second reader; a 404 or a 500 says nothing a residential connection would change.
 * ENG-1188 — 418 too: Under Armour's shop answers a server with "I'm a teapot".
 */
export const BOT_WALL_STATUSES: ReadonlySet<number> = new Set([401, 403, 418, 429])

/**
 * ENG-998 — the second reader, injected for the same reasons as {@link OperatorVideoReader}: it is a
 * paid Apify run, so it is absent by default and only agent chat (which has a workspace to bill)
 * supplies one. `createPastedLinkPageReader` in `src/lib/ingest/proxied-page-read.ts` is the one.
 */
export interface OperatorBlockedPageReader {
  read: (url: string) => Promise<ProxiedPageRead>
  /**
   * ENG-1131 — further readers, tried in order when the second reader did not get the article (a
   * refusal, a barrier page, an off-site landing, a run that did not finish). Free ones only: a
   * paid read is never repeated. `via` is recorded on the source row as its `reader`.
   */
  fallbacks?: readonly {
    via: Exclude<SourceReader, 'apify'>
    read: (url: string) => Promise<ProxiedPageRead>
    /** The longest this reader can take. It is skipped when that would run past `deadlineAt`. */
    budgetMs: number
  }[]
}

/**
 * The trust class a read runs under (ENG-176 KTD9 / KTD27). ONE input decides both the social-host
 * exemption and the marker written onto the resulting candidate, so the two can never disagree.
 *
 *  - `operator` — a URL the operator pasted. Exempt from the social-host rejection, and only that.
 *  - `search`   — everything else, including a destination reached by FOLLOWING a link inside a post.
 *                 The operator named the post; they did not name where it points, so a hostile post
 *                 must not be able to launder a social URL into the exempt class through its own
 *                 outbound link. Provenance and trust are separate axes and this is the one place
 *                 they diverge: a followed destination stays a PINNED CITATION (the operator's paste
 *                 is what put it in the set) while holding SEARCH-CLASS trust.
 */
export type ReadTrustClass = 'operator' | 'search'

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
  /**
   * Destinations read by following this post's outbound links — exactly ONE hop (U3/KTD6).
   *
   * Unconditional by design: a newsworthy post is usually a pointer, so the destination is read
   * whenever the post carries one. There is deliberately NO thinness test deciding whether to
   * follow — ENG-170 KTD5 rejected thinness thresholds and KTD6 inherits that.
   *
   * A destination that fails to read appears here as a NAMED failure rather than failing the post
   * that pointed at it: the post survivor is still what lets us tell the operator exactly what was
   * reachable and what was not (R5/AE4). Whether the turn then produces content is the research
   * path's decision, not this module's.
   */
  followed?: OperatorUrlRead[]
}

export interface OperatorReadFailure {
  ok: false
  url: string
  finalUrl: string
  reason: OperatorReadFailureReason
  httpStatus: number | null
  /**
   * ENG-592 — the size facts, carried through from {@link RejectedSource} and logged.
   *
   * THIS IS THE PATH THE OUTAGE HAPPENED ON. A pinned read is terminal: `pinned_read_failed`
   * produces no piece at all, so it is the refusal most in need of a number behind it. The first
   * cut of ENG-592 added byte counts to the search verifier and rebuilt this failure from four
   * fields, dropping them — leaving the exact path that cost five mornings as undiagnosable as
   * before, while the PR claimed the opposite. `logRejection` is also only ever called from
   * `verifySources`, so nothing on this path logged anything at all.
   */
  observedBytes?: number
  declaredBytes?: number
  limitBytes?: number
  batchBytes?: number
  /**
   * ENG-1188 — set only when a backup reader was tried after the direct read failed: why the direct
   * read failed (`timeout`, `empty_body`, or `fetch_failed` for a bot wall). Lets a caller say the
   * backup was tried, and why, instead of "nothing else was tried".
   */
  directReason?: OperatorReadFailureReason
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
  /** {@link ReadTrustClass}. Defaults to `operator`; U3 passes `search` for a followed destination. */
  trust?: ReadTrustClass
  /** Internal: set on a followed destination so it cannot follow its OWN links (one hop only). */
  noFollow?: boolean
  /**
   * Shared outbound-fetch counter for one research call (KTD25). Counts EVERY fetch, pinned URLs and
   * followed destinations alike — the point of the bound is total outbound requests, and counting only
   * the URLs the operator named would miss exactly the half the existing call-count rate limit already
   * misses. Exhausting it is a NAMED refusal, never a silent stop.
   */
  fetchBudget?: { remaining: number }
  /**
   * ENG-568 — the video adapter, injected.
   *
   * ── Why a video may be a source at all ──
   * The comment on `exemptSocialHost` below says the exemption "only buys something when we have a
   * way to actually read the host", and ends: *adding an adapter is what should widen this — not
   * adding a host to a list*. This is that adapter. A TikTok, an Instagram reel or a YouTube video
   * the OPERATOR pasted is read by the watch path, and its transcript is the text — the same shape
   * as the X adapter above, where "the post text IS the body".
   *
   * ── Why it is injected rather than imported ──
   * Reading a video means Apify, ffmpeg and a paid Gemini call, and it is METERED. Importing that
   * from here would put a vendor stack and a credit charge behind a function whose job is to fetch a
   * page, and would make this module untestable without mocking three vendors. Injection also means
   * the capability is absent by default: every caller that does not pass one — the clip-reel path,
   * the automation pipeline — keeps today's behaviour, where these hosts are refused.
   *
   * ── Why `handles` is separate from `read` ──
   * So the decision "is this a video URL" costs nothing and happens before any spend, and so this
   * module needs no import from the acquisition layer to make it.
   */
  videoReader?: OperatorVideoReader
  /**
   * ENG-792 — the turn's X thread cache. A pinned thread `read_social_post` already read this turn
   * is reused instead of running the tweet scraper again. Absent for every caller but agent chat.
   */
  threadCache?: XThreadCache
  /**
   * ENG-843 — the workspace cost ledger. The X thread lookup is a paid Apify run; without this its
   * cost is never recorded. Absent for every caller but agent chat.
   */
  costSink?: CostSink
  /**
   * ENG-998 — read a page again through a residential proxy when it refused us with a bot wall.
   * Operator-trust reads only — every `source_urls` entry the chat passes, whether the operator pasted
   * it or the agent picked it from the library, in a chat turn or an automation turn (both run the
   * same handlers). A FOLLOWED destination never spends it (a hostile post must not choose what we
   * pay to read). At most one read per URL, $0.05 cap each. Absent for every non-chat caller.
   */
  blockedPageReader?: OperatorBlockedPageReader
  /**
   * ENG-1261 — the link is a shop's product page the person pasted (the UGC ad brief). Also spends
   * `blockedPageReader` when the page answered 200 with no text at all: a shop drawn by JavaScript
   * (Shopee) sends a server an empty shell, and the residential reader gets the product.
   * ENG-1188 — and when the direct read TIMED OUT: Sports Direct never answers a server, so without
   * this the link ended at "took too long" with no backup read. A followed destination (`noFollow`)
   * never spends it.
   */
  productPage?: boolean
  /**
   * ENG-998 fix-up — refuse a page that answered with a paywall, a cookie wall or a headline over
   * nothing ({@link barrierPageKind}) instead of making it a source. Set by the research path, the
   * one caller whose reads become a piece's evidence; a followed destination inherits it. Absent for
   * the Studio product-page readers (UGC and product-hero briefs), which read shop pages, not
   * articles. (The second reader always applies the check: only research supplies one.)
   */
  refuseBarrierPages?: boolean
  /**
   * ENG-1131 — epoch ms the caller's search half must end by. A backup-reader fallback that could not
   * finish before it is not started: a late read would push the research tool past its own abort and
   * leave the piece's outcome unknown, which is worse than the named refusal.
   */
  deadlineAt?: number
}

/** What the watch path gives back for a pasted video, in the shape a source needs. */
export interface OperatorVideoRead {
  /** The spoken words. The source text whenever the video has any. */
  transcript: string
  /**
   * ENG-577 — the words shown ON SCREEN, verbatim. The fallback source text for a SILENT video.
   *
   * The poster's own writing, exactly like {@link caption}, which is what makes it citable at all.
   * Never our description of that text: an "on-screen text" blob that also said "bold white sans,
   * centred" would put our reading of a font into a cited excerpt.
   */
  onScreenText?: string
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x'
  /** `@handle` or the channel/author name, used as the outlet label. */
  author?: string
  /** The platform's own caption. Context that rides ahead of the transcript, never a claim. */
  caption?: string
  /** ISO 8601, when the platform reports one. */
  postedAt?: string
  /** The canonical public URL of the video, as the platform reports it. Never a signed URL. */
  canonicalUrl: string
  /**
   * ENG-1820 — EXACT quotes from the video's own captions, each checked word for word. When present
   * they lead the spoken text and the watch transcript is labelled as a summary, so the writer and
   * the claim judge can tell words said from words paraphrased.
   */
  quotes?: BankQuote[]
}

export interface OperatorVideoReader {
  /** Pure and free: does the watch path recognise this URL? Decided BEFORE any spend. */
  handles: (url: string) => boolean
  /** Watch it. A refusal names an existing failure reason so the operator gets one vocabulary. */
  read: (url: string) => Promise<
    | { ok: true; video: OperatorVideoRead }
    | { ok: false; reason: OperatorReadFailureReason }
  >
}

/**
 * Flatten a transcript into the single-line shape a persisted excerpt takes.
 *
 * `buildSynthesisInput` relies on byte parity between the writer's corpus and the persisted excerpt,
 * and `scrubStructural` collapses `\r\n\t` on the way in — so a transcript with its own line breaks
 * would be one string in the prompt and a different one in the row. Collapsing here, once, at the
 * point the text is made, is what keeps those two identical.
 */
function collapseTranscript(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Did the model tell us, in words, that there was nothing to transcribe?
 *
 * The falsy check alone never fires on the case it was written for. The watch prompt says: "If
 * there is no speech, write (no spoken words)." So a silent clip comes back as a NON-EMPTY string,
 * clears the survivor shape, and becomes a cited source whose entire evidentiary content is the
 * model reporting an absence. The recorded probe fixture in this repo holds exactly that spelling,
 * which is how this was caught.
 *
 * Matched loosely because the sentinel is prose the model may punctuate differently. A false
 * positive costs a refusal the operator can act on; a false negative costs a published piece citing
 * a clip that says nothing.
 */
function isSilentTranscript(transcript: string): boolean {
  const bare = transcript.toLowerCase().replace(/[()\[\].,!?"'*_-]/g, ' ').replace(/\s+/g, ' ').trim()
  return /^(there (is|are) )?no (spoken words|speech|audible speech|dialogue|spoken audio)( in (this|the) (video|clip))?$/.test(bare)
}

/**
 * One label per platform, in the shape {@link isPlatformLabelTitle} recognises. A platform missing
 * here is a type error; a platform missing from the regex there is the ENG-774 fix-2 bug (the label
 * became the story's subject).
 */
const VIDEO_PLATFORM_LABELS: Record<OperatorVideoRead['platform'], string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X',
}

/** "@handle on TikTok" — a video's closest thing to a headline, and what the excerpt scores against. */
function videoHeadline(video: OperatorVideoRead): string {
  const platformLabel = VIDEO_PLATFORM_LABELS[video.platform]
  const who = (video.author ?? '').trim()
  return who ? `${who} on ${platformLabel}` : `A video on ${platformLabel}`
}

/**
 * ENG-781 — a caption short enough to BE the headline, for YOUTUBE only: there the watch path puts
 * the video's title in `caption` (ENG-778), and a title is a headline. A TikTok or Instagram
 * caption is the poster's post text — "Everything changing next month" — which is what the video
 * says, not what it is called, and stays the caption with the platform label as headline.
 */
const MAX_CAPTION_HEADLINE_CHARS = 120
function captionAsHeadline(caption: string | undefined): string | null {
  const one = (caption ?? '').replace(/\s+/g, ' ').trim()
  if (!one || one.length > MAX_CAPTION_HEADLINE_CHARS) return null
  if (/#\w+\s+#\w+/.test(one)) return null // hashtag soup is a caption, never a title
  return one
}

/**
 * ENG-781 — is this `candidate.title` one of the LABELS this module makes up when a page has no
 * headline ("A video on YouTube", "@nasa on TikTok", a bare hostname), rather than the page's own
 * statement of its subject? Kept next to `videoHeadline` and `hostLabel`, which produce them, so a
 * new label cannot be added without this predicate seeing it. A consumer deriving a piece's subject
 * from a pinned source must never take one of these for the subject.
 */
export function isPlatformLabelTitle(title: string): boolean {
  const t = (title ?? '').trim()
  if (!t || t === 'Web') return true
  // Every label our own readers write as a headline. Missing one is not harmless: ENG-781 takes a
  // non-label headline as the story's SUBJECT, so a missing platform turned "@nasa on Threads" into a
  // piece about NASA's social-media presence instead of the post (staging, 2026-09-21).
  // Handles are `@name`; a Facebook PAGE name has spaces ("NASA on Facebook"), so that platform
  // alone accepts any name — a real headline ending "… on Facebook" is not a shape we write.
  if (/^(?:(?:A video|A post|@\S+) on (?:YouTube|TikTok|Instagram|Threads|X|Facebook)|.{1,300} on Facebook)$/.test(t)) return true
  // A bare hostname: no spaces, at least one dot, nothing but host characters.
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(t)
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
/** At most this share of a spoken video's excerpt goes to its caption; the rest is the transcript. */
const CAPTION_EXCERPT_SHARE = 0.4

/**
 * ENG-1216 (ENG-575 item 11) — a spoken video's source text, with the poster's caption and the
 * transcript each under its own label ({@link VIDEO_CAPTION_LABEL}, {@link VIDEO_SPOKEN_LABEL}).
 *
 * The caption used to sit unlabelled in front of the transcript while the `video` note told the
 * writer and the claim judge that the whole excerpt was what was said on camera: a claim taken from
 * the caption passed the gate, attributed to a speaker who never said it.
 *
 * Built to fit the excerpt budget WHOLE, so `pinnedSurvivorFromPage`'s window never starts past a
 * label and leaves words unmarked. Each part is windowed on the video's own subject, as before. One
 * line — `buildSynthesisInput` needs byte parity with the collapsed excerpt.
 */
export function labelledSpokenVideoText(
  caption: string,
  transcript: string,
  subject: string,
  maxChars: number,
): string {
  // A poster who TYPES a label into the caption must not be able to move their words under the
  // other one, so neither label survives inside either part.
  const unlabelled = (text: string) => withoutVideoLabels(text).replace(/\s+/g, ' ').trim()
  const cleanCaption = unlabelled(caption)
  const cleanTranscript = unlabelled(transcript)
  const spokenRoom = (captionPart: string) =>
    maxChars - VIDEO_SPOKEN_LABEL.length - 1 - (captionPart ? VIDEO_CAPTION_LABEL.length + captionPart.length + 2 : 0)
  const captionRoom = Math.max(0, Math.floor(maxChars * CAPTION_EXCERPT_SHARE) - VIDEO_CAPTION_LABEL.length - 1)
  const captionPart = cleanCaption && captionRoom > 0 ? selectRelevantExcerpt(cleanCaption, subject, captionRoom) : ''
  const spokenPart = fitSpokenText(cleanTranscript, subject, Math.max(0, spokenRoom(captionPart)))
  return [
    captionPart ? `${VIDEO_CAPTION_LABEL} ${captionPart}` : '',
    `${VIDEO_SPOKEN_LABEL} ${spokenPart}`,
  ].filter(Boolean).join(' ')
}

/** ENG-1820 review — the two quote-bank labels removed from any text we did not write. */
function withoutQuoteBankLabels(text: string): string {
  return text.split(VERBATIM_QUOTES_LABEL).join(' ').split(VIDEO_SUMMARY_LABEL).join(' ').replace(/\s+/g, ' ').trim()
}

/** One `[45:22] Speaker: "…"` entry starts here. */
const BANK_ENTRY_START = /\s(?=\[\d{1,2}:\d{2}(?::\d{2})?\] )/

/**
 * ENG-1820 review — the spoken text cut to `room`. A quote-bank text keeps its verbatim section
 * HEAD-FIRST and whole quotes only (a window that started mid-bank lost the label and left half a
 * quote), then gives the summary whatever is left. Any other text is windowed as before. PURE.
 */
function fitSpokenText(text: string, subject: string, room: number): string {
  if (!text.startsWith(VERBATIM_QUOTES_LABEL)) return selectRelevantExcerpt(text, subject, room)
  if (text.length <= room) return text
  const summaryAt = text.indexOf(VIDEO_SUMMARY_LABEL)
  const bank = (summaryAt < 0 ? text : text.slice(0, summaryAt)).trim()
  const summary = summaryAt < 0 ? '' : text.slice(summaryAt + VIDEO_SUMMARY_LABEL.length).trim()
  const entries = bank.slice(VERBATIM_QUOTES_LABEL.length).trim().split(BANK_ENTRY_START).map((e) => e.trim()).filter(Boolean)
  let kept = VERBATIM_QUOTES_LABEL
  for (const entry of entries) {
    if (kept.length + 1 + entry.length > room) break
    kept += ` ${entry}`
  }
  if (kept === VERBATIM_QUOTES_LABEL) return selectRelevantExcerpt(summary, subject, room)
  const summaryRoom = room - kept.length - 1 - VIDEO_SUMMARY_LABEL.length - 1
  return summary && summaryRoom >= 80
    ? `${kept} ${VIDEO_SUMMARY_LABEL} ${selectRelevantExcerpt(summary, subject, summaryRoom)}`
    : kept
}

/**
 * The two ENG-1216 labels removed from text a poster typed. A typed "[Spoken on camera]" in a post
 * must not make the writer or the claim judge read the words after it as speech (ENG-1228).
 */
function withoutVideoLabels(text: string): string {
  return text.split(VIDEO_CAPTION_LABEL).join(' ').split(VIDEO_SPOKEN_LABEL).join(' ')
}

/**
 * ENG-1216 review — cut a labelled spoken-video excerpt down to a smaller allowance WITHOUT losing a
 * label. `selectCitedSurvivors` shares the excerpt budget between pasted links, and re-windowing the
 * raw string can start past `[Caption, written by the poster]`, leaving caption words unmarked in
 * front of `[Spoken on camera]`. Splits at the spoken label and rebuilds both parts to fit. Null for
 * an excerpt without the spoken label (a row written before the labels), which the caller cuts as
 * before.
 */
export function rewindowLabelledVideoExcerpt(excerpt: string, subject: string, maxChars: number): string | null {
  const spokenAt = excerpt.indexOf(VIDEO_SPOKEN_LABEL)
  if (spokenAt < 0) return null
  const head = excerpt.slice(0, spokenAt).trim()
  // Anything in front of the spoken label is the poster's caption, labelled or not.
  const caption = head.startsWith(VIDEO_CAPTION_LABEL) ? head.slice(VIDEO_CAPTION_LABEL.length) : head
  return labelledSpokenVideoText(caption, excerpt.slice(spokenAt + VIDEO_SPOKEN_LABEL.length), subject, maxChars)
}

function pinnedSurvivorFromPage(
  originalUrl: string,
  page: FetchedSourcePage,
  opts: {
    maxExcerptChars?: number
    publishedDate?: string
    outletLabel?: string
    /** {@link ReadTrustClass} — written onto the candidate so the marker travels WITH the source. */
    trust?: ReadTrustClass
  } = {},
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
    // The exemption marker rides the CANDIDATE (U9/KTD9), so any code that later re-verifies this
    // source reads its trust class off the source itself rather than off a call argument.
    ...(opts.trust !== 'search' ? { operator_pinned: true as const } : {}),
  }

  return {
    source: {
      candidate,
      finalUrl: page.finalUrl,
      excerpt,
      excerptHash,
      excerptVersion: EXCERPT_VERSION,
      score: OPERATOR_SOURCE_SCORE,
      // ENG-276 KTD3 — populated for shape, never read on this path. A pasted URL IS the source
      // (ENG-176) and never enters the quality gate, so nothing scans this slice today. It is filled
      // rather than left optional so the field stays REQUIRED on `VerifiedSource`: an optional head
      // slice is one a future producer can silently forget, and a source with no head slice is a
      // source the paid scan cannot see while looking exactly like one it cleared.
      headSlice: page.text.slice(0, PAID_SCAN_HEAD_CHARS),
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
  const trust: ReadTrustClass = opts.trust ?? 'operator'

  if (opts.fetchBudget) {
    if (opts.fetchBudget.remaining <= 0) {
      return { ok: false, url, finalUrl: url, reason: 'fan_out_exceeded', httpStatus: null }
    }
    opts.fetchBudget.remaining -= 1
  }

  // ── U2: a recognised X status goes through the syndication adapter, never the generic HTML path ──
  // The HTML at an `x.com/…/status/…` URL is a 246 KB JavaScript shell; reading it "succeeds" with
  // chrome, which is worse than refusing. An X URL that is NOT a status (an `/i/article/…` long-form
  // body) is refused outright rather than fetched as a status.
  // An X Article is the SAME author's own long-form body, linked from their own post. The trust rule
  // is unchanged — it is still not exempt, and it is still not fetched — but it earns its own typed
  // reason so the operator is told the specific thing that happened rather than a generic host rule
  // (ENG-176 A4). Checked before the social-host rule, which would otherwise swallow it.
  if (isXArticle(url)) {
    return { ok: false, url, finalUrl: url, reason: 'unsupported_target', httpStatus: null }
  }

  // KTD27 — a FOLLOWED destination holds SEARCH-class trust, so a social host is rejected here,
  // BEFORE any outbound request. The verifier's own check is on the FINAL resolved host and is
  // therefore necessarily post-fetch (it exists to catch a redirect); this pre-check is the cheap
  // half and it is what stops a hostile post from making us fetch an attacker-chosen social URL at
  // all. Both still run: this one on the URL we were handed, the verifier's on where we land.
  if (trust !== 'operator' && isSocialHost(url)) {
    return { ok: false, url, finalUrl: url, reason: 'social_host', httpStatus: null }
  }

  // ── ENG-568: a video the OPERATOR pasted, read by the watch path ──
  //
  // Trust-gated to `operator` for the same reason the X adapter's exemption is: the operator named
  // this video, and a link FOLLOWED out of a post did not. A hostile post must not be able to make
  // us spend a paid watch on a video it chose, so a followed destination falls through to the
  // generic path and is refused by the social-host rule below exactly as before.
  if (trust === 'operator' && opts.videoReader?.handles(url)) {
    const watched = await opts.videoReader.read(url)
    if (!watched.ok) {
      return { ok: false, url, finalUrl: url, reason: watched.reason, httpStatus: null }
    }
    // ENG-1820 review — OUR quote and summary labels can only come from us: a poster's title or caption
    // (or an uploaded caption track) that types one is stripped, or it could forge a "verbatim" section.
    const spoken = withoutQuoteBankLabels(collapseTranscript(watched.video.transcript))
    const watchedWords = isSilentTranscript(spoken) ? '' : spoken
    // ENG-1820 — exact quotes first (they are what a carousel quotes), then the watch transcript,
    // labelled for what it is. Without a bank the text is byte-for-byte what it was.
    const quotes = watched.video.quotes ?? []
    // ENG-1937 — a name the poster typed in their own title is the spelling ("Kenn Ricci", not the
    // transcript's "Ken Ricci"): the writer quotes these words, and the photo check reads them.
    const transcript = alignNamesToTitle(quotes.length > 0
      ? collapseTranscript([
          `${VERBATIM_QUOTES_LABEL} ${withoutQuoteBankLabels(formatQuoteBank(quotes))}`,
          watchedWords ? `${VIDEO_SUMMARY_LABEL} ${watchedWords}` : '',
        ].filter(Boolean).join(' '))
      : watchedWords, watched.video.caption)
    const caption = withoutQuoteBankLabels(collapseTranscript(watched.video.caption ?? ''))
    const onScreenText = withoutQuoteBankLabels(collapseTranscript(watched.video.onScreenText ?? ''))

    // ── ENG-577: a SILENT video is still the poster's words, just typed rather than spoken ──
    //
    // This used to refuse outright, on the reasoning that "a video with no speech has no text to
    // cite". That is true of the TRANSCRIPT and false of the video: an animation, a text-on-screen
    // explainer or a music-only edit carries its whole message in the caption and the words on
    // screen, both written by the poster. Refusing them made a large class of Instagram content
    // watchable but never usable, and the operator was told the page "may need JavaScript or a
    // login" about a video we had just successfully watched.
    //
    // What has NOT changed, and must not:
    //  - the words must be the POSTER'S. `onScreenText` is verbatim by prompt construction; our
    //    reading of the typography stays in the breakdown and never reaches a source.
    //  - a video with no speech, no caption AND no on-screen text is still refused. An excerpt of
    //    nothing would pass the survivor shape and give the claim gate nothing to check.
    //  - the piece is still uncorroborated. `video_captions` is in VIDEO_SOURCE_CLASSES, so
    //    `hasNonSocialSource` excludes it exactly as it excludes `video` (D10 stands).
    const silent = !transcript
    if (silent && !caption && !onScreenText) {
      return {
        ok: false,
        url,
        finalUrl: watched.video.canonicalUrl,
        reason: 'empty_video',
        httpStatus: 200,
      }
    }
    // ENG-781 — a short caption IS the headline (a YouTube title); otherwise the platform label,
    // which `isPlatformLabelTitle` lets a consumer tell apart from a real subject.
    const headline = (watched.video.platform === 'youtube' ? captionAsHeadline(watched.video.caption) : null) ?? videoHeadline(watched.video)
    const page: FetchedSourcePage = {
      finalUrl: watched.video.canonicalUrl,
      httpStatus: 200,
      // Caption first, then the words: the caption is what the poster SAYS the video is, and it is
      // the closest thing to a standfirst. When there is speech the words are the transcript; when
      // there is none they are what the video puts on screen. Every part is the platform's, none
      // is ours. A spoken video labels which part is which (ENG-1216): both are typed by the poster
      // in a silent one, so its `video_captions` note already covers every word.
      text: silent
        ? [caption, onScreenText].filter(Boolean).join(' ')
        : labelledSpokenVideoText(caption, transcript, headline, opts.maxExcerptChars ?? EXCERPT_MAX_CHARS),
      headline,
      docTitle: '',
    }
    const { source, thin, excerptChars } = pinnedSurvivorFromPage(url, page, {
      maxExcerptChars: opts.maxExcerptChars,
      publishedDate: watched.video.postedAt,
      outletLabel: watched.video.author || videoHeadline(watched.video),
      trust,
    })
    // Stated by the producer, never derived from the URL: nothing about a tiktok.com link says the
    // text behind it is a transcript. This is what puts the "quote only what was said" note in front
    // of the writer and the claim judge.
    //
    // ENG-577 — and which of the two notes they get is decided HERE, by whether the video actually
    // had speech. Labelling a silent video `video` would tell the writer to attribute the poster's
    // typed caption to "the speaker on camera", and tell the judge to enforce that same invention.
    source.sourceClass = silent ? 'video_captions' : 'video'
    // No outbound links: a transcript is speech, and a URL "heard" in speech is not a link anyone
    // clicked. Following one would be inventing a citation the operator never pointed at.
    return { ok: true, url, source, thin, excerptChars, outboundLinks: [] }
  }

  // ── ENG-774: a Threads post the OPERATOR pasted, through its public embed page ──
  // Same trust gate as the X adapter: only an operator-pinned read reaches here (the social-host
  // refusal above already turned a FOLLOWED Threads link away). Text-only as a source; the
  // photos are read by read_image_url / the research post path, never cited as words here.
  if (isThreadsHost(url)) {
    const post = await fetchThreadsPost(url, { signal: opts.signal })
    if (!post.ok) {
      return { ok: false, url, finalUrl: url, reason: post.reason, httpStatus: null }
    }
    if (!post.post.text) {
      return { ok: false, url, finalUrl: post.post.postUrl, reason: 'empty_body', httpStatus: 200 }
    }
    const page: FetchedSourcePage = {
      finalUrl: post.post.postUrl,
      httpStatus: 200,
      text: withoutVideoLabels(post.post.text),
      headline: post.post.authorHandle ? `@${post.post.authorHandle} on Threads` : 'A post on Threads',
      docTitle: '',
    }
    const { source, thin, excerptChars } = pinnedSurvivorFromPage(url, page, {
      maxExcerptChars: opts.maxExcerptChars,
      outletLabel: post.post.authorHandle ? `@${post.post.authorHandle}` : 'Threads',
      trust,
    })
    // The poster's typed words — the same class a silent video or an Instagram carousel carries.
    source.sourceClass = 'video_captions'
    return { ok: true, url, source, thin, excerptChars, outboundLinks: [] }
  }

  if (isXHost(url)) {
    const post = await fetchXPost(url, { signal: opts.signal })
    if (!post.ok) {
      return { ok: false, url, finalUrl: url, reason: post.reason, httpStatus: null }
    }
    // ENG-776 — the author's own follow-ups, read from the conversation through the bounded Apify
    // actor. Fail-open to the single tweet; never a refusal. Operator-pinned only: this branch is
    // already trust-gated, and a FOLLOWED link never reaches it.
    const thread = await fetchXThread(post.post, { signal: opts.signal, cache: opts.threadCache, sink: opts.costSink })
    const page: FetchedSourcePage = {
      finalUrl: post.post.statusUrl,
      httpStatus: 200,
      // The post text IS the body — every tweet of the author's thread, numbered, head first.
      // There is no article extraction to do and none to fake. ENG-1221: a video post's speech is
      // never read here (the watch path does not claim X), so the post's typed words cannot sit
      // beside a transcript; one that ever adds speech must label both as ENG-1216 does.
      text: withoutVideoLabels(threadText(thread)),
      // Our own label, in the shape {@link isPlatformLabelTitle} recognises, so ENG-781 takes the
      // post's opening words as the story's subject rather than the author's display name. It is
      // also what {@link pinnedSurvivorFromPage} scores the excerpt window against; a post is almost
      // always shorter than the allowance anyway, in which case the window scan is a no-op.
      headline: post.post.authorHandle ? `@${post.post.authorHandle} on X` : 'A post on X',
      docTitle: '',
    }
    const { source, thin, excerptChars } = pinnedSurvivorFromPage(url, page, {
      maxExcerptChars: opts.maxExcerptChars,
      publishedDate: post.post.createdAt ?? undefined,
      outletLabel: post.post.authorHandle ? `@${post.post.authorHandle}` : post.post.authorName,
      trust,
    })
    // ENG-1228 — the poster's typed words, the same class (and writing rule) as a Threads post. It
    // changes no gate: x.com is a social host, so the post was already first-hand and uncorroborating.
    source.sourceClass = 'video_captions'
    const read: OperatorReadSuccess = {
      ok: true,
      url,
      source,
      thin,
      excerptChars,
      // Every tweet's links, head first, deduped — the one-hop follow sees the whole thread's.
      outboundLinks: Array.from(new Set(thread.tweets.flatMap((t) => t.outboundLinks))),
    }
    return opts.noFollow ? read : { ...read, followed: await followOutboundLinks(read, opts) }
  }

  const fetched = await fetchSourcePage(url, {
    signal: opts.signal,
    budget: opts.budget,
    timeoutMs: opts.timeoutMs,
    // U9/KTD9 — the exemption skips `isSocialHost` and NOTHING else, and it is decided by this read's
    // trust class rather than by a call-level flag shared with searched candidates.
    //
    // But trust class alone is NOT sufficient, because the exemption only buys something when we have
    // a way to actually read the host. Every social platform's public HTML is a login wall or a
    // JavaScript shell — this module's own comment above says reading it "succeeds with chrome, which
    // is worse than refusing" — and only X has an adapter (U2). Exempting on trust alone therefore
    // sent an operator-pasted Instagram / Facebook / TikTok URL down the GENERIC HTML path, where it
    // would extract the login wall, pass as a survivor and be cited: a regression from the honest
    // `social_host` refusal these hosts produced before ENG-176, and the ENG-135 page-chrome-as-
    // evidence class re-opened. The X branch above returns before this line, so by construction the
    // only URLs reaching here are hosts we have no reader for.
    //
    // Adding an adapter is what should widen this — not adding a host to a list.
    exemptSocialHost: false,
  })

  if (
    !fetched.ok
    // A followed destination never starts a paid read. A top-level search-class read may (ENG-1188:
    // the UGC product link), but only when its caller passes a reader.
    && (trust === 'operator' || !opts.noFollow)
    && opts.blockedPageReader
    && fetched.rejected.reason === 'fetch_failed'
    && fetched.rejected.httpStatus !== null
    && BOT_WALL_STATUSES.has(fetched.rejected.httpStatus)
  ) {
    return readThroughSecondReader(url, fetched.rejected.finalUrl, fetched.rejected.httpStatus, opts.blockedPageReader, opts, 'fetch_failed')
  }

  // ENG-1357 — a pasted page that answered but held no article text (New Straits Times and Harian
  // Metro serve a JavaScript shell) gets the free backup readers too: the publisher's own feed copy,
  // then Jina. Not the paid reader: a residential connection fetches the same empty shell. Operator
  // trust only: a backup read is stamped as the operator's pinned source.
  const tryFreeReaders = trust === 'operator' && opts.blockedPageReader?.fallbacks?.length
    ? opts.blockedPageReader
    : null
  if (!fetched.ok && tryFreeReaders && fetched.rejected.reason === 'empty_body') {
    const backup = await readThroughFreeReaders(url, fetched.rejected.finalUrl, tryFreeReaders, opts)
    if (backup) return backup
  }

  // ENG-1261 — a shop product page the person pasted (UGC) spends the full backup reader, paid read
  // first. Search trust, and only when the caller opts in. A followed destination never spends it.
  // ENG-1188 — a direct read that timed out too (Sports Direct). The address already passed the
  // literal private-address check (safeFetch refuses that as `blocked` before any wait), and the
  // backup reader's landing check is the same as for a bot wall. Without `productPage` a timeout
  // still ends here, so research reads are unchanged.
  if (
    !fetched.ok
    && opts.productPage
    && !opts.noFollow
    && opts.blockedPageReader
    && (fetched.rejected.reason === 'empty_body' || fetched.rejected.reason === 'timeout')
  ) {
    const status = fetched.rejected.reason === 'timeout' ? fetched.rejected.httpStatus : fetched.rejected.httpStatus ?? 200
    return readThroughSecondReader(url, fetched.rejected.finalUrl, status, opts.blockedPageReader, opts, fetched.rejected.reason)
  }

  if (!fetched.ok) {
    const bytes = rejectionByteFields(fetched.rejected)
    // ENG-592 — the ONE log line on the pinned path. `logRejection` belongs to `verifySources` and
    // never ran here, so a terminal pinned refusal left no server-side trace of its size at all.
    console.warn('[read-operator-url] pinned read rejected', {
      url,
      finalUrl: fetched.rejected.finalUrl,
      reason: fetched.rejected.reason,
      httpStatus: fetched.rejected.httpStatus,
      ...bytes,
    })
    return {
      ok: false,
      url,
      finalUrl: fetched.rejected.finalUrl,
      reason: fetched.rejected.reason,
      httpStatus: fetched.rejected.httpStatus,
      ...bytes,
    }
  }

  // ENG-998 fix-up — a page that answered 200 with a paywall, a cookie wall or a headline over
  // nothing is not the article. See {@link ReadOperatorUrlOptions.refuseBarrierPages}.
  if (opts.refuseBarrierPages) {
    const barrier = barrierPageKind(fetched.page)
    if (barrier) {
      console.warn('[read-operator-url] pinned read is a barrier page, not the article', { url, finalUrl: fetched.page.finalUrl, barrier })
      // ENG-1357 — the same free readers, for a page that is too short to be the article.
      const backup = barrier === 'too_short' && tryFreeReaders
        ? await readThroughFreeReaders(url, fetched.page.finalUrl, tryFreeReaders, opts)
        : null
      if (backup) return backup
      return {
        ok: false,
        url,
        finalUrl: fetched.page.finalUrl,
        reason: barrier === 'too_short' ? 'empty_body' : 'barrier_page',
        httpStatus: fetched.page.httpStatus,
      }
    }
  }

  const { source, thin, excerptChars } = pinnedSurvivorFromPage(url, fetched.page, {
    maxExcerptChars: opts.maxExcerptChars,
    trust,
  })
  return { ok: true, url, source, thin, excerptChars, outboundLinks: [] }
}

/**
 * ENG-998 — a pasted page that refused our server, read once more through the second reader.
 *
 * The HTML it returns goes through the verifier's own extraction ({@link pageFromProxiedHtml}) and
 * then the SAME {@link pinnedSurvivorFromPage} as a direct read, so the excerpt the writer drafts
 * from is chosen, hashed and version-stamped in the one place, and it is that persisted excerpt the
 * publish-time claim check reads. The only mark it leaves is `readVia`, recorded on the source row.
 *
 * Still a pinned read: a failure here is a NAMED refusal and never a search (KTD3).
 *
 * ENG-998 fix-up — "the reader answered 200" is not "we read the article". On 2026-10-02 this
 * reader came back with the FT's subscribe page, Sky News's cookie wall and Sifted's scrambled
 * paywall text, and each would have been accepted. So a publisher the catalogue already knows its
 * article pages cannot be read through either reader (`articlesUnreadable`, ENG-999) is refused
 * without paying for the read at all, and any other page the proxy returns must pass
 * {@link barrierPageKind} before it becomes a source. Both refuse as `blocked_both_readers`: the
 * operator gets the same plain sentence as any other link neither reader could open.
 */
async function readThroughSecondReader(
  url: string,
  refusedAt: string,
  httpStatus: number | null,
  reader: OperatorBlockedPageReader,
  opts: ReadOperatorUrlOptions,
  /** Why the direct read failed. Stamped on the failure as {@link OperatorReadFailure.directReason}. */
  directReason: OperatorReadFailureReason,
): Promise<OperatorUrlRead> {
  const fail = (reason: OperatorReadFailureReason, finalUrl = refusedAt, status: number | null = httpStatus): OperatorReadFailure => {
    console.warn('[read-operator-url] second reader did not read the page', { url, finalUrl, reason, httpStatus: status, directReason })
    return { ok: false, url, finalUrl, reason, httpStatus: status, directReason }
  }
  if (unreadableArticlePublisher(url) || unreadableArticlePublisher(refusedAt)) return fail('blocked_both_readers')

  const first = await readOnceThrough(url, refusedAt, 'apify', reader.read, opts, fail)
  if (first.ok || first.final) return first.read
  // ENG-1131 — the publisher's own feed, then a free reader. Each gets the same landing, extraction
  // and barrier checks as the second reader. A page that is GONE stops here (a 404 is a fact about
  // the link, not a refusal), and if none of them reads it the second reader's own failure is the
  // one reported, so the operator's sentence is unchanged.
  for (const fallback of reader.fallbacks ?? []) {
    if (opts.deadlineAt !== undefined && Date.now() + fallback.budgetMs > opts.deadlineAt) {
      console.warn('[read-operator-url] no time left for a backup reader', { url, via: fallback.via })
      break
    }
    const next = await readOnceThrough(url, refusedAt, fallback.via, fallback.read, opts, fail)
    if (next.ok) return next.read
    if (next.final) return next.read
  }
  return first.read
}

/**
 * ENG-1357 — the free backup readers ({@link OperatorBlockedPageReader.fallbacks}) for a page that
 * answered 200 with no article text. The read the caller already has stays the one reported when
 * none of them gets the article, so this returns only a success. A paywalled publisher the catalogue
 * knows is never asked about.
 */
async function readThroughFreeReaders(
  url: string,
  landedAt: string,
  reader: OperatorBlockedPageReader,
  opts: ReadOperatorUrlOptions,
): Promise<OperatorReadSuccess | null> {
  if (unreadableArticlePublisher(url) || unreadableArticlePublisher(landedAt)) return null
  const fail = (reason: OperatorReadFailureReason, finalUrl = landedAt, status: number | null = 200): OperatorReadFailure => {
    console.warn('[read-operator-url] a free backup reader did not read the empty page', { url, finalUrl, reason })
    return { ok: false, url, finalUrl, reason, httpStatus: status }
  }
  for (const fallback of reader.fallbacks ?? []) {
    if (opts.deadlineAt !== undefined && Date.now() + fallback.budgetMs > opts.deadlineAt) {
      console.warn('[read-operator-url] no time left for a backup reader', { url, via: fallback.via })
      break
    }
    // Read at the address the page actually answered from: a redirect's target is the article.
    const next = await readOnceThrough(url, landedAt, fallback.via, fallback.read, opts, fail)
    if (next.ok) return next.read as OperatorReadSuccess
    if (next.final) return null
  }
  return null
}

type ReaderAttempt =
  | { ok: true; final: true; read: OperatorUrlRead }
  /** `final`: no other reader should be asked (the page is gone). */
  | { ok: false; final: boolean; read: OperatorReadFailure }

/** One reader's attempt at a page that refused us, through the shared checks. Never throws. */
async function readOnceThrough(
  url: string,
  refusedAt: string,
  via: SourceReader,
  read: (url: string) => Promise<ProxiedPageRead>,
  opts: ReadOperatorUrlOptions,
  fail: (reason: OperatorReadFailureReason, finalUrl?: string, status?: number | null) => OperatorReadFailure,
): Promise<ReaderAttempt> {
  let result: ProxiedPageRead
  try {
    result = await read(refusedAt)
  } catch {
    // An injected reader is meant never to throw; if it does, the run may have started and billed.
    return { ok: false, final: false, read: fail('backup_read_unfinished') }
  }
  if (result.kind === 'unfinished') return { ok: false, final: false, read: fail('backup_read_unfinished') }
  if (result.kind === 'not_found') return { ok: false, final: true, read: fail('fetch_failed', refusedAt, 404) }
  if (result.kind === 'unavailable') return { ok: false, final: false, read: fail('fetch_failed') }
  if (result.kind === 'refused') return { ok: false, final: false, read: fail('blocked_both_readers') }

  // Where the reader LANDED is an address we never checked, and it becomes the citation. A redirect
  // OFF the pasted site (a consent wall, a geo page, a tracker, a social login) means what came back
  // is not the page the operator named, so it is refused rather than cited. (A social host never
  // gets here as the PASTED site: the direct read refuses it as `social_host` before any status.)
  const landed = sameSiteHttpUrl(result.finalUrl, refusedAt)
  if (!landed) return { ok: false, final: false, read: fail('blocked_both_readers', refusedAt, null) }

  const page = await pageFromProxiedHtml(result.html, landed, { url, budget: opts.budget })
  if (!page.ok) {
    return { ok: false, final: false, read: { ...fail(page.rejected.reason, page.rejected.finalUrl, 200), ...rejectionByteFields(page.rejected) } }
  }
  const barrier = barrierPageKind(page.page)
  if (barrier) {
    console.warn('[read-operator-url] a backup reader returned a barrier page, not the article', { url, finalUrl: landed, barrier, via })
    return { ok: false, final: false, read: fail('blocked_both_readers', landed, 200) }
  }
  const { source, thin, excerptChars } = pinnedSurvivorFromPage(url, page.page, {
    maxExcerptChars: opts.maxExcerptChars,
    trust: 'operator',
  })
  source.readVia = via
  console.info('[read-operator-url] pinned read via a backup reader', { url, finalUrl: landed, excerptChars, via })
  return { ok: true, final: true, read: { ok: true, url, source, thin, excerptChars, outboundLinks: [] } }
}

/** `candidate` when it is an http(s) address on `origin`'s host or a subdomain of it (`www.` ignored), else null. */
function sameSiteHttpUrl(candidate: string, origin: string): string | null {
  try {
    const a = new URL(candidate)
    if (a.protocol !== 'http:' && a.protocol !== 'https:') return null
    const bare = (h: string) => h.toLowerCase().replace(/^www\./, '')
    const landedHost = bare(a.hostname)
    const originHost = bare(new URL(origin).hostname)
    // The pasted host or one of its subdomains — never its parent: `x.substack.com` landing on
    // `substack.com` is the platform's login or paywall, not the post.
    return landedHost === originHost || landedHost.endsWith(`.${originHost}`) ? a.toString() : null
  } catch {
    return null
  }
}

/**
 * Read a post's outbound links — ONE hop, unconditionally (U3 / KTD6, KTD27).
 *
 * Unconditional because a newsworthy post is usually a POINTER: the post text is "here is a thing"
 * and the destination is the thing. No thinness test decides whether to follow; ENG-170 KTD5 rejected
 * thinness thresholds and reintroducing one here to gate link-following would fight that decision.
 *
 * Exactly one hop, and the destination reads under SEARCH-class trust (`noFollow`, `trust: 'search'`):
 * the first bounds fan-out and keeps the corpus attributable, the second stops a hostile post from
 * laundering a social URL into the exempt class through its own outbound link.
 */
async function followOutboundLinks(
  read: OperatorReadSuccess,
  opts: ReadOperatorUrlOptions,
): Promise<OperatorUrlRead[]> {
  // ONE link, not all of them (KTD6 is singular: "the post's outbound link"). A post is a pointer at
  // one story; following every `t.co` in a thread would multiply fan-out without adding a source the
  // operator meant, and it is what keeps the total bounded at one destination per pinned URL.
  const link = read.outboundLinks[0]
  if (!link) return []
  return [await readOperatorUrl(link, { ...opts, trust: 'search', noFollow: true })]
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
  const fetchBudget = opts.fetchBudget ?? { remaining: MAX_OPERATOR_FETCHES }
  const results: OperatorUrlRead[] = new Array(urls.length)

  // Anything past the fan-out bound is REFUSED AND NAMED, never silently dropped (R17). Half the
  // budget is reserved for followed destinations — one per pinned URL (KTD6) — so a batch at the
  // pinned ceiling can still follow every post it reads without exhausting the counter mid-flight.
  const admitted = Math.min(urls.length, Math.floor(MAX_OPERATOR_FETCHES / 2))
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
      results[i] = await readOperatorUrl(urls[i], { ...opts, budget, fetchBudget })
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(VERIFY_CONCURRENCY, admitted) }, worker),
  )

  return results
}
