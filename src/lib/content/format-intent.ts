import { MAX_FUNDABLE_WORDS } from '@/lib/ai/text-prompts'
import { isArticleLength, type ArticleLength } from '@/lib/content/article-length'
import {
  resolveCarouselAiImageModel,
  type CarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'

/**
 * Free-form content format (#369).
 *
 * The workspace agent used to pick from a 5-value `format` enum that resolved,
 * by substring match, to one of 22 fixed `format_specs` — so "write me a
 * Shakespearean sonnet" collapsed to a 40-220 word "Text Post" and 17 of the
 * 22 specs were unreachable. This module lets the agent express the operator's
 * intent directly: a modality it infers (which machinery to run) plus a
 * free-form description of the format, honored verbatim by generation.
 *
 * ─── How free-form works per modality ───
 *
 * TEXT is fully free-form: the intent's `description` + `words` drive a
 * dedicated free-form prompt (GENERATE_FREEFORM_TEXT), bypassing the
 * spec-name-keyed prompt table. Anchored to the reusable "Custom Text" base
 * spec purely to satisfy the NOT-NULL FK.
 *
 * MEDIA (carousel / video / audio / image) anchors the FK to the nearest
 * EXISTING preset — which gives the pipeline the right OUTPUT SCHEMA for free
 * (audio TTS segments, graphic_structure, slide shape; the preset's own prompt
 * guarantees it) — and layers the intent's `description` on top as guidance,
 * with carousel additionally honoring an exact `slides` count. So media output
 * keeps the structure its renderer/TTS require while reflecting the operator's
 * free-form request.
 *
 * Every guard in pipeline.ts is additive (`intent ? … : <legacy>`), so a run
 * with no `format_intent` — every automation/wizard run — takes the exact
 * legacy path.
 */

export type ContentModality = 'text' | 'carousel' | 'video' | 'audio' | 'image'

/** Article-only hard gates may run only when this structured signal is explicit. */
export type TextKind = 'article' | 'non_article'
/**
 * How a generated carousel should use the operator-selected Instagram style.
 *
 * `exact_reference` is deliberately the default: when the selected reference
 * has two slides, the generated carousel also has two slides so every output
 * position has a real structural reference. `brand_adapted` is an explicit
 * operator override that may extrapolate the selected design language to a
 * different requested count.
 */
export type CarouselFidelityMode = 'exact_reference' | 'brand_adapted'
export type CarouselRenderMethod = 'html_css' | 'ai_reference'
export const DEFAULT_CAROUSEL_RENDER_METHOD: CarouselRenderMethod = 'ai_reference'

/**
 * ENG-757 — the operator's ask about the pictures. `real_photos` / `real_photos_with_people` place
 * real pixels on the layered path. ENG-761 (Andre, 20 Sept: "if a user asks for illustration, the
 * agent should give the user illustration") — `illustrations_only` is the opposite ask: no photo is
 * placed at all, the matcher and the web photo search are skipped, every slide takes a generated
 * picture. An explicit ask wins over the photos-first default either way.
 */
export const CAROUSEL_PHOTO_POLICIES = ['real_photos', 'real_photos_with_people', 'illustrations_only', 'illustrations_with_people'] as const
export type CarouselPhotoPolicy = (typeof CAROUSEL_PHOTO_POLICIES)[number]
export function isCarouselPhotoPolicy(v: unknown): v is CarouselPhotoPolicy {
  return typeof v === 'string' && (CAROUSEL_PHOTO_POLICIES as readonly string[]).includes(v)
}
/**
 * ENG-2233 PR B (Andre, 22 Nov: a sketch of the real person is "allowed when asked") — a drawn deck: no photo is
 * placed, every picture is drawn. `illustrations_with_people` is the same deck where the real people the story
 * names may be drawn too, as clearly hand-drawn sketches, flagged on the slide for review.
 */
export function photoPolicyIsIllustrations(policy: unknown): policy is 'illustrations_only' | 'illustrations_with_people' {
  return policy === 'illustrations_only' || policy === 'illustrations_with_people'
}
/** A policy that PLACES photos (not the illustrations-only ask). */
export function photoPolicyPlacesPhotos(policy: CarouselPhotoPolicy | undefined): policy is 'real_photos' | 'real_photos_with_people' {
  return policy === 'real_photos' || policy === 'real_photos_with_people'
}

/**
 * ENG-1162 — a later chat photo ask (search again / own photo on a redo) outranks a stored
 * illustrations-only policy for this paint. `latestPhotoAskCount` is the slides this turn named.
 */
export function photoPolicyAfterLatestAsk(
  stored: CarouselPhotoPolicy | undefined,
  latestPhotoAskCount: number,
): CarouselPhotoPolicy | undefined {
  if (latestPhotoAskCount > 0 && !photoPolicyPlacesPhotos(stored)) return 'real_photos'
  return stored
}

/**
 * ENG-891 — did the operator ask for real photos? The ONE definition the context load, the photo
 * desk and the painter share (review, 1 Oct): a policy that places photos, "no illustrations", or
 * their own slide photos attached. Under it every placed photo keeps its real pixels.
 */
export function carouselPhotoAsk(params: { photoPolicy?: CarouselPhotoPolicy; noIllustrations?: boolean; operatorPhotoCount?: number }): boolean {
  return photoPolicyPlacesPhotos(params.photoPolicy) || params.noIllustrations === true || (params.operatorPhotoCount ?? 0) > 0
}
/**
 * ENG-856 — does the text say "no illustrations"? The operator's words for it: "no illustrations",
 * "no drawings", "no AI images / pictures / art", "real photos only", "only real photos". A
 * fallback for a model that writes the words into the description and forgets `no_illustrations`
 * (the QA-022 lesson, as `descriptionAsksForSingleCard`). The opposite ask — "no real photos",
 * "illustrations only" — must not match.
 */
export function textAsksForNoIllustrations(text: unknown): boolean {
  if (typeof text !== 'string') return false
  return /\bno\s+(?:ai[\s-]*(?:generated\s+)?|generated\s+)?(?:illustrations?|drawings?|artwork)\b/i.test(text)
    || /\bno\s+(?:ai[\s-]*(?:generated\s+)?|generated\s+)(?:images?|pictures?|art|visuals?)\b/i.test(text)
    || /\b(?:without|not)\s+(?:any\s+)?(?:ai[\s-]*(?:generated\s+)?|generated\s+)?illustrations?\b/i.test(text)
    || /\b(?:real|actual)\s+photo(?:graph)?s?\s+only\b/i.test(text)
    || /\bonly\s+(?:use\s+)?(?:real|actual)\s+photo(?:graph)?s?\b/i.test(text)
}

/**
 * ENG-2233 PR B (Andre, 22 Nov: "sketches … when the user requests") — does the text ask for drawn pictures?
 * "as sketches", "hand-drawn", "sketch style", "illustrations only", "cartoon style". A fallback for a model
 * that writes the words into the description and forgets `photo_policy: "illustrations_only"`, read only when
 * no policy was set. Kept narrow: "sketch out the plan", "a drawing board" or "no illustrations" never match.
 */
export function textAsksForIllustrations(text: unknown): boolean {
  if (typeof text !== 'string' || textAsksForNoIllustrations(text)) return false
  return /\b(?:as|in|with|use|using)\s+(?:(?:hand|pencil|ink)[\s-]*drawn\s+|pencil\s+|ink\s+)?(?:sketch(?:es)?|drawings|illustrations|cartoons)\b/i.test(text)
    || /\b(?:hand[\s-]*drawn|sketched|pencil[\s-]*drawn)\b/i.test(text)
    || /\b(?:sketch|drawing|cartoon|line[\s-]*art)\s+style\b/i.test(text)
    || /\billustrations?\s+only\b/i.test(text)
    || /\bonly\s+illustrations?\b/i.test(text)
}

/**
 * ENG-856 (Andre, 27 Sept) — "real photos, no illustrations": a slide with no real photo that
 * passes the checks becomes a text-only slide, never a generated picture. The photo half of the
 * ask still decides WHICH photos may be placed, so "no illustrations" rides a photo-placing policy
 * (`real_photos` when the operator named neither). An illustrations-only ask cannot also be
 * no-illustrations: the explicit flag with it is refused, the same way `slide_photos` with it is.
 * Only the explicit flag refuses — the words in the description are a fallback for a forgotten
 * flag and never outvote an explicit policy.
 */
export function resolveCarouselPhotoAsk(input: {
  photoPolicy: unknown
  noIllustrations: unknown
  description?: unknown
  instructions?: unknown
}): { photoPolicy?: CarouselPhotoPolicy; noIllustrations?: true } {
  const policy = isCarouselPhotoPolicy(input.photoPolicy) ? input.photoPolicy : undefined
  if (input.noIllustrations === true && photoPolicyIsIllustrations(policy)) {
    throw new Error(
      `photo_policy "${policy}" and no_illustrations contradict each other, so the piece was NOT generated. `
      + 'Ask the operator which they want: real photos with text-only slides where no photo fits (no_illustrations), '
      + 'or every slide illustrated (illustrations_only). Do NOT pick for them.',
    )
  }
  const asked = input.noIllustrations === true || (
    !photoPolicyIsIllustrations(policy)
    && (textAsksForNoIllustrations(input.description) || textAsksForNoIllustrations(input.instructions))
  )
  if (!asked) {
    if (policy) return { photoPolicy: policy }
    return textAsksForIllustrations(input.description) || textAsksForIllustrations(input.instructions) ? { photoPolicy: 'illustrations_only' } : {}
  }
  return { photoPolicy: photoPolicyPlacesPhotos(policy) ? policy : 'real_photos', noIllustrations: true }
}

/**
 * ENG-757 B — the most photos an operator can hand a carousel in one ask (`slide_photos`). Above
 * the 10-slide request ceiling by nothing: one photo per slide is the most that can be placed.
 */
export const MAX_OPERATOR_SLIDE_PHOTOS = 10

/**
 * ENG-891 (Andre, 29 Sep) — every carousel is PAINTED, photo asks included. A real-photos ask, "no
 * illustrations" and the operator's own slide photos used to render on the layered path (`html_css`)
 * so the photo's own pixels were placed — but that layout copied the set's geometry and none of its
 * design, and was retired as ugly. The painter now paints the designed slide with a PHOTO WINDOW and
 * the untouched photo is composited into it (`carousel-photo-window.ts`); `html_css` stays as the
 * terminal rescue for a slide the painter cannot finish, and for the editable export.
 */
export function carouselRenderMethodForPhotoPolicy(
  _policy: CarouselPhotoPolicy | undefined,
  _hasOperatorPhotos = false,
): CarouselRenderMethod {
  return DEFAULT_CAROUSEL_RENDER_METHOD
}

/**
 * The operator's `slide_photos` as the intent stores them: `{bucket}/{path}` own-storage refs,
 * already guard-checked at intake. Read-side callers re-check them against the workspace before
 * signing (`runs.metadata` is client-writable), the same as `ad_hoc_references`.
 */
export function readOperatorPhotoRefs(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const refs = raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry.length <= 2048)
    .slice(0, MAX_OPERATOR_SLIDE_PHOTOS)
  return refs.length > 0 ? refs : undefined
}

