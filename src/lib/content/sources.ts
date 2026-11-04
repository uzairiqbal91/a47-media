/**
 * Research-source provenance formatting.
 *
 * Content produced via the Mission Control agent that was DERIVED FROM RESEARCH must carry its
 * research sources when it is published — a `Sources` footnote at the end of a text body, or a
 * `Sources:` block appended to the caption/description that ships alongside a video/graphic/audio
 * asset. This module is the single formatter for both, so every publish route renders provenance
 * identically.
 *
 * Sources originate on `news.sources` (written by researchTopicToArticle) and are persisted onto
 * `content_outputs.sources` at generation time. See
 * historical implementation record in Git
 */

import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'
import { VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL } from '@/lib/ingest/youtube-quote-bank-format'

/**
 * ENG-276 R7/KTD7 — the structured source label that travels with a source row.
 *
 * ── Why it lives HERE and not beside the gate that derives it ──
 * `Source` is this file's type and this file is reachable from client components, so the enum has to
 * sit somewhere with no server-only imports. `source-quality.ts` — where the URL is inspected — pulls
 * in `grounded-judge`, and through it `node:crypto`. Splitting the VALUE (here, pure) from the
 * DERIVATION (there, server) is what lets a citation chip render a label without dragging the judge
 * into the browser bundle.
 *
 * A closed enum of SERVER-DERIVED values, never page text. That is what makes it a safe named
 * exception to the writer-block rule: the writer gains a visible line whose content this codebase
 * authored, not one a fetched page can populate.
 *
 * It is an enum rather than a boolean because the next label anyone wants — an opinion column, a
 * client-declared preferred outlet (ENG-339) — is a sibling of these, and an `is_press_release: true`
 * field would have to be replaced rather than extended.
 *
 * `video` (ENG-568) is the second member. It marks a source whose text is a TRANSCRIPT of a video
 * the operator pasted, read by the watch path — not a fetched page. Only the operator-pinned video
 * adapter can produce it, which is what makes it a reliable "this came from a video" signal
 * downstream rather than a guess from the URL.
 */
export const SOURCE_CLASSES = ['press_release', 'video', 'video_captions'] as const
export type SourceClass = (typeof SOURCE_CLASSES)[number]

/**
 * ENG-577 — every class whose text came out of a WATCHED VIDEO rather than a fetched page.
 *
 * A set rather than a comparison, and that is the whole point. `content-class.ts` excluded video
 * from corroboration with a bare `source_class !== 'video'`; the moment a second video class exists,
 * that test silently stops covering it and a piece sourced only to one silent reel would publish as
 * corroborated — re-opening exactly the hole ENG-568's D10 closed. A caller that asks "is this a
 * video source" cannot forget a member; a caller comparing to one string already did.
 */
export const VIDEO_SOURCE_CLASSES: readonly SourceClass[] = ['video', 'video_captions'] as const

/** True for any source whose text came from a watched video. See {@link VIDEO_SOURCE_CLASSES}. */
export function isVideoSourceClass(value: unknown): boolean {
  return typeof value === 'string' && (VIDEO_SOURCE_CLASSES as readonly string[]).includes(value)
}

/**
 * ENG-1216 (ENG-575 item 11) — the two markers inside a SPOKEN video's excerpt. The reader writes
 * them (`read-operator-url.ts`) and {@link sourceClassNote} explains them, from one definition, so
 * the writer, the claim judge and the excerpt can never disagree about which words were typed and
 * which were said.
 */
export const VIDEO_CAPTION_LABEL = '[Caption, written by the poster]'
export const VIDEO_SPOKEN_LABEL = '[Spoken on camera]'
export { VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL } from '@/lib/ingest/youtube-quote-bank-format'

/** Narrow an untrusted jsonb value to the closed enum. Anything else is treated as unlabelled. */
export function isSourceClass(value: unknown): value is SourceClass {
  return typeof value === 'string' && (SOURCE_CLASSES as readonly string[]).includes(value)
}

/**
 * The one place a source class is rendered into prose, shared by the writer prompt and the
 * claim-check judge's outlet line.
 *
 * ONE string, two consumers, deliberately: the writer is told how to attribute and the judge is told
 * what to enforce, and the two disagreeing about what the label MEANS is how a rule becomes
 * unenforceable — the writer attributes one way while the judge checks for another and neither is
 * wrong. Imperative in shape because the writer is the side that can act on it.
 */
