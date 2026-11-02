/**
 * ENG-892 (C) — check the finished carousel copy against the client's lessons, before it is saved,
 * and once more against the copy the render stores.
 *
 * A prompt cannot compel a model: Saqib's "Never use hashtags" was applied, forwarded by the chat and
 * written in his guideline, and 31 of 35 carousels still carried hashtags. So the output is checked:
 *
 *   1. Deterministic bans (a lesson's `bans`: hashtags, emoji, exclamation marks) are stripped from
 *      the caption, the slide text and — on a single-image Graphic — the words the painter paints.
 *      The caption's Sources tail is kept whole. The operator's own words (ENG-890) and a slide with a
 *      flagged own-copy claim (ENG-893) are never edited: a ban found there is FLAGGED for the reviewer.
 *   2. A small model reads the caption and slide text against every copy/caption lesson that asks
 *      for more than its bans ("never use hashtags AND keep captions under three sentences").
 *   3. On a violation, ONE rewrite of the fields that broke them, held to the slide's own length. It
 *      may only cut, reorder or rephrase: a rewrite that adds a number or a name the copy never had
 *      is refused (`rewriteInventions`), and one that brings in a Sources block is dropped — neither
 *      is allowed to change or fail the piece.
 *   4. ENG-989 — when a judged lesson is still broken after that (or the rewrite was refused), ONE
 *      more rewrite aimed at the lessons still broken, under the same guards. It may move what the
 *      copy already says from one place to another (name the company on the cover when the caption
 *      does), and a slide field may grow up to its slot's word limit.
 *   5. The result is recorded on `content_outputs.lesson_check` and shown to the reviewer. After a
 *      render stores its final copy, the bans are checked again on that copy and the record re-pinned
 *      to it (`refreshLessonCheckAfterRender`), with the workspace's CURRENT lessons.
 *   6. ENG-1010 — and the lessons about the PICTURES are read on the rendered slides
 *      (`visual-lesson-check.ts`): photo-only lessons from the render's own slide records, every other
 *      visual lesson by one vision call over the deck.
 *
 * A piece still broken after both rewrites is HELD, never shipped (ENG-989): it saves as
 * `pending_review`, the morning plan does not approve it, the routine's publish sweep holds it as
 * `lesson_review`, and the unattended publisher refuses it until a person approves it. A record that
 * is `unchecked` stops the morning plan's unattended approval too (held as `checks_need_review`).
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouterWithFinishReason, HAIKU_MODEL } from '@/lib/ai/openrouter'
import { splitSourcesTail } from '@/lib/social/fit-caption'
import { hasUntrustedSourcesMarker } from '@/lib/content/sources'
import { CAROUSEL_BODY_CAP, CAROUSEL_CAPTION_CAP, CAROUSEL_HEADLINE_CAP } from '@/lib/content/slop/seam-fields'
import { carouselWordCount, isCompleteCarouselProse } from '@/lib/content/carousel-copy-fit'
import { isExactCopyDeck } from '@/lib/content/carousel-copy-meaning'
import { isMissingLessonColumnError, learningCompletion, lessonRemainder, loadWorkspaceLessons, readModelJsonObject, readRunLessonRefs } from './lessons'
import type { LessonBan, LessonBanPattern, WorkspaceLesson } from './types'
import { checkVisualLessons, loadRenderedDeck, prunedVisualCheck, type VisualCheckRecord, type VisualFindings, type VisualViolation } from './visual-lesson-check'

/** At most this many lessons go to the judge in one call; the rest are counted, never hidden. */
const JUDGE_CAP = 25
/**
 * The whole model part of the check (judge, one rewrite, recheck) fits in this, and inside the
 * caller's seam deadline when there is one: it runs before the piece is saved, so it must never
 * outlive the request that paid for the copy.
 */
const LESSON_CHECK_BUDGET_MS = 30_000
/** A model call is not started with less than this left; the check records what it could not do. */
const MIN_MODEL_CALL_MS = 5_000
const JUDGE_TIMEOUT_MS = 15_000
const REWRITE_TIMEOUT_MS = 20_000

export interface LessonCheckViolation {
  lessonId: string
  lesson: string
  /** The words that broke it, verified to occur in the text that was judged. */
  quote: string | null
  /** A deterministic ban the check could not apply (the operator's own words, a flagged claim, a
   *  painted slide) — as opposed to a lesson the judge read as broken. ENG-1010 — `visual`: a lesson
   *  about the pictures, broken on the rendered slides; `quote` then says what is seen where. */
  kind?: 'ban' | 'judged' | 'visual'
}

export type LessonCheckStatus = 'passed' | 'repaired' | 'flagged' | 'unchecked'

export interface LessonCheckRecord {
  version: 1
  /**
   * passed    — every checked lesson held on the first reading
   * repaired  — a ban was stripped or the one rewrite fixed what broke
   * flagged   — a lesson is still broken on the copy that saved; a human should look
   * unchecked — the lessons or the model check could not be read or run. Never a pass.
   */
  status: LessonCheckStatus
  checkedAt: string
  lessonIds: string[]
  bans: Array<{ lessonId: string; pattern: LessonBanPattern; field: LessonBan['field']; removed: number }>
  initialViolations: LessonCheckViolation[]
  violations: LessonCheckViolation[]
  rewritten: { caption: boolean; slides: number[] } | null
  notJudged: number
  failureReason: string | null
  /** Fingerprint of the caption and slide text this record describes. An edit makes it stale. */
  copyFingerprint: string
  /** The lessons the model was asked to judge (a subset of `lessonIds`). When only the model check
   *  could not run, only these can hold the piece — undoing them lifts the hold. */
  judgedLessonIds?: string[]
  /** Lessons the judge was asked about and gave no answer for (a partial or truncated reply). Never
   *  a pass: they hold the piece while they are active, whatever else the record says. */
  uncheckedLessonIds?: string[]
  /** The writer never saw the lessons (`lessons_unavailable` on the run). A fact of its own, kept
   *  beside any failure reason: it holds the piece while the workspace has any active lesson. */
  writerMissedLessons?: boolean
  /** Set by the post-render refresh: when, and with which lessons, the stored copy was re-checked. */
  renderCheckedAt?: string
  renderLessonIds?: string[]
  /** ENG-989 — the one targeted rewrite, when the first left a judged lesson broken: the lessons it
   *  was aimed at, and whether it was kept (`applied`: every lesson then held) or why not. A rewrite
   *  that left a lesson broken (`not_fixed`) or was not rechecked on every lesson (`not_rechecked`)
   *  is not kept. */
  targetedRewrite?: { lessonIds: string[]; outcome: 'applied' | 'not_fixed' | 'not_rechecked' | RewriteFailure }
  /** ENG-1010 — what the post-render check read on the rendered slides (see `visual-lesson-check.ts`). */
  visualCheck?: VisualCheckRecord
}

/** Why a rewrite was not applied; the piece keeps the copy it had. */
export type RewriteFailure =
  | 'rewrite_failed'
  | 'rewrite_truncated'
  | 'rewrite_no_time'
  | 'rewrite_refused'
  | 'rewrite_carried_sources_block'

type CarouselCopy = Record<string, unknown>
type SlideContent = Record<string, unknown>

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function slidesOf(copy: CarouselCopy): Array<Record<string, unknown>> {
  return Array.isArray(copy.slides) ? (copy.slides as Array<Record<string, unknown>>) : []
}

function contentOf(slide: Record<string, unknown>): SlideContent {
  return slide.content && typeof slide.content === 'object' ? (slide.content as SlideContent) : {}
}

function copyPolicy(slide: Record<string, unknown>): Record<string, unknown> {
  return slide.copy_policy && typeof slide.copy_policy === 'object' ? (slide.copy_policy as Record<string, unknown>) : {}
}

const SLIDE_TEXT_FIELDS = ['eyebrow', 'headline', 'body', 'secondary_body'] as const
type SlideTextField = (typeof SLIDE_TEXT_FIELDS)[number]
/** ENG-890 names a slide's own-words fields in camelCase. */
const OPERATOR_FIELD_NAME: Record<SlideTextField, string | null> = {
  eyebrow: null,
  headline: 'headline',
  body: 'body',
  secondary_body: 'secondaryBody',
}

/** The Graphic's painted text: what `render-graphic` hands the painter and the word check reads. */
interface PictureBriefShape {
  headline?: unknown
  elements?: unknown
}

function pictureBriefOf(copy: CarouselCopy): PictureBriefShape | null {
  return copy.picture_brief && typeof copy.picture_brief === 'object' ? (copy.picture_brief as PictureBriefShape) : null
}

function briefElements(brief: PictureBriefShape): Array<Record<string, unknown>> {
  return Array.isArray(brief.elements) ? (brief.elements as Array<Record<string, unknown>>) : []
}

function paintedTexts(copy: CarouselCopy): string[] {
  const brief = pictureBriefOf(copy)
  if (!brief) return []
  return [str(brief.headline), ...briefElements(brief).map((element) => str(element.text)),
    ...(Array.isArray(copy.painted_words) ? copy.painted_words.map(str) : [])]
}