/**
 * ENG-979 — the operator's attached logo as the intent stores it: one `{bucket}/{path}` own-storage
 * ref, guard-checked at intake. Read-side callers re-check it against the workspace before signing
 * (`runs.metadata` is client-writable), the same as `operatorPhotos`.
 */
export function readOperatorLogoRef(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const ref = raw.trim()
  return ref.length > 0 && ref.length <= 2048 ? ref : undefined
}

/**
 * ENG-979 follow-up (Andre, 3 Oct) — did the operator ask for the logo on EVERY slide? "put the logo
 * on every slide", "logo on all slides", "our logo on each slide", "every slide should have the logo".
 * The logo word and the every / each / all-slides words in one sentence. A fallback for a model that
 * writes the words into the description and forgets `logo_every_slide` (as `textAsksForNoIllustrations`).
 * "the logo on the slides" alone does NOT match: the style's own logo spots decide then.
 */
const EVERY_SLIDE = String.raw`(?:every|each(?:\s+of\s+the)?|all(?:\s+(?:of\s+)?the)?(?:\s+\d+)?)\s+(?:single\s+)?(?:slides?|pages?|cards?)\b`
const LOGO_THEN_EVERY_SLIDE = new RegExp(String.raw`\blogos?\b[^.!?\n]{0,60}?\b(?:on|in|across|to|of|for)\s+${EVERY_SLIDE}`, 'i')
// Review r1 — no comma, colon, semicolon or "and" between: "Headline on every slide, logo only on the
// last" and "a CTA on all slides and our logo on the cover" are not the ask.
const EVERY_SLIDE_THEN_LOGO = new RegExp(String.raw`\b${EVERY_SLIDE}(?:(?!\band\b)[^.!?\n,;:]){0,40}?\blogos?\b`, 'i')
// Review r1 — "don't put the logo on every slide", "no logo on every slide", "logo only on the cover".
const NEGATED = /\b(?:no|not|don'?t|never|without|only|except)\b/i
export function textAsksForLogoOnEverySlide(text: unknown): boolean {
  if (typeof text !== 'string') return false
  return [LOGO_THEN_EVERY_SLIDE, EVERY_SLIDE_THEN_LOGO].some((pattern) => {
    const match = pattern.exec(text)
    if (!match) return false
    const sentenceStart = Math.max(...['.', '!', '?', '\n'].map((stop) => text.lastIndexOf(stop, match.index))) + 1
    return !NEGATED.test(text.slice(sentenceStart, match.index + match[0].length))
  })
}

/**
 * ENG-1116 — did the operator ask for NO pictures on an article? "no photos", "no images",
 * "without visual content". Distinct from carousel "no illustrations" (real photos only) and
 * "no real photos" (illustrations only). Those phrases must not match.
 */
export function textAsksForNoPhotos(text: unknown): boolean {
  if (typeof text !== 'string') return false
  if (textAsksForNoIllustrations(text)) return false
  if (/\bno\s+real\s+photos?\b/i.test(text)) return false
  return /\bno\s+photos?\b/i.test(text)
    || /\bno\s+pictures?\b/i.test(text)
    || /\bno\s+images?\b/i.test(text)
    || /\bno\s+visual(?:s|\s+content)\b/i.test(text)
    || /\bwithout\s+(?:any\s+)?(?:photos?|images?|pictures?|visuals?|visual\s+content)\b/i.test(text)
}

/**
 * ENG-1116 — skip the article cover and in-body pictures. The model's `no_pictures` flag, or the
 * operator's words in description / instructions. Text only (the caller's check). Explicit false
 * overrules the words, same as `resolveLogoEverySlide`.
 */
export function resolveArticlePictureAsk(input: {
  noPictures: unknown
  description?: unknown
  instructions?: unknown
}): { skipPictures?: true } {
  if (input.noPictures === false) return {}
  return input.noPictures === true
    || textAsksForNoPhotos(input.description)
    || textAsksForNoPhotos(input.instructions)
    ? { skipPictures: true }
    : {}
}

/**
 * ENG-979 follow-up — the ONE decision both executors make: the model's explicit `logo_every_slide`,
 * or the operator's words in the description / instructions. Carousel only (the caller's check).
 */
export function resolveLogoEverySlide(input: {
  flag: unknown
  description?: unknown
  instructions?: unknown
}): true | undefined {
  // Review r1 — the model's explicit false overrules the words (a match it judged wrong).
  if (input.flag === false) return undefined
  return input.flag === true
    || textAsksForLogoOnEverySlide(input.description)
    || textAsksForLogoOnEverySlide(input.instructions)
    ? true
    : undefined
}

/**
 * ENG-890 — the operator's draft as the intent stores it: a string, trimmed, bounded. Line breaks
 * are kept — they are the draft's structure ("Slide 1 — HOOK", one line per beat).
 */
export function readOperatorCopy(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const text = raw.replace(/\r\n?/g, '\n').trim().slice(0, INTENT_BOUNDS.operatorCopyMaxChars).trim()
  return text || undefined
}

export function isCarouselFidelityMode(value: unknown): value is CarouselFidelityMode {
  return value === 'exact_reference' || value === 'brand_adapted'
}

export function isCarouselRenderMethod(value: unknown): value is CarouselRenderMethod {
  return value === 'html_css' || value === 'ai_reference'
}

/**
 * Compatibility for persisted/manual render intents: an explicit whole-slide
 * model implies ai_reference when an older record omitted the method. New chat
 * runs write the AI whole-slide default explicitly, so a chosen model is never
 * silently ignored.
 */
export function resolveCarouselRenderMethod(
  method: unknown,
  imageModel: CarouselAiImageModel | undefined,
): CarouselRenderMethod | undefined {
  if (isCarouselRenderMethod(method)) return method
  return imageModel && imageModel !== 'auto' ? 'ai_reference' : undefined
}

export const CONTENT_MODALITIES: ContentModality[] = [
  'text',
  'carousel',
  'video',
  'audio',
  'image',
]

export function isContentModality(v: unknown): v is ContentModality {
  return typeof v === 'string' && (CONTENT_MODALITIES as string[]).includes(v)
}

export function isTextKind(v: unknown): v is TextKind {
  return v === 'article' || v === 'non_article'
}

/**
 * The free-form intent stamped onto `runs.metadata.format_intent`. Present only
 * for free-form runs (Stage 1: text); absent on every legacy automation/wizard
 * run and on Stage-1 media runs, which is what keeps their pipeline unchanged.
 */
export interface FormatIntent {
  modality: ContentModality
  /** The operator's format request, verbatim — e.g. "a Shakespearean sonnet". */
  description: string
  /** Structured text purpose; absent on legacy runs and irrelevant to non-text modalities. */
  textKind?: TextKind
  /**
   * ENG-1116 — no cover and no in-body pictures (`no_pictures`, or the operator said "no photos").
   * Text only. Absent = today's article pictures. Never a carousel photo_policy.
   */
  skipPictures?: true
  /**
   * ENG-343 — the operator's craft direction (angle, tone, structure, hook, reading level),
   * distinct from `description`, which says WHAT to produce rather than HOW to write it.
   *
   * Two production runs proved these are different facts: the agent had only `format_description`
   * to write into, so a paragraph of direction either got rejected as an invented field or was
   * dropped to make a call validate. The stored intents show the residue — one line of "what",
   * nothing of "how".
   */
  instructions?: string
  /** Optional length target for text (words) — drives maxTokens + prompt guidance. */
  words?: number
  /**
   * ENG-992 — the operator's length CHOICE for an article: short / standard / in-depth
   * (`article-length.ts`). Text only, never on a `non_article`. An explicit `words` wins over it.
   */
  articleLength?: ArticleLength
  /** Optional carousel slide target (Stage 2). */
  slides?: number
  /**
   * ENG-609 — the LAST slide is the brand end card: the logo, a one-line question echoing the
   * caption's call to action, a follow line, and NO facts. Carousel only. A "single card" is
   * `slides: 2` + `endCard: true` — the card, then the end card. Absent on an ordinary carousel,
   * whose last slide completes the story.
   */
  endCard?: true
  /** Selected-style count policy. Omitted means the safe exact-reference default. */
  carouselFidelityMode?: CarouselFidelityMode
  /**
   * Required for a brand-adapted count override. This is persisted so the
   * renderer and QA surfaces can distinguish an intentional extrapolation
   * from an accidental count mismatch.
   */
  carouselStyleMismatchAcknowledged?: boolean
  /** Pixel-production strategy. Omitted resolves downstream to the AI whole-slide default. */
  carouselRenderMethod?: CarouselRenderMethod
  /**
   * ENG-757 — the operator asked for REAL photos on the slides (carousel only). `real_photos`
   * places the sources' own photos (the layered renderer) and, when the photo matcher is down,
   * uses them in source order instead of dropping them; `real_photos_with_people` also lets a
   * generated slide about a named person show a figure and keeps people in the reference pool.
   * Absent = today's behaviour. The subject gate (right person / right event) is never bypassed.
   */
  photoPolicy?: CarouselPhotoPolicy
  /**
   * ENG-856 — the operator said "no illustrations" (real photos only, no AI images). A slide with
   * no real photo that passes the checks is text-only instead of taking a generated picture, and
   * the chat names it. Only ever beside a photo-placing `photoPolicy`; absent = today's behaviour.
   */
  noIllustrations?: true
  /**
   * ENG-757 B — photos the operator attached or linked TO BE PLACED ON THE SLIDES (carousel only),
   * as `{bucket}/{path}` own-storage refs. Distinct from `ad_hoc_references`, which steer the LOOK.
   * The matcher decides which slide each photo suits; the operator vouches for who and what is in
   * them, so the subject gate does not refuse them, and every slide that takes one is marked for
   * review (`operator_supplied_photo`). They render on the layered path.
   */
  operatorPhotos?: string[]
  /**
   * ENG-979 — a logo the operator attached and SAID is the logo for this piece ("use this logo on
   * the slides"), as a `{bucket}/{path}` own-storage ref (carousel only). The render shows it
   * wherever the deck shows a logo, in place of the brand kit's mark, and STAMPS the real file
   * (never painted). This piece only: it is never written to the brand kit. Never a slide photo and
   * never a style reference.
   */
  operatorLogo?: string
  /**
   * ENG-979 follow-up — the operator asked for the logo on EVERY slide (`resolveLogoEverySlide`): a
   * painted slide whose style shows no logo spot gets a small stamped corner logo (the attached
   * logo, else the brand kit's) instead of none. Carousel only.
   */
  logoEverySlide?: true
  /** ENG-708 — the requested picture shape. Graphic (`modality: 'image'`) only. */
  aspectRatio?: GraphicAspectRatio
  /** Explicit whole-slide AI provider. Omitted preserves the renderer's automatic choice. */
  carouselImageModel?: CarouselAiImageModel
  /** Optional video/audio duration target in seconds (Stage 2). */
  seconds?: number
  /**
   * ENG-890 (RC2) — the operator's OWN draft copy, verbatim (carousel only). The writer builds the
   * slides from it and uses the research only to check facts. Before this field existed the chat
   * agent could only say "use the operator's supplied copy" in `instructions`, and the copy itself
   * never reached the writer: Aurum's n=27 and Asad's n=7 were rewritten from the article instead.
   */
  operatorCopy?: string
}

/**
 * The `format_specs` row a free-form text run anchors its NOT-NULL
 * `format_spec_id` FK to. Seeded `is_active = false` (invisible to every human
 * picker); the real per-run variability lives in `metadata.format_intent`.
 */
export const CUSTOM_TEXT_SPEC = { format: 'text', specName: 'Custom Text' } as const

/**
 * The most slides a REQUESTED carousel count may ask for — the top rung of the preset ladder in
 * `presetSpecNameForMediaModality` below, whose `Carousel 10` row calls itself "10-slide carousel
 * (max)" in its own `spec_details.notes`.
 *
 * ENG-427 (prod, 2026-08-27). This is NOT `INTENT_BOUNDS.maxSlides`, and the difference is the bug.
 * That bound is 20 because the RENDERER accepts 1-20; the preset ladder stops at 10. A request for
 * 13 therefore passed the intake clamp, anchored the 10-slide preset for its output SCHEMA, and
 * still told the copy pass to write 13 — and `automation/pipeline.ts` hard-throws when the copy
 * model returns a count other than the one demanded. The workflow engine retried that killed step
 * ~4x at the 300s ceiling (~20 min per tool call), the agent retried the tool three times, and the
 * turn died on the 30-minute active-execution cap having produced nothing. Measured across every
 * carousel run since 2026-08-20: 40/43 completed at 2-10 slides, 0/5 at 13.
 *
 * Two ceilings that disagree is the failure. Raise this ONLY together with a `format_specs` preset
 * that can actually serve the larger count — never to match the render band, which is a different
 * question. Reference-derived counts are deliberately NOT bound by this: a selected style with 12
 * real reference slides has per-slide evidence for all 12, and `resolveCarouselStyleContract` takes
 * that count from `selectedReferenceSlideCount`, not from a requested number.
 *
 * ENG-974 — nor is a count the operator's OWN copy lays out. Their copy is the deck: the writer
 * builds one slide per slide of it whatever this ceiling says (prod run 872c5653, 1 Oct: eleven
 * slides of copy, "expected 10 slides, received 11", then a retry cut to ten). An own-copy count is
 * bounded by the render band only (`INTENT_BOUNDS.maxSlides`) — `resolveCarouselStyleContract`.
 */
export const MAX_REQUESTED_CAROUSEL_SLIDES = 10

/**
 * Resolve a non-text modality to an existing preset spec_name. All live,
 * is_active specs; the executor looks them up and falls back to any active spec
 * of the right category if one is renamed/retired.
 *
 * Media free-form (Stage 2) anchors to this preset AND carries a `format_intent`:
 * the preset gives the pipeline the right OUTPUT SCHEMA for free (audio segment
 * shape, graphic_structure, slide shape — the preset's own prompt guarantees
 * it), while the intent layers the operator's free-form description + length on
 * top. Only carousel needs a real numeric override (slide count); the rest is
 * additional prompt guidance.
 */
export function presetSpecNameForMediaModality(
  modality: Exclude<ContentModality, 'text'>,
  hints: { slides?: number; seconds?: number },
): string {
  switch (modality) {
    case 'carousel': {
      const n = hints.slides
      if (n && n <= 1) return 'Single-page carousel'
      if (n && n <= 5) return 'Carousel 5'
      if (n && n >= MAX_REQUESTED_CAROUSEL_SLIDES) return 'Carousel 10'
      return 'Carousel 7'
    }
    case 'video': {
      const s = hints.seconds
      if (s && s <= 30) return '30-second video'
      if (s && s <= 60) return '30-60 second video'
      if (s && s <= 90) return '60-90 second video'
      if (s && s <= 180) return '1-3 minute video'
      if (s && s > 180) return 'Long-form video (> 3 min)'
      return '30-60 second video'
    }
    case 'audio': {
      const s = hints.seconds
      // 'Audio Short' hard-locks its script to 1-3 minutes (4096 tokens), so a
      // longer request must anchor 'Audio Essay' (same script.segments schema,
      // 16384-token budget) or the system prompt contradicts the duration hint.
      return s && s > 180 ? 'Audio Essay' : 'Audio Short'
    }
    case 'image':
      // ENG-708 — one picture of any kind (graphic, infographic, diagram, cover). Its own preset
      // row, so the feed badge and the posting registry can tell it from a one-slide carousel;
      // `isCarouselRenderedModality` still sends it down the carousel branch with `slides: 1`.
      return GRAPHIC_SPEC_NAME
  }
}

/** The `format_specs.spec_name` a `modality: 'image'` run anchors to (ENG-708). */
export const GRAPHIC_SPEC_NAME = 'Graphic'

/**
 * The shapes a Graphic can be asked for. Only `'4:5'` renders today — the value is stored on the
 * intent from the first Graphic onwards so the shape work (ENG-708 PR C) never has to backfill.
 */
export const GRAPHIC_ASPECT_RATIOS = ['4:5', '1:1', '9:16'] as const
export type GraphicAspectRatio = (typeof GRAPHIC_ASPECT_RATIOS)[number]
export const DEFAULT_GRAPHIC_ASPECT_RATIO: GraphicAspectRatio = '4:5'

export function isGraphicAspectRatio(value: unknown): value is GraphicAspectRatio {
  return typeof value === 'string' && (GRAPHIC_ASPECT_RATIOS as readonly string[]).includes(value)
}

/**
 * ENG-708 — which modalities run the CAROUSEL machinery (writer copy → painted slides).
 *
 * `image` is a single picture. Its own renderer was retired; it renders through the carousel
 * painter as exactly one slide, so every seam that used to test `=== 'carousel'` before rendering
 * (the render dispatch, the render lease, the pipeline branch) asks this instead.
 */
export function isCarouselRenderedModality(modality: string | undefined | null): boolean {
  return modality === 'carousel' || modality === 'image'
}

/**
 * Sanitation bounds for free-form intent values. Applied twice on purpose:
 * at the executor's intake (agent-supplied args) AND at every pipeline read of
 * `runs.metadata.format_intent` — metadata is client-writable under the
 * `runs_update_own` RLS policy, so read-side sanitation is load-bearing.
 */
export const INTENT_BOUNDS = {
  /** Longest honored format description; keeps prompts and metadata sane. */
  descriptionMaxChars: 1000,
  /** Longest honored craft direction. Matches `instructions`' own schema cap on the tool. */
  instructionsMaxChars: 2000,
  /** ENG-890 — longest honored operator draft. Matches `operator_copy`'s own schema cap on the tool. */
  operatorCopyMaxChars: 6000,
  /**
   * Longest honored word target: the largest one the writer's token budget can actually fund.
   *
   * DERIVED, not written (ENG-366). This used to be a literal 9,000 beside a comment claiming it
   * was "consistent with getFreeformTextMaxTokens's 16384-token cap" — an agreement nothing
   * enforced, so raising the budget's tokens-per-word would have left this bound promising a
   * length the budget could no longer pay for, and the run would have died at `finishReason:
   * 'length'` with no output.
   */
  maxWords: MAX_FUNDABLE_WORDS,
  /** Matches the carousel render clamp. */
  maxSlides: 20,
  maxSeconds: 3600,
} as const

/** Positive-int coercion with an upper bound; undefined for anything else. */
export function clampIntentInt(v: unknown, max: number): number | undefined {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n) || n <= 0) return undefined
  return Math.min(max, Math.round(n))
}

