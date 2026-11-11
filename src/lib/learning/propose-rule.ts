/**
 * ENG-892 — a rejection reason becomes 1–5 ACTIVE lessons.
 *
 * The distiller reads the reviewer's full reason and what they were looking at (the caption and every
 * slide's headline and body), returns one lesson per fault with the stages it governs, and a
 * deterministic check when the reviewer asked for a mechanical ban. Two guards stand between a
 * lesson and every future piece: a deterministic refusal of whole-format bans the reviewer never
 * asked for (Aurum's "complete generation failure" became "Never generate carousel format content"),
 * and a second model pass that refuses lessons which reverse the reviewer. When nothing survives,
 * the reviewer's own words are kept as the lesson, so a rejection always teaches.
 *
 * A lesson that repeats an ACTIVE one is MERGED — evidence appended, hit count bumped — instead of
 * being dropped. "Repeats" means the same lesson: the same targets and nearly the same words. A shared
 * failure tag is not enough ("factual_errors" covers a CEO's name and a revenue figure alike), two
 * lessons of one rejection never merge into one row, and a dormant pre-ENG-892 `proposed` row is never
 * a merge target (it was never approved; the triage script decides it). The app writes each lesson's
 * normalised text (`rule_key`, see {@link lessonKey}); a unique index on it among active lessons
 * (migration 20260929_01) closes the race of two concurrent rejections inserting the same lesson: the
 * loser merges into the winner. A merge is a conditional update on the row it read, so a concurrent
 * merge or an undo in between is never overwritten, and an undone lesson is never re-activated.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { HAIKU_MODEL } from '@/lib/ai/openrouter'
import {
  boundLessonText,
  inferLessonBans,
  inferLessonTargets,
  isMissingLessonColumnError,
  isMissingScopeColumnError,
  learningCompletion,
  LESSON_SCOPE_COLUMN,
  LESSON_TEXT_MAX_CHARS,
  lessonScopeOf,
  mergeBans,
  normalizeLessonTargets,
  parseLessonBans,
  readModelJsonObject,
  unwrapVerbatimLesson,
} from './lessons'
import {
  LESSON_BAN_PATTERNS,
  type DistilledLesson,
  type LessonBan,
  type LessonScope,
  type LessonTarget,
  type RejectionContext,
} from './types'

const MAX_LESSONS_PER_REJECTION = 5
/** Existing lessons shown to the distiller, most-repeated first, so it can name the one it restates. */
const EXISTING_FOR_DISTILL = 40
/** Evidence kept per lesson: the most recent reasons that taught or re-taught it. */
const EVIDENCE_KEEP = 20
/** Word overlap at which a new lesson is the same lesson as an open one. */
const DUPLICATE_OVERLAP = 0.6
/** Open lessons read per page when looking for the one a new lesson restates. */
const OPEN_LESSON_PAGE = 1000
/** Merge or insert attempts before a lesson that keeps losing races is logged and left. */
const SAVE_ATTEMPTS = 4

const DISTILL_SYSTEM = `You turn a reviewer's rejection of one social media piece into standing lessons for the AI newsroom that writes and designs this client's future pieces.

Return ONLY JSON: {"lessons": [{"text": "...", "targets": ["caption"], "bans": [], "failure_signature": "snake_case_tag", "same_as": null}]}

Rules:
- One lesson per distinct fault the reviewer named: 1 to 5 lessons. Never merge two faults into one lesson and never invent a fault the reviewer did not name.
- "text": one or two imperative sentences, at most 400 characters, saying what to do on every future piece for this client. Keep the reviewer's concrete words (names, colours, fonts, counts). It must make sense to someone who never saw the rejected piece.
- State the general case, never the rejected piece's own subject: no "this IPO", "this company", "this story", "this piece" or its particular event. The client covers other stories and markets too.
- When the reviewer names an audience or market ("a Malaysian business owner"), keep it only as an explicit CONDITION at the start that says which stories it is for, taken from the rejected piece's market or subject, in ONE sentence that holds everything the condition governs: "For stories about Malaysian companies or markets: open the caption with why it matters to Malaysian business owners, and close with one plain line on what it means for them." Never make it a rule for every piece.
- A ban limited to some stories ("For Saudi stories: no emoji") stays in the lesson text with "bans": [] — "bans" are applied to every piece.
- Keep the reviewer's intent. Never turn a complaint about quality into a ban on the format: "the carousel failed completely" means make complete, working carousels, never "do not make carousels". Forbid a whole format only if the reviewer literally asked for that.
- "targets": the parts of the work the lesson governs, from: copy (slide and article words), caption (the post caption), visual (pictures, fonts, colours, layout, design), topic (story choice), sourcing (sources and citations), format (format, slide count, length).
- "bans": only the mechanical bans the reviewer asked for, each {"field": "caption" | "slides" | "all", "pattern": "hashtags" | "emoji" | "exclamation_marks"} — one entry per banned thing ("no hashtags or emojis" is two). A reviewer asking FOR hashtags or emoji ("don't forget the hashtags") is not a ban. Otherwise [].
- "failure_signature": a short snake_case tag for the fault class (max 64 characters), e.g. "hashtags_in_caption", "inconsistent_heading_font".
- "same_as": the id of an EXISTING LESSON (listed below the piece, when there are any) that this lesson restates or updates — the same subject, such as the client's hashtag policy, even when the new wording changes it. A lesson about a different subject is never the same, even in the same area ("name the CEO in full" and "date every revenue figure" are two lessons). Otherwise null.

No markdown, no explanation.`

const SELF_CHECK_SYSTEM = `You check lessons distilled from a reviewer's rejection before they are applied to every future piece for this client.

For each numbered lesson, decide whether it is FAITHFUL to the reviewer's reason. A lesson is UNFAITHFUL when it:
- forbids or reverses something the reviewer asked for;
- bans a whole format, product or channel (carousels, videos, articles) that the reviewer did not ban;
- states a fault the reviewer never named.

A lesson that limits itself to the kind of story the reviewer's audience or market belongs to ("For stories about Malaysian companies or markets: …") is faithful: the condition keeps the reviewer's request where it applies, it adds no fault.

Return ONLY JSON: {"results": [{"n": 1, "faithful": true, "why": "short reason"}]}`