export function lessonCopyFingerprint(copy: unknown): string {
  const record = copy && typeof copy === 'object' ? (copy as CarouselCopy) : {}
  const parts = [str(record.caption)]
  for (const slide of slidesOf(record)) {
    const content = contentOf(slide)
    for (const field of SLIDE_TEXT_FIELDS) parts.push(str(content[field]))
  }
  parts.push(...paintedTexts(record))
  return createHash('sha256').update(parts.join('\u0000'), 'utf8').digest('hex').slice(0, 32)
}

// ─── 1. Deterministic bans ───────────────────────────────────────────────────────────────────────

/**
 * `#` then a tag that contains a letter, in any script ("#دبي", "#Dubai2026"), not inside a word, a
 * URL fragment or an HTML entity. `#1` is a rank, not a tag, and is left alone.
 */
const TAG = '#(?=[\\p{N}_]*\\p{L})[\\p{L}\\p{M}\\p{N}_]+'
const HASHTAG_SOURCE = '(^|[^\\p{L}\\p{M}\\p{N}_&#/])#((?=[\\p{N}_]*\\p{L})[\\p{L}\\p{M}\\p{N}_]+)'
const HASHTAG_TOKEN = new RegExp(HASHTAG_SOURCE, 'gu')
/** A block of tags that follows the end of a sentence (or an emoji) at the end of a line. */
const TRAILING_TAG_BLOCK = new RegExp(`([.!?…:)\\]"'”’]|\\p{Extended_Pictographic}\\uFE0F?)(?:\\s+${TAG})+\\s*$`, 'u')
/** Two or more tags ending a line, whatever comes before them ("…today #Dubai #Business #News"). */
const TRAILING_TAG_RUN = new RegExp(`(\\S)(?:\\s+${TAG}){2,}\\s*$`, 'u')
/**
 * One emoji: a flag (regional-indicator pair), a keycap, or a pictograph with its presentation
 * selector, skin tone, tag characters and ZWJ-joined parts. ©, ® and ™ are symbols, not emoji.
 */
const EMOJI_UNIT = '(?:\\p{Regional_Indicator}{1,2}|[#*0-9]\\uFE0F?\\u20E3|(?![©®™])\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier}|[\\u{E0020}-\\u{E007F}])*(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})*)*)'
/** A run of emoji (spaces between them allowed) with the one space on each side it sits between. */
const EMOJI_RUN = new RegExp(`( ?)${EMOJI_UNIT}(?: ?${EMOJI_UNIT})*( ?)`, 'gu')
const EXCLAMATION = /[!！]+\.?/g

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length
}

/**
 * Remove hashtags. In a caption, a line of nothing but tags, a block of tags after the end of a
 * sentence, and a run of two or more tags ending a line go entirely; a single tag inside a sentence
 * keeps its word ("Join us in #Dubai" → "Join us in Dubai"). On a slide every tag keeps its word, so
 * fitted copy never loses meaning.
 */
export function stripHashtags(text: string, mode: 'caption' | 'slide'): { text: string; removed: number } {
  const removed = countMatches(text, HASHTAG_TOKEN)
  if (removed === 0) return { text, removed: 0 }
  if (mode === 'slide') return { text: text.replace(HASHTAG_TOKEN, '$1$2'), removed }
  const lines: string[] = []
  for (const line of text.split('\n')) {
    if (countMatches(line, HASHTAG_TOKEN) === 0) {
      lines.push(line)
      continue
    }
    if (line.replace(HASHTAG_TOKEN, '$1').replace(/[\s,.;·|•]+/gu, '') === '') continue
    lines.push(line.replace(TRAILING_TAG_BLOCK, '$1').replace(TRAILING_TAG_RUN, '$1').replace(HASHTAG_TOKEN, '$1$2').trimEnd())
  }
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), removed }
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u

/**
 * Remove emoji — each run and the one space it leaves — and nothing else: the rest of the text stays
 * byte-identical (indentation, line breaks, and a ZWJ or variation selector that is not part of an
 * emoji, as in Indic or Persian script). A run that sat between two words leaves exactly one space
 * ("Big news🎉 today" → "Big news today"); at the start or end of a line, or before punctuation,
 * it leaves none.
 */
export function stripEmoji(text: string): { text: string; removed: number } {
  let removed = 0
  const stripped = text.replace(EMOJI_RUN, (run: string, before: string, after: string, offset: number) => {
    removed += 1
    if (before && after) return ' '
    const left = Array.from(text.slice(Math.max(0, offset - 2), offset)).pop() ?? ''
    const right = Array.from(text.slice(offset + run.length, offset + run.length + 2))[0] ?? ''
    return WORD_CHAR.test(left) && WORD_CHAR.test(right) ? ' ' : ''
  })
  return removed === 0 ? { text, removed: 0 } : { text: stripped, removed }
}

export function stripExclamations(text: string): { text: string; removed: number } {
  const removed = countMatches(text, /[!！]+/g)
  if (removed === 0) return { text, removed: 0 }
  return { text: text.replace(EXCLAMATION, '.'), removed }
}

function stripPattern(text: string, pattern: LessonBanPattern, mode: 'caption' | 'slide') {
  if (pattern === 'hashtags') return stripHashtags(text, mode)
  if (pattern === 'emoji') return stripEmoji(text)
  return stripExclamations(text)
}

/** The first banned token in the text, for the reviewer's quote; null when there is none. */
function bannedToken(text: string, pattern: LessonBanPattern): string | null {
  if (pattern === 'hashtags') {
    const tag = new RegExp(HASHTAG_SOURCE, 'u').exec(text)?.[2]
    return tag ? `#${tag}` : null
  }
  if (pattern === 'emoji') return new RegExp(EMOJI_UNIT, 'u').exec(text)?.[0] ?? null
  return text.match(/[!！]+/)?.[0] ?? null
}

/** Strip from the caption body; the `Sources:` tail is detached first and reattached untouched. */
function stripCaption(caption: string, pattern: LessonBanPattern): { text: string; removed: number } {
  const { body, tail } = splitSourcesTail(caption)
  const result = stripPattern(body, pattern, 'caption')
  if (result.removed === 0) return { text: caption, removed: 0 }
  return { text: tail ? `${result.text}\n\n${tail}` : result.text, removed: result.removed }
}

/**
 * A field neither the bans nor the rewrite may edit: the operator's own words (ENG-890
 * `operator_fields`, kept as written), and every field of a slide whose own-copy claims are flagged
 * for the reviewer (ENG-893 `operator_claim_unsupported`) — editing it would leave the flag
 * describing words no longer there.
 */
function editForbidden(slide: Record<string, unknown>, field: SlideTextField): boolean {
  const policy = copyPolicy(slide)
  if (Array.isArray(policy.operator_claim_unsupported) && policy.operator_claim_unsupported.length > 0) return true
  const name = OPERATOR_FIELD_NAME[field]
  return name !== null && Array.isArray(policy.operator_fields) && policy.operator_fields.includes(name)
}

function cloneCopy(copy: CarouselCopy): CarouselCopy {
  const brief = pictureBriefOf(copy)
  return {
    ...copy,
    slides: slidesOf(copy).map((slide) => ({
      ...slide,
      content: { ...contentOf(slide) },
      ...(slide.source_content && typeof slide.source_content === 'object'
        ? { source_content: { ...(slide.source_content as Record<string, unknown>) } }
        : {}),
    })),
    ...(brief ? { picture_brief: { ...brief, elements: briefElements(brief).map((element) => ({ ...element })) } } : {}),
    ...(Array.isArray(copy.painted_words) ? { painted_words: [...copy.painted_words] } : {}),
  }
}

/**
 * A Graphic's words live in its brief: strip there, and rebuild the one-slide mirror and the painted
 * word list from it, so what is painted, what is word-checked and what the panel shows stay one text.
 */
function stripGraphicWords(copy: CarouselCopy, pattern: LessonBanPattern): number {
  const brief = pictureBriefOf(copy)
  if (!brief) return 0
  let removed = 0
  const strip = (value: string) => {
    const result = stripPattern(value, pattern, 'slide')
    removed += result.removed
    return result.text
  }
  if (typeof brief.headline === 'string') brief.headline = strip(brief.headline)
  for (const element of briefElements(brief)) {
    if (typeof element.text === 'string') element.text = strip(element.text)
  }
  if (Array.isArray(copy.painted_words)) {
    copy.painted_words = copy.painted_words.map((word) => stripPattern(str(word), pattern, 'slide').text).filter(Boolean)
  }
  if (removed > 0) {
    const headline = str(brief.headline)
    const body = briefElements(brief).map((element) => str(element.text)).join(' · ')
    for (const slide of slidesOf(copy).slice(0, 1)) {
      Object.assign(contentOf(slide), { headline, body })
      if (slide.source_content && typeof slide.source_content === 'object') {
        Object.assign(slide.source_content as Record<string, unknown>, { headline, body })
      }
    }
  }
  return removed
}

function sourceContentOf(slide: Record<string, unknown>): SlideContent | null {
  return slide.source_content && typeof slide.source_content === 'object' ? (slide.source_content as SlideContent) : null
}

