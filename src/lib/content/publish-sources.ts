/**
 * Publish-time research-source emission + gate.
 *
 * The gate keys off the piece's CONTENT CLASS (`content_outputs.content_class`) — what the piece
 * EXPECTS of itself — rather than off `research_derived` + the length of its source array. Keying on
 * the class means the gate can no longer be steered by whether a search happened to return rows
 * (U7 / R19). Text formats get a full `Sources` footnote appended to the body; non-text
 * (video/graphic/audio) get a compact `Sources:` block fitted to the platform's caption limit.
 *
 * Class dispositions (see {@link classifyDisposition}):
 *  - `creative`            → FREE: publishes untouched, nothing appended (AE5).
 *  - `factual`             → NEEDS-SOURCES: must carry its verified sources; append them, and BLOCK if
 *                            the source set is empty (AE6) or (for non-text) won't fit the caption.
 *  - `factual_unverified`  → BLOCKED always: research ran and nothing verified — never publishes,
 *                            regardless of any sources on the row.
 *  - `own_copy` / `own_copy_unsupported` → CITE-IF-ANY (ENG-893): the supporting sources are
 *                            appended like a factual piece's; with none it publishes untouched.
 *  - `pasted_video`        → NEEDS-SOURCES + FLAG (ENG-1383): a highlight reel of the operator's
 *                            pasted video, whose one source is that video. Cited like a factual
 *                            piece, and the caption always carries "From @creator's own footage."
 *                            (built from the server-managed sources, re-added when a caption lacks it).
 *  - NULL                  → the TIME-BOUNDED GRANDFATHER (KTD6): a genuine pre-migration row falls
 *                            back to the old `research_derived` behavior; a post-migration NULL (or a
 *                            row with a missing/unparseable `created_at`) is refused, because RLS lets
 *                            a client mint a NULL-class row through PostgREST and it must NOT read as
 *                            permissive.
 *
 * This is a SIBLING assertion to `assertPublishAllowed` (KTD9) — deliberately NOT folded into it:
 * folding would inherit the agent tool's `isRegulatedWorkspace` conditional and silently disable the
 * gate for every non-regulated workspace.
 *
 * See historical implementation record in Git (### U7.) and
 * historical implementation record in Git
 */

import {
  normalizeSources,
  formatSourceFootnote,
  formatSourceDomainLine,
  captionLength,
  platformCaptionLimit,
  hostnameOf,
  sourceDomains,
  type Source,
} from './sources'
import type { ContentClass } from './content-class'
import { aiPictureCaptionLines, formatPhotoCreditBlock, webPhotoCreditLines } from './photo-credits'
import { pastedVideoFlagLine, withPastedVideoFlag } from './pasted-video-source'
import { postAccount } from './own-post-source'