export function sourceClassNote(sourceClass: SourceClass): string {
  switch (sourceClass) {
    case 'press_release':
      return 'company press release — attribute as the company\'s own statement, never as an '
        + 'independent study or finding'
    // ENG-1216 (ENG-575 item 11) — the excerpt carries the poster's caption AND the transcript, so
    // the note says which is which. Told only "transcript", the judge passed a claim taken from the
    // caption while the writer attributed it to the speaker.
    case 'video':
      return `transcript of a video the operator supplied. Text after ${VIDEO_SPOKEN_LABEL} is what `
        + 'was said on camera — attribute it as what the speaker said, and quote only words the '
        + `transcript actually contains. Text after ${VIDEO_CAPTION_LABEL} is the poster's typed `
        + 'caption — attribute it as what the post says in writing, never as anything a speaker said '
        + 'on camera. Never describe either as a published report. '
        // ENG-1820 — a long YouTube video carries two kinds of spoken text: exact caption quotes and
        // the video model's summary. Only the first may ever sit inside quotation marks.
        + `When the spoken text has ${VERBATIM_QUOTES_LABEL}, ONLY the words inside that section are `
        + 'verbatim: a direct quote must copy one of them exactly, in quotation marks, with the speaker '
        + `it names. Text after ${VIDEO_SUMMARY_LABEL} is a paraphrase of the whole video — use it for `
        + 'what was discussed, never put it in quotation marks, and never present it as anyone\'s exact words'
    // ENG-577 — the SILENT twin, and the distinction is the entire reason it is a separate class.
    // Handed the `video` note, a writer working from a caption would attribute the poster's typed
    // words to a speaker, and the claim judge would enforce that same wrong rule: both would agree,
    // and both would be describing something nobody said out loud.
    // ENG-777 — a photo or carousel POST the operator supplied reads through the same class: its
    // caption and the words on its slides are typed by the poster, which is exactly this rule.
    case 'video_captions':
      return 'a social post, or a video with NO SPEECH, that the operator supplied — this text is '
        + 'its caption and the words shown on screen or on its slides. Attribute it as what the post '
        + 'says in writing, never as anything anyone said, and never write that a speaker, narrator '
        + 'or voice claimed it. Quote only words this text actually contains, and never describe it '
        + 'as a published report'
  }
}

export interface Source {
  url: string
  title?: string
  source_name?: string
  published_date?: string
  /**
   * Verification carriage (source-verification U2/U3). Written onto `news.sources` by
   * researchTopicToArticle for each VERIFIED survivor and preserved through this normalizer so the
   * publish-time claim check (U8) can read what was verified WITHOUT re-fetching. `normalizeSources`
   * runs on the exact `news.sources → content_outputs.sources` copy hop, and a whitelist that dropped
   * these would make R23 inert (and U8, being fail-closed, would then block every factual publish).
   * Free-form jsonb — no migration. Absent on legacy/citation-only entries.
   */
  excerpt?: string
  excerpt_hash?: string
  /**
   * Evidence-contract version of `excerpt` (ENG-135 U3; written as `EXCERPT_VERSION` by the verifier).
   * `>= 2` means the excerpt is the topic-relevant 4,000-char window of the ARTICLE BODY; absent means
   * a pre-fix head-500 slice that on a real news template is page chrome, which U8 was never
   * calibrated for. `checkClaims` skips the claim check when NO source carries the marker, so a
   * pre-fix piece is not permanently unpublishable. Dropping this field from the whitelist below
   * would route every NEW row down that skip and disable U8 entirely — see R-D in the plan.
   */
  excerpt_v?: number
  final_url?: string
  /**
   * ENG-998 — which reader produced `excerpt` when it was not our own direct fetch: `'apify'` for a
   * page that refused our server and was read through Apify's residential proxy. Absent = direct.
   * Provenance only; nothing gates on it. ENG-1131 — `'feed'`: the publisher's own RSS feed carried
   * the article's full text; `'jina'`: Jina Reader read the page.
   */
  reader?: 'apify' | 'feed' | 'jina'
  /**
   * ENG-276 R7/KTD7 — what KIND of source this is, when the server could tell.
   *
   * `'press_release'` today. A structured field rather than a suffix on {@link Source.source_name},
   * because that string renders verbatim in the reader-facing citation chip and is read as outlet
   * IDENTITY by the claim-check judge — a parenthetical there pollutes both.
   *
   * ABSENT means "ordinary reporting, or a row written before this field existed". The two are
   * deliberately indistinguishable: there is no migration, and treating an unlabelled legacy row as
   * unlabelled is correct in both readings.
   */
  source_class?: SourceClass
}