/** A highlight must stay a substring of its headline after the headline is cleaned. */
function keepHighlight(content: SlideContent, pattern: LessonBanPattern): void {
  const highlight = str(content.highlight_phrase)
  if (!highlight || str(content.headline).includes(highlight)) return
  const cleaned = stripPattern(highlight, pattern, 'slide').text
  content.highlight_phrase = str(content.headline).includes(cleaned) ? cleaned : ''
}

export interface AppliedBans {
  copy: CarouselCopy
  bans: LessonCheckRecord['bans']
  /** Bans found where the check may not edit — flagged for the reviewer, never counted as repaired. */
  unapplied: LessonCheckViolation[]
}

export function applyLessonBans(carouselCopy: CarouselCopy, lessons: WorkspaceLesson[]): AppliedBans {
  const copy = cloneCopy(carouselCopy)
  const isGraphic = pictureBriefOf(copy) !== null
  const bans: LessonCheckRecord['bans'] = []
  const unapplied: LessonCheckViolation[] = []
  // ENG-975 — an exact-copy deck's caption is the operator's too: a ban in it is the reviewer's to see.
  const exactCopy = isExactCopyDeck(copy)
  for (const lesson of lessons) {
    for (const ban of lesson.bans) {
      let removed = 0
      if (ban.field !== 'slides' && exactCopy) {
        const token = bannedToken(splitSourcesTail(str(copy.caption)).body, ban.pattern)
        if (token && !unapplied.some((v) => v.lessonId === lesson.id && v.quote === token)) {
          unapplied.push({ lessonId: lesson.id, lesson: lesson.text, quote: token, kind: 'ban' })
        }
      } else if (ban.field !== 'slides') {
        const result = stripCaption(str(copy.caption), ban.pattern)
        removed += result.removed
        if (result.removed > 0) copy.caption = result.text
      }
      if (ban.field !== 'caption') {
        if (isGraphic) {
          removed += stripGraphicWords(copy, ban.pattern)
        } else {
          for (const slide of slidesOf(copy)) {
            const content = slide.content as SlideContent
            for (const field of SLIDE_TEXT_FIELDS) {
              const value = str(content[field])
              if (!value) continue
              if (editForbidden(slide, field)) {
                const token = bannedToken(value, ban.pattern)
                if (token && !unapplied.some((v) => v.lessonId === lesson.id && v.quote === token)) {
                  unapplied.push({ lessonId: lesson.id, lesson: lesson.text, quote: token, kind: 'ban' })
                }
                continue
              }
              const result = stripPattern(value, ban.pattern, 'slide')
              if (result.removed === 0) continue
              removed += result.removed
              content[field] = result.text
            }
            keepHighlight(content, ban.pattern)
            // The writer's copy is what the copy-fit fallback paints and what names the piece: the
            // same bans, with the same exemptions, so no fallback can paint banned text back.
            const source = sourceContentOf(slide)
            if (source) {
              for (const field of ['headline', 'body'] as const) {
                const value = str(source[field])
                if (!value || editForbidden(slide, field)) continue
                source[field] = stripPattern(value, ban.pattern, 'slide').text
              }
              keepHighlight(source, ban.pattern)
            }
          }
        }
      }
      bans.push({ lessonId: lesson.id, pattern: ban.pattern, field: ban.field, removed })
    }
  }
  return { copy, bans, unapplied }
}

/**
 * Every ban still present in stored copy, WITHOUT editing it — the render has already painted the
 * slides, so a ban found there after the render is the reviewer's to see, not ours to rewrite.
 */
export function findBanViolations(copy: CarouselCopy, lessons: WorkspaceLesson[]): LessonCheckViolation[] {
  const found: LessonCheckViolation[] = []
  const caption = splitSourcesTail(str(copy.caption)).body
  const slideTexts = pictureBriefOf(copy)
    ? paintedTexts(copy)
    : slidesOf(copy).flatMap((slide) => SLIDE_TEXT_FIELDS.map((field) => str(contentOf(slide)[field])))
  for (const lesson of lessons) {
    for (const ban of lesson.bans) {
      const texts = ban.field === 'caption' ? [caption] : ban.field === 'slides' ? slideTexts : [caption, ...slideTexts]
      const token = texts.map((text) => bannedToken(text, ban.pattern)).find(Boolean) ?? null
      if (token && !found.some((v) => v.lessonId === lesson.id)) {
        found.push({ lessonId: lesson.id, lesson: lesson.text, quote: token, kind: 'ban' })
      }
    }
  }
  return found
}

// ─── 2. The model check ──────────────────────────────────────────────────────────────────────────

const JUDGE_SYSTEM = `You check a finished social media post against the standing preferences its client taught by rejecting earlier posts.

For EVERY numbered lesson, decide whether the TEXT below breaks it. Judge only what the text can show: a lesson about pictures, fonts, colours, layout, or sources you cannot see is not broken. A plain ban on hashtags, emoji or exclamation marks is enforced separately — ignore that part and judge the rest; a ban limited to some stories ("For Saudi stories: no emoji") is not, so judge it on text about those stories. When unsure, it is not broken — say so with "broken": false.

A lesson applies only where it fits. A lesson that names a particular story, company, market, country, place or audience ("this IPO", "Malaysian business owners", "for Saudi banks") applies only to text about that subject or market. Text about something else does not break it: "broken": false. Never read such a lesson as asking a piece to take on an audience or angle its own story does not have. Two kinds of lesson still apply to every piece: one about the client's own name or house style, and one that names a place only to set a convention ("British spelling", "RM, not MYR").

Return ONLY JSON with exactly ONE result for EACH lesson, every lesson included, in order, and "broken" always true or false — never leave a lesson out:
{"results": [{"n": 1, "broken": false, "quote": ""}, {"n": 2, "broken": true, "quote": "the exact words that break it"}, {"n": 3, "broken": false, "quote": ""}]}
"quote" is the exact words from the text that break the lesson, copied character for character; empty when not broken.`

const REWRITE_SYSTEM = `You make the smallest edit to a social media post so that it follows the client's preferences it broke.

- Use ONLY what the text already says: you may cut it, reorder it or rephrase it. Never add a fact, number, date, name, place, audience, implication or piece of advice the text does not already contain — not even one the lesson mentions. A lesson that asks to say why the story matters to someone, or what it means for them, can be followed only where the text already says it.
- If a lesson cannot be followed with the text's own content, leave that text unchanged; a person will fix it. When nothing can be fixed that way, return {}.
- Change only what the broken lessons require. Keep every fact, number and name.
- Add no hashtags, no emojis and no Sources list.
- A slide field may get shorter, never longer.

Return ONLY JSON: {"caption": "<the full new caption, only if you changed it>", "slides": [{"n": 1, "headline": "<full new headline>", "body": "<full new body>"}]}. Include only what you changed; {} when you changed nothing.`

/**
 * ENG-989 — the one targeted rewrite, after the first left a judged lesson broken. Same guards as the
 * first (`rewriteInventions`, the slot contract, no Sources block); what it may also do is MOVE what
 * the post already says to where the lesson needs it, and grow a slide field up to its word limit.
 */
const TARGETED_REWRITE_SYSTEM = `A social media post still breaks the client's preferences listed below. Make ONE edit that fixes them.

- Use ONLY what the post already says, anywhere in it: the caption or any slide. You may bring a fact, name, date or explanation the post states in one place onto a slide that lacks it — for example, name the company and what it does on the cover when the caption or another slide says so — and you may reorder or rephrase. Never add a fact, number, date, name, place, audience, implication or piece of advice the post does not already contain — not even one the lesson mentions.
- Never take away what a slide already says happened, or any of its numbers or names: add the missing context around it, shortening only its wording.
- A lesson about how the post opens is about slides 1 and 2 and the caption's first line: fix those first.
- A slide field may grow, but never past the word limit shown beside it. A field shown without a limit may only get shorter.
- If a lesson cannot be followed with the post's own content, leave that text unchanged; a person will fix it. When nothing can be fixed that way, return {}.
- Keep every fact, number and name. Add no hashtags, no emojis and no Sources list.

Return ONLY JSON: {"caption": "<the full new caption, only if you changed it>", "slides": [{"n": 1, "headline": "<full new headline>", "body": "<full new body>"}]}. Include only what you changed; {} when you changed nothing.`

/** A slot's word cap, as copy-fit states it on the slide; null when it states none. */
function wordCap(slide: Record<string, unknown>, field: 'headline' | 'body'): number | null {
  const contract = copyPolicy(slide)[field] as { max_words?: unknown } | undefined
  return typeof contract?.max_words === 'number' && contract.max_words > 0 ? contract.max_words : null
}

function renderCopyForModel(copy: CarouselCopy, options: { wordLimits?: boolean } = {}): string {
  const slides = slidesOf(copy).map((slide, index) => {
    const content = contentOf(slide)
    const lines = [`SLIDE ${index + 1}`]
    for (const field of SLIDE_TEXT_FIELDS) {
      const value = str(content[field]).trim()
      const cap = options.wordLimits && (field === 'headline' || field === 'body') ? wordCap(slide, field) : null
      const label = field === 'secondary_body' ? 'Second block' : field[0].toUpperCase() + field.slice(1)
      if (value) lines.push(`${label}${cap === null ? '' : ` (at most ${cap} words)`}: ${value}`)
    }
    return lines.join('\n')
  })
  return `CAPTION:\n${str(copy.caption) || '(none)'}\n\n${slides.join('\n\n')}`
}