/**
 * The migration timestamp that bounds the NULL-class grandfather (KTD6). A NULL class on a row
 * created BEFORE this instant is a genuine pre-feature row and keeps the old `research_derived`
 * behavior; a NULL class AT/AFTER it — or a row whose `created_at` is missing or unparseable — is
 * refused, because after the column exists a NULL is client-mintable via PostgREST and reading it as
 * "legacy, publishes freely" would fail open.
 *
 * DEPLOY-GATE: set the `CONTENT_CLASS_MIGRATION_TS` ENV VAR to the instant the class-POPULATING code
 * (U5) goes live in prod — NOT merely the migration's apply time. The column is added by the hand-run
 * migration first, but nothing writes `content_class` until U5 deploys; a row created in that window
 * (column exists, no writer yet) has a legitimately-NULL class and MUST be grandfathered, not refused.
 * So set the env to the U5 code-deploy timestamp (>= the migration apply time). Too early → legit
 * pre-deploy rows wrongly refused; too late → a genuine post-deploy client-minted NULL wrongly
 * grandfathered. Reading it from the env means the exact deploy instant is set at release without a
 * code edit.
 *
 * Fallback when the env is unset = PROD'S MEASURED DEPLOY-READY INSTANT (2026-07-24T13:45:00.000Z),
 * which is also the value set in the env on Vercel Production. Deliberately NOT the migration-apply
 * instant (2026-07-24T10:32:31Z), which this constant used to carry: that was 3h13m before the
 * classifier went live, so an unset/cleared env silently re-created ENG-175 — it blocked the 4
 * legitimately-NULL prod rows created in the migration→deploy gap, including the one ENG-175 exists
 * to unblock. Enumerated on prod 2026-07-25: `content_class IS NULL AND created_at >= 10:32:31Z`
 * returns 4 rows; `>= 13:45Z` returns 0.
 *
 * That is NOT a fail-open. Every row this widens the grandfather over predates the classifier
 * deploy, and the DDL trigger (20260724_add_content_output_class.sql) forces `created_at := now()`
 * on every non-service INSERT — so a client cannot mint a NULL-class row with a backdated timestamp
 * to land inside the window. Anything a client creates today is stamped far after the boundary and
 * still refused. The env stays the mechanism for setting the boundary per environment; the default
 * just no longer disagrees with the value prod actually runs.
 *
 * SET IT FROM THE DEPLOYMENT'S READY INSTANT, NOT THE MERGE COMMIT'S. ENG-175: this env was
 * stamped at 12:51:12.800Z, ~66s after PR #435 merged — but the build still had to finish. The
 * deployed classifier's first output lands at 13:50Z, and the last NULL-class row at 13:07Z, so the
 * live boundary is somewhere in between and 13:45Z sits inside it. (A single `factual` row exists at
 * 10:53Z, before #435 merged at all — a local dev run against prod, not the deployed path; don't
 * read it as the classifier going live early.) Read the boundary off the deployment that went live,
 * or off the first row the DEPLOYED path actually classified.
 *
 * `.trim()` is load-bearing, not cosmetic. `Date.parse` returns NaN for a value with a trailing
 * newline or space — and a `printf`-less `vercel env add`, or a dashboard paste, produces exactly
 * that. Untrimmed, one invisible character routes every NULL-class row down the fail-CLOSED path
 * below. Fails closed rather than open, but it is still a self-inflicted outage of the same shape
 * ENG-175 documents.
 *
 * `||` rather than `??` is deliberate: an env set to the empty string (a cleared dashboard field, a
 * botched `vercel env add`) is indistinguishable in intent from unset, so it takes the documented
 * unset fallback instead of parsing to NaN and blocking EVERY NULL-class row. That is not a
 * fail-open — the fallback is prod's measured deploy-ready instant, and the trigger-forced
 * `created_at` means no row a client creates now can reach it. A genuinely malformed value
 * (`"yesterday"`, an epoch int, a placeholder) is still non-empty, still parses to NaN, and still
 * fails closed loudly below, which is the case that check exists for.
 */
export const CONTENT_CLASS_MIGRATION_TS =
  process.env.CONTENT_CLASS_MIGRATION_TS?.trim() || '2026-07-24T13:45:00.000Z'

/**
 * The grandfather boundary as epoch-ms, parsed ONCE. `CONTENT_CLASS_MIGRATION_TS` is an operator-set
 * env string; a typo (`2026-07-24 10:32 UTC`, an epoch, a placeholder) makes `Date.parse` return NaN.
 * A NaN right-hand side would make the gate's `rowTs >= NaN` comparison ALWAYS false, silently
 * grandfathering every post-migration NULL-class row — a fail-OPEN of the exact bypass this gate
 * exists to close. So a non-finite boundary is treated as fail-CLOSED in {@link classifyDisposition}
 * (every NULL-class row is refused), and we log loudly at module load so the misconfiguration is not
 * silent. The valid fallback default keeps this finite in normal operation.
 */
const CONTENT_CLASS_MIGRATION_TS_MS = Date.parse(CONTENT_CLASS_MIGRATION_TS)
if (!Number.isFinite(CONTENT_CLASS_MIGRATION_TS_MS)) {
  console.error(
    `[publish-sources] CONTENT_CLASS_MIGRATION_TS is not a parseable timestamp (${JSON.stringify(
      CONTENT_CLASS_MIGRATION_TS,
    )}); the NULL-class grandfather now fails CLOSED — every NULL-class row is blocked. ` +
      'Set CONTENT_CLASS_MIGRATION_TS to the U5 code-deploy instant (an ISO-8601 timestamp).',
  )
}

export interface SourcedOutput {
  sources?: unknown
  research_derived?: boolean | null
  /** What the piece EXPECTS of itself (U5). The gate predicate keys off THIS, not the source array. */
  content_class?: ContentClass | null
  /** Row creation time — the grandfather branch needs it; a missing value fails CLOSED (blocks). */
  created_at?: string | null
  // Positive media signals used to tell a text output from a video/graphic/audio one.
  carousel_copy?: unknown
  generated_image_urls?: unknown
  audio_file?: unknown
  video_url?: unknown
  video_status?: unknown
}