export function normalizeFailureSignature(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/g, '')
}

// ─── Guards ──────────────────────────────────────────────────────────────────────────────────────

const FORMAT_NOUNS = ['carousel', 'video', 'article', 'graphic', 'infographic', 'reel'] as const
const lessonBansFormat = (noun: string) => new RegExp(
  "\\b(?:never|do not|don['’]?t|avoid|stop|no longer|not)\\b(?:\\W+\\w+){0,3}?\\W+"
  + '(?:generat\\w*|produc\\w*|creat\\w*|mak\\w*|convert\\w*|output\\w*|deliver\\w*|publish\\w*|us(?:e|ing))\\b'
  + `(?:\\W+\\w+){0,3}?\\W+${noun}s?\\b(?:\\s+(?:format|content|posts?)){0,2}\\s*(?:[.;,)]|$|\\bunless\\b|\\bat all\\b|\\bexcept\\b)`,
  'i',
)
const reasonBansFormat = (noun: string) => new RegExp(
  `\\b(?:no|never|don['’]?t|do not|stop|not|no more)\\b(?:\\W+\\w+){0,4}?\\W+${noun}s?\\b`,
  'i',
)
const ONLY_OTHER_FORMAT = /\b(?:produce|generate|create|output|deliver|write)\s+only\b|\bonly\s+(?:standard\s+)?(?:article|text)\b/i

/**
 * A lesson that bans a whole format the reviewer never banned. "Never generate carousel format
 * content" from "complete generation failure" is the production case; "do not convert to carousel
 * format" from "photo-led, not infographic" is the other — the reviewer banning one format does
 * not license a lesson banning a different one.
 */
export function bansWholeFormat(lessonText: string, reason: string): boolean {
  if (ONLY_OTHER_FORMAT.test(lessonText) && !ONLY_OTHER_FORMAT.test(reason)) return true
  return FORMAT_NOUNS.some((noun) => lessonBansFormat(noun).test(lessonText) && !reasonBansFormat(noun).test(reason))
}

/**
 * A lesson sentence that opens with the stories it is for — "For stories about Malaysian companies or
 * markets: …", "For Malaysian stories: …" (the distiller's conditional form). The condition governs
 * the whole sentence. It names a subject: "For all posts:", "For example:", "When writing captions:"
 * and a bare format ("For captions:") are not conditions. Exported for tests.
 */
export const LESSON_CONDITION = /^(?:for|when|if)\s+(?!(?:all|every|each|any|example|instance|in\s+doubt|writing)\b)[^:;.!?\n]{0,160}?\b(?:stor(?:y|ies)|news|markets?|compan(?:y|ies)|countr(?:y|ies)|sectors?|industr(?:y|ies)|about|covering)\b[^:;.!?\n]{0,160}:/iu

/** A lesson's sentences, split at . ! ? and line breaks — never at ";", which a condition governs too. */
function lessonSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/u).map((sentence) => sentence.trim()).filter(Boolean)
}

/** No learning model call starts with less than this left before its deadline. */
const MIN_LEARNING_CALL_MS = 3_000
/** Time kept after the model calls for the saves. */
const SAVE_RESERVE_MS = 3_000
const DISTILL_TIMEOUT_MS = 12_000
const SELF_CHECK_TIMEOUT_MS = 8_000
const REPHRASE_TIMEOUT_MS = 8_000

/** A timeout for the next learning call within the context's deadline; null when there is no time. */
function learningCallTimeout(context: Pick<RejectionContext, 'deadlineAt' | 'now'>, cap: number): number | null {
  if (context.deadlineAt === undefined) return cap
  const left = context.deadlineAt - (context.now ?? Date.now)() - SAVE_RESERVE_MS
  return left < MIN_LEARNING_CALL_MS ? null : Math.min(cap, left)
}

async function refuseUnfaithfulLessons(reason: string, lessons: DistilledLesson[], timeout: number): Promise<DistilledLesson[]> {
  try {
    const numbered = lessons.map((lesson, index) => `${index + 1}. ${lesson.text}`).join('\n')
    const response = await learningCompletion(
      SELF_CHECK_SYSTEM,
      `Reviewer's reason:\n"""\n${reason.slice(0, 4000)}\n"""\n\nLessons:\n${numbered}`,
      {
        model: HAIKU_MODEL,
        temperature: 0,
        maxTokens: 600,
        timeout,
        maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
        responseFormat: { type: 'json_object' },
        tag: 'learning.lesson-self-check',
      },
    )
    // Unfinished: a failed second opinion, which keeps the lessons (the deterministic guard ran).
    if (response === null) return lessons
    const parsed = readModelJsonObject(response) as { results?: unknown } | null
    const results = Array.isArray(parsed?.results) ? parsed.results : []
    const refused = new Set<number>()
    for (const result of results) {
      if (!result || typeof result !== 'object') continue
      const n = Number((result as { n?: unknown }).n)
      if ((result as { faithful?: unknown }).faithful === false && Number.isInteger(n)) refused.add(n)
    }
    return lessons.filter((_, index) => !refused.has(index + 1))
  } catch (err) {
    // The deterministic guard already ran; a failed second opinion keeps the lessons.
    console.error('[learning/propose-rule] self-check failed:', err instanceof Error ? err.message : err)
    return lessons
  }
}

// ─── Distilling ──────────────────────────────────────────────────────────────────────────────────