function allCopyText(copy: CarouselCopy): string {
  return [str(copy.caption), ...slidesOf(copy).flatMap((slide) => SLIDE_TEXT_FIELDS.map((field) => str(contentOf(slide)[field])))]
    .join('\n')
}

/**
 * The judge's reading: the lessons it found broken, and the ones it gave NO answer for (a result
 * missing, or without a yes/no). Null when the check could not run at all.
 */
interface JudgeReading {
  violations: LessonCheckViolation[]
  unanswered: string[]
}

/** One judge request: the yes/no answers it gave, and whether the reply finished cleanly. */
async function askJudge(
  copy: CarouselCopy,
  lessons: WorkspaceLesson[],
  timeout: number,
): Promise<{ answers: Map<string, { broken: boolean; quote: string }>; finished: boolean } | null> {
  const numbered = lessons.map((lesson, index) => `${index + 1}. ${JSON.stringify(lesson.text)}`).join('\n')
  const completion = await callOpenRouterWithFinishReason(
    JUDGE_SYSTEM,
    `LESSONS:\n${numbered}\n\nTEXT:\n${renderCopyForModel(copy)}`,
    {
      model: HAIKU_MODEL,
      temperature: 0,
      maxTokens: 1200,
      timeout,
      maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
      responseFormat: { type: 'json_object' },
      tag: 'learning.lesson-check',
    },
  )
  const parsed = readModelJsonObject(completion.content) as { results?: unknown } | null
  if (!parsed || !Array.isArray(parsed.results)) return null
  const answers = new Map<string, { broken: boolean; quote: string }>()
  for (const result of parsed.results) {
    if (!result || typeof result !== 'object') continue
    const lesson = lessons[Number((result as { n?: unknown }).n) - 1]
    const broken = (result as { broken?: unknown }).broken
    if (!lesson || typeof broken !== 'boolean' || answers.has(lesson.id)) continue
    answers.set(lesson.id, { broken, quote: str((result as { quote?: unknown }).quote).trim() })
  }
  return { answers, finished: completion.finishReason === 'stop' }
}

/**
 * Judge every lesson. The judge must answer each one (the prompt asks for exactly one result per
 * lesson). A reply cut off by the token cap keeps what it answered and leaves the rest unanswered; a
 * finished reply that left lessons out is asked ONCE more, for those lessons only, and whatever is
 * still missing is unanswered — never an implicit pass. Null when no usable answer came back.
 */