/** A video/graphic/audio output → caption gets the compact source block; else it's text → footnote. */
function isNonTextOutput(o: SourcedOutput): boolean {
  return !!(
    o.carousel_copy ||
    o.audio_file ||
    o.video_url ||
    o.video_status ||
    (Array.isArray(o.generated_image_urls) && o.generated_image_urls.length > 0)
  )
}

const BLOCKED_UNVERIFIED_REASON =
  'this piece was researched but no source could be verified — it cannot be published; regenerate it so its claims are backed by verifiable sources'
const BLOCKED_POST_MIGRATION_NULL_REASON =
  'this piece has no content classification and was created after the classification rolled out — it cannot be published; regenerate it so its class and sources are recorded'
const EMPTY_SOURCES_REASON =
  'this piece is research-derived but has no attachable sources'
const EMPTY_SOURCES_GATE_REASON =
  'this piece is research-derived but has no sources attached — regenerate it so its research sources are captured before publishing'

/**
 * The publish disposition for a row, derived ONLY from its content class (with the NULL grandfather).
 *  - `free`          → publishes untouched.
 *  - `needs-sources` → must carry verified sources (append them; block if none / won't fit). With
 *                      `flag`, that line is in the caption that ships, whatever else it says.
 *  - `blocked`       → never publishes, whatever sources it carries.
 */
type PublishDisposition =
  | { kind: 'free' }
  | { kind: 'needs-sources'; flag?: string }
  | { kind: 'blocked'; reason: string }

function classifyDisposition(output: SourcedOutput): PublishDisposition {
  switch (output.content_class ?? null) {
    case 'creative':
      return { kind: 'free' }
    case 'factual':
      return { kind: 'needs-sources' }
    case 'factual_unverified':
      // Research ran and nothing verified — a hard BLOCK, regardless of any sources on the row (AE6).
      return { kind: 'blocked', reason: BLOCKED_UNVERIFIED_REASON }
    case 'own_copy':
    case 'own_copy_unsupported':
      // ENG-893 — the brand's own copy. The sources research found to back its facts ship with it
      // exactly as a factual piece's do; with none found it publishes without (Andre, 29 Sep: "make
      // it; back up facts where possible"). A flagged claim is the APPROVAL gate's business — the
      // routine never approves or publishes `own_copy_unsupported` on its own — not a sources block.
      return normalizeSources(output.sources).length > 0 ? { kind: 'needs-sources' } : { kind: 'free' }
    case 'pasted_video': {
      // ENG-1383 (Andre, 18 Oct) — the operator's own pasted video is the story and its source. Only
      // the styled-video maker writes this class (the column is trigger-guarded against clients), so
      // reading it here cannot widen any other piece. It ships cited like a factual piece, flagged.
      // No video source to name (never written so) → refused, even with the sources opted out.
      const flag = pastedVideoFlagLine(normalizeSources(output.sources))
      return flag ? { kind: 'needs-sources', flag } : { kind: 'blocked', reason: EMPTY_SOURCES_GATE_REASON }
    }
    default: {
      // NULL class → the time-bounded grandfather (KTD6).
      const ts = output.created_at ? Date.parse(output.created_at) : NaN
      // Fail CLOSED on ANY of: a missing/unparseable row created_at; an unparseable boundary constant
      // (NaN would make `ts >= NaN` always false → grandfather everything, the fail-open we guard
      // against); OR a row created at/after the migration — a post-migration NULL is client-mintable
      // via PostgREST and must not be read as permissive. Only a genuine pre-migration row falls back.
      if (
        !Number.isFinite(ts) ||
        !Number.isFinite(CONTENT_CLASS_MIGRATION_TS_MS) ||
        ts >= CONTENT_CLASS_MIGRATION_TS_MS
      ) {
        return { kind: 'blocked', reason: BLOCKED_POST_MIGRATION_NULL_REASON }
      }
      // A genuine pre-feature row → fall back to the OLD `research_derived`-based behavior.
      return output.research_derived ? { kind: 'needs-sources' } : { kind: 'free' }
    }
  }
}