function buildDistillPrompt(context: RejectionContext): string {
  const { piece } = context
  const slides = piece.slides
    .slice(0, 20)
    .map((slide, index) => `${index + 1}. Headline: ${slide.headline.slice(0, 200)} | Body: ${slide.body.slice(0, 400)}`)
    .join('\n')
  const pieceLines = piece.slides.length > 0 || piece.caption
    ? `Caption: ${piece.caption.slice(0, 1500) || '(none)'}\nSlides:\n${slides || '(none)'}`
    : `Preview: ${piece.snippet || '(none)'}`
  const existing = (context.existing ?? [])
    .slice(0, EXISTING_FOR_DISTILL)
    .map((lesson) => `[${lesson.id}] ${lesson.text.slice(0, 300)}`)
    .join('\n')
  return `Rejection reason (verbatim, from the reviewer):\n"""\n${context.reason.slice(0, 4000)}\n"""\n\nThe rejected piece:\n${pieceLines}`
    + (existing ? `\n\nEXISTING LESSONS for this client:\n${existing}` : '')
}

/**
 * The bans the model stated. An explicit answer is honoured as given — `"bans": []` or `"check": null`
 * means NO ban, and is never re-inferred over; only a lesson whose answer says nothing is inferred.
 */
function modelBans(raw: Record<string, unknown>): ReturnType<typeof parseLessonBans> {
  if (Array.isArray(raw.bans)) return parseLessonBans({ bans: raw.bans })
  if ('check' in raw) return raw.check === null ? [] : parseLessonBans(raw.check)
  return null
}

/** Read the distiller's answer. Accepts the pre-ENG-892 `{rule_text, failure_signature}` shape too. */
export function parseDistilledLessons(parsed: unknown): DistilledLesson[] {
  if (!parsed || typeof parsed !== 'object') return []
  const record = parsed as Record<string, unknown>
  const items = Array.isArray(record.lessons) ? record.lessons : typeof record.rule_text === 'string' ? [record] : []
  const lessons: DistilledLesson[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    const text = boundLessonText(String(raw.text ?? raw.rule_text ?? ''))
    if (!text) continue
    const targets = normalizeLessonTargets(raw.targets)
    const signature = normalizeFailureSignature(String(raw.failure_signature ?? '') || text) || 'rejection_feedback'
    const key = `${signature}\u0000${text.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    lessons.push({
      text,
      targets: targets.length > 0 ? targets : inferLessonTargets(text),
      // A ban the model files on a conditional lesson ("For Saudi stories: no emoji") is kept and applies
      // to every piece: over-enforcing a limited ban is the safe direction. Reading bans out of the text
      // instead deleted global ones ("For all posts: never use hashtags.").
      bans: modelBans(raw) ?? inferLessonBans(text),
      failure_signature: signature,
      same_as: typeof raw.same_as === 'string' && raw.same_as.trim() ? raw.same_as.trim() : null,
    })
    if (lessons.length === MAX_LESSONS_PER_REJECTION) break
  }
  return lessons
}

const VERBATIM_PREFIX = 'Reviewer\'s correction, in their words: "'

const NEUTRAL_SYSTEM = `You rewrite a reviewer's rejection note as ONE neutral, professional instruction for the AI newsroom that makes this client's future pieces.

- Keep every concrete requirement (names, counts, colours, fonts, bans). Drop emotion, blame, sarcasm and names of people.
- Never invent a requirement, and never turn a complaint about quality into a ban on a format.
- State the general case, never the rejected piece's own subject ("this IPO", "this company", "this story"). An audience or market the reviewer names is kept only as a condition at the start that says which stories it is for: "For stories about Malaysian companies or markets: …".
- At most 400 characters, imperative, plain English.

Return ONLY JSON: {"text": "..."}`

/**
 * The reviewer's own words, kept as the lesson when no distilled lesson survives the guards. At most
 * 400 characters with the closing quote: the words are cut at a word boundary, never the quote.
 */
export function verbatimLesson(reason: string): DistilledLesson {
  const room = LESSON_TEXT_MAX_CHARS - VERBATIM_PREFIX.length - 1
  const quoted = boundLessonText(reason, room) || reason.replace(/\s+/g, ' ').trim().slice(0, room)
  return {
    text: `${VERBATIM_PREFIX}${quoted}"`,
    targets: inferLessonTargets(reason),
    bans: inferLessonBans(reason),
    failure_signature: normalizeFailureSignature(reason) || 'rejection_feedback',
  }
}

/**
 * The fallback lesson for a STAFF reviewer when no distilled lesson survived: a short neutral
 * rephrase of their note, or — when that fails or there is no time for it — their own words. Either
 * way the lesson is an ACTIONABLE instruction: `rule_text` is what the writer, the checks and the
 * painter are given, and what anyone in the workspace reads. (Rejection reasons are visible to the
 * client workspace already — the review panel and the feed card show them — so staff write them
 * accordingly; a lesson hides nothing the reason does not.)
 */
async function staffFallbackLesson(reason: string, context: Pick<RejectionContext, 'deadlineAt' | 'now'>): Promise<DistilledLesson> {
  const base = verbatimLesson(reason)
  const timeout = learningCallTimeout(context, REPHRASE_TIMEOUT_MS)
  if (timeout === null) return base
  try {
    const response = await learningCompletion(NEUTRAL_SYSTEM, `Reviewer's note:\n"""\n${reason.slice(0, 4000)}\n"""`, {
      model: HAIKU_MODEL,
      temperature: 0,
      // 400 characters in any script (a Devanagari or Arabic character can be a token of its own).
      maxTokens: 800,
      timeout,
      maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
      responseFormat: { type: 'json_object' },
      tag: 'learning.lesson-neutral',
    })
    // Unfinished (the token cap): never a half sentence — the reviewer's own words instead.
    if (response === null) return base
    const parsed = readModelJsonObject(response) as { text?: unknown } | null
    const text = boundLessonText(typeof parsed?.text === 'string' ? parsed.text : '')
    if (text && !bansWholeFormat(text, reason)) return { ...base, text }
  } catch (err) {
    console.error('[learning/propose-rule] neutral rephrase failed:', err instanceof Error ? err.message : err)
  }
  return base
}