/** Final carousel slide count — the render pipeline's hard 1-20 band. */
export function clampSlideCount(n: number | undefined): number {
  return Math.max(1, Math.min(INTENT_BOUNDS.maxSlides, n ?? 7))
}

/**
 * QA-022 (2026-08-13): the agent wrote "5-slide Instagram carousel" into `format_description` but
 * never set `target_slides`, so the preset default of 7 silently replaced the operator's count.
 * When the structured field is absent, recover a stated "<N>-slide"/"<N> slides" count from the
 * description so the operator's words still win. Digit-first only — "Slide 5:" outline headings
 * never match. Undefined when no count is stated; a stated count clamps to the same 1-20 band an
 * explicit target_slides gets.
 */
export function extractSlideCountFromDescription(description: unknown): number | undefined {
  if (typeof description !== 'string') return undefined
  const match = description.match(/(\d{1,2})\s*[-–]?\s*slides?\b/i)
  if (!match) return undefined
  return clampIntentInt(Number(match[1]), INTENT_BOUNDS.maxSlides)
}

/**
 * ENG-609 — does the description ask for a "single card"?
 *
 * The same shape as {@link extractSlideCountFromDescription}, for the same reason (QA-022): the
 * structured field is `end_card`, and a model that writes "a single card" into the description
 * and forgets the flag must still get the card + end card the operator asked for — a routine run
 * that lost the flag would otherwise deliver a two-slide story carousel with nothing recording
 * the swap. "single card" only: "single-page carousel", "single slide" and "one image" are a
 * ONE-slide post with no end card, and must not match.
 */