export interface CaptionSourcesResult {
  /** The caption to actually publish (base + appended sources, when applicable). */
  caption: string
  /**
   * True when a needs-sources piece is shipping WITHOUT its source block because the operator
   * explicitly opted out. Distinct from `free` content, which never had a block to omit — callers
   * record this so an uncited research post is an auditable decision rather than a silent gap.
   */
  omittedSources?: boolean
  /** Exact verified block required by a needs-sources disposition, even when already in `caption`. */
  sourceBlock?: string
  /**
   * ENG-845 — the "Photo: outlet" lines for the web-found photos on the carousel that ships, one per
   * distinct outlet, as they appear at the end of `caption`. Absent when the piece used none.
   */
  photoCreditBlock?: string
  /**
   * ENG-1358 — "Some images are AI-generated.", as it appears at the end of `caption`, when a slide of
   * the carousel that ships carries a photo-style AI picture. Absent when none does.
   */
  aiPictureLine?: string
  /** True when the piece must not ship as-is — the caller MUST refuse. */
  blocked: boolean
  reason?: string
}

export interface CaptionSourcesOptions {
  /**
   * Attach the source block to a needs-sources piece. Defaults to TRUE, which is the historical
   * behavior and the safe reading of a request that simply does not mention sources.
   *
   * Passing `false` is an explicit operator decision to publish a research-derived piece uncited.
   * It changes ONLY whether the block is appended. It does NOT make unpublishable content
   * publishable: `factual_unverified` and post-migration-NULL rows stay blocked either way, because
   * those say the CONTENT could not be substantiated — a different fact from "do not print the
   * citation", and not one an operator can wave through from a compose box.
   *
   * Callers that answer to a compliance jurisdiction must not forward an operator's `false` here;
   * see the regulated carve-out at the call site in POST /api/social/post.
   */
  includeSources?: boolean
}

const PHOTO_CREDIT_NO_ROOM_REASON =
  'no room in the caption for the photo credit — shorten the caption and retry'
const AI_PICTURE_NO_ROOM_REASON =
  'no room in the caption for the line saying some images are AI-generated — shorten the caption and retry'

/**
 * Compute the caption that ships, with research sources appended, and the gate decision.
 * `platform` sizes the compact fallback for non-text outputs (X ~280 vs LinkedIn 3000).
 *
 * ENG-845 — a carousel that carries a web-found photo also gets one "Photo: outlet" line per
 * distinct outlet at the very end, read from the server-owned render record (see
 * `photo-credits.ts`), whatever the piece's class and whether or not its sources are printed: the
 * credit is the photo's, not the story's. No web photo → the caption is exactly what it was.
 *
 * ENG-1358 — and, read from the same record, "Some images are AI-generated." once when a slide that
 * ships carries a photo-style AI picture, after the photo lines, under every class as the credit is.
 */
export function applyCaptionSources(
  output: SourcedOutput,
  baseCaption: string,
  platform: string | null | undefined,
  options: CaptionSourcesOptions = {}
): CaptionSourcesResult {
  const sourced = applySourcesBlock(output, baseCaption, platform, options)
  if (sourced.blocked) return sourced
  return appendPhotoCredits(sourced, output, baseCaption, platform)
}

/**
 * The photo lines go last. Directly under a trailing `Sources:` line they share its paragraph, so
 * `fitCaption`/`splitSourcesTail` keep the two together as the one tail a trim must not cut.
 *
 * Fitted to the platform's caption limit exactly as the `Sources:` block is: when the credit is
 * what pushes the caption over, the piece is refused (shorten the caption and retry). A caption
 * that was already over the limit is not blamed on the credit — the caller's own length refusal
 * reports it, with the credit counted. ENG-1358's AI-picture line goes after the photo lines, the same way.
 */
function appendPhotoCredits(
  sourced: CaptionSourcesResult,
  output: SourcedOutput,
  baseCaption: string,
  platform: string | null | undefined,
): CaptionSourcesResult {
  const block = formatPhotoCreditBlock(webPhotoCreditLines(output.carousel_copy))
  // ENG-1358 — never twice: a caption that already holds the line (a re-publish, an edited caption
  // that kept it) gets no second one.
  const [aiLine] = aiPictureCaptionLines(output.carousel_copy)
  if (!block && !aiLine) return sourced
  const caption = sourced.caption
  const found = {
    ...(block ? { photoCreditBlock: block } : {}),
    ...(aiLine ? { aiPictureLine: aiLine } : {}),
  }
  const missing = [
    ...(block && !caption.includes(block) ? [block] : []),
    ...(aiLine && !caption.includes(aiLine) ? [aiLine] : []),
  ]
  if (missing.length === 0) return { ...sourced, ...found }
  const trimmed = caption.trimEnd()
  const lastParagraph = trimmed.split(/\n{2,}/).pop() ?? ''
  // The AI line joins a trailing Sources / photo-credit paragraph, as the credit joins Sources.
  const joinsTail = /^\s*(?:---\s*\n)?sources?\s*:/i.test(lastParagraph) || (block !== '' && lastParagraph.trim() === block)
  const separator = !trimmed ? '' : joinsTail ? '\n' : '\n\n'
  const next = `${trimmed}${separator}${missing.join('\n')}`
  const limit = platformCaptionLimit(platform)
  if (captionLength(caption, platform) <= limit && captionLength(next, platform) > limit) {
    return { caption: baseCaption, blocked: true, reason: missing.includes(block) ? PHOTO_CREDIT_NO_ROOM_REASON : AI_PICTURE_NO_ROOM_REASON }
  }
  return { ...sourced, caption: next, ...found }
}