/**
 * Distill one rejection into 1–5 faithful lessons. Never throws and never returns none. With a
 * `deadlineAt`, every model call's timeout fits inside it (keeping time for the saves), and a call
 * there is no time for is skipped: no self-check keeps the lessons (the deterministic guard ran), and
 * no rephrase keeps the reviewer's own words.
 */
export async function distillRejectionToLessons(context: RejectionContext): Promise<DistilledLesson[]> {
  const reason = context.reason.trim()
  if (!reason) return []

  let lessons: DistilledLesson[] = []
  const distillTimeout = learningCallTimeout(context, DISTILL_TIMEOUT_MS)
  if (distillTimeout !== null) {
    try {
      const response = await learningCompletion(DISTILL_SYSTEM, buildDistillPrompt({ ...context, reason }), {
        model: HAIKU_MODEL,
        temperature: 0,
        // Five lessons of up to 400 characters in any script, plus targets, bans, tags and JSON.
        maxTokens: 4000,
        timeout: distillTimeout,
        maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
        responseFormat: { type: 'json_object' },
        tag: 'learning.propose-rule',
      })
      // Unfinished (the token cap): no lesson is taken from a cut-off answer; the fallback runs.
      lessons = response === null ? [] : parseDistilledLessons(readModelJsonObject(response))
    } catch (err) {
      console.error('[learning/propose-rule] distill failed:', err instanceof Error ? err.message : err)
    }
  }

  lessons = lessons.filter((lesson) => !bansWholeFormat(lesson.text, reason))
  if (lessons.length > 0) {
    const checkTimeout = learningCallTimeout(context, SELF_CHECK_TIMEOUT_MS)
    if (checkTimeout !== null) lessons = await refuseUnfaithfulLessons(reason, lessons, checkTimeout)
  }
  if (lessons.length > 0) return lessons
  return [context.reviewerIsStaff ? await staffFallbackLesson(reason, context) : verbatimLesson(reason)]
}

// ─── Saving: insert active, or merge into the open lesson it restates ────────────────────────────

export interface OpenLessonRow {
  id: string
  status: string
  rule_text: string
  failure_signature: string
  /** The stored normalised text (the unique key among active lessons). */
  rule_key?: unknown
  targets?: unknown
  check_spec?: unknown
  hit_count?: unknown
  evidence?: unknown
}

export interface OpenLessons {
  rows: OpenLessonRow[]
  /** The ENG-892 columns are missing (migration not applied yet): write the pre-ENG-892 shape. */
  legacy: boolean
  /** Rows this rejection already inserted or merged into — never a merge target for its other lessons. */
  touched: Set<string>
  /**
   * ENG-2006 — the scope these rows were read in, and a new lesson is saved in. Null when the
   * `scope` column is missing: every open lesson was read, and a new one is saved without it.
   */
  scope?: LessonScope | null
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'every', 'each', 'never', 'always',
  'must', 'should', 'use', 'not', 'are', 'its', 'our', 'your', 'their', 'any', 'all', 'only', 'than',
])

function contentWords(text: string): Set<string> {
  return new Set(
    text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((word) => word.length >= 3 && !STOPWORDS.has(word))
      .map((word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)),
  )
}

/**
 * The normalised text the unique index on active lessons is built on: lower case, letters, combining
 * marks and digits, single spaces. The APP computes it and stores it as `rule_key` on every insert
 * and text change (migration 20260929_01): a database-generated key (`[[:alnum:]]`, locale `lower()`)
 * can disagree on combining marks — Devanagari vowel signs, Arabic harakat — and then a unique
 * violation could not be matched back to the row that caused it.
 */