/**
 * Re-cap on the `news.sources → content_outputs.sources` copy hop, so any consumer path is bounded.
 *
 * DERIVED, never a literal (ENG-176 KTD18). While this was a flat 5 it silently truncated a cited set
 * that legitimately held more — an operator pastes six URLs, `selectCitedSurvivors` pins all six, the
 * writer drafts from six excerpts, and this hop persists five. The writer would then have read
 * evidence the publish-time claim check never sees: the exact writer/gate SET divergence ENG-170 R2
 * closed one call earlier. It must track {@link MAX_CITED_SET_SIZE}, which tracks the evidence budget.
 */
const MAX_SOURCES = MAX_CITED_SET_SIZE

/**
 * Per-platform caption character budgets. Used to decide the full-vs-domains compact fallback for
 * the appended sources block. Conservative values (the real limits are these or higher), so we
 * never over-fill. Unknown platforms get a generous default.
 */
export const PLATFORM_CAPTION_LIMIT: Record<string, number> = {
  x: 280,
  twitter: 280,
  instagram: 2200,
  tiktok: 2200,
  linkedin: 3000,
  facebook: 63206,
  youtube: 5000,
  threads: 500,
}

export function platformCaptionLimit(platform: string | null | undefined): number {
  if (!platform) return 3000
  return PLATFORM_CAPTION_LIMIT[platform.toLowerCase()] ?? 3000
}

const X_LIKE = new Set(['x', 'twitter'])
const X_URL_WEIGHT = 23
const X_SINGLE_WEIGHT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
]
const CAPTION_URL_PATTERN = /\b(?:(?:https?:\/\/|www\.)\S+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?:\/\S*)?)/gi
const X_EMOJI_GRAPHEME = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F|\u200D/u

function xTextWeight(text: string): number {
  let total = 0
  const graphemes = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment)
    : Array.from(text)
  for (const grapheme of graphemes) {
    if (X_EMOJI_GRAPHEME.test(grapheme)) {
      total += 2
      continue
    }
    for (const char of grapheme) {
      const codePoint = char.codePointAt(0) ?? 0
      total += X_SINGLE_WEIGHT_RANGES.some(([lo, hi]) => codePoint >= lo && codePoint <= hi) ? 1 : 2
    }
  }
  return total
}