/**
 * ENG-1441 — does the caption already carry a Sources line of its own that names EVERY verified
 * source? The styled-video maker writes one by name ("Sources: Reuters, @cb_doge."), and appending
 * the publisher line under it showed a reader the same sources twice. PURE.
 *
 * Not a bare-marker check, and not a "mentions" check either. Every item listed on the caption's
 * Sources lines (split on `,` `|` `;` `&` `and`) must BE one verified source — its stored name, its
 * host (or the publisher host it folds into), or the account in a social post's link — and every
 * verified source must be listed. So a fabricated, partial or padded line ("Sources: Reuters, a
 * leaked memo", "Sources: fake-reuters.com") still gets the verified publisher line appended. Only
 * lines that START with "Sources:"/"Source:" count; a "Video:", "Photos:" or flag line never does.
 *
 * `persisted` is the row's whole stored source list. `sources` (the cited set) is capped, and the
 * styled-video maker lists every stored source, so an item may name one past the cap: it is still a
 * persisted source, never caption text, and is allowed — but every CITED source must be listed.
 */
export function captionNamesEverySource(caption: string, sources: Source[], persisted: unknown = sources): boolean {
  if (sources.length === 0) return false
  const domains = sourceDomains(sources)
  const cited = sources.map((source) => sourceNames(source, domains))
  const stored = Array.isArray(persisted)
    ? persisted.flatMap((entry): Source[] => {
        const url = entry && typeof entry === 'object' ? (entry as { url?: unknown }).url : null
        if (typeof url !== 'string' || !hostnameOf(url.trim())) return []
        const name = (entry as { source_name?: unknown }).source_name
        return [{ url: url.trim(), source_name: typeof name === 'string' ? name : undefined }]
      })
    : []
  const known = [...cited, ...stored.map((source) => sourceNames(source, domains))]
  const isKnown = (item: string) => known.some((names) => names.has(item))
  const items = captionSourcesLines(caption).flatMap((rest) => sourceItems(rest, isKnown))
  if (items.length === 0) return false
  return (
    items.every(isKnown) &&
    cited.every((names) => items.some((item) => names.has(item)))
  )
}