async function judgeLessons(
  copy: CarouselCopy,
  lessons: WorkspaceLesson[],
  timeoutFor: () => number | null,
): Promise<JudgeReading | null> {
  try {
    const timeout = timeoutFor()
    if (timeout === null) return null
    const first = await askJudge(copy, lessons, timeout)
    if (first === null) return null
    const answers = new Map(first.answers)
    const missing = lessons.filter((lesson) => !answers.has(lesson.id))
    if (first.finished && missing.length > 0) {
      const again = timeoutFor()
      const second = again === null ? null : await askJudge(copy, missing, again).catch(() => null)
      for (const [id, answer] of second?.answers ?? []) if (!answers.has(id)) answers.set(id, answer)
    }
    const text = allCopyText(copy)
    const violations: LessonCheckViolation[] = []
    for (const lesson of lessons) {
      const answer = answers.get(lesson.id)
      if (!answer?.broken) continue
      violations.push({
        lessonId: lesson.id,
        lesson: lesson.text,
        quote: answer.quote && text.includes(answer.quote) ? answer.quote.slice(0, 300) : null,
        kind: 'judged',
      })
    }
    return { violations, unanswered: lessons.filter((lesson) => !answers.has(lesson.id)).map((lesson) => lesson.id) }
  } catch (err) {
    console.error('[learning/lesson-check] check failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Does a rewritten field keep its slot's contract, as copy-fit states it on the slide
 * (`copy_policy.<field>`)? A forbidden slot stays empty; an exact slot is never rewritten; the word
 * range holds; complete prose still ends as complete prose.
 */
export function rewriteKeepsContract(slide: Record<string, unknown>, field: 'headline' | 'body', proposed: string): boolean {
  const contract = copyPolicy(slide)[field] as
    | { presence?: unknown; text_mode?: unknown; min_words?: unknown; max_words?: unknown }
    | undefined
  if (!contract) return true
  if (contract.presence === 'forbidden' || contract.text_mode === 'exact') return false
  const words = carouselWordCount(proposed)
  if (typeof contract.min_words === 'number' && words < contract.min_words) return false
  if (typeof contract.max_words === 'number' && words > contract.max_words) return false
  if (contract.text_mode === 'complete_prose' && !isCompleteCarouselProse(proposed)) return false
  return true
}

/**
 * Apply the rewrite field by field, keeping only what cannot overflow what already fitted: a slide
 * field no longer than it was and within its contract's word cap, a caption within the post cap
 * that keeps its Sources tail. The operator's own words and flagged own-copy slides are never edited.
 *
 * `allowGrowth` (ENG-989, the targeted rewrite): a slide field may also grow, but only where its slot
 * states a word cap (`rewriteKeepsContract` holds it there) and within the field's character cap.
 */
export function applyLessonRewrite(
  copy: CarouselCopy,
  rewrite: unknown,
  options: { allowSlides: boolean; allowGrowth?: boolean },
): { copy: CarouselCopy; caption: boolean; slides: number[] } {
  const next = cloneCopy(copy)
  const record = rewrite && typeof rewrite === 'object' ? (rewrite as Record<string, unknown>) : {}
  let caption = false
  const newCaption = str(record.caption).trim()
  if (newCaption && newCaption !== str(copy.caption)) {
    const { tail } = splitSourcesTail(str(copy.caption))
    const withTail = tail && !splitSourcesTail(newCaption).tail ? `${newCaption}\n\n${tail}` : newCaption
    // The caption body handed back unchanged is no rewrite, whatever became of its Sources tail.
    if (withTail !== str(copy.caption) && withTail.length <= CAROUSEL_CAPTION_CAP) {
      next.caption = withTail
      caption = true
    }
  }
  const changedSlides = new Set<number>()
  if (options.allowSlides && Array.isArray(record.slides)) {
    const slides = slidesOf(next)
    for (const item of record.slides) {
      if (!item || typeof item !== 'object') continue
      const index = Number((item as { n?: unknown }).n) - 1
      const slide = slides[index]
      if (!slide) continue
      const content = slide.content as SlideContent
      for (const field of ['headline', 'body'] as const) {
        const proposed = str((item as Record<string, unknown>)[field]).trim()
        const current = str(content[field])
        if (!proposed || proposed === current) continue
        if (proposed.length > current.length) {
          const grows = options.allowGrowth === true && wordCap(slide, field) !== null
            && proposed.length <= (field === 'headline' ? CAROUSEL_HEADLINE_CAP : CAROUSEL_BODY_CAP)
          if (!grows) continue
        }
        if (editForbidden(slide, field) || !rewriteKeepsContract(slide, field, proposed)) continue
        content[field] = proposed
        const source = sourceContentOf(slide)
        if (source && typeof source[field] === 'string') source[field] = proposed
        changedSlides.add(index + 1)
      }
      const highlight = str(content.highlight_phrase)
      if (highlight && !str(content.headline).includes(highlight)) content.highlight_phrase = ''
    }
  }
  return { copy: next, caption, slides: [...changedSlides].sort((a, b) => a - b) }
}

/** A number: digits, with the separators inside it ("2,200", "3.5"). */
const NUMBER_TOKEN = /\p{Nd}+(?:[.,]\p{Nd}+)*/gu
/** A word: a run of letters — split at apostrophes, hyphens, dashes and digits ("Dhaid’s" → "Dhaid"). */
const WORD_TOKEN = /\p{L}[\p{L}\p{M}]*/gu
const SENTENCE_END = /[.!?…。！？]/u
const MID_SENTENCE = /[\p{L}\p{M}\p{N},;:]/u
/** Words that open a rephrased sentence without naming anyone or anything. */
const SENTENCE_OPENERS = new Set([
  'the', 'this', 'that', 'these', 'those', 'it', 'its', 'they', 'their', 'there', 'here', 'we', 'our', 'you', 'your',
  'he', 'she', 'his', 'her', 'and', 'but', 'or', 'so', 'yet', 'for', 'also', 'still', 'now', 'then', 'today', 'meanwhile',
  'however', 'instead', 'overall', 'both', 'each', 'every', 'all', 'some', 'many', 'most', 'more', 'one', 'no', 'not',
  'only', 'even', 'just', 'as', 'at', 'by', 'in', 'on', 'of', 'to', 'from', 'with', 'after', 'before', 'since', 'until',
  'while', 'when', 'where', 'which', 'who', 'what', 'why', 'how', 'if', 'though', 'although', 'because', 'once', 'first',
  'next', 'finally', 'plus', 'together', 'again',
])

/**
 * Does the word at `index` start a sentence? Looking back past spaces, quotes, brackets, dashes,
 * bullets and emoji: the start of the text or of a line, or a sentence's end, says yes; a letter, a
 * digit or a comma, semicolon or colon says no.
 */
function startsSentence(text: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i -= 1) {
    const char = text[i]
    if (char === '\n' || SENTENCE_END.test(char)) return true
    if (MID_SENTENCE.test(char)) return false
  }
  return true
}

/**
 * What a rewrite ADDED that the copy before it never had: a number, or a capitalised word — a name
 * mid-sentence ("Malaysian", "Dubai"), an acronym anywhere ("UAE") — that appears nowhere in the
 * pre-rewrite caption and slides, in any case, singular or plural. A post-writer rewrite may cut,
 * reorder or rephrase; it never adds what the writer, the stored sources and the claim gate did not
 * share. The lesson's own words are no allowance: that is how "Malaysian" got into a UAE rail story's
 * caption (staging, 29 Sep).
 *
 * A capital that starts a sentence says nothing either way, so a NEW word there counts too unless it
 * is a plain opener ("This", "However"): Haiku, told not to invent, still began a sentence "Malaysian
 * business owners should monitor…" (probe, 29 Sep). Reordered or re-split sentences start with words
 * the copy already had. Empty when it added none.
 */
export function rewriteInventions(before: CarouselCopy, after: CarouselCopy): string[] {
  const beforeText = allCopyText(before).normalize('NFC')
  const afterText = allCopyText(after).normalize('NFC')
  const number = (token: string) => token.replace(/,/g, '')
  const knownNumbers = new Set([...beforeText.matchAll(NUMBER_TOKEN)].map((match) => number(match[0])))
  const beforeWords = [...beforeText.matchAll(WORD_TOKEN)].map((match) => match[0])
  const exactWords = new Set(beforeWords)
  const knownWords = new Set(beforeWords.map((word) => word.toLowerCase()))
  // The same word in the singular or plural ("banks" → "Bank rates", "business" → "Businesses") is
  // known. No other derivation is: "Malaysia" never licenses "Malaysian", nor "UAE" "Emirati". An
  // acronym only as written, or with its plural "s" ("IPOs" → "IPO"): "uses" or "us" never licenses
  // "US", nor "its" "IT".
  const known = (word: string) => {
    if (word === word.toUpperCase()) return exactWords.has(word) || exactWords.has(`${word}s`)
    const lower = word.toLowerCase()
    const forms = [lower, `${lower}s`, `${lower}es`, lower.replace(/s$/u, ''), lower.replace(/es$/u, '')]
    return forms.some((form) => knownWords.has(form))
  }
  const invented = new Set<string>()
  for (const match of afterText.matchAll(NUMBER_TOKEN)) {
    if (!knownNumbers.has(number(match[0]))) invented.add(match[0])
  }
  for (const match of afterText.matchAll(WORD_TOKEN)) {
    const word = match[0]
    if (word.length < 2 || !/^\p{Lu}/u.test(word) || known(word)) continue
    const opener = word !== word.toUpperCase() && SENTENCE_OPENERS.has(word.toLowerCase()) && startsSentence(afterText, match.index ?? 0)
    if (!opener) invented.add(word)
  }
  return [...invented]
}

async function rewriteForLessons(
  copy: CarouselCopy,
  violations: LessonCheckViolation[],
  timeout: number,
  mode: 'first' | 'targeted',
): Promise<{ reply: Record<string, unknown> | null } | { failure: 'rewrite_failed' | 'rewrite_truncated' }> {
  try {
    const broken = violations
      .map((v, index) => `${index + 1}. ${JSON.stringify(v.lesson)}${v.quote ? `\n   Broken by: ${JSON.stringify(v.quote)}` : ''}`)
      .join('\n')
    const response = await learningCompletion(
      mode === 'targeted' ? TARGETED_REWRITE_SYSTEM : REWRITE_SYSTEM,
      `${mode === 'targeted' ? 'STILL BROKEN' : 'BROKEN'} LESSONS:\n${broken}\n\nTEXT:\n${renderCopyForModel(copy, { wordLimits: mode === 'targeted' })}`,
      {
        model: HAIKU_MODEL,
        temperature: 0,
        // The whole caption (up to 2,200 characters) and every slide field it rewrites.
        maxTokens: 4000,
        timeout,
        maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
        responseFormat: { type: 'json_object' },
        tag: mode === 'targeted' ? 'learning.lesson-rewrite-targeted' : 'learning.lesson-rewrite',
      },
    )
    // Cut off by the token cap: never a half-word slide or caption — the piece keeps its copy.
    if (response === null) return { failure: 'rewrite_truncated' }
    return { reply: readModelJsonObject(response) }
  } catch (err) {
    console.error('[learning/lesson-check] rewrite failed:', err instanceof Error ? err.message : err)
    return { failure: 'rewrite_failed' }
  }
}

// ─── 3. The whole pass ───────────────────────────────────────────────────────────────────────────

/**
 * Lessons the text model reads: copy and caption lessons that ask for something BESIDES their bans.
 * A lesson that is only a ban ("never use hashtags") is enforced by the ban alone, with no model call.
 */
export function judgeableLessons(lessons: WorkspaceLesson[]): WorkspaceLesson[] {
  return lessons.filter((lesson) =>
    lesson.targets.some((target) => target === 'copy' || target === 'caption')
    && lessonRemainder(lesson.text, lesson.bans) !== '')
}

/** Reasons that explain lessons left unanswered by a check that did run (or tried to). */
const UNANSWERED_REASONS = new Set(['lesson_check_failed', 'lesson_check_no_time', 'recheck_failed', 'lesson_check_incomplete'])

/**
 * THE hold rule — the plan's stamp, its slot hold, the review panel and the post-render refresh all
 * read this one function, against the workspace's CURRENTLY active lessons (null: they could not be
 * read, so the record holds as it says). Undoing a lesson lifts the hold it caused at once:
 *   broken    — the record is flagged and a violation belongs to a lesson still active;
 *   unchecked — a lesson the judge never answered for is active; or the writer never saw the
 *               lessons and any lesson is active; or the check could not run and a lesson it was to
 *               judge is active (a record without that list: any lesson).
 * `unchecked` is the reason, or null.
 */
export function lessonCheckHold(
  record: unknown,
  activeLessonIds: ReadonlySet<string> | null = null,
): { broken: boolean; unchecked: string | null } {
  if (!record || typeof record !== 'object') return { broken: false, unchecked: null }
  const { status, violations, failureReason, judgedLessonIds } = record as {
    status?: unknown; violations?: unknown; failureReason?: unknown; judgedLessonIds?: unknown
  }
  const isActive = (id: string) => activeLessonIds === null || activeLessonIds.has(id)
  const anyActive = activeLessonIds === null || activeLessonIds.size > 0
  const broken = status === 'flagged' && (activeLessonIds === null || (Array.isArray(violations) && violations.some((violation) =>
    typeof (violation as { lessonId?: unknown })?.lessonId === 'string' && activeLessonIds.has((violation as { lessonId: string }).lessonId))))
  let unchecked: string | null = null
  const visual = visualCheckOf(record)
  if (copyUncheckedLessonIdsOf(record).some(isActive)) {
    unchecked = typeof failureReason === 'string' && UNANSWERED_REASONS.has(failureReason) ? failureReason : 'lesson_check_incomplete'
  } else if (visual.uncheckedLessonIds.some(isActive)) {
    unchecked = visual.failureReason ?? 'lesson_check_incomplete'
  } else if (writerMissedLessonsIn(record) && anyActive) {
    unchecked = 'lessons_unavailable_when_written'
  } else if ((status === 'unchecked' || WHOLE_CHECK_REASONS.has(String(failureReason)))
    && failureReason !== 'lesson_check_incomplete' && failureReason !== 'lessons_unavailable_when_written'
    && !VISUAL_REASONS.has(String(failureReason))) {
    // ENG-1010 — a whole-check copy reason holds whatever the status: a picture lesson flagged since
    // (then undone) never vouches for copy lessons nobody checked.
    const judged = Array.isArray(judgedLessonIds) && (failureReason === 'lesson_check_failed' || failureReason === 'lesson_check_no_time')
      ? judgedLessonIds.filter((id): id is string => typeof id === 'string')
      : null
    if (judged ? judged.some(isActive) : anyActive) unchecked = typeof failureReason === 'string' ? failureReason : 'lessons_unchecked'
  }
  return { broken, unchecked }
}

/** Does this record hold an unattended approval? See {@link lessonCheckHold}. */
export function lessonCheckBlocksAutoApproval(record: unknown, activeLessonIds: ReadonlySet<string> | null = null): boolean {
  const hold = lessonCheckHold(record, activeLessonIds)
  return hold.broken || hold.unchecked !== null
}

/** ENG-1010 — the visual reasons are governed by the visual check's own lesson ids, never by "any lesson". */
const VISUAL_REASONS = new Set(['visual_check_failed', 'visual_check_no_time'])
/** Reasons a whole copy check was never made: they hold while any lesson is active (`lessonCheckHold`). */
const WHOLE_CHECK_REASONS = new Set(['lessons_unavailable', 'lessons_unchecked'])

function idsIn(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

function copyUncheckedLessonIdsOf(record: unknown): string[] {
  return idsIn((record as { uncheckedLessonIds?: unknown } | null)?.uncheckedLessonIds)
}

function visualCheckOf(record: unknown): { uncheckedLessonIds: string[]; failureReason: string | null } {
  const visual = (record as { visualCheck?: unknown } | null)?.visualCheck
  if (!visual || typeof visual !== 'object') return { uncheckedLessonIds: [], failureReason: null }
  const { uncheckedLessonIds, failureReason } = visual as { uncheckedLessonIds?: unknown; failureReason?: unknown }
  return { uncheckedLessonIds: idsIn(uncheckedLessonIds), failureReason: typeof failureReason === 'string' ? failureReason : null }
}

/** Every lesson left unanswered: by the copy judge, or by the vision judge on the rendered slides. */
function uncheckedLessonIdsOf(record: unknown): string[] {
  return [...new Set([...copyUncheckedLessonIdsOf(record), ...visualCheckOf(record).uncheckedLessonIds])]
}

/** The writer never saw the lessons — the flag, or a record written before the flag existed. */
function writerMissedLessonsIn(record: unknown): boolean {
  const { writerMissedLessons, failureReason } = (record ?? {}) as { writerMissedLessons?: unknown; failureReason?: unknown }
  return writerMissedLessons === true || failureReason === 'lessons_unavailable_when_written'
}

/**
 * What a record still says against the workspace's CURRENT lessons (null: they could not be read,
 * so everything counts): the violations of lessons still active, and how many lessons still active
 * the judge never answered for. The review panel and the plan's blocker both read this, so neither
 * names a lesson that was undone.
 */
export function activeLessonFindings(
  record: unknown,
  activeLessonIds: ReadonlySet<string> | null,
): { violations: LessonCheckViolation[]; uncheckedCount: number } {
  if (!record || typeof record !== 'object') return { violations: [], uncheckedCount: 0 }
  const raw = (record as { violations?: unknown }).violations
  const violations = (Array.isArray(raw) ? raw : [])
    .filter((v): v is LessonCheckViolation => Boolean(v) && typeof v === 'object' && typeof (v as LessonCheckViolation).lesson === 'string')
    .filter((v) => activeLessonIds === null || activeLessonIds.has(v.lessonId))
  const unanswered = uncheckedLessonIdsOf(record).filter((id) => activeLessonIds === null || activeLessonIds.has(id))
  return { violations, uncheckedCount: unanswered.length }
}

/**
 * Enforce the workspace's CURRENT active lessons on a run's carousel copy. Returns null when the
 * workspace has no lesson (nothing to record); otherwise the copy to save and the record. Never
 * throws. Lessons that could not be read, or that the writer never saw (`lessons_unavailable` on the
 * run), make the record `unchecked` — never a pass.
 *
 * The model part runs inside {@link LESSON_CHECK_BUDGET_MS} and the caller's `deadlineAt` (the
 * carousel seam's clock), each call's timeout within what is left. With too little left the judge is
 * not called and the record is `unchecked` (`lesson_check_no_time`), so the plan's unattended
 * approval holds; the bans need no model and always run.
 */
export async function enforceLessonsOnCarouselCopy(params: {
  client: SupabaseClient
  workspaceId: string
  metadata: unknown
  carouselCopy: CarouselCopy
  deadlineAt?: number
  now?: () => number
}): Promise<{ carouselCopy: CarouselCopy; record: LessonCheckRecord } | null> {
  const now = params.now ?? Date.now
  const deadline = Math.min(params.deadlineAt ?? Number.POSITIVE_INFINITY, now() + LESSON_CHECK_BUDGET_MS)
  /**
   * A timeout for the next call, within what is left after `reserve` (time kept for a later call);
   * null when too little is left to start it.
   */
  const callTimeout = (cap: number, reserve = 0): number | null => {
    const left = deadline - now() - 1_000 - reserve
    return left < MIN_MODEL_CALL_MS ? null : Math.min(cap, left)
  }
  const checkedAt = new Date().toISOString()
  const loaded = await loadWorkspaceLessons(params.client, params.workspaceId)
  if (!loaded.ok) {
    return {
      carouselCopy: params.carouselCopy,
      record: {
        version: 1, status: 'unchecked', checkedAt, lessonIds: [], bans: [], initialViolations: [], violations: [],
        rewritten: null, notJudged: 0, failureReason: 'lessons_unavailable',
        copyFingerprint: lessonCopyFingerprint(params.carouselCopy),
      },
    }
  }
  const lessons = loaded.lessons
  if (lessons.length === 0) return null
  const writerMissedLessons = readRunLessonRefs(params.metadata).unavailable

  const banned = applyLessonBans(params.carouselCopy, lessons)
  let copy = banned.copy
  const stripped = banned.bans.some((ban) => ban.removed > 0)
  const judgeable = judgeableLessons(lessons)
  const judged = judgeable.slice(0, JUDGE_CAP)
  const base = {
    version: 1 as const,
    checkedAt,
    lessonIds: lessons.map((lesson) => lesson.id),
    judgedLessonIds: judged.map((lesson) => lesson.id),
    bans: banned.bans,
    notJudged: judgeable.length - judged.length,
  }
  const finish = (
    computed: LessonCheckStatus,
    extra: Partial<Pick<LessonCheckRecord, 'initialViolations' | 'violations' | 'rewritten' | 'failureReason' | 'uncheckedLessonIds' | 'targetedRewrite'>> = {},
  ) => {
    const violations = [...banned.unapplied, ...(extra.violations ?? [])]
    const unanswered = extra.uncheckedLessonIds ?? []
    // A lesson the judge never answered for is never a pass, and neither is a writer that never saw
    // the lessons. Both facts are kept on the record (`uncheckedLessonIds`, `writerMissedLessons`),
    // and the hold reads each; `failureReason` names the check's own outcome first.
    const status: LessonCheckStatus = violations.length > 0
      ? 'flagged'
      : unanswered.length > 0 || writerMissedLessons ? 'unchecked' : computed
    const failureReason = extra.failureReason
      ?? (status === 'unchecked' && unanswered.length > 0 ? 'lesson_check_incomplete'
        : status === 'unchecked' && writerMissedLessons ? 'lessons_unavailable_when_written' : null)
    return {
      carouselCopy: copy,
      record: {
        ...base,
        status,
        initialViolations: [...banned.unapplied, ...(extra.initialViolations ?? [])],
        violations,
        rewritten: extra.rewritten ?? null,
        failureReason,
        ...(unanswered.length > 0 ? { uncheckedLessonIds: unanswered } : {}),
        ...(writerMissedLessons ? { writerMissedLessons: true } : {}),
        ...(extra.targetedRewrite ? { targetedRewrite: extra.targetedRewrite } : {}),
        copyFingerprint: lessonCopyFingerprint(copy),
      },
    }
  }

  if (judged.length === 0) return finish(stripped ? 'repaired' : 'passed')

  // A judge that could not run leaves EVERY judged lesson unchecked — a fact of its own, which holds
  // while any of them is active even when the record is flagged for something else (a ban it could
  // not apply), so undoing that other lesson never lifts it.
  const judgedIds = judged.map((lesson) => lesson.id)
  if (callTimeout(JUDGE_TIMEOUT_MS) === null) return finish('unchecked', { failureReason: 'lesson_check_no_time', uncheckedLessonIds: judgedIds })
  const reading = await judgeLessons(copy, judged, () => callTimeout(JUDGE_TIMEOUT_MS))
  if (reading === null) return finish('unchecked', { failureReason: 'lesson_check_failed', uncheckedLessonIds: judgedIds })
  const initial = reading.violations
  if (initial.length === 0) return finish(stripped ? 'repaired' : 'passed', { uncheckedLessonIds: reading.unanswered })

  // ENG-975 — the operator asked for their copy exactly as written: what breaks a lesson is flagged for
  // their reviewer, never rewritten.
  if (isExactCopyDeck(copy)) {
    return finish('flagged', { initialViolations: initial, violations: initial, failureReason: 'exact_copy', uncheckedLessonIds: reading.unanswered })
  }
  const isGraphic = pictureBriefOf(copy) !== null
  const writerCopy = copy
  /**
   * One rewrite of `before`, with every guard: a reply cut off, refused, unchanged, carrying a Sources
   * block (it would fail the whole piece at the funnel gate) or adding a number or a name the
   * writer's copy never had (inventing, not editing) is not applied — the piece keeps `before`.
   */
  const attemptRewrite = async (
    before: CarouselCopy,
    broken: LessonCheckViolation[],
    mode: 'first' | 'targeted',
  ): Promise<{ failure: RewriteFailure } | { copy: CarouselCopy; caption: boolean; slides: number[] }> => {
    // A rewrite is only worth making when its recheck can run too.
    const timeout = callTimeout(REWRITE_TIMEOUT_MS, MIN_MODEL_CALL_MS)
    if (timeout === null) return { failure: 'rewrite_no_time' }
    const rewrite = await rewriteForLessons(before, broken, timeout, mode)
    if ('failure' in rewrite) return rewrite
    const applied = rewrite.reply
      ? applyLessonRewrite(before, rewrite.reply, { allowSlides: !isGraphic, allowGrowth: mode === 'targeted' })
      : null
    if (!applied || (!applied.caption && applied.slides.length === 0)) return { failure: 'rewrite_refused' }
    if (hasUntrustedSourcesMarker(applied.copy) && !hasUntrustedSourcesMarker(before)) return { failure: 'rewrite_carried_sources_block' }
    // Against the WRITER's copy, so neither rewrite can bring in what the writer, the stored sources
    // and the claim gate did not share.
    const invented = rewriteInventions(writerCopy, applied.copy)
    if (invented.length > 0) {
      console.warn('[learning/lesson-check] rewrite refused: it added words the copy never had', { mode, invented: invented.slice(0, 10) })
      return { failure: 'rewrite_refused' }
    }
    // A rewrite may reintroduce a banned pattern; the bans run again on what will ship.
    return { copy: applyLessonBans(applied.copy, lessons).copy, caption: applied.caption, slides: applied.slides }
  }

  // The first rewrite, of every lesson the judge found broken.
  let rewritten: LessonCheckRecord['rewritten'] = null
  let stillBroken = initial
  let unanswered = reading.unanswered
  const first = await attemptRewrite(copy, initial, 'first')
  if ('failure' in first) {
    // A model that failed, was cut off or had no time gets no second try; one that answered with
    // something unusable does — the targeted rewrite below.
    if (first.failure !== 'rewrite_refused' && first.failure !== 'rewrite_carried_sources_block') {
      return finish('flagged', { initialViolations: initial, violations: initial, failureReason: first.failure, uncheckedLessonIds: unanswered })
    }
  } else {
    copy = first.copy
    rewritten = { caption: first.caption, slides: first.slides }
    // Every judgeable lesson, not only the ones that broke: a rewrite can break one that held.
    const recheck = await judgeLessons(copy, judged, () => callTimeout(JUDGE_TIMEOUT_MS))
    if (recheck === null) {
      // The rewritten copy was never judged: every judged lesson is unchecked on it, whatever the
      // pre-rewrite quotes say — a later refresh must not call this "repaired".
      return finish('flagged', {
        initialViolations: initial, violations: initial, rewritten, failureReason: 'recheck_failed', uncheckedLessonIds: judgedIds,
      })
    }
    if (recheck.violations.length === 0) {
      return finish('repaired', { initialViolations: initial, violations: [], rewritten, uncheckedLessonIds: recheck.unanswered })
    }
    stillBroken = recheck.violations
    unanswered = recheck.unanswered
  }

  // ENG-989 — ONE more rewrite, aimed at the lessons still broken. It is kept only when the recheck
  // finds every lesson holding: a targeted rewrite that did not fix the piece is not kept (probe, 2 Oct:
  // one moved "fell 10%" off an Aurum cover and the lesson was still judged broken), so a piece still
  // broken is held for a person (`lessonCheckHold`) with the copy that was judged — never shipped.
  const targetedIds = stillBroken.map((violation) => violation.lessonId)
  const failureReason = 'failure' in first ? first.failure : null
  const second = await attemptRewrite(copy, stillBroken, 'targeted')
  if ('failure' in second) {
    return finish('flagged', {
      initialViolations: initial, violations: stillBroken, rewritten, failureReason: second.failure, uncheckedLessonIds: unanswered,
      targetedRewrite: { lessonIds: targetedIds, outcome: second.failure },
    })
  }
  // Kept only when the recheck ANSWERED every lesson and found none broken: a lesson it left
  // unanswered was never judged on the rewritten copy.
  const recheck = await judgeLessons(second.copy, judged, () => callTimeout(JUDGE_TIMEOUT_MS))
  if (recheck === null || recheck.violations.length > 0 || recheck.unanswered.length > 0) {
    return finish('flagged', {
      initialViolations: initial, violations: stillBroken, rewritten, failureReason, uncheckedLessonIds: unanswered,
      targetedRewrite: { lessonIds: targetedIds, outcome: recheck === null || recheck.violations.length === 0 ? 'not_rechecked' : 'not_fixed' },
    })
  }
  copy = second.copy
  return finish('repaired', {
    initialViolations: initial,
    violations: [],
    rewritten: {
      caption: (rewritten?.caption ?? false) || second.caption,
      slides: [...new Set([...(rewritten?.slides ?? []), ...second.slides])].sort((a, b) => a - b),
    },
    targetedRewrite: { lessonIds: targetedIds, outcome: 'applied' },
  })
}

/** Written after the insert and never blocking it: a record is an observation, not the piece. */
export async function persistLessonCheck(
  client: SupabaseClient,
  contentOutputId: string,
  record: LessonCheckRecord,
): Promise<void> {
  try {
    const { error } = await client.from('content_outputs').update({ lesson_check: record }).eq('id', contentOutputId)
    if (error) {
      console.warn(
        isMissingLessonColumnError(error, ['lesson_check'])
          ? '[learning/lesson-check] content_outputs.lesson_check is missing — apply supabase/migrations/20260929_01_rejection_lessons.sql'
          : `[learning/lesson-check] record not saved: ${error.message}`,
        { contentOutputId, status: record.status },
      )
    }
  } catch (err) {
    console.warn('[learning/lesson-check] record not saved:', err instanceof Error ? err.message : err)
  }
}

/**
 * After a render stores its final copy (copy-fit may have shortened slides; a render-time rewrite
 * may have brought back a banned "!"), bring the record up to date with the workspace's CURRENT
 * lessons — including one learned from rejecting this very piece:
 *   - the bans are checked again on the stored copy (the slides are already painted, so a ban found
 *     now is flagged for the reviewer, never rewritten);
 *   - a violation of a lesson no longer active is dropped — an undo lifts the hold;
 *   - a judged violation whose quoted words are gone from the copy is dropped;
 *   - a judged violation that cannot be re-verified is kept, and then the record is NOT re-pinned to
 *     the new copy: it keeps describing the copy it judged, so the panel says "read it once more"
 *     rather than vouching for text nobody re-judged.
 * ENG-1010 — and, in a workspace with lessons about the pictures, those are read on the rendered deck
 * (`checkVisualLessons`): a slide with no real photo under a photo-only lesson, or a visual lesson the
 * vision judge sees broken, flags the piece like any broken lesson.
 * A lesson still broken moves a draft to `pending_review` (ENG-989). Best-effort; never throws.
 */
export async function refreshLessonCheckAfterRender(
  client: SupabaseClient,
  params: {
    contentOutputId: string
    workspaceId: string
    /** The caller's deadline (epoch ms): the vision judge is not started too close to it. */
    deadlineAt?: number
    /**
     * False when the caller re-rendered without a render variant (the legacy regenerate-slide route):
     * the selected variant is not what it painted, so the previous picture reading is kept as it is.
     */
    readDeck?: boolean
  },
): Promise<void> {
  try {
    const { data, error } = await client
      .from('content_outputs')
      .select('carousel_copy, lesson_check')
      .eq('id', params.contentOutputId)
      .eq('client_workspace_id', params.workspaceId)
      .maybeSingle()
    if (error || !data) return
    const copy = (data as { carousel_copy?: unknown }).carousel_copy
    if (!copy || typeof copy !== 'object') return
    const previous = (data as { lesson_check?: unknown }).lesson_check as LessonCheckRecord | null | undefined
    const loaded = await loadWorkspaceLessons(client, params.workspaceId)
    if (!loaded.ok) return
    const now = new Date().toISOString()
    let visual: VisualFindings | undefined
    if (params.readDeck !== false && loaded.lessons.some((lesson) => lesson.targets.includes('visual'))) {
      const deck = await loadRenderedDeck(client, params.contentOutputId)
      visual = deck
        ? await checkVisualLessons({
            deck,
            lessons: loaded.lessons,
            previous: {
              record: previous?.visualCheck ?? null,
              violations: (previous?.violations ?? []).filter((violation): violation is VisualViolation =>
                violation.kind === 'visual' && typeof violation.quote === 'string'),
            },
            now,
            ...(params.deadlineAt !== undefined ? { deadlineAt: params.deadlineAt } : {}),
          })
        : undefined
    }
    const next = refreshedLessonCheck(previous ?? null, copy as CarouselCopy, loaded.lessons, now, visual)
    if (!next) return
    await persistLessonCheck(client, params.contentOutputId, next)
    // ENG-989 — a lesson broken on the stored copy is never left a draft nobody is asked about. Only a
    // draft moves: a piece a person already decided keeps their decision.
    if (lessonCheckHold(next, new Set(loaded.lessons.map((lesson) => lesson.id))).broken) {
      const { error: holdError } = await client
        .from('content_outputs')
        .update({ review_status: 'pending_review' })
        .eq('id', params.contentOutputId)
        .eq('review_status', 'draft')
      if (holdError) console.warn('[learning/lesson-check] could not hold the piece for review:', holdError.message)
    }
  } catch (err) {
    console.warn('[learning/lesson-check] post-render check skipped:', err instanceof Error ? err.message : err)
  }
}

/**
 * The record after a render or an undo; null when there is nothing to record. Pure. ENG-1010 —
 * `visual` is what was just read on the rendered slides and replaces the previous reading; without it
 * (an undo, or no deck to read) the previous visual violations of lessons still active are kept.
 */
export function refreshedLessonCheck(
  previous: LessonCheckRecord | null,
  copy: CarouselCopy,
  lessons: WorkspaceLesson[],
  now: string,
  visual?: VisualFindings,
): LessonCheckRecord | null {
  const active = new Set(lessons.map((lesson) => lesson.id))
  const found = findBanViolations(copy, lessons)
  if (!previous && found.length === 0 && !visual) return null

  const text = allCopyText(copy)
  const carried = (previous?.violations ?? []).filter((violation) =>
    violation.kind !== 'ban'
    && violation.kind !== 'visual'
    && active.has(violation.lessonId)
    && !(violation.quote && !text.includes(violation.quote)))
  const unverified = carried.some((violation) => !violation.quote)
  const seenBefore: LessonCheckViolation[] = visual ? visual.violations : (previous?.violations ?? []).filter((violation) => violation.kind === 'visual')
  const seen = seenBefore.filter((violation) => active.has(violation.lessonId))
  const visualCheck = visual?.record ?? (previous?.visualCheck ? prunedVisualCheck(previous.visualCheck, active) : undefined)
  const violations = [...found, ...carried, ...seen]
  // What still holds is read by THE hold rule (`lessonCheckHold`) on the previous record, with the
  // violations recomputed here — so the verdict never differs before and after a refresh.
  const unanswered = (previous?.uncheckedLessonIds ?? []).filter((id) => active.has(id))
  const writerMissed = previous ? writerMissedLessonsIn(previous) : false
  const copyReason = typeof previous?.failureReason === 'string' && !VISUAL_REASONS.has(previous.failureReason) ? previous.failureReason : null
  const uncheckedReason = lessonCheckHold({ ...(previous ?? {}), ...(visualCheck ? { visualCheck } : {}), violations: [] }, active).unchecked
  const status: LessonCheckStatus = violations.length > 0
    ? 'flagged'
    : uncheckedReason
      ? 'unchecked'
      : previous && (previous.bans.some((ban) => ban.removed > 0) || previous.rewritten) ? 'repaired' : 'passed'
  // The reason is recomputed, never carried stale: the one that explains the status now.
  // A whole-check copy reason is kept whatever the status (a visual reason lives on `visualCheck`).
  const failureReason = copyReason && WHOLE_CHECK_REASONS.has(copyReason)
    ? copyReason
    : status === 'flagged' ? copyReason ?? uncheckedReason : uncheckedReason
  return {
    version: 1,
    status,
    checkedAt: previous?.checkedAt ?? now,
    lessonIds: previous?.lessonIds ?? lessons.map((lesson) => lesson.id),
    ...(previous?.judgedLessonIds ? { judgedLessonIds: previous.judgedLessonIds } : {}),
    ...(unanswered.length > 0 ? { uncheckedLessonIds: unanswered } : {}),
    ...(writerMissed ? { writerMissedLessons: true } : {}),
    bans: previous?.bans ?? [],
    initialViolations: previous?.initialViolations ?? found,
    violations,
    rewritten: previous?.rewritten ?? null,
    // ENG-989 — what the targeted rewrite did is a fact about generation; a refresh never drops it.
    ...(previous?.targetedRewrite ? { targetedRewrite: previous.targetedRewrite } : {}),
    notJudged: previous?.notJudged ?? 0,
    failureReason,
    copyFingerprint: unverified && previous ? previous.copyFingerprint : lessonCopyFingerprint(copy),
    renderCheckedAt: now,
    renderLessonIds: lessons.map((lesson) => lesson.id),
    ...(visualCheck ? { visualCheck } : {}),
  }
}

/**
 * ENG-976 — slides added to a deck in chat are checked ON THEIR OWN (the deck's other slides are
 * painted, and are never rewritten for them); their record then joins the piece's. What either found
 * broken stays broken, a lesson either could not answer stays unchecked, and the slide numbers the
 * piece's record names move with the slides the new ones were put in front of. Pure.
 */
export function mergedAddedSlidesLessonCheck(
  previous: LessonCheckRecord | null,
  added: LessonCheckRecord,
  placement: { insertAfter: number; count: number },
  copy: CarouselCopy,
): LessonCheckRecord {
  const addedSlides = (added.rewritten?.slides ?? [])
    .filter((slide) => slide >= 1 && slide <= placement.count)
    .map((slide) => placement.insertAfter + slide)
  const addedRewritten = added.rewritten ? { caption: false, slides: addedSlides } : null
  if (!previous) return { ...added, rewritten: addedRewritten, copyFingerprint: lessonCopyFingerprint(copy) }
  const moved = (previous.rewritten?.slides ?? []).map((slide) => (slide > placement.insertAfter ? slide + placement.count : slide))
  const violations = [...previous.violations, ...added.violations]
  const unchecked = [...new Set([...(previous.uncheckedLessonIds ?? []), ...(added.uncheckedLessonIds ?? [])])]
  const status: LessonCheckStatus = violations.length > 0
    ? 'flagged'
    : previous.status === 'unchecked' || added.status === 'unchecked' || unchecked.length > 0
      ? 'unchecked'
      : previous.status === 'repaired' || added.status === 'repaired' ? 'repaired' : 'passed'
  const reasonFrom = (wanted: LessonCheckStatus) => (previous.status === wanted ? previous.failureReason : added.status === wanted ? added.failureReason : null)
  const judged = [...new Set([...(previous.judgedLessonIds ?? []), ...(added.judgedLessonIds ?? [])])]
  return {
    ...previous,
    status,
    lessonIds: [...new Set([...previous.lessonIds, ...added.lessonIds])],
    ...(judged.length > 0 ? { judgedLessonIds: judged } : {}),
    ...(unchecked.length > 0 ? { uncheckedLessonIds: unchecked } : {}),
    bans: [...previous.bans, ...added.bans],
    initialViolations: [...previous.initialViolations, ...added.initialViolations],
    violations,
    rewritten: previous.rewritten || addedRewritten
      ? { caption: previous.rewritten?.caption ?? false, slides: [...new Set([...moved, ...addedSlides])].sort((a, b) => a - b) }
      : null,
    ...(previous.targetedRewrite ?? added.targetedRewrite ? { targetedRewrite: previous.targetedRewrite ?? added.targetedRewrite } : {}),
    notJudged: Math.max(previous.notJudged, added.notJudged),
    failureReason: status === 'flagged' || status === 'unchecked' ? reasonFrom(status) ?? previous.failureReason ?? added.failureReason : null,
    copyFingerprint: lessonCopyFingerprint(copy),
  }
}

// ─── 4. What the reviewer sees ───────────────────────────────────────────────────────────────────

export interface LessonCheckView {
  status: LessonCheckStatus
  violations: Array<{ lesson: string; quote: string | null }>
  /** Lessons still active that the judge gave no answer for on this piece. */
  uncheckedCount: number
  /** False once the copy was edited after the check: the lesson stands, the quote may not. */
  describesCopy: boolean
  failureReason: string | null
}

/**
 * The stored record, trimmed for the review panel. Null when the piece was never checked. With
 * `activeLessonIds`, a violation of a lesson since undone is not shown (the hold lifts with it).
 */
export function describeLessonCheck(
  record: unknown,
  carouselCopy: unknown,
  activeLessonIds: ReadonlySet<string> | null = null,
): LessonCheckView | null {
  if (!record || typeof record !== 'object') return null
  const raw = record as Partial<LessonCheckRecord>
  const status = raw.status
  if (status !== 'passed' && status !== 'repaired' && status !== 'flagged' && status !== 'unchecked') return null
  const describesCopy = typeof raw.copyFingerprint === 'string' && raw.copyFingerprint === lessonCopyFingerprint(carouselCopy)
  const { violations, uncheckedCount } = activeLessonFindings(record, activeLessonIds)
  // Shown the same way the hold reads it: nothing left to hold on is not a finding.
  const lifted = activeLessonIds !== null && !lessonCheckBlocksAutoApproval(record, activeLessonIds)
  return {
    status: lifted && (status === 'flagged' || status === 'unchecked') ? 'passed' : status,
    // ENG-1010 — what a visual violation names is on the slides, not in the copy: an edit never stales it.
    violations: violations.map((v) => ({ lesson: v.lesson, quote: (describesCopy || v.kind === 'visual') && typeof v.quote === 'string' ? v.quote : null })),
    uncheckedCount: lifted ? 0 : uncheckedCount,
    describesCopy,
    failureReason: typeof raw.failureReason === 'string' ? raw.failureReason : null,
  }
}

/**
 * ENG-1821 — the lessons a feed card names: those the hold reads as still broken, against the
 * workspace's CURRENT lessons (an undone lesson lifts it). Empty for every other record.
 */
export function brokenLessonsForCard(record: unknown, activeLessonIds: ReadonlySet<string> | null): string[] {
  if (!lessonCheckHold(record, activeLessonIds).broken) return []
  return [...new Set(activeLessonFindings(record, activeLessonIds).violations.map((v) => v.lesson))]
}