export function lessonKey(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

function storedKey(row: OpenLessonRow): string | null {
  return typeof row.rule_key === 'string' && row.rule_key ? row.rule_key : null
}

function rowTargets(row: OpenLessonRow): LessonTarget[] {
  const stored = normalizeLessonTargets(row.targets)
  return stored.length > 0 ? stored : inferLessonTargets(row.rule_text)
}

function rowBans(row: OpenLessonRow): LessonBan[] {
  return parseLessonBans(row.check_spec) ?? inferLessonBans(row.rule_text)
}

function sameTargets(a: LessonTarget[], b: LessonTarget[]): boolean {
  return a.length === b.length && a.every((target) => b.includes(target))
}

function sameBans(a: LessonBan[], b: LessonBan[]): boolean {
  const key = (bans: LessonBan[]) => bans.map((ban) => `${ban.pattern}@${ban.field}`).sort().join('|')
  return key(a) === key(b)
}

function similarWords(a: string, b: string): boolean {
  const words = contentWords(a)
  const other = contentWords(b)
  if (words.size === 0 || other.size === 0) return false
  let shared = 0
  for (const word of words) if (other.has(word)) shared += 1
  return shared >= 3 && shared / (words.size + other.size - shared) >= DUPLICATE_OVERLAP
}

/**
 * How a new lesson relates to an open one:
 *   restatement — the same rule again (the same text, or the same targets, words and bans): the
 *                 newer phrasing is kept and nothing it carried is lost;
 *   change      — the distiller named the open lesson this one updates, or the same targets and
 *                 words with different bans: the new lesson governs what it talks about, and the old
 *                 lesson's other bans and instructions are kept (see {@link composeChangedLesson}).
 * A shared failure tag alone is never a match — "factual_errors" covers "name the CEO in full" and
 * "date every revenue figure", which are two lessons.
 */
export function matchOpenLesson(
  rows: OpenLessonRow[],
  lesson: DistilledLesson,
  exclude: ReadonlySet<string> = new Set(),
): { row: OpenLessonRow; kind: 'restatement' | 'change' } | null {
  // Only lessons in force: a dormant pre-ENG-892 `proposed` row was never approved, so merging into it
  // would activate words nobody accepted (the triage script decides those rows).
  const candidates = rows.filter((row) => row.status === 'applied' && !exclude.has(row.id))
  const key = lessonKey(lesson.text)
  const exact = candidates.find((row) => storedKey(row) === key || lessonKey(row.rule_text) === key)
  if (exact) return { row: exact, kind: 'restatement' }
  const named = lesson.same_as ? candidates.find((row) => row.id === lesson.same_as) : undefined
  if (named && rowTargets(named).some((target) => lesson.targets.includes(target))) {
    const restates = similarWords(named.rule_text, lesson.text) && sameBans(rowBans(named), lesson.bans)
    return { row: named, kind: restates ? 'restatement' : 'change' }
  }
  const similar = candidates.find((row) => sameTargets(rowTargets(row), lesson.targets) && similarWords(row.rule_text, lesson.text))
  if (similar) return { row: similar, kind: sameBans(rowBans(similar), lesson.bans) ? 'restatement' : 'change' }
  return null
}

export function findDuplicateLesson(
  rows: OpenLessonRow[],
  lesson: DistilledLesson,
  exclude: ReadonlySet<string> = new Set(),
): OpenLessonRow | null {
  return matchOpenLesson(rows, lesson, exclude)?.row ?? null
}

/**
 * A lesson TALKS ABOUT the banned thing: the word, or a real hashtag. A hex colour (#C9A227) and a
 * number (#1) are not hashtags.
 */
const BAN_MENTION: Record<LessonBan['pattern'], RegExp> = {
  hashtags: /\bhash ?tags?\b|(?<![\p{L}\p{N}_&\/])#(?![0-9a-f]{3}(?:[0-9a-f]{3}(?:[0-9a-f]{2})?)?(?![\p{L}\p{N}_]))\p{L}[\p{L}\p{M}\p{N}_]*/iu,
  emoji: /\bemojis?\b|\bemoticons?\b/iu,
  exclamation_marks: /\bexclamation/iu,
}

/** Does the text talk about this banned thing? Exported for tests. */
export function mentionsBanned(text: string, pattern: LessonBan['pattern']): boolean {
  return BAN_MENTION[pattern].test(text)
}
const BAN_SENTENCE: Record<LessonBan['pattern'], string> = {
  hashtags: 'No hashtags',
  emoji: 'No emoji',
  exclamation_marks: 'No exclamation marks',
}
const BAN_PLACE: Record<LessonBan['field'], string> = { all: '', caption: ' in the caption', slides: ' on the slides' }

function asSentence(clause: string): string {
  const trimmed = clause.trim().replace(/[\s,;:–—-]+$/, '')
  if (!trimmed) return ''
  const capital = trimmed[0].toUpperCase() + trimmed.slice(1)
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`
}

/**
 * A lesson that CHANGES an open one: the new lesson governs every banned thing it talks about (so
 * "use two brand hashtags" lifts the hashtag ban, as its words say), and everything the old lesson
 * said about anything else survives — its other bans and its other instructions. An old clause goes
 * only when it is about the SAME subject: a banned thing the new lesson governs, or nearly the new
 * lesson's own words. Sharing a generic word (caption, headline, slide) never removes a clause.
 */
export function composeChangedLesson(
  old: { text: string; bans: LessonBan[]; targets: LessonTarget[] },
  next: DistilledLesson,
): { text: string; bans: LessonBan[]; targets: LessonTarget[] } {
  // Only what the new lesson says for EVERY piece governs a banned thing: "For Saudi stories: no
  // emoji" never lifts a global emoji ban.
  const plainNext = lessonSentences(next.text).filter((sentence) => !LESSON_CONDITION.test(sentence)).join(' ')
  const governed = LESSON_BAN_PATTERNS.filter((pattern) =>
    BAN_MENTION[pattern].test(plainNext) || next.bans.some((ban) => ban.pattern === pattern))
  const keptBans = old.bans.filter((ban) => !governed.includes(ban.pattern))
  const keptClauses = unwrapVerbatimLesson(old.text)
    .split(/[.!?]+\s*|\n+/)
    // A sentence that opens with its condition is one clause: split, its later clauses would lose it.
    .flatMap((sentence) => LESSON_CONDITION.test(sentence.trim())
      ? [sentence]
      : sentence.split(/\s*[,;]\s*(?:and\s+|but\s+)?|\s+(?:and|but|while|also)\s+/i))
    .map((clause) => clause.trim())
    .filter((clause) => clause
      && !governed.some((pattern) => BAN_MENTION[pattern].test(clause))
      && !similarWords(clause, next.text))
  // A kept ban is restated in words only when no kept clause already says it.
  const restated = keptBans.filter((ban) => !keptClauses.some((clause) => BAN_MENTION[ban.pattern].test(clause)))
  const text = boundLessonText([
    asSentence(next.text),
    ...restated.map((ban) => asSentence(`${BAN_SENTENCE[ban.pattern]}${BAN_PLACE[ban.field]}`)),
    ...keptClauses.map(asSentence),
  ].filter(Boolean).join(' '))
  return {
    text,
    bans: mergeBans([...next.bans, ...keptBans]),
    targets: [...new Set([...old.targets, ...next.targets])],
  }
}

const OPEN_LESSON_COLUMNS = 'id, status, rule_text, rule_key, failure_signature, targets, check_spec, hit_count, evidence'
const LEGACY_OPEN_LESSON_COLUMNS = 'id, status, rule_text, failure_signature'

/**
 * Every open lesson of the workspace IN ONE SCOPE (ENG-2006), active first, most-repeated and
 * most-recent first; paged over a total order (`id` last), so no row is skipped or read twice across
 * pages. Only these rows are merge targets, so an Ad review comment never merges into a carousel
 * lesson, nor the other way round. Without the `scope` column every open lesson is read, as before.
 */
export async function loadOpenLessons(client: SupabaseClient, workspaceId: string, scope: LessonScope = 'all'): Promise<OpenLessons> {
  const scoped = await loadOpenLessonsIn(client, workspaceId, scope)
  if (scoped.ok) return scoped.open
  if (!isMissingScopeColumnError(scoped.error)) throw new Error(scoped.error.message)
  console.warn('[learning/propose-rule] lesson scope column missing: reading every open lesson', { workspaceId, scope })
  const any = await loadOpenLessonsIn(client, workspaceId, null)
  if (!any.ok) throw new Error(any.error.message)
  return any.open
}

type ReadError = { code?: string | null; message: string }

async function loadOpenLessonsIn(
  client: SupabaseClient,
  workspaceId: string,
  scope: LessonScope | null,
): Promise<{ ok: true; open: OpenLessons } | { ok: false; error: ReadError }> {
  // The scope is read with each row and matched after paging, like `fetchActiveLessonRows`.
  const inScope = (rows: OpenLessonRow[]) => (scope ? rows.filter((row) => lessonScopeOf(row as { scope?: unknown }) === scope) : rows)
  const readAll = async (columns: string, legacy: boolean) => {
    const rows: OpenLessonRow[] = []
    for (let from = 0; ; from += OPEN_LESSON_PAGE) {
      const base = client
        .from('workspace_learning_rules')
        .select(scope ? `${columns}, ${LESSON_SCOPE_COLUMN}` : columns)
        .eq('client_workspace_id', workspaceId)
        .in('status', ['proposed', 'applied'])
        .order('status', { ascending: true })
      const ordered = (legacy
        ? base.order('created_at', { ascending: false })
        : base.order('hit_count', { ascending: false }).order('last_seen_at', { ascending: false }))
        .order('id', { ascending: true })
      const { data, error } = await ordered.range(from, from + OPEN_LESSON_PAGE - 1)
      if (error) return { rows, error }
      const page = (data ?? []) as unknown as OpenLessonRow[]
      rows.push(...page)
      if (page.length < OPEN_LESSON_PAGE) return { rows: inScope(rows), error: null }
    }
  }
  const full = await readAll(OPEN_LESSON_COLUMNS, false)
  if (!full.error) return { ok: true, open: { rows: full.rows, legacy: false, touched: new Set(), scope } }
  if (!isMissingLessonColumnError(full.error)) return { ok: false, error: full.error }
  const legacy = await readAll(LEGACY_OPEN_LESSON_COLUMNS, true)
  if (legacy.error) return { ok: false, error: legacy.error }
  return { ok: true, open: { rows: legacy.rows, legacy: true, touched: new Set(), scope } }
}

/**
 * The PostgREST containment filter for a rejection in `evidence` (jsonb): `cs.[{"rejection_key":…}]`.
 * Passed as a JSON string — postgrest-js serialises an ARRAY value as a Postgres array literal, which
 * turns an object into `{[object Object]}`, a filter PostgREST refuses.
 */
export function rejectionEvidenceFilter(rejectionKey: string): string {
  return JSON.stringify([{ rejection_key: rejectionKey }])
}

/** What a rejection has already taught the workspace. */
export interface RejectionLearned {
  /** Every lesson of it is saved — or it was saved before per-lesson records existed. */
  complete: boolean
  /** The distiller's answer the first run saved with: a re-run REPLAYS it, never re-distils. */
  distilled: DistilledLesson[] | null
  /** The content keys (`lessonKey` of the distilled text) of its lessons already saved. */
  savedKeys: Set<string>
  /** The rows it already inserted or merged into: never merge targets for its other lessons. */
  rowIds: Set<string>
}

/** The distiller's answer as stored on a lesson's evidence; null when it is not one. */
function readStoredAnswer(raw: unknown): DistilledLesson[] | null {
  if (!Array.isArray(raw)) return null
  const lessons: DistilledLesson[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text : ''
    if (!text) continue
    lessons.push({
      text,
      targets: normalizeLessonTargets(record.targets),
      bans: parseLessonBans({ bans: record.bans }) ?? [],
      failure_signature: typeof record.failure_signature === 'string' ? record.failure_signature : 'rejection_feedback',
      same_as: typeof record.same_as === 'string' ? record.same_as : null,
    })
  }
  return lessons.length > 0 ? lessons : null
}

/**
 * What this rejection has already taught the workspace, per LESSON CONTENT. Every lesson a rejection
 * saves carries, in its evidence, the rejection's key, the lesson's content key and the distiller's
 * whole answer. A re-run (a retried review, a durable step killed halfway) replays THAT answer
 * instead of re-distilling — the model is not deterministic, so a fresh answer could word the same
 * lessons differently — and saves only the lessons whose content key is not yet saved. An entry from
 * before content keys were recorded counts as the whole rejection. Nothing readable (no evidence
 * column yet, a failed read): nothing learned.
 */
export async function learnedFromRejection(client: SupabaseClient, workspaceId: string, rejectionKey: string): Promise<RejectionLearned> {
  const nothing = (): RejectionLearned => ({ complete: false, distilled: null, savedKeys: new Set(), rowIds: new Set() })
  try {
    const { data, error } = await client
      .from('workspace_learning_rules')
      .select('id, evidence')
      .eq('client_workspace_id', workspaceId)
      .contains('evidence', rejectionEvidenceFilter(rejectionKey))
      .limit(50)
    if (error) {
      if (!isMissingLessonColumnError(error, ['evidence'])) {
        console.warn('[learning/propose-rule] could not read what this rejection taught:', error.message)
      }
      return nothing()
    }
    const learned = nothing()
    let unkeyed = false
    for (const row of Array.isArray(data) ? data : []) {
      const evidence = (row as { evidence?: unknown }).evidence
      for (const entry of Array.isArray(evidence) ? evidence : []) {
        if (!entry || typeof entry !== 'object' || (entry as { rejection_key?: unknown }).rejection_key !== rejectionKey) continue
        learned.rowIds.add(String((row as { id?: unknown }).id))
        const { lesson_key: key, distilled } = entry as { lesson_key?: unknown; distilled?: unknown }
        if (typeof key === 'string') learned.savedKeys.add(key)
        else unkeyed = true
        learned.distilled ??= readStoredAnswer(distilled)
      }
    }
    learned.complete = unkeyed
      || (learned.distilled !== null && learned.distilled.every((lesson) => learned.savedKeys.has(lessonKey(lesson.text))))
    return learned
  } catch {
    return nothing()
  }
}

function evidenceEntry(params: {
  reason: string
  contentOutputId: string | null
  createdBy: string
  at: string
  rejectionKey: string
  lesson: DistilledLesson
  distilled?: DistilledLesson[]
  change?: { before: { text: string; bans: LessonBan[] }; after: { text: string; bans: LessonBan[] } }
}) {
  return {
    reason: params.reason.slice(0, 2000),
    content_output_id: params.contentOutputId,
    created_by: params.createdBy,
    at: params.at,
    rejection_key: params.rejectionKey,
    // The lesson by its content — and, on the rejection's FIRST saved lesson only, the whole answer
    // it came from (with each lesson's `same_as`), so a re-run replays the same answer.
    lesson_key: lessonKey(params.lesson.text),
    ...(params.distilled
      ? {
          distilled: params.distilled.map(({ text, targets, bans, failure_signature: failureSignature, same_as: sameAs }) => ({
            text, targets, bans, failure_signature: failureSignature, same_as: sameAs ?? null,
          })),
        }
      : {}),
    ...(params.change ? { change: params.change } : {}),
  }
}

function isUniqueViolation(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '23505'
}

interface SaveParams {
  workspaceId: string
  contentOutputId: string | null
  reason: string
  createdBy: string
  /** Identifies the rejection, so a re-run of it is recognised (see {@link learnedFromRejection}). */
  rejectionKey: string
  lesson: DistilledLesson
  /** The distiller's whole answer — passed with the rejection's FIRST saved lesson only. */
  distilled?: DistilledLesson[]
  open: OpenLessons
}

/**
 * Specific facts a lesson's text carries: hex colours, numbers, quoted terms, names (a capitalised
 * word that does not start a sentence) and conditions ("For stories about …:"). A restatement that
 * lacks one of the old text's specifics ("Use the Aurum gold" for "Use the Aurum gold #C9A227") must
 * not replace it.
 */
function specificsOf(text: string): Set<string> {
  const found = new Set<string>()
  for (const match of text.matchAll(/#[0-9a-f]{3,8}\b|\d+(?:[.,:]\d+)*%?|"[^"]+"|“[^”]+”/giu)) found.add(match[0].toLowerCase())
  for (const match of text.matchAll(/(?<![.!?:;"“]\s{0,3})(?<=\s|\()\p{Lu}[\p{L}\p{M}'’-]+/gu)) found.add(match[0].toLowerCase())
  // A condition ("For stories about Malaysian companies or markets:") is what keeps a lesson where it
  // fits: an unconditional restatement must not replace it and apply the lesson everywhere again.
  for (const sentence of lessonSentences(text)) {
    const condition = LESSON_CONDITION.exec(sentence)?.[0]
    if (condition) found.add(condition.toLowerCase())
  }
  return found
}

/** Would replacing `older` with `newer` lose a specific only the older text states? Exported for tests. */
export function losesSpecifics(older: string, newer: string): boolean {
  const kept = newer.toLowerCase()
  return [...specificsOf(older)].some((specific) => !kept.includes(specific))
}

type MergeOutcome =
  | { kind: 'merged'; id: string }
  | { kind: 'failed' }
  /** The row changed since it was read (a concurrent merge, or an undo): re-read it. */
  | { kind: 'stale' }
  /** The composed text would ban a whole format the reviewer never banned: never written. */
  | { kind: 'unsafe' }

/**
 * Merge a lesson into the ACTIVE one it restates or changes: evidence appended (with the before and
 * after of a change), hit count bumped. A restatement keeps every ban either carried, and the newer
 * phrasing unless the older text holds a specific the newer one lacks; a change is composed so nothing
 * the older lesson said about anything else is lost. If the result is already another active lesson's
 * exact text, this row keeps its own text and only counts.
 *
 * The write is CONDITIONAL on the row being as it was read — still active, same hit count — so a
 * concurrent merge is never overwritten and a lesson undone in between is never re-activated.
 */
async function mergeInto(
  client: SupabaseClient,
  match: { row: OpenLessonRow; kind: 'restatement' | 'change' },
  params: SaveParams,
): Promise<MergeOutcome> {
  const { workspaceId, contentOutputId, reason, createdBy, rejectionKey, lesson, open } = params
  const { row } = match
  const now = new Date().toISOString()
  const before = { text: row.rule_text, bans: rowBans(row), targets: rowTargets(row) }
  const after = match.kind === 'restatement'
    ? {
        text: losesSpecifics(before.text, lesson.text) ? before.text : lesson.text,
        bans: mergeBans([...before.bans, ...lesson.bans]),
        targets: [...new Set([...before.targets, ...lesson.targets])],
      }
    : composeChangedLesson(before, lesson)
  const textChanges = after.text !== before.text
  if (textChanges && bansWholeFormat(after.text, reason)) return { kind: 'unsafe' }
  const readHitCount = typeof row.hit_count === 'number' ? row.hit_count : null
  const hitCount = (readHitCount ?? 1) + 1
  const counted: Record<string, unknown> = open.legacy
    ? {}
    : {
        hit_count: hitCount,
        last_seen_at: now,
        evidence: [
          ...(Array.isArray(row.evidence) ? row.evidence : []),
          evidenceEntry({
            reason, contentOutputId, createdBy, at: now, rejectionKey, lesson, distilled: params.distilled,
            ...(match.kind === 'change'
              ? { change: { before: { text: before.text, bans: before.bans }, after: { text: after.text, bans: after.bans } } }
              : {}),
          }),
        ].slice(-EVIDENCE_KEEP),
      }
  const rephrased = open.legacy
    ? (textChanges ? { rule_text: after.text } : {})
    : {
        ...(textChanges ? { rule_text: after.text, rule_key: lessonKey(after.text) } : {}),
        targets: after.targets,
        check_spec: { bans: after.bans },
      }
  const update = async (values: Record<string, unknown>) => {
    if (Object.keys(values).length === 0) return { error: null, rows: 1 }
    let query = client
      .from('workspace_learning_rules')
      .update(values)
      .eq('id', row.id)
      .eq('client_workspace_id', workspaceId)
      .eq('status', 'applied')
    if (!open.legacy && readHitCount !== null) query = query.eq('hit_count', readHitCount)
    const { data, error } = await query.select('id')
    return { error, rows: Array.isArray(data) ? data.length : 0 }
  }
  let result = await update({ ...counted, ...rephrased })
  let textChanged = textChanges && !result.error
  if (result.error && isUniqueViolation(result.error)) {
    const rest = Object.fromEntries(Object.entries(rephrased).filter(([column]) => column !== 'rule_text' && column !== 'rule_key'))
    result = await update({ ...counted, ...rest })
    textChanged = false
  }
  if (result.error) {
    console.error('[learning/propose-rule] merge failed:', result.error.message)
    return { kind: 'failed' }
  }
  if (result.rows === 0) return { kind: 'stale' }
  if (textChanged) {
    row.rule_text = after.text
    if (!open.legacy) row.rule_key = lessonKey(after.text)
  }
  if (!open.legacy) {
    row.targets = after.targets
    row.check_spec = { bans: after.bans }
    row.hit_count = hitCount
    row.evidence = counted.evidence
  }
  open.touched.add(row.id)
  return { kind: 'merged', id: row.id }
}

/** One row as it is now, for a merge that lost a race. Null when it is gone or unreadable. */
async function rereadLesson(
  client: SupabaseClient,
  workspaceId: string,
  id: string,
  legacy: boolean,
): Promise<OpenLessonRow | null> {
  const { data, error } = await client
    .from('workspace_learning_rules')
    .select(legacy ? LEGACY_OPEN_LESSON_COLUMNS : OPEN_LESSON_COLUMNS)
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  return error || !data ? null : (data as unknown as OpenLessonRow)
}

/**
 * Store one lesson ACTIVE (`applied`) at once, or merge it into the active lesson it restates or
 * changes. A merge that lost a race re-reads the row and tries again; a row undone or dismissed in
 * between is left alone and the lesson is stored on its own. A concurrent rejection that inserted the
 * same lesson first (unique violation) is found by its stored key and merged into.
 * Returns the row id, or null when the write failed (logged; never thrown).
 */
export async function saveLesson(
  client: SupabaseClient,
  params: SaveParams,
): Promise<{ id: string; merged: boolean } | null> {
  const { workspaceId, lesson, open } = params
  const exclude = new Set(open.touched)
  // Only a lost race spends an attempt; a row refused as unsafe is set aside and costs nothing.
  for (let races = 0; races < SAVE_ATTEMPTS;) {
    const match = matchOpenLesson(open.rows, lesson, exclude)
    if (match) {
      const outcome = await mergeInto(client, match, params)
      if (outcome.kind === 'merged') return { id: outcome.id, merged: true }
      if (outcome.kind === 'failed') return null
      if (outcome.kind === 'unsafe') {
        exclude.add(match.row.id)
        continue
      }
      races += 1
      const fresh = await rereadLesson(client, workspaceId, match.row.id, open.legacy).catch(() => null)
      if (fresh && fresh.status === 'applied') Object.assign(match.row, fresh)
      else {
        // Undone or dismissed since it was read: never touched again, never re-activated.
        if (fresh) Object.assign(match.row, fresh)
        exclude.add(match.row.id)
      }
      continue
    }

    const inserted = await insertLesson(client, params)
    if (inserted.kind === 'inserted') {
      open.touched.add(inserted.id)
      return { id: inserted.id, merged: false }
    }
    if (inserted.kind === 'failed') return null
    // A concurrent rejection inserted this lesson first: re-read, find it by its key, count this one.
    races += 1
    const fresh = await loadOpenLessons(client, workspaceId, open.scope ?? 'all').catch(() => null)
    if (!fresh) return null
    open.rows.splice(0, open.rows.length, ...fresh.rows)
  }
  console.error('[learning/propose-rule] lesson not saved: it kept losing races', { workspaceId })
  return null
}

async function insertLesson(
  client: SupabaseClient,
  params: SaveParams,
): Promise<{ kind: 'inserted'; id: string } | { kind: 'conflict' } | { kind: 'failed' }> {
  const { workspaceId, contentOutputId, reason, createdBy, rejectionKey, lesson, open } = params
  const now = new Date().toISOString()
  const base = {
    client_workspace_id: workspaceId,
    content_output_id: contentOutputId,
    status: 'applied',
    rule_text: lesson.text,
    origin_reason: reason,
    failure_signature: lesson.failure_signature,
    created_by: createdBy,
    resolved_by: createdBy,
    resolved_at: now,
  }
  const row = open.legacy
    ? { ...base, ...(open.scope ? { scope: open.scope } : {}) }
    : {
        ...base,
        // ENG-2006 — saved in the scope it was matched in; left out when the column is missing.
        ...(open.scope ? { scope: open.scope } : {}),
        rule_key: lessonKey(lesson.text),
        targets: lesson.targets,
        check_spec: { bans: lesson.bans },
        hit_count: 1,
        last_seen_at: now,
        evidence: [evidenceEntry({ reason, contentOutputId, createdBy, at: now, rejectionKey, lesson, distilled: params.distilled })],
      }
  const { data, error } = await client.from('workspace_learning_rules').insert(row).select('id').single()
  if (!error && data?.id) return { kind: 'inserted', id: data.id as string }
  if (isUniqueViolation(error)) return { kind: 'conflict' }
  console.error('[learning/propose-rule] insert failed:', error?.message)
  return { kind: 'failed' }
}
