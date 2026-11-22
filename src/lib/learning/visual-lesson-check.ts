/**
 * ENG-1010 — the client's lessons about the PICTURES, checked on the finished slides.
 *
 * The lesson check (`lesson-check.ts`) reads words, so a lesson like "every slide needs a real photo"
 * could never fail: on 1 Oct it said "passed" on 21 pieces and reviewers found broken lessons in 19.
 * After a render stores its slides, `refreshLessonCheckAfterRender` reads the rendered deck here:
 *
 *   1. Photo-only lessons (`realPhotosOnlyLessons`, ENG-981) — deterministic, no model: the render's
 *      own slide records say which slides carry a real photo. A story slide that went text-only or
 *      was painted instead breaks every active photo-only lesson. Not counted: a slide whose LAYOUT
 *      holds no picture (a text card), an end card no photo is searched for, a slide the operator
 *      chose artwork for in chat, and a deck the operator asked to be illustrated (a chat request
 *      supersedes the client's defaults). A Graphic is a painted picture by format, so the rule is not
 *      read on one.
 *   2. Every other `visual` lesson ("no red", "logo bottom-right", "no charts") — ONE vision call over
 *      all the slides (Gemini Flash, 768 px JPEGs). The judge may only call a lesson broken by naming
 *      the slides and what is visible there; a lesson that compares to a reference it is not shown, or
 *      is about other posts or how the piece was made, is `not_visible` — answered, never a hold.
 *      A lesson it gave no usable answer for (a failed, cut-off or unreadable reply, or no time) is
 *      UNCHECKED: never a pass, so it holds the piece like any unanswered lesson.
 *
 * The reading is pinned to the render variant and its image URLs: a refresh of the same slides with
 * the same lessons reuses it and makes no call. Cost: one call per rendered deck, only in a workspace
 * with a visual lesson that is not photo-only.
 */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_LATEST_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'
import {
  NO_ILLUSTRATIONS_TEXT_CARD_CODE,
  NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE,
  NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE,
  NO_REAL_PHOTO_TEXT_ONLY_CODE,
  slideListLabel,
} from '@/lib/content/carousel-qa-snapshot'
import { realPhotosOnlyLessons } from './lessons'
import type { WorkspaceLesson } from './types'

/** At most this many visual lessons go to the judge; the rest are counted (`notJudged`). */
export const VISUAL_JUDGE_CAP = 25
/** The judge's own ceiling. Measured on staging decks: 5 slides answer in ~6–12 s. */
export const VISUAL_JUDGE_TIMEOUT_MS = 30_000
/** The judge is not started with less than this left before the caller's deadline. */
export const VISUAL_JUDGE_MIN_MS = 8_000
/** Kept clear of the caller's deadline, for its own writes after the check. */
export const VISUAL_JUDGE_RESERVE_MS = 5_000
/**
 * `~google/gemini-flash-latest` reasons before it answers and cannot be told not to; 25 verdicts of
 * ~60 tokens plus its thinking fit well inside this (a cut-off reply is never read as an answer).
 */
const VISUAL_JUDGE_MAX_TOKENS = 6_000
export const VISUAL_JUDGE_USAGE_TAG = 'lesson-check.visual'

export type VisualCheckFailure = 'visual_check_failed' | 'visual_check_no_time'

/** What the post-render check read on the rendered slides, kept on `lesson_check.visualCheck`. */
export interface VisualCheckRecord {
  /** The render variant whose slides were read, and a key of their image URLs. */
  variantId: string
  imagesKey: string
  checkedAt: string
  /** Photo-only lessons checked against the slide records. */
  photoOnlyLessonIds: string[]
  /** The slides with no real photo where one belonged; null when the rule does not apply to this render. */
  slidesWithoutRealPhoto: number[] | null
  /** The lessons the vision judge was asked about. */
  judgedLessonIds: string[]
  /** Lessons the judge said cannot be checked from the slides alone (answered; never a hold). */
  notVisibleLessonIds: string[]
  /** Lessons asked about with no usable answer: they hold the piece while active. */
  uncheckedLessonIds: string[]
  /** Visual lessons past the judge's cap. */
  notJudged: number
  failureReason: VisualCheckFailure | null
}

export interface VisualViolation {
  lessonId: string
  lesson: string
  /** What is visible on which slides (not a quote of the copy). */
  quote: string
  kind: 'visual'
}

export interface VisualFindings {
  record: VisualCheckRecord
  violations: VisualViolation[]
}

export interface RenderedDeck {
  id: string
  imageUrls: string[]
  qaSnapshot: unknown
  renderMetadata: unknown
}