/** Length in the units enforced by the destination platform. */
export function captionLength(text: string, platform: string | null | undefined): number {
  if (!X_LIKE.has((platform ?? '').toLowerCase())) return Array.from(text).length

  const normalized = text.normalize('NFC')
  let total = 0
  let cursor = 0
  CAPTION_URL_PATTERN.lastIndex = 0
  for (const match of normalized.matchAll(CAPTION_URL_PATTERN)) {
    const start = match.index ?? 0
    const rawUrl = match[0]
    const url = rawUrl.replace(/[.,!?;:'"\u201D\u2019\u2026]+$/u, '')
    total += xTextWeight(normalized.slice(cursor, start))
    total += url ? X_URL_WEIGHT : 0
    total += xTextWeight(rawUrl.slice(url.length))
    cursor = start + match[0].length
  }
  return total + xTextWeight(normalized.slice(cursor))
}

/** Extract a bare hostname (`www.` stripped) from a URL, or '' if it isn't a valid http(s) URL. */
export function hostnameOf(url: string): string {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * Coerce arbitrary jsonb (news.sources / content_outputs.sources) into a clean Source[]:
 * keep only entries with a valid http(s) URL, dedupe by URL, cap at MAX_SOURCES. Order preserved.
 */
export function normalizeSources(raw: unknown): Source[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: Source[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const url = typeof e.url === 'string' ? e.url.trim() : ''
    if (!url || !hostnameOf(url)) continue
    if (seen.has(url)) continue
    seen.add(url)
    out.push({
      url,
      title: typeof e.title === 'string' ? e.title : undefined,
      source_name: typeof e.source_name === 'string' ? e.source_name : undefined,
      published_date: typeof e.published_date === 'string' ? e.published_date : undefined,
      // Preserve the verification carriage (U2/U3 → U8). This normalizer is the one hop that copies
      // news.sources into content_outputs.sources; a whitelist that dropped these would make R23 inert.
      excerpt: typeof e.excerpt === 'string' ? e.excerpt : undefined,
      excerpt_hash: typeof e.excerpt_hash === 'string' ? e.excerpt_hash : undefined,
      // ENG-135 U3: the evidence-contract marker rides the SAME hop. A non-numeric value is treated as
      // absent (legacy), which is the fail-safe direction — it skips U8 rather than judging chrome.
      excerpt_v: typeof e.excerpt_v === 'number' ? e.excerpt_v : undefined,
      final_url: typeof e.final_url === 'string' ? e.final_url : undefined,
      // ENG-998 — the reader provenance rides the same copy hop as the excerpt it describes.
      reader: e.reader === 'apify' || e.reader === 'feed' || e.reader === 'jina' ? e.reader : undefined,
      // ENG-276 KTD7 — the label rides the SAME `news.sources → content_outputs.sources` hop as the
      // verification carriage. A whitelist that dropped it would make the writer's note and the
      // judge's outlet line disagree with the persisted row the moment anything re-reads it.
      //
      // Re-validated against the closed enum rather than copied as a string: this normalizer is the
      // boundary where a hand-edited or legacy jsonb row becomes typed data, and an arbitrary string
      // reaching `sourceClassNote` would render an unhandled case into a writer prompt.
      source_class: isSourceClass(e.source_class) ? e.source_class : undefined,
    })
    if (out.length >= MAX_SOURCES) break
  }
  return out
}

/**
 * ENG-298 KTD1 — does this `news` row carry any source at all? The ONE owner of that question.
 *
 * Every lane that reaches an article for new work (agent search, the podcast picker, the
 * scheduled-automation picker, by-ID resolution, the watchdog's daily count) asks it, and they must
 * all agree: a lane with its own idea of "sourced" is how 16,847 unsourced editorial rows stayed
 * reachable while the class rule said the feed carried provenance.
 *
 * Applied in APP CODE after the fetch, never as a DB filter — no jsonb predicate in this repo can
 * express it, because `news.sources` holds two shapes (live profile, 2026-08-19):
 *
 *   - jsonb ARRAY (29,224 rows) — the current shape. {@link normalizeSources} answers it, which also
 *     drops junk entries, so an array of malformed objects reads as unsourced rather than sourced.
 *   - jsonb STRING (519 rows) — Jan–Mar 2026 editorial rows storing ONE bare URL. `normalizeSources`
 *     returns `[]` for these (it only walks arrays), so testing it alone would mark 506 genuinely
 *     sourced rows unsourced. They were sourced when the audit counted them and they stay sourced
 *     here; the emptiness test is on the trimmed string, matching the 13 empty-string rows that are
 *     genuinely unsourced.
 *
 * Deliberately NOT a URL-validity test on the string arm: the audit's sourced/unsourced split — the
 * number this whole plan is measured against — counted non-empty strings as sourced, and a stricter
 * test here would silently re-classify rows nobody re-examined.
 */
export function articleHasSources(rawSources: unknown): boolean {
  if (typeof rawSources === 'string') return rawSources.trim().length > 0
  return normalizeSources(rawSources).length > 0
}

/** Display label for a source: publication name if we have one, else the hostname. */
function sourceLabel(s: Source): string {
  const name = (s.source_name || s.title || '').trim()
  return name || hostnameOf(s.url)
}

/** The marker every rendered block starts with — used to detect/avoid double-appending. */
export const SOURCES_MARKER = 'Sources:'

/**
 * STRUCTURAL shape emitted by our text-body footnote (`formatSourceFootnote` /
 * `appendFootnoteToTextContent`): the `---` rule line immediately above `Sources:`. It distinguishes
 * an ordinary prose mention from a footnote for layout/splitting, but is not proof of provenance:
 * model text can imitate the same two lines. Untrusted append/dedupe paths must compare the exact
 * canonical block derived from persisted verified sources.
 */
export const STRUCTURAL_SOURCES_MARKER = `---\n${SOURCES_MARKER}`

/**
 * True if a caption/body already carries a rendered sources block (avoid double-append).
 *
 * DELIBERATELY a bare-substring test — retained for callers that only need a cheap "does this text
 * mention sources at all" check. It is NOT safe as an idempotency guard against fabricated input:
 * a client/model caption containing the literal "Sources:" trips it. Untrusted append/dedupe paths
 * must compare against the exact canonical block derived from persisted verified sources instead.
 * {@link hasStructuredSourcesBlock} is only suitable for trusted layout/splitting after append.
 */
export function hasSourcesBlock(text: string | null | undefined): boolean {
  return !!text && text.includes(SOURCES_MARKER)
}

const UNTRUSTED_SOURCES_MARKER = /(?:^|[^\p{L}\p{N}_])sources\s*:/iu

function isUntrustedSourcesSectionLabel(text: string): boolean {
  return text.split(/\r?\n/u).some((rawLine) => {
    let line = rawLine.trim()
    if (!line) return false

    let renderedAsSectionLabel = false
    const htmlHeading = line.match(/^<h([1-6])(?:\s[^>]*)?>(.*?)<\/h\1>$/iu)
    if (htmlHeading) {
      line = htmlHeading[2].trim()
      renderedAsSectionLabel = true
    } else if (/^#{1,6}(?:\s|$)/u.test(line)) {
      line = line.replace(/^#{1,6}\s*/u, '').replace(/\s+#{1,6}$/u, '').trim()
      renderedAsSectionLabel = true
    }

    // Reduce nested inline markup to rendered text before matching the reserved label grammar.
    // Repeating covers combinations such as `**_Sources_**`; underscores inside ordinary words
    // (for example `data_sources`) remain intact because only punctuation-bound runs are removed.
    for (let pass = 0; pass < 3; pass += 1) {
      const rendered = line
        .replace(/<\/?(?:strong|b|em|i)\b[^>]*>/giu, '')
        .replace(/\[([^\]\r\n]+)\]\([^\r\n]+\)/gu, '$1')
        .replace(/(?<![\p{L}\p{N}])[*_]{1,3}|[*_]{1,3}(?![\p{L}\p{N}])/gu, '')
        .trim()
      if (rendered === line) break
      line = rendered
    }

    if (/^sources\s*(?::[^\r\n]*)?$/iu.test(line)) return true
    if (renderedAsSectionLabel && /^sources\s*(?:&|and\b|[—–-])\s*\S.*$/iu.test(line)) {
      return true
    }
    return /^sources\s*(?:(?:&|and\b)\s*(?:references?|citations?|further\s+reading|links?|bibliography)|[—–-]\s*(?:references?|citations?|further\s+reading|links?|bibliography))\s*(?::[^\r\n]*)?$/iu.test(line)
  })
}

/**
 * The prompt half of {@link hasUntrustedSourcesMarker} — the rule the gate below enforces, stated
 * to the model that the gate judges.
 *
 * It lives HERE, beside the check, because for three days it lived nowhere. The gate shipped on
 * 2026-08-13 and no writer prompt has ever mentioned Sources at all, so a model was rejected for
 * a behaviour it was never asked to avoid — and, on a client whose approved editorial guideline
 * asks for "a full numbered source list at end", was rejected for obeying the instruction the same
 * prompt handed it. Daman Markets generated nothing from 2026-08-13 to 2026-08-16: five attempts,
 * five identical refusals, and the run row left at `generating` each time.
 *
 * The client's intent is not refused, only its mechanics: the writer still marks each claim, and
 * `appendFootnoteToTextContent` supplies the numbered list from the sources we actually fetched.
 * Saying WHY matters — told only "do not", a model asked for citations writes the list under some
 * other heading, which the section-label arm above then rejects just as hard.
 */
export const NO_MODEL_SOURCES_BLOCK_RULE = `SOURCES ARE APPENDED FOR YOU — NEVER WRITE YOUR OWN.
Do not end the piece with a "Sources", "References", "Citations", "Further reading" or
"Bibliography" list, under any heading or formatting. The verified source list is appended
automatically from the sources that were actually fetched and checked, and a piece carrying its own
list is DISCARDED — nothing is saved and the operator gets nothing.
Superscript or numbered in-text citation markers are fine, and remain encouraged where the
creator's guideline asks for them. It is only the closing list that is not yours to write.
This rule outranks any instruction elsewhere in this prompt, including the creator's own editorial
guideline, if that guideline asks for a source list at the end.`

/**
 * Find a model-authored Sources marker anywhere in a generated payload.
 *
 * Generated text is structured: newsletters, threads and blogs render strings outside a scalar
 * body. Walking the parsed JSON keeps those fields under the same provenance rule. The token is
 * case-insensitive and permits heading/spacing variants, while the left boundary avoids treating
 * words such as "resources:" as a marker. A colonless `Sources` label is only a marker when it
 * occupies a whole rendered label (Markdown/HTML heading, emphasis, or link label). Sources-led
 * section labels such as "Sources & References" are also reserved, while ordinary prose such as
 * "sources familiar with the matter" remains valid.
 */
export function hasUntrustedSourcesMarker(value: unknown): boolean {
  const seen = new WeakSet<object>()
  function visit(candidate: unknown): boolean {
    if (typeof candidate === 'string') {
      return UNTRUSTED_SOURCES_MARKER.test(candidate) || isUntrustedSourcesSectionLabel(candidate)
    }
    if (!candidate || typeof candidate !== 'object') return false
    if (seen.has(candidate)) return false
    seen.add(candidate)
    if (Array.isArray(candidate)) return candidate.some(visit)
    return Object.values(candidate as Record<string, unknown>).some(visit)
  }
  return visit(value)
}

/**
 * True if a body carries the structural footnote shape (the `---\nSources:` rule). Use this for
 * trusted post-append layout/splitting only. It is not an untrusted idempotency guard because model
 * text can imitate the marker; append/publish compares the exact verified block instead.
 */
export function hasStructuredSourcesBlock(text: string | null | undefined): boolean {
  return !!text && text.includes(STRUCTURAL_SOURCES_MARKER)
}

/**
 * Text-body footnote (generous, no char budget): a `Sources` list under a rule.
 *
 *   \n\n---\nSources:\n1. Reuters — https://…\n2. Bloomberg — https://…
 *
 * Returns '' for no sources.
 */
export function formatSourceFootnote(sources: Source[]): string {
  const list = normalizeSources(sources)
  if (list.length === 0) return ''
  // ENG-568 — a transcript is marked as one in the published footnote. A reader following a citation
  // to a TikTok should be told before they click that the "source" is somebody talking on camera,
  // not a report; the label is ours, derived server-side, never page text.
  const lines = list.map((s, i) => {
    const kind = s.source_class === 'video' ? ' (video)' : ''
    return `${i + 1}. ${sourceLabel(s)}${kind} — ${s.url}`
  })
  return `\n\n---\n${SOURCES_MARKER}\n${lines.join('\n')}`
}

/**
 * Bake the `Sources` footnote INTO a generated text-content object's body so the sources are part of
 * the story itself — visible in the workspace/history story view, copied, downloaded, and carried to
 * the published caption. Returns the effective content value (and mutates object shapes in place),
 * because a bare string cannot be mutated. LinkedIn targets its authoritative `full_text`; generic
 * text and Blogs target their rendered body/conclusion. Newsletter and Tweet Thread outputs keep a
 * canonical `sources_footer` beside their constrained editorial fields so the UI/export can render
 * it without changing a sign-off or pushing a tweet past 280 characters. No-op when there are no
 * sources or no supported rendered target. TEXT ONLY — audio narration and video scripts stay clean
 * (their provenance rides the caption at publish).
 */
export function appendFootnoteToTextContent(parsed: unknown, sources: Source[]): unknown {
  const footnote = formatSourceFootnote(sources)
  if (!footnote) return parsed
  if (typeof parsed === 'string') {
    return parsed.includes(footnote) ? parsed : parsed + footnote
  }
  if (!parsed || typeof parsed !== 'object') return parsed
  const root = parsed as Record<string, unknown>

  // `resolveArticleBody` treats this legacy wrapper as a rendered body, so provenance must follow
  // the same shape instead of silently leaving it uncited.
  if (typeof root.content === 'string') {
    if (!root.content.includes(footnote)) root.content += footnote
    return parsed
  }

  const inner =
    root.content && typeof root.content === 'object'
      ? (root.content as Record<string, unknown>)
      : root

  // LinkedIn renders/copies/publishes `full_text`; a stale sibling `body` must not win merely due to
  // generic field precedence.
  if (
    typeof inner.full_text === 'string'
    && (typeof inner.hook === 'string' || typeof inner.closing === 'string')
  ) {
    if (!inner.full_text.includes(footnote)) inner.full_text += footnote
    return parsed
  }

  // These formats have no single unconstrained editorial body. Persist the server-authored footer
  // separately; their render/copy/export paths consume it, while X publishes it as tail segments.
  const isNewsletter = typeof inner.subject_line === 'string' && Array.isArray(inner.sections) && !!inner.cta
  const isTweetThread = Array.isArray(inner.tweets)
  if (isNewsletter || isTweetThread) {
    inner.sources_footer = footnote
    return parsed
  }

  for (const field of ['body', 'full_text', 'conclusion'] as const) {
    const val = inner[field]
    if (typeof val === 'string') {
      // Dedupe only the exact block derived from the persisted verified set. A model-authored
      // structural marker (even one spelled exactly like ours) cannot stand in for those URLs.
      if (!val.includes(footnote)) inner[field] = val + footnote
      return parsed
    }
  }
  return parsed
}

/**
 * Caption sources block with the compact/domains fallback, fitted to `maxChars` (the space LEFT in
 * the caption after the existing text). Strategy:
 *   1. Full form `\n\nSources:\n1. Reuters — https://…` if it fits.
 *   2. Else domains-only `\n\nSources: reuters.com, bloomberg.com`, dropping sources from the end
 *      until it fits.
 *   3. If not even one domain fits, return '' (caller/gate decides whether that blocks publish).
 *
 * maxChars <= 0 → '' (no room at all).
 */
export function formatSourceCaption(sources: Source[], opts: { maxChars: number }): string {
  const list = normalizeSources(sources)
  if (list.length === 0 || opts.maxChars <= 0) return ''

  // 1. Full form.
  const full = `\n\n${SOURCES_MARKER}\n${list.map((s, i) => `${i + 1}. ${sourceLabel(s)} — ${s.url}`).join('\n')}`
  if (full.length <= opts.maxChars) return full

  // 2. Domains-only, truncating the count from the end until it fits.
  const domains = list.map((s) => hostnameOf(s.url)).filter(Boolean)
  for (let n = domains.length; n >= 1; n--) {
    const block = `\n\n${SOURCES_MARKER} ${domains.slice(0, n).join(', ')}`
    if (block.length <= opts.maxChars) return block
  }

  // 3. Nothing fits.
  return ''
}

/**
 * The deduped publisher hosts behind a source set, in first-seen order.
 *
 * A host that is a subdomain of another host already in the set collapses into it, so
 * `africa.businessinsider.com` alongside `businessinsider.com` names one publisher, not two.
 * Deliberately NOT a registrable-domain fold: doing that correctly needs the public suffix list,
 * and without it `bbc.co.uk` becomes `co.uk`. Collapsing only against a host that is itself in the
 * verified set cannot invent a publisher that was never cited.
 */
export function sourceDomains(sources: Source[]): string[] {
  const hosts: string[] = []
  const seen = new Set<string>()
  for (const s of normalizeSources(sources)) {
    const host = hostnameOf(s.url)
    if (!host || seen.has(host)) continue
    seen.add(host)
    hosts.push(host)
  }
  return hosts.filter((host) => !hosts.some((other) => other !== host && host.endsWith(`.${other}`)))
}

/** Compact social-caption provenance using publisher hosts instead of article URLs. */
export function formatSourceDomainLine(sources: Source[]): string {
  const domains = sourceDomains(sources)
  if (domains.length === 0) return ''
  return `\n\n${SOURCES_MARKER} ${domains.join(' | ')}`
}

/** Every http(s) URL in a blob of text, in order. */
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`)\]}]+/gu

/** Derive the preview line from rendered text when the persisted source array is unavailable. */
export function sourceDomainLineFromText(text: string | null | undefined): string {
  if (!text) return ''
  const urls = text.match(URL_IN_TEXT) ?? []
  return formatSourceDomainLine(urls.map((url) => ({ url })))
}