/** What follows the label on each of the caption's own Sources lines (Markdown emphasis or a bullet allowed). */
function captionSourcesLines(caption: string): string[] {
  return caption
    .split(/\r?\n/u)
    .map((line) => line.trim().replace(/^[*_#>•\-\s]+/u, '').match(/^sources?\s*[*_]*\s*[:：](.*)$/iu)?.[1])
    .filter((rest): rest is string => rest !== undefined)
}

/**
 * The listed items of one Sources line, each normalised as a source name is. A name that itself
 * holds "&" or "and" (AT&T, Procter and Gamble) is kept whole when it is a stored name.
 */
function sourceItems(rest: string, isKnown: (item: string) => boolean): string[] {
  return rest.split(/\s*[,，、|;；]\s*/u).flatMap((segment) => {
    const whole = normaliseName(segment)
    if (!whole || isKnown(whole)) return whole ? [whole] : []
    return segment.split(/\s*(?:&|\band\b)\s*/iu).map(normaliseName).filter(Boolean)
  })
}

/** One comparable form for a listed item or a source's name: a link reads as its host; no "@", "www." or wrapping. */
function normaliseName(raw: string): string {
  const name = raw.trim().replace(/^[\s*_`"'“”‘’([]+|[\s*_`"'“”‘’)\].!?:]+$/gu, '')
  // Only a whole link reads as its host — "https://a.com/x and B" is two items, not one link.
  const host = /^https?:\/\/\S+$/iu.test(name) ? hostnameOf(name) : ''
  return (host || name).replace(/^@+/u, '').replace(/^www\./iu, '').toLowerCase()
}

/** Every name a reader could know one verified source by, normalised. */
function sourceNames(source: Source, domains: readonly string[]): Set<string> {
  const host = hostnameOf(source.url)
  return new Set(
    [
      host,
      ...domains.filter((domain) => host === domain || host.endsWith(`.${domain}`)),
      source.source_name ?? '',
      postAccount(source.url) ?? '',
    ]
      .map(normaliseName)
      .filter((name) => name.length >= 2),
  )
}

function applySourcesBlock(
  output: SourcedOutput,
  baseCaption: string,
  platform: string | null | undefined,
  options: CaptionSourcesOptions,
): CaptionSourcesResult {
  const disposition = classifyDisposition(output)

  // Creative / grandfathered-non-research → strict no-op (publishes untouched).
  if (disposition.kind === 'free') return { caption: baseCaption, blocked: false }

  // factual_unverified / post-migration NULL → never publishes, whatever sources it carries.
  if (disposition.kind === 'blocked') {
    return { caption: baseCaption, blocked: true, reason: disposition.reason }
  }

  // ENG-1383 — a pasted-video highlight's flag line ships on every caption, cited or not: it is what
  // lets the piece post with the operator's video as its only source.
  const flag = disposition.flag

  // The operator asked to publish this one without its citations. Nothing is appended, and the
  // empty-sources refusal below is not raised either: that refusal exists to stop research content
  // shipping uncited BY ACCIDENT, and this is the deliberate case it was never aimed at. The
  // decision is reported back so the caller can record it.
  if (options.includeSources === false) {
    return { caption: flag ? withPastedVideoFlag(baseCaption, flag) : baseCaption, blocked: false, omittedSources: true }
  }

  // needs-sources (factual, or a grandfathered research-derived row): must carry its sources.
  const sources = normalizeSources(output.sources)
  if (sources.length === 0) {
    // Expected to carry sources but has none attached — refuse rather than ship uncited "research"
    // content (AE6).
    return { caption: baseCaption, blocked: true, reason: EMPTY_SOURCES_REASON }
  }

  // Replace only the canonical persisted footnote. Arbitrary client-authored "Sources:" text must
  // not suppress the verified publisher line — only one listing exactly the verified set does
  // ({@link captionNamesEverySource}, ENG-1441).
  const footnote = formatSourceFootnote(sources)
  const unfooted = footnote ? baseCaption.split(footnote).join('').trimEnd() : baseCaption
  const base = flag ? withPastedVideoFlag(unfooted, flag) : unfooted
  const block = formatSourceDomainLine(sources)

  if (isNonTextOutput(output)) {
    const maxChars = platformCaptionLimit(platform) - captionLength(base, platform)
    // Dedupe the exact rendered block, or a Sources line of the caption's own that already names
    // every verified source (ENG-1441) — never a bare "Sources:" marker.
    if (block && (base.includes(block) || captionNamesEverySource(base, sources, output.sources))) {
      return { caption: base, sourceBlock: block, blocked: false }
    }
    if (!block || captionLength(block, platform) > maxChars) {
      return {
        caption: baseCaption,
        blocked: true,
        reason: 'no room in the caption for the required research sources — shorten the caption and retry',
      }
    }
    return { caption: base + block, sourceBlock: block, blocked: false }
  }

  // Text formats. The limit is checked for LinkedIn only, as before: X's thread splitter carries a
  // long tail by design, and enforcing a 280-character ceiling here would refuse posts that path
  // handles correctly.
  const caption = base.includes(block) || captionNamesEverySource(base, sources, output.sources) ? base : base + block
  if (
    platform?.toLowerCase() === 'linkedin' &&
    captionLength(caption.trim(), platform) > platformCaptionLimit(platform)
  ) {
    return {
      caption: baseCaption,
      blocked: true,
      reason: 'no room in the caption for the complete required research sources — shorten the caption and retry',
    }
  }
  return { caption, sourceBlock: block, blocked: false }
}

/**
 * Existence gate for publish paths that don't build a per-platform caption (the agent's
 * executePublishContent + the internal content-feed publish, which only queue posts / flip
 * review_status). Returns a reason string when the piece may NOT publish; null when publishing may
 * proceed. Keys off the same class disposition as {@link applyCaptionSources}, so the two stay
 * consistent.
 */
export function sourcesGateReason(output: SourcedOutput): string | null {
  const disposition = classifyDisposition(output)
  if (disposition.kind === 'free') return null
  if (disposition.kind === 'blocked') return disposition.reason
  // needs-sources → require at least one persisted source.
  if (normalizeSources(output.sources).length === 0) return EMPTY_SOURCES_GATE_REASON
  return null
}