function obj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** The visual lessons the judge reads: about the pictures, and not photo-only (those are read from the records). */
export function judgeableVisualLessons(lessons: readonly WorkspaceLesson[]): WorkspaceLesson[] {
  const photoOnly = new Set(realPhotosOnlyLessons(lessons).map((lesson) => lesson.id))
  return lessons.filter((lesson) => lesson.targets.includes('visual') && !photoOnly.has(lesson.id))
}

/** The operator asked for illustrations (a layered render records it per slide, not on the variant). */
const ILLUSTRATIONS_BY_REQUEST_CODE = 'illustrations_by_request'

/** What the render's slide records say about the photo-only rule (see {@link slidesWithoutRealPhoto}). */
export interface PhotoRuleReading {
  /** The slides with no real photo where one belonged. */
  missing: number[]
  /** A slide record (or every one) that could not be read: never a pass under a photo-only lesson. */
  unreadable: boolean
}

/**
 * The slides of a rendered deck that carry no real photo where the photo-only rule wants one, from
 * the render's own slide records (the painted renderer: `content_asset` and slide `reason_codes`; the
 * layered one: `asset` and slide `reasonCodes`). Null when the rule does not apply to this render: a
 * Graphic, or a deck the operator asked to be illustrated.
 */
export function slidesWithoutRealPhoto(deck: Pick<RenderedDeck, 'qaSnapshot' | 'renderMetadata'>): PhotoRuleReading | null {
  const metadata = obj(deck.renderMetadata) ?? {}
  if (metadata.graphic === true || metadata.photo_policy === 'illustrations_only' || metadata.photo_policy === 'illustrations_with_people') return null
  const slides = obj(deck.qaSnapshot)?.slides
  if (!Array.isArray(slides) || slides.length === 0) return { missing: [], unreadable: true }
  const missing: number[] = []
  let unreadable = false
  for (const raw of slides) {
    const slide = obj(raw)
    const painted = obj(slide?.content_asset)
    const layered = obj(slide?.asset)
    const assetType = painted?.asset_type ?? layered?.type
    const reasonCode = painted?.reason_code ?? layered?.reasonCode
    const position = typeof slide?.position === 'number' ? slide.position : null
    if (!slide || position === null || typeof assetType !== 'string') {
      unreadable = true
      continue
    }
    const codes = new Set([...strings(slide.reason_codes), ...strings(slide.reasonCodes), ...strings(painted?.reason_codes)])
    if (codes.has(ILLUSTRATIONS_BY_REQUEST_CODE)) return null
    if (assetType === 'real_photo') continue
    if (codes.has(NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE)) continue
    if (reasonCode === 'layout_has_no_picture' || codes.has(NO_ILLUSTRATIONS_TEXT_CARD_CODE)) continue
    // A text slide with `no_eligible_real_image` and no photo-rule code is the end card no photo is
    // searched for (or a story slide of a deck rendered before the rule, which cannot be told apart from
    // it). A PAINTED picture there is still no photo.
    const photoRuleSaidSo = codes.has(NO_REAL_PHOTO_TEXT_ONLY_CODE) || codes.has(NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE)
    if (reasonCode === 'no_eligible_real_image' && assetType === 'typographic_fallback' && !photoRuleSaidSo) continue
    missing.push(position)
  }
  return { missing: missing.sort((a, b) => a - b), unreadable }
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** One violation per active photo-only lesson: undoing one never lifts a hold another still causes. */
export function photoOnlyViolations(lessons: readonly WorkspaceLesson[], positions: readonly number[] | null): VisualViolation[] {
  const list = positions ? slideListLabel(positions) : undefined
  if (!list) return []
  const finding = `${capitalised(list.label)} ${list.count === 1 ? 'has' : 'have'} no real photo`
  return realPhotosOnlyLessons(lessons).map((lesson) => ({ lessonId: lesson.id, lesson: lesson.text, quote: finding, kind: 'visual' as const }))
}

export function deckImagesKey(imageUrls: readonly string[]): string {
  return createHash('sha256').update(imageUrls.join('\u0000'), 'utf8').digest('hex').slice(0, 32)
}

/** The deck the reviewer sees: the selected variant, else the newest one that rendered. Never throws. */
export async function loadRenderedDeck(client: SupabaseClient, contentOutputId: string): Promise<RenderedDeck | null> {
  try {
    const { data, error } = await client
      .from('content_render_variants')
      .select('id, image_urls, qa_snapshot, render_metadata, is_selected, created_at')
      .eq('content_output_id', contentOutputId)
      .in('status', ['pass', 'needs_review'])
      .order('is_selected', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const row = data[0] as Record<string, unknown>
    if (typeof row.id !== 'string') return null
    return {
      id: row.id,
      imageUrls: Array.isArray(row.image_urls) ? row.image_urls.map((url) => (typeof url === 'string' ? url : '')) : [],
      qaSnapshot: row.qa_snapshot,
      renderMetadata: row.render_metadata,
    }
  } catch {
    return null
  }
}

const JUDGE_SYSTEM = `You check the finished slides of ONE social media carousel against the client's standing rules about how its pictures and slides look.

You see only these slides. You do NOT see the client's reference designs, style guide or template, their other posts, the story, or how the slides were made.

For each rule answer exactly one verdict:
- "broken": an ABSOLUTE part of the rule — words like never, no, not, only, must, every, all, always, avoid, remove, eliminate — is plainly broken by something you can SEE on a named slide. Copy the full phrase of the rule that is broken, word for word and at least two words, into "rule_words"; name the slide numbers, and say what is visible there.
- "holds": the slides follow the rule, or nothing on them goes against it.
- "not_visible": the rule cannot be checked from these slides alone — it asks to match a reference, style guide, template, named structure or "established" look you have not been shown, or for consistency between slides (their designed variation is not yours to judge); it is about other posts, the story or topic, or how the content was produced; or the only part the slides might fail is a matter of degree ("prioritise", "minimise", "prefer", "balance", "strong", "minimal").

Judge what is visible, not what the slides might be about. "seen" must name the very thing on the slide that the rule words forbid, or say plainly what they require is missing; text that names a company or a source is not a logo. A rule that applies only to some kind of post or slide holds when these slides are not that kind.
When unsure between "broken" and anything else, do not answer "broken".
Return one compact JSON object only.`

interface JudgeVerdict {
  verdict: 'broken' | 'holds' | 'not_visible'
  slides: number[]
  seen: string
}

/** The words that make a part of a rule absolute: only such a part can hold a piece. */
const ABSOLUTE_WORD = /\b(never|no|not|don't|dont|do not|only|must|every|all|always|avoid|remove|eliminate|reject|without|ban)\b/i
/**
 * A part that compares to something the judge is not shown is never broken on the slides alone. That
 * includes "consistent" (staging replay, 3 Oct: 4 of 6 Aurum decks "broke" a consistent-headings
 * lesson on the style set's own designed variation — a larger cover or end-card title, a dark cover
 * and light inner slides; the judge cannot tell a design from a mistake without the style set).
 */
const UNSEEN_STANDARD = /\b(reference|style ?guide|template|structure|established|consistent(?:ly)?|consistency|brand (?:guide|guidelines|specifications?))\b/i

function plain(text: string): string {
  return text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim()
}

/** The rule's clauses (split on sentence ends, semicolons and colons), each as plain words. */
function clausesOf(text: string): string[] {
  return text.split(/[.;:!?]+/).map(plain).filter(Boolean)
}

/**
 * Read the judge's reply: one verdict per rule key. A "broken" with no slide in the deck, nothing
 * seen, or rule words that are not the rule's own is not an answer (the rule stays unchecked), never
 * a pass and never a violation. Deterministic guard (a model told to judge only the absolute parts
 * still flags matters of degree): the rule words it cites must carry an absolute word and name no
 * reference, template or style guide it was not shown — else the verdict is `not_visible`.
 */
export function readVisualVerdicts(reply: unknown, rulesByKey: ReadonlyMap<string, string>, slideCount: number): Map<string, JudgeVerdict> {
  const verdicts = new Map<string, JudgeVerdict>()
  const rules = obj(reply)?.rules
  if (!Array.isArray(rules)) return verdicts
  for (const raw of rules) {
    const rule = obj(raw)
    const key = typeof rule?.id === 'string' ? rule.id.trim() : ''
    const lessonText = rulesByKey.get(key)
    if (!rule || lessonText === undefined || verdicts.has(key)) continue
    const verdict = rule.verdict
    if (verdict === 'holds' || verdict === 'not_visible') {
      verdicts.set(key, { verdict, slides: [], seen: '' })
      continue
    }
    if (verdict !== 'broken') continue
    const slides = Array.isArray(rule.slides)
      ? [...new Set(rule.slides.filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= slideCount))].sort((a, b) => a - b)
      : []
    const seen = typeof rule.seen === 'string' ? rule.seen.trim().replace(/\s+/g, ' ').slice(0, 240) : ''
    const words = typeof rule.rule_words === 'string' ? plain(rule.rule_words) : ''
    // The cited words, whole words of ONE clause of the rule; the clause is what the guard reads, so
    // citing "must" out of "must match the reference template" does not slip past it.
    // Fewer than two words is no answer (the lesson stays unchecked); words spanning clauses cannot be
    // read against one clause: not_visible.
    const cited = words.split(' ').length >= 2 && ` ${plain(lessonText)} `.includes(` ${words} `)
    const clause = clausesOf(lessonText).find((part) => ` ${part} `.includes(` ${words} `))
    if (slides.length === 0 || !seen || !cited) continue
    verdicts.set(key, clause && ABSOLUTE_WORD.test(words) && !UNSEEN_STANDARD.test(clause)
      ? { verdict, slides, seen }
      : { verdict: 'not_visible', slides: [], seen: '' })
  }
  return verdicts
}

type JudgeOutcome =
  | { ok: true; verdicts: Map<string, JudgeVerdict> }
  | { ok: false; reason: string; noTime?: true }

/** A slide of our own stored deck (ENG-588: an `A47` slide is read with the service client). */
async function slideImage(url: string): Promise<string | null> {
  const downloaded = url ? await downloadStoredImageAsBase64(url) : null
  if (!downloaded) return null
  const jpeg = await sharp(Buffer.from(downloaded.base64, 'base64'))
    .resize({ width: 768, height: 960, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer()
  return jpeg.toString('base64')
}

/**
 * ONE vision call over every slide of the deck. Never throws. `timeLeftMs` is read AFTER the slides
 * are downloaded, so the call never outlives the caller's deadline; with too little left it is not made.
 */
export async function judgeVisualLessons(
  imageUrls: readonly string[],
  lessons: readonly WorkspaceLesson[],
  timeLeftMs: () => number,
): Promise<JudgeOutcome> {
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { ok: false, reason: 'vision judge not configured' }
  try {
    const images = await Promise.all(imageUrls.map((url) => slideImage(url).catch(() => null)))
    if (images.some((image) => image === null)) return { ok: false, reason: 'a slide image could not be read' }
    const timeoutMs = Math.min(VISUAL_JUDGE_TIMEOUT_MS, timeLeftMs())
    if (timeoutMs < VISUAL_JUDGE_MIN_MS) return { ok: false, reason: 'no time left for the judge', noTime: true }
    const keys = lessons.map((_, index) => `R${index + 1}`)
    const rules = lessons.map((lesson, index) => `${keys[index]}: ${lesson.text}`).join('\n')
    const completion = await callOpenRouterVisionWithFinishReason(
      JUDGE_SYSTEM,
      images.map((base64, index) => ({ base64: base64!, mimeType: 'image/jpeg', label: `Slide ${index + 1} of ${images.length}:` })),
      `The client's rules:\n${rules}\n\nReturn exactly: {"rules":[{"id":"R1","verdict":"broken|holds|not_visible","rule_words":"the exact words of the rule that are broken, only when broken","slides":[slide numbers, only when broken],"seen":"what is visible on those slides, only when broken"}]} with one entry for every rule.`,
      {
        model: GEMINI_FLASH_LATEST_MODEL,
        temperature: 0,
        maxTokens: VISUAL_JUDGE_MAX_TOKENS,
        reasoning: { effort: 'low', exclude: true },
        timeout: timeoutMs,
        // One attempt: the post-render check runs inside the render's request.
        maxRetries: 1,
        responseFormat: { type: 'json_object' },
        tag: VISUAL_JUDGE_USAGE_TAG,
      },
    )
    // A cut-off reply is never read: jsonrepair would close the fragment into plausible verdicts.
    if (completion.finishReason !== 'stop') return { ok: false, reason: `judge unfinished (finish_reason=${completion.finishReason ?? 'missing'})` }
    const rulesByKey = new Map(lessons.map((lesson, index) => [keys[index], lesson.text]))
    return { ok: true, verdicts: readVisualVerdicts(parseAIResponse(completion.content), rulesByKey, images.length) }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
}

/**
 * Read the client's visual lessons on the rendered deck. Undefined when there is no visual lesson:
 * the caller keeps what it had. A previous reading of the same slides with the same lessons is reused,
 * so a refresh makes no new call. Whatever could not be read (a slide record, a slide image, the
 * judge's answer, the time) leaves its lessons unchecked — never a pass.
 */
export async function checkVisualLessons(params: {
  deck: RenderedDeck
  lessons: readonly WorkspaceLesson[]
  previous: { record: VisualCheckRecord | null; violations: readonly VisualViolation[] }
  now: string
  /** The caller's deadline (epoch ms); the judge keeps {@link VISUAL_JUDGE_RESERVE_MS} clear of it. */
  deadlineAt?: number
  /** The clock, for tests. */
  clock?: () => number
}): Promise<VisualFindings | undefined> {
  const { deck, lessons, previous, now } = params
  const photoOnly = realPhotosOnlyLessons(lessons)
  const visual = judgeableVisualLessons(lessons)
  if (photoOnly.length === 0 && visual.length === 0) return undefined

  // 1. Photo-only lessons: the slide records, no images and no model.
  const reading = photoOnly.length > 0 ? slidesWithoutRealPhoto(deck) : null
  const judged = visual.slice(0, VISUAL_JUDGE_CAP)
  const urls = deck.imageUrls
  const imagesKey = deckImagesKey(urls)
  const record: VisualCheckRecord = {
    variantId: deck.id,
    imagesKey,
    checkedAt: now,
    photoOnlyLessonIds: photoOnly.map((lesson) => lesson.id),
    slidesWithoutRealPhoto: reading ? reading.missing : null,
    judgedLessonIds: judged.map((lesson) => lesson.id),
    notVisibleLessonIds: [],
    uncheckedLessonIds: reading?.unreadable ? photoOnly.map((lesson) => lesson.id) : [],
    notJudged: visual.length - judged.length,
    failureReason: reading?.unreadable ? 'visual_check_failed' : null,
  }
  const violations: VisualViolation[] = [...photoOnlyViolations(lessons, reading?.missing ?? null)]
  if (judged.length === 0) return { record, violations }

  // 2. Every other visual lesson: the vision judge, or the reading it already gave on these slides.
  const unanswered = (failureReason: VisualCheckFailure): VisualFindings => ({
    record: { ...record, uncheckedLessonIds: [...record.uncheckedLessonIds, ...record.judgedLessonIds], failureReason },
    violations,
  })
  if (urls.length === 0 || urls.some((url) => !url)) return unanswered('visual_check_failed')
  const prior = previous.record
  const reusable = prior
    && prior.variantId === deck.id
    && prior.imagesKey === imagesKey
    && prior.uncheckedLessonIds.every((id) => !record.judgedLessonIds.includes(id))
    && judged.every((lesson) => prior.judgedLessonIds.includes(lesson.id))
  if (reusable) {
    const ids = new Set(record.judgedLessonIds)
    return {
      record: { ...record, checkedAt: prior.checkedAt, notVisibleLessonIds: prior.notVisibleLessonIds.filter((id) => ids.has(id)) },
      violations: [...violations, ...previous.violations.filter((violation) => ids.has(violation.lessonId))],
    }
  }

  const clock = params.clock ?? Date.now
  const timeLeftMs = () => (params.deadlineAt === undefined ? Infinity : params.deadlineAt - VISUAL_JUDGE_RESERVE_MS - clock())
  if (Math.min(VISUAL_JUDGE_TIMEOUT_MS, timeLeftMs()) < VISUAL_JUDGE_MIN_MS) return unanswered('visual_check_no_time')
  const outcome = await judgeVisualLessons(urls, judged, timeLeftMs)
  if (!outcome.ok) {
    console.warn('[learning/visual-lesson-check] judge gave no reading:', outcome.reason, { variantId: deck.id })
    return unanswered(outcome.noTime ? 'visual_check_no_time' : 'visual_check_failed')
  }
  judged.forEach((lesson, index) => {
    const verdict = outcome.verdicts.get(`R${index + 1}`)
    if (!verdict) record.uncheckedLessonIds.push(lesson.id)
    else if (verdict.verdict === 'not_visible') record.notVisibleLessonIds.push(lesson.id)
    else if (verdict.verdict === 'broken') {
      violations.push({ lessonId: lesson.id, lesson: lesson.text, quote: `${capitalised(slideListLabel(verdict.slides)!.label)}: ${verdict.seen}`, kind: 'visual' })
    }
  })
  if (record.uncheckedLessonIds.length > 0) record.failureReason = 'visual_check_failed'
  return { record, violations }
}

/**
 * A reading carried without a new one (an undo): it describes only the lessons still active, so a
 * lesson undone and later restored is read again rather than reused as holding.
 */
export function prunedVisualCheck(record: VisualCheckRecord, active: ReadonlySet<string>): VisualCheckRecord {
  const keep = (ids: readonly string[]) => ids.filter((id) => active.has(id))
  return {
    ...record,
    photoOnlyLessonIds: keep(record.photoOnlyLessonIds),
    judgedLessonIds: keep(record.judgedLessonIds),
    notVisibleLessonIds: keep(record.notVisibleLessonIds),
    uncheckedLessonIds: keep(record.uncheckedLessonIds),
  }
}