export function descriptionAsksForSingleCard(description: unknown): boolean {
  return typeof description === 'string' && /\bsingle[\s-]card\b/i.test(description)
}

/**
 * The one sanctioned way to read `format_intent` off `runs.metadata`.
 * Validates the modality, requires a non-empty description, and clamps every
 * numeric target — a malformed or tampered metadata value degrades to
 * `undefined` (legacy path) or to sane bounds, never into a prompt verbatim.
 */
export function readFormatIntent(metadata: unknown): FormatIntent | undefined {
  const raw = (metadata as { format_intent?: Partial<FormatIntent> } | null | undefined)?.format_intent
  if (!raw || !isContentModality(raw.modality)) return undefined
  const description =
    typeof raw.description === 'string'
      ? raw.description.trim().slice(0, INTENT_BOUNDS.descriptionMaxChars)
      : ''
  if (!description) return undefined
  // Clamped HERE, not only at the executor: `runs.metadata` is client-writable under
  // `runs_update_own`, so a workspace member can put anything in this key and it flows straight
  // into a writer prompt. Same reason `description` is clamped two lines up.
  const instructions =
    typeof raw.instructions === 'string'
      ? raw.instructions.trim().slice(0, INTENT_BOUNDS.instructionsMaxChars)
      : ''
  // ENG-890 — clamped on read like every other prompt-reaching field here.
  const operatorCopy = readOperatorCopy(raw.operatorCopy)
  const words = clampIntentInt(raw.words, INTENT_BOUNDS.maxWords)
  // ENG-992 — articles only, the one shape the producers write.
  const articleLength = raw.modality === 'text' && raw.textKind !== 'non_article' && isArticleLength(raw.articleLength)
    ? raw.articleLength
    : undefined
  const slides = clampIntentInt(raw.slides, INTENT_BOUNDS.maxSlides)
  const seconds = clampIntentInt(raw.seconds, INTENT_BOUNDS.maxSeconds)
  const textKind = raw.modality === 'text' && isTextKind(raw.textKind)
    ? raw.textKind
    : undefined
  const carouselFidelityMode = isCarouselFidelityMode(raw.carouselFidelityMode)
    ? raw.carouselFidelityMode
    : undefined
  const carouselStyleMismatchAcknowledged = raw.carouselStyleMismatchAcknowledged === true
  const endCard = raw.endCard === true
  const carouselImageModel = resolveCarouselAiImageModel(raw.carouselImageModel)
  const carouselRenderMethod = resolveCarouselRenderMethod(
    raw.carouselRenderMethod,
    carouselImageModel,
  )
  const aspectRatio = isGraphicAspectRatio(raw.aspectRatio) ? raw.aspectRatio : undefined
  const photoPolicy = isCarouselPhotoPolicy(raw.photoPolicy) ? raw.photoPolicy : undefined
  // ENG-856 — kept only beside a policy that places photos, the one shape the producers write.
  const noIllustrations = raw.noIllustrations === true && photoPolicyPlacesPhotos(photoPolicy)
  const operatorPhotos = readOperatorPhotoRefs(raw.operatorPhotos)
  const operatorLogo = readOperatorLogoRef(raw.operatorLogo)
  return {
    modality: raw.modality,
    description,
    ...(instructions ? { instructions } : {}),
    ...(textKind ? { textKind } : {}),
    ...(raw.modality === 'text' && raw.skipPictures === true ? { skipPictures: true as const } : {}),
    ...(words ? { words } : {}),
    ...(articleLength ? { articleLength } : {}),
    ...(slides ? { slides } : {}),
    ...(raw.modality === 'carousel' && carouselFidelityMode ? { carouselFidelityMode } : {}),
    ...(raw.modality === 'carousel' && carouselStyleMismatchAcknowledged
      ? { carouselStyleMismatchAcknowledged: true }
      : {}),
    ...(raw.modality === 'carousel' && endCard ? { endCard: true } : {}),
    ...(raw.modality === 'carousel' && carouselRenderMethod ? { carouselRenderMethod } : {}),
    ...(raw.modality === 'carousel' && carouselImageModel ? { carouselImageModel } : {}),
    ...(raw.modality === 'carousel' && photoPolicy ? { photoPolicy } : {}),
    ...(raw.modality === 'carousel' && noIllustrations ? { noIllustrations: true as const } : {}),
    ...(raw.modality === 'carousel' && operatorPhotos ? { operatorPhotos } : {}),
    ...(raw.modality === 'carousel' && operatorLogo ? { operatorLogo } : {}),
    ...(raw.modality === 'carousel' && raw.logoEverySlide === true ? { logoEverySlide: true as const } : {}),
    ...(raw.modality === 'carousel' && operatorCopy ? { operatorCopy } : {}),
    ...(raw.modality === 'image' && aspectRatio ? { aspectRatio } : {}),
    ...(seconds ? { seconds } : {}),
  }
}

/**
 * The one sentence that decides a craft conflict, shared by every arm that renders direction.
 *
 * One export rather than a literal per arm for the reason the block helper itself exists: a
 * hand-rolled second copy is a second chance to say something subtly weaker. The storyboard arm
 * interpolates it inline (it renders a one-line label, not a block) but reads it from here.
 *
 * "for this piece" is load-bearing — the direction wins this run, and does not amend the lens.
 * Lens amendment is a staff edit through Mission Control; the agent is forbidden from it.
 */
export const CRAFT_PRECEDENCE_SENTENCE =
  "Where this direction conflicts with the creator lens's craft defaults (reading level, tone, style), this direction wins for this piece."

/**
 * The operator's craft direction as a prompt block, or '' when they gave none.
 *
 * Every generation arm renders it the same way on purpose: four hand-rolled variants would be four
 * chances for one arm to label operator direction as something the model may overrule.
 *
 * ─── Why the precedence sentence is here (ENG-366 · KTD3) ───
 *
 * Two of the writer's inputs already carry STANDING craft defaults, and both are handed to it on
 * every run: the approved lens document, and the version-pinned editorial guideline. Daman's
 * guideline says, in §15, "Do not use overly technical language or jargon… such that it makes sense
 * to a beginner-level reader" — while its lens's Tone & Style quotes the client's own onboarding
 * interview saying the clinical register is deliberate and a feature. That is one client, one
 * prompt, two standing defaults, already disagreeing before any operator says anything.
 *
 * Drop a per-piece direction into that and, with no stated rule, the winner is decided by prompt
 * order — whichever block the model happened to weight. That is luck, and luck fails in exactly the
 * case a client notices: a piece they asked for as technical coming back simplified.
 *
 * Length already had this problem and already solved it this way: `pipeline.ts` states "the
 * operator's number, then the lens's, then nothing" at the point the two numbers meet. This is the
 * same rule for the craft dimensions that have no number, stated at the point the two directions
 * meet — beside the operator's own words, not in a distant preamble a longer prompt can bury.
 *
 * What this does NOT claim: that stating precedence makes the writer obey either side. Measured on
 * Daman, an explicit reading-level direction reaching the writer moved neither readability
 * instrument past a 3% floor (ENG-391). This settles which instruction *governs* when two conflict.
 * Whether the governing one is followed is a separate, open problem.
 *
 * It renders ONLY with direction present. With no direction there is no conflict to resolve, and a
 * standing "your direction wins" sentence with no direction under it would read as licence to
 * overrule the lens on nothing at all.
 */
export function operatorDirectionBlock(intent: FormatIntent | undefined): string {
  return intent?.instructions
    ? `\n## OPERATOR DIRECTION (how to write it — follow this)\n${intent.instructions}\n${CRAFT_PRECEDENCE_SENTENCE}\n`
    : ''
}

/** The `format_specs.format` category for a media preset's category lookup fallback. */
export function categoryForModality(modality: ContentModality): string {
  switch (modality) {
    case 'text':
      return 'text'
    case 'audio':
      return 'audio'
    case 'video':
      return 'video'
    case 'carousel':
    case 'image':
      return 'graphic'
  }
}
