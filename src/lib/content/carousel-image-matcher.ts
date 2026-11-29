import { z } from 'zod'
import sharp from 'sharp'
import {
  callOpenRouterVisionWithFinishReason,
  GEMINI_FLASH_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { ResolvedSourceImage } from '@/lib/content/source-image'
import { fetchUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import { BRAND_PRODUCT_CANDIDATE_ID } from '@/lib/content/brand-product-pictures'
import { registrableDomainOf } from '@/lib/content/writing-rule-count'
import {
  ARTICLE_PAGE_NAMES_PERSON,
  carouselEntityKey,
  evaluateCarouselSubjectGate,
  isSourceVideoStillCandidate,
  MIN_ORG_PLACE_ENTITY_MATCH,
  MIN_PERSON_IDENTITY_ENTITY_MATCH,
  isPortraitPlacement,
  NAMED_PERSON_PAGE_PORTRAIT,
  NAMED_PERSON_PORTRAIT,
  NAME_ONLY_ON_OBJECT_IN_FRAME,
  PAGE_NAMES_PERSON_IN_PART,
  pageAndReadingName,
  pagePortraitPersonFor,
  pagePortraitPersonInPart,
  framePortraitReadsNoOne,
  QUOTED_SPEAKER_AT_THIS_MOMENT,
  readableAddress,
  REEL_SOURCE_PHOTO_ID_PREFIX,
  SOURCE_VIDEO_FRAME_UNCONFIRMED,
  isOccasionSlide,
  PAST_EVENT_BACKGROUND,
  OPERATOR_PHOTO_ID_PREFIX,
  occasionInSource,
  SOURCE_VIDEO_STILL_ID_PREFIX,
  sourceIsAnotherOccasion,
  VERIFIED_SOURCE_IMAGE_ID_PREFIX,
  takesPagePortrait,
  takesPortrait,
  type CarouselSubjectGateResult,
  type CarouselSubjectRequirement,
} from '@/lib/content/carousel-subject-requirement'

export const CAROUSEL_IMAGE_MATCHER_MODEL = GEMINI_FLASH_MODEL
export const MIN_IMAGE_MATCH_SCORE = 0.58
/**
 * ENG-757 — the matcher's reply is JSON for up to ~12 candidates × 8 fields; Gemini spends
 * reasoning tokens before it. Prod, 12–19 Sept: 17 of 20 matcher failures were "matcher returned
 * invalid JSON" — a reply cut at the cap or wrapped in prose — and every one of them dropped
 * every source photo of its deck. JSON mode + a finish-reason check name the cause instead.
 */
export const CAROUSEL_IMAGE_MATCHER_MAX_TOKENS = 8192
export const CAROUSEL_IMAGE_MATCHER_TAG = 'carousel.image-matcher'
/**
 * ENG-982 — the photo desk's "representative photo" reading. A slide that is not about one person
 * can honestly carry a real photo of the very kind of thing it discusses — the airline's own plane
 * on a slide about a diverted flight, a Dubai Metro train on a slide about a new line, a chip wafer
 * on a slide about homegrown chips — although the photo is not of this exact event. The score was
 * built for news photos of the event, so such a photo scored 0.46–0.52 and never reached the 0.58
 * bar (2 Oct baseline replay: a Commons flydubai 737 on "Flight FZ1073 diverted to Saudi Arabia").
 * When the matcher reads a frame as representative, it gets this much on top, in place of the
 * same-event bonus it cannot have. Every gate still runs: identity, place, contradiction, watermark,
 * size and sharpness are unchanged.
 */
export const REPRESENTATIVE_PHOTO_BONUS = 0.12
/** ENG-982 — the score's reason code when the representative bonus applied. */
export const REPRESENTATIVE_PHOTO = 'representative_photo'

/**
 * ENG-2385 — what a plain portrait of the slide's named person gets on a slide that mentions an event: the same as a
 * photo of the event would, in place of the same-event bonus it cannot have. Without it a good portrait of Sachin
 * Tendulkar scored 0.45 on his museum tribute, under the 0.58 bar, because it does not show the museum. The gate
 * still decides whether it may be used, and it only fills a slide no other photo was placed on.
 */
export const NAMED_PORTRAIT_BONUS = 0.16

export interface CarouselImageMatchSlide {
  position: number
  headline: string
  body?: string
  /**
   * ENG-2061 — what an operator asked this slide's picture to show ("Fix slides" picture note, or chat).
   * A frame the matcher does not see it in scores at most {@link PHOTO_WANTED_MISS_MAX_SCORE}.
   */
  photoWanted?: string
}

/**
 * ENG-2061 (production 6982aaae, 12 Nov) — the score a frame that does not show the operator's asked-for
 * picture can reach: under every pass mark, however well it fits the slide's words. Asked for "an
 * airplane taking off from the runway", the desk placed the story's Dubai Metro photo at 0.72.
 */
export const PHOTO_WANTED_MISS_MAX_SCORE = 0.3
/** ENG-2061 — the reason code on a frame capped because it does not show the slide's picture note. */
export const NOT_PHOTO_WANTED_CODE = 'not_photo_wanted'

export interface CarouselImageCandidate extends ResolvedSourceImage {
  id: string
  /** ENG-1907 — a still from the operator's video: the speaker of the exact quote it was cut at. */
  quotedSpeaker?: string
  /**
   * ENG-2445 — a photo mended by the fix round (its outlet's mark removed, or enlarged to 2K), stored at `imageUrl`:
   * the recipe, the original's id and its own address, and whether the original failed the desk for softness (`soft`:
 * the mend is then held to the sharpness bar). Its page, outlet and credit stay the original's.
   */
  photoFix?: { recipe: 'clean' | 'upscale'; from: string; originalImageUrl: string; soft?: boolean }
}

export interface CarouselImageAnalysis {
  candidateId: string
  visualSummary: string
  subjects: string[]
  entities: string[]
  /**
   * ENG-2471 — of `entities`, the names the matcher read only as words printed on an object in the scene (an album cover,
   * a poster, a sign, a shirt), which alone never make the frame "a different person" (the subject gate). Staging, 28 Nov:
   * the title "Disco Jazz" on the record Rupa Biswas Sen holds. Absent when none.
   */
  objectText?: string[]
  /** Whether the frame shows a recognizable individual at all — the subject gate's first question. */
  depictsIdentifiablePeople: boolean
  /**
   * ENG-986 — how many people are main subjects of the frame (in focus, clearly visible; not a
   * background crowd). A named-person slide whose frame shows more of them than the slide names
   * carries an unnamed person (the fourth woman beside three named presenters). Optional on the
   * TYPE: stored analyses predate it, and an omitted count skips that check.
   */
  prominentPeople?: number
  textDensity: number
  editorialPhoto: boolean
  cropSuitability: number
  /**
   * ENG-763 — the photo carries a publisher's masthead, logo, watermark, URL or credit printed ON
   * the image. Such a photo is refused for every slide (staging 7fed6bd5 shipped a "South China
   * Morning Post" box across slide 7). `embeddedText` is that printed text, verbatim, for the record.
   * Optional on the TYPE (stored analyses and fixtures predate it); the matcher always writes it.
   */
  watermarked?: boolean
  embeddedText?: string
  /**
   * ENG-891 — the frame shows something no client slide should carry: graphic injury or violence,
   * gore, a body, nudity. Refused for every slide, like a watermark. Optional on the TYPE (stored
   * analyses predate it); the matcher always writes it.
   */
  unsafe?: boolean
  /**
   * ENG-2444 phase 2b — the image is a collage: two or more separate photos or panels, a split screen, a grid, or a
   * graphic with photo insets (staging 27 Nov: a Gulf News collage of Rupa Biswas Sen). The photo desk refuses it for
   * every slide. Optional on the TYPE (stored analyses predate it); written only when true.
   */
  collage?: boolean
  /**
   * ENG-2444 phase 2c — the frame shows violence: a weapon aimed or fired, blood, a fight, or an explosion with people
   * in it, a game's or a film's scene included. The photo desk refuses it unless the brand allows game and film
   * violence (Agent Config). Optional on the TYPE (stored analyses predate it); written only when true.
   */
  violence?: boolean
  /**
   * ENG-1822 (staging 136dde9a, 3 Nov: a "BURSA MALAYSIA" sign lost its "M" to the crop; OCR cannot read
   * 3D display lettering) — the box round the photo's main readable lettering in the scene (a sign, a
   * banner, a screen's title), fractions of the image, so the crop keeps it whole. Absent: none, or unread.
   */
  textBox?: { x: number; y: number; width: number; height: number }
}

/** ENG-1822 — the scene's lettering box in fractions, or undefined when it is no box (outside, or a sliver). PURE. */
export function sceneTextBox(raw: { left: number; top: number; right: number; bottom: number } | null | undefined): { x: number; y: number; width: number; height: number } | undefined {
  if (!raw || ![raw.left, raw.top, raw.right, raw.bottom].every(Number.isFinite)) return undefined
  const [x0, y0, x1, y1] = [raw.left, raw.top, raw.right, raw.bottom].map((v) => Math.min(1, Math.max(0, v / 1000)))
  // Large lettering only (review): as tall as the OCR path's prominent words, never a sliver.
  if (x1 - x0 < 0.03 || y1 - y0 < 0.035) return undefined
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** ENG-763 — the gate reason a watermarked candidate carries; never relaxed by any photo policy. */
export const SOURCE_PHOTO_WATERMARKED = 'source_photo_watermarked'
/** ENG-891 — the gate reason an unsafe candidate carries; never relaxed by any photo policy. */
export const SOURCE_PHOTO_UNSAFE = 'source_photo_unsafe'

export interface CarouselSlideImageScore {
  slidePosition: number
  candidateId: string
  semanticRelevance: number
  entityMatch: number
  sameEvent: boolean
  /**
   * ENG-986 — the frame recognisably shows a different city, country or landmark than the one the
   * slide is about (Big Ben behind a Mumbai ceremony). Optional on the TYPE: stored scores predate it.
   */
  placeMismatch?: boolean
  /**
   * ENG-986 — the frame shows what the slide says is NOT so (the poolside on a slide about leaving
   * the poolside), or the other side of what it celebrates (the losing team on a winner's slide).
   */
  contradictsSlide?: boolean
  /**
   * ENG-982 — the frame is a real photo of the very kind of thing the slide is about (not this exact
   * event), on a slide the photo desk scored that way, and {@link REPRESENTATIVE_PHOTO_BONUS} applied.
   * Absent: the bonus did not apply.
   */
  representative?: boolean
  /**
   * The frame is the slide's own company's or product's logo, screenshot or official product image,
   * on a match that asked (`ownMaterial`): scored and checked as a photo. Absent: not asked, or not.
   */
  ownMaterial?: boolean
  /** ENG-2061 — the slide asked for a picture (`photoWanted`) this frame does not show: score capped. */
  notPhotoWanted?: boolean
  /**
   * ENG-2385 — the matcher is sure (at {@link MIN_PERSON_IDENTITY_ENTITY_MATCH}) it is a plain portrait of a person the
   * slide names, alone, and not of the event it mentions. Asked only on carousels, for a slide that names a person and
   * an event; ENG-2444 — and for one that names a person and no event, where it need not know who it is (its page must).
   * Absent: not asked, or not one.
   */
  namedPortrait?: boolean
  /**
   * ENG-2403 — the matcher sees a different, identifiable occasion than the slide's event (another show, another year),
   * on a carousel slide about one event, in a frame that is not of it. Absent: not asked, or not.
   */
  otherOccasion?: boolean
  /** ENG-2444 review — what the gate added to `totalScore` for a page portrait ({@link withPagePortraitBonus}). Absent: nothing. */
  pagePortraitBonus?: number
  /** ENG-2478 — what the gate added to `totalScore` for the story's own article photo ({@link withArticlePageFloor}). Absent: nothing. */
  articlePageLift?: number
  /**
   * ENG-2444 — the matcher's own `named_portrait` answer (0..1) on a slide it was asked about, kept for the record (a slide's
   * refused person photos say how sure it was): `namedPortrait` is what decides. Absent: not asked, or not answered.
   */
  namedPortraitReading?: number
  /**
   * ENG-2444 (Andre, 27 Nov) — a page portrait is placed only when a second site's photo, also named by its own page as
   * this person, was judged the same face ({@link settlePagePortraits}): that photo and its site.
   */
  corroboratedBy?: { candidateId: string; site: string }
  totalScore: number
  rationale: string
  reasonCodes: string[]
}

export interface CarouselImageAssignment extends CarouselSlideImageScore {
  candidate: CarouselImageCandidate
}

export interface CarouselImageMatchResult {
  model: string
  status: 'matched' | 'vision_unavailable'
  analyses: CarouselImageAnalysis[]
  /** Every scored pair, gate-failed ones included — the audit trail must show what was refused. */
  scores: CarouselSlideImageScore[]
  /** One result per scored pair when requirements were supplied. Empty when they were not. */
  gateResults: CarouselSubjectGateResult[]
  assignments: CarouselImageAssignment[]
  error?: string
  /**
   * ENG-848 — the web photos' own matcher call, when the source photos were scored first and reused
   * (`extendCarouselImageMatch`). Absent when there were no web photos, or everything was scored at once.
   */
  webPhotoMatch?: { status: 'matched' | 'vision_unavailable'; candidateCount: number; error?: string }
}

/** ENG-2444 — one comparison of two page portraits from different sites: are they the same person? */
export interface PagePortraitCheck {
  slidePosition: number
  candidateIds: [string, string]
  sites: [string, string]
  /** `same`: one person, two different photos. Every other answer fails closed. */
  verdict: 'same' | 'different' | 'same_photo' | 'unsure' | 'unavailable'
}

/**
 * ENG-2444 (staging 90a9918c, 27 Nov) — the reply is read candidate by candidate and score by score: one value out of
 * range or one row missing a field drops only that row (or score), never the batch. A whole batch of five web photos (three
 * of them Google portraits of the slide's person) vanished from a render that way, and staging's records show the
 * same drop weekly (`crop_suitability` 1.2, a missing `text_density`, a `{"candidates"}` wrapper inside an array).
 * Plain quality scores out of range are clamped to 0..1 and over-long text is cut; an identity reading
 * (`entity_match`, `named_portrait`) out of range is never clamped into a match.
 */
const unit = z.number().transform((value) => Math.min(1, Math.max(0, value)))
const cutText = (max: number) => z.string().transform((value) => value.slice(0, max))
const nameList = z.array(z.string()).default([]).transform((names) => names.slice(0, 12).map((name) => name.slice(0, 100)))

const slideScoreSchema = z.object({
  slide_position: z.number().int().positive(),
  semantic_relevance: unit,
  // Review: an identity reading out of range stays unreadable (its score is dropped), never clamped into a match.
  entity_match: z.number().min(0).max(1),
  same_event: z.boolean(),
  // ENG-986 — an omitted, null or unreadable flag is false: an older reply shape keeps today's
  // behaviour, and one odd value never invalidates the batch.
  place_mismatch: z.boolean().nullish().catch(false),
  contradicts_slide: z.boolean().nullish().catch(false),
  // ENG-982 — asked only on the photo desk; omitted or unreadable is false.
  representative: z.boolean().nullish().catch(false),
  // Asked only when the caller allows a product's own material; omitted or unreadable is false.
  own_material: z.boolean().nullish().catch(false),
  // ENG-2061 — asked only for a slide with `photoWanted`; omitted or unreadable is false (not shown).
  shows_photo_wanted: z.boolean().nullish().catch(false),
  // ENG-2385 — asked only for a slide naming a person and an event; omitted or unreadable is none.
  // Review: out of range is no reading at all (fail-closed), never clamped to a full match.
  named_portrait: z.number().min(0).max(1).nullish().catch(undefined),
  // ENG-2403 — asked only for a carousel slide about one event; omitted or unreadable is false.
  other_occasion: z.boolean().nullish().catch(false),
  rationale: cutText(300),
})

const candidateRowSchema = z.object({
  candidate_index: z.number().int().nonnegative(),
  visual_summary: cutText(600),
  subjects: nameList,
  entities: nameList,
  // ENG-2471 — omitted, null or unreadable is none: an older reply shape keeps today's behaviour.
  object_text: z.array(z.string()).nullish().catch(undefined).transform((names) => (names ?? []).slice(0, 12).map((name) => name.slice(0, 100))),
  // Defaulted, not required: a model that omits the field must not invalidate the whole response
  // and take every photo down with it. `true` is the fail-closed default — it keeps the identity
  // gate switched ON for a frame we cannot characterize, where `false` would wave it through.
  depicts_identifiable_people: z.boolean().default(true),
  // ENG-986 — optional, and never fatal: an omitted, null or unreadable count skips the
  // unnamed-person check (today's behaviour) rather than invalidating the reply and taking the
  // deck's photos down with it. Rounded when read; a negative is no count.
  prominent_people: z.number().nullish().catch(undefined),
  text_density: unit,
  editorial_photo: z.boolean(),
  crop_suitability: unit,
  // ENG-763 — defaulted so an older reply shape cannot take every photo down with it; `false`
  // keeps today's behaviour for a model that omits the field, and `embedded_text` names the mark.
  watermarked: z.boolean().default(false),
  // ENG-2385 — null is "none" (production, 2–22 Nov: 23 of 270 decks lost a batch of photos, or all, to a null here).
  embedded_text: z.string().nullish().transform((value) => (value ?? '').slice(0, 200)),
  // ENG-891 — defaulted like `watermarked`: an older reply shape keeps today's behaviour.
  unsafe: z.boolean().default(false),
  // ENG-2444 phase 2b — omitted, null or unreadable is false: an older reply shape keeps today's behaviour.
  collage: z.boolean().nullish().catch(false),
  // ENG-2444 phase 2c — the same: omitted, null or unreadable is false.
  violence: z.boolean().nullish().catch(false),
  // ENG-1822 — named edges in thousandths of the image, or null; never fatal (named, so no model's own
  // coordinate order can swap the axes: review).
  scene_text_box: z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() }).nullish().catch(undefined),
  // Each score is read on its own (`slideScoreSchema`): one unreadable score drops only itself.
  slide_scores: z.array(z.unknown()).default([]),
})

type MatcherReplyRow = Omit<z.output<typeof candidateRowSchema>, 'slide_scores'> & { slide_scores: Array<z.output<typeof slideScoreSchema>> }

/**
 * The candidate rows of a matcher reply: `{"candidates": [...]}`, the bare array (staging 5ff3513e), or that object
 * inside an array (staging, 2 and 21 Nov). Null: no rows to read. PURE.
 */
function matcherReplyRows(value: unknown): unknown[] | null {
  const rowsOf = (entry: unknown) => (entry && typeof entry === 'object' && !Array.isArray(entry) && Array.isArray((entry as { candidates?: unknown }).candidates)
    ? (entry as { candidates: unknown[] }).candidates
    : null)
  if (Array.isArray(value)) {
    const wrapped = value.map(rowsOf)
    return value.length > 0 && wrapped.every((rows) => rows !== null) ? wrapped.flat() as unknown[] : value
  }
  return rowsOf(value)
}

/** ENG-2444 — one unreadable row of a matcher reply: its `candidate_index` when that much was readable. */
interface MatcherRowProblem {
  rowIndex: number
  candidateIndex?: number
  /** `text_density: Invalid input: …` */
  problem: string
}

/**
 * ENG-2444 — a matcher reply read row by row: the rows that parse, each row that did not (with the photo it was
 * about, where readable), and each unreadable score (`photo 2, slide_scores.1.same_event: …`). Exported for tests. PURE.
 */
export function readMatcherReply(value: unknown): { rows: MatcherReplyRow[]; rowProblems: MatcherRowProblem[]; scoreProblems: string[] } | null {
  const rows = matcherReplyRows(value)
  if (!rows) return null
  const rowProblems: MatcherRowProblem[] = []
  const scoreProblems: string[] = []
  const read: MatcherReplyRow[] = []
  const issueText = (error: z.ZodError, prefix: Array<string | number> = []) => {
    const issue = error.issues[0]
    return issue ? `${[...prefix, ...issue.path].join('.') || '(row)'}: ${issue.message}` : `${prefix.join('.') || '(row)'}: unparseable`
  }
  rows.forEach((row, rowIndex) => {
    const parsed = candidateRowSchema.safeParse(row)
    if (!parsed.success) {
      const index = row && typeof row === 'object' ? (row as { candidate_index?: unknown }).candidate_index : undefined
      rowProblems.push({
        rowIndex,
        ...(typeof index === 'number' && Number.isInteger(index) && index >= 0 ? { candidateIndex: index } : {}),
        problem: issueText(parsed.error),
      })
      return
    }
    const scores = parsed.data.slide_scores.flatMap((score, scoreIndex) => {
      const scoreParsed = slideScoreSchema.safeParse(score)
      if (scoreParsed.success) return [scoreParsed.data]
      scoreProblems.push(`photo ${parsed.data.candidate_index}, ${issueText(scoreParsed.error, ['slide_scores', scoreIndex])}`)
      return []
    })
    read.push({ ...parsed.data, slide_scores: scores })
  })
  return { rows: read, rowProblems, scoreProblems }
}

/**
 * ENG-2444 (staging 65c1c837, 27 Nov) — what the matcher is told about where a photo came from. A found photo's page title
 * and address name whoever the search asked for ("thebusinessyear.com/interview/mattar-al-tayer/"), so the matcher
 * "recognised" Mattar Al Tayer in a portrait of another man and the right-person check placed it as confirmed. Every photo
 * but the deck's own (a cited source's, a reel's cited source's, the operator's, the deck's video still, the brand's) gives
 * only its site, so who, which event and which place it shows are read from the frame; its page still has to name the
 * person (`rightPersonCheck`), and a face nobody recognised goes to the two-site comparison (`settlePagePortraits`). PURE.
 */
export function provenanceForMatcher(candidate: Pick<CarouselImageCandidate, 'id' | 'sourceName' | 'sourceUrl'>): { source_name?: string; source_url: string } {
  if (isDecksOwnPhoto(candidate) || candidate.id.startsWith(REEL_SOURCE_PHOTO_ID_PREFIX)) return { source_name: candidate.sourceName, source_url: candidate.sourceUrl }
  let host = ''
  try { host = new URL(candidate.sourceUrl).hostname.replace(/^www\./, '') } catch { /* an unreadable address gives no site */ }
  return { source_name: host || undefined, source_url: host ? `https://${host}/` : '' }
}

const MATCHER_SYSTEM = `You are the photo editor for a factual Instagram news carousel.
Analyze each numbered candidate image, then score how well it illustrates each numbered slide.

Return ONLY JSON matching the requested schema.
- semantic_relevance: visual relevance to the slide's specific claim, 0..1.
- entity_match: visible person/place/organization match, 0..1. Do not infer an identity you cannot see.
- depicts_identifiable_people: true when any individual human face or figure in the frame could be
  recognized as a specific person. False for crowds shot from behind, silhouettes, empty scenes,
  buildings, objects, and documents.
- prominent_people: how many people are MAIN subjects of the frame — in focus, face or figure
  clearly visible, posed or framed as part of the picture. Do not count a background crowd, a blurred
  passer-by or an audience. 0 when the frame shows no such person.
- entities: names you can actually READ or RECOGNIZE in the frame — captions, signage, chyrons, a
  known face. Leave empty rather than guessing a name that merely fits the story.
- object_text: of the names in entities, those you read ONLY as words printed on an object in the
  scene — an album, record or book cover, a poster or flyer, a sign or banner, a shirt, cap or jersey,
  a mug, a product or its box — not a caption, chyron or name tag saying who a person shown is. Copy
  each exactly as you wrote it in entities. Never a name you also recognise as the face of someone
  shown. Empty when none.
- same_event: true only when the image plausibly depicts the exact event described, not merely the topic.
- place_mismatch: true when the frame RECOGNISABLY shows a different city, country or landmark than
  the one this slide (or the story the slides tell) is set in — Big Ben or a London street behind a
  Mumbai event, a Paris skyline on a Dubai story. False when the place cannot be recognised, or is
  the right one.
- contradicts_slide: true when the frame shows what this slide says is NOT the case, or puts
  forward a different side than the one the slide's HEADLINE is about — the poolside on a slide
  about moving away from the poolside; India's batter celebrating under a headline about West
  Indies' record. False for a photo that merely fits loosely, or that shows the headline's own
  subject.
- crop_suitability: whether the important subject survives a centered 3:4 portrait crop with a lower text panel.
- editorial_photo: false for logos, screenshots, charts, memes, illustrations, generic UI, or mostly text.
- text_density: fraction of the image occupied by readable text.
- watermarked: true when a publisher's or agency's mark is printed ON the photo itself — a
  newspaper masthead or name box, a stock-agency or wire watermark, a channel logo or chyron, a
  URL, a photo credit burned into the frame. Signage, banners and documents that are PART of the
  scene do not count. embedded_text: that printed mark verbatim (e.g. "South China Morning Post"),
  empty when none.
- unsafe: true when the frame shows graphic injury or violence, gore, a dead body, or nudity.
- collage: true when the image is a composite of two or more separate photos or panels — a split screen,
  a grid, a before/after pair, or a graphic with photo insets or cut-outs. False for one photograph, even
  one with a sign, a screen or a framed picture inside the scene.
- violence: true when the frame shows violence — a weapon aimed or fired, blood, a fight, or an explosion with
  people in it — in a real photo OR a scene from a video game or a film. False for a weapon held at rest or on
  display, a uniform, a parade or a sports tackle.
- scene_text_box: {"left", "top", "right", "bottom"} in thousandths of the image (0–1000, left/right
  across, top/bottom down), the box round ALL the words of the photo's ONE main piece of large lettering in
  the scene — a building's sign, a banner, a screen's title — so a crop keeps it whole; null when the photo
  shows no large lettering. Never a watermark, credit, ticker, placard in a crowd or small print.
- Give low scores to generic topic imagery and unrelated people.
- Never reward an image merely because its publisher article concerns the same broad story.
- Keep rationales factual and concise.`

/**
 * ENG-763 — the model's own flag, plus a belt-and-braces read of the printed text: a mark that
 * names the candidate's own outlet or host is a watermark even when the flag was left false.
 */
function isWatermarked(
  row: { watermarked: boolean; embedded_text: string; entities?: string[] },
  candidate: CarouselImageCandidate,
  /** The frame is a product's own material: its own name printed on it is the subject, not a mark. */
  ownMaterial = false,
): boolean {
  if (row.watermarked) return true
  const printed = row.embedded_text.trim().toLocaleLowerCase()
  if (printed.length < 3) return false
  const agency = /\b(?:getty|reuters|afp|ap photo|epa|shutterstock|alamy|bernama|scmp)\b/i.test(printed)
  const squash = (value: string) => value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '')
  if (ownMaterial && !agency && (row.entities ?? []).some((name) => squash(name).length >= 3 && squash(name) === squash(printed))) return false
  const host = (() => { try { return new URL(candidate.sourceUrl).hostname.replace(/^www\./, '') } catch { return '' } })()
  const hostStem = host.split('.')[0] ?? ''
  const outlet = (candidate.outlet ?? candidate.sourceName ?? '').toLocaleLowerCase()
  const compact = (value: string) => value.replace(/[^a-z0-9]/g, '')
  if (host && printed.includes(host)) return true
  if (hostStem.length >= 4 && compact(printed).includes(hostStem)) return true
  if (outlet.length >= 4 && compact(printed).includes(compact(outlet))) return true
  return /\b(?:getty|reuters|afp|ap photo|epa|shutterstock|alamy|bernama|scmp)\b/i.test(printed)
}

/**
 * ENG-2445 — a stock agency's, photo agency's or wire service's mark: never removed (the photo is licensed, not ours to
 * clean). A newspaper or broadcaster (Gulf News, NDTV, the SCMP) is an outlet, and its mark may be.
 */
const AGENCY_MARK = /\b(?:getty|reuters|afp|ap|ap photo|associated press|epa|shutterstock|alamy|istock|adobe ?stock|dreamstime|123rf|depositphotos|corbis|bernama|xinhua|ani|pti|ians|wam|anadolu|aa photo|dpa|efe|ansa|kyodo|yonhap|tass|ria novosti|sputnik|zuma|imago|sipa|nurphoto|bloomberg|pa images|pa wire|press association|rex features|shutterstock editorial|eyevine|polaris|abaca|sopa images|xinhua news agency|wire)\b/i

/**
 * ENG-2445 — true when a photo's printed mark may be removed: an outlet's, read off the photo. Never an agency's or wire
 * service's, and never a mark the matcher flagged without reading what it says (it could be any agency's). PURE.
 */
export function watermarkCleanable(embeddedText: string | undefined): boolean {
  const printed = embeddedText?.trim() ?? ''
  return printed.length >= 2 && !AGENCY_MARK.test(printed)
}

/**
 * ENG-1893 / ENG-1907 / ENG-2385 / ENG-2444 — the codes a passed gate copies onto the pair's score, which the slide and
 * the desk read (an unconfirmed video still, a still cut at the speaker's quote, a portrait standing in, a page portrait).
 * ENG-2478 — and the story's own article photo whose page names the person in full.
 */
export const GATE_CODES_ON_SCORE = [SOURCE_VIDEO_FRAME_UNCONFIRMED, QUOTED_SPEAKER_AT_THIS_MOMENT, NAMED_PERSON_PORTRAIT, NAMED_PERSON_PAGE_PORTRAIT, ARTICLE_PAGE_NAMES_PERSON] as const

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/** ENG-2061 — the matcher's extra instruction when a slide carries the operator's picture note. */
const PHOTO_WANTED_RULE = `- shows_photo_wanted (per slide, only for a slide with "photoWanted"): an editor asked for exactly
  that picture on this slide. True only when the frame clearly shows what they asked for; false when
  it shows something else, however well it fits the slide's words.`

/**
 * ENG-2385 — everything a candidate's own source says of it: its page's words, its name, its file and page addresses.
 * A story's own cited article speaks of the story, so it is never "another occasion".
 */
function portraitSourceOf(candidate: CarouselImageCandidate, slideText: string, anyTime = false): { text: string; anotherOccasion: boolean } {
  const text = ownSourceText(candidate)
  // ENG-2444 — `anyTime`: a slide naming no event, where an earlier portrait of the person is no other occasion's photo.
  return { text, anotherOccasion: !candidate.id.startsWith(VERIFIED_SOURCE_IMAGE_ID_PREFIX) && sourceIsAnotherOccasion(text, slideText, new Date().getUTCFullYear(), anyTime) }
}

/** A name as compared with another reading: case, spacing, punctuation and Latin accents aside (an Indic vowel sign stays). */
const nameKey = (name: string) => name.normalize('NFKD').replace(/(\p{Script=Latin})\p{Mn}+/gu, '$1').normalize('NFC')
  .toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).join(' ')

/**
 * ENG-2471 — the names read off a frame that the matcher says it read only as words printed on an object in it
 * (`object_text`: an album cover, a poster, a sign, a shirt): each a name of `entities` whose words stand together in one
 * `object_text` entry, whole ("Disco Jazz" in "RUPA — DISCO JAZZ"). Safe however it reads: the subject gate refuses
 * such a frame either way, and bars it from the deck's other slides, so a face's name inside a banner's words changes
 * only the reason recorded. An `object_text` name it did not list among its readings is nothing. PURE.
 */
export function objectTextOf(entities: string[], objectText: string[] = []): string[] {
  const printed = objectText.map(nameKey).filter(Boolean).map((key) => ` ${key} `)
  if (printed.length === 0) return []
  return entities.filter((name) => {
    const key = nameKey(name)
    return key !== '' && printed.some((text) => text.includes(` ${key} `))
  })
}

/** A candidate's own words: its page's, its name, its file and page addresses. */
function ownSourceText(candidate: CarouselImageCandidate): string {
  // ENG-2402 — the addresses' paths and queries, decoded where they can be (`readableAddress`).
  return [candidate.pageText, candidate.sourceName, readableAddress(candidate.sourceUrl), readableAddress(candidate.imageUrl)].filter(Boolean).join(' . ')
}

/**
 * ENG-2403 — a photo the story itself, the operator, the deck's own video or the brand supplied: never judged to be of
 * another occasion, by its source or by the matcher's eye.
 */
function isDecksOwnPhoto(candidate: Pick<CarouselImageCandidate, 'id'>): boolean {
  return candidate.id === BRAND_PRODUCT_CANDIDATE_ID
    || [VERIFIED_SOURCE_IMAGE_ID_PREFIX, OPERATOR_PHOTO_ID_PREFIX, SOURCE_VIDEO_STILL_ID_PREFIX].some((prefix) => candidate.id.startsWith(prefix))
}

/** ENG-2456 — a photo the operator, the deck's own video or the brand supplied: never a page portrait, either side. */
function isSuppliedPhoto(candidate: Pick<CarouselImageCandidate, 'id'>): boolean {
  return candidate.id === BRAND_PRODUCT_CANDIDATE_ID || [OPERATOR_PHOTO_ID_PREFIX, SOURCE_VIDEO_STILL_ID_PREFIX].some((prefix) => candidate.id.startsWith(prefix))
}

/** ENG-2403 — what a found photo's own source says of its occasion ({@link occasionInSource}); undefined for the deck's own. */
function occasionSourceOf(candidate: CarouselImageCandidate, deckText: string, deckPlaces: readonly string[]): { anotherOccasion: boolean; strong: boolean } | undefined {
  return isDecksOwnPhoto(candidate) ? undefined : occasionInSource(ownSourceText(candidate), deckText, new Date().getUTCFullYear(), deckPlaces)
}

/**
 * ENG-2403 — the matcher's extra instruction for carousel slides about one event (a concert, an award, a visit): is the
 * frame plainly of ANOTHER occasion? Kept out of the shared prompt, so a deck with no such slide is scored as before.
 */
function otherOccasionRule(positions: number[]): string {
  return `- other_occasion (only in the slide_scores rows of slide ${positions.join(', ')}; leave it out of every other row): that
  slide is about one occurrence. true only when the frame plainly shows a clearly DIFFERENT event, named or dated: another
  event's own name or banner (another festival, awards night, premiere or tour), or a dated banner or caption two or more
  years older than the slide's occurrence. A stage, a crowd, a festival-like setting or this occurrence's own branding is
  NOT another occasion; nor is a frame nothing ties to any occasion (a plain portrait, a venue, a product, a skyline).
  false when unsure. Judge same_event first, on its own.`
}

/**
 * ENG-2385 — the matcher's extra instruction when a slide names a person AND an occurrence ("during a visit to
 * Canada"): may a plain portrait of that person stand there? Kept out of the shared prompt, so a deck with no such
 * slide is scored as before.
 */
function namedPortraitRule(positions: number[], plain: number[] = []): string {
  if (plain.length > 0) return pagePortraitRule(positions, plain)
  return `- named_portrait (per slide, only for slide ${positions.join(', ')}; 0 for every other slide): that slide names a
  person and mentions an occurrence (an award, a visit, a tour, a match…). 0..1, how sure you are that the frame is a
  plain picture of WHO one person it names is: you recognise them, they are alone as its one main subject, and it is a
  portrait, a headshot, an official or posed picture, or them simply standing, sitting or talking. A picture taken at
  another time is fine, and so is one of several people the slide names. 0 when the frame shows, or a reader could
  take it for, the occurrence itself: them playing, performing, racing, holding a prize or a medal, on a stage or a
  podium, greeting or meeting anyone, at an accident, a court or a protest. 0 for anyone else, a relative or another
  person of the same or a similar name included, and when you are not sure who it is. It is a separate field: score
  every other field exactly as if it were not asked. Judge same_event first, on its own: a close-up of the
  person at the occurrence keeps the same_event it would have had, however much it looks like a portrait.`
}

/**
 * ENG-2444 — {@link namedPortraitRule} when some of its slides (`plain`) name a person and NO occurrence: there a plain
 * portrait of one person alone counts though the matcher cannot put a name to them, as the photo's own page must name
 * them (the subject gate's `named_person_page_portrait`); still never someone it knows as anyone else. A deck with no
 * such slide is asked exactly as before.
 */
function pagePortraitRule(positions: number[], plain: number[]): string {
  const events = positions.filter((position) => !plain.includes(position))
  return `- named_portrait (per slide, only for slide ${positions.join(', ')}; 0 for every other slide): ${events.length > 0 ? `slide ${events.join(', ')} names a
  person and mentions an occurrence (an award, a visit, a tour, a match…); ` : ''}slide ${plain.join(', ')} names a person and no
  occurrence. 0..1, how sure you are that the frame is a plain picture of WHO one person it names is: you recognise them,
  they are alone as its one main subject, and it is a portrait, a headshot, an official or posed picture, or them simply
  standing, sitting or talking. On slide ${plain.join(', ')} only, you need not recognise them: a plain picture of ONE person
  alone that you cannot put a name to counts the same (its own page is checked for their name), but 0 when you recognise
  them as anyone else. A picture taken at another time is fine, and so is one of several people the slide names. 0 when
  the frame shows, or a reader could take it for, an occurrence: them playing, performing, racing, holding a prize or a
  medal, on a stage or a podium, greeting or meeting anyone, at an accident, a court or a protest. 0 for anyone else, a
  relative or another person of the same or a similar name included, and (but for slide ${plain.join(', ')}) when you are not
  sure who it is. It is a separate field: score every other field exactly as if it were not asked. Judge same_event first,
  on its own: a close-up of the person at the occurrence keeps the same_event it would have had, however much it looks
  like a portrait.`
}

/**
 * ENG-982 — the matcher's extra instruction on the photo desk: what a representative photo is. Kept
 * out of the shared prompt so no other path's scoring moves.
 */
const REPRESENTATIVE_RULE = `- representative (per slide): true when the frame is a real photograph of the very kind of thing
  this slide is about, shown plainly — the slide's named organisation's own aircraft, vehicle,
  product, building or sign; the slide's named place; or the everyday subject the slide discusses
  (a chip or wafer for a slide about chips, a runway show for fashion week, a petrol pump for fuel
  prices, a metro train for a metro line) — although it is not of this exact event. False for a
  logo, screenshot, chart or graphic; for another organisation's or place's things; for a frame
  whose main subject is people; and for anything that only shares the story's broad topic.`

/**
 * A style-matched video's photo (Andre, 14 Oct): a story about a product or company may show that
 * product's own logo, screenshots or official images. Staging, 14 Oct: the Videoclaw launch's only
 * picture was its logo, refused as "not a photo", so every page was text. Asked only on that path.
 */
const OWN_MATERIAL_RULE = `- own_material (per slide): true when the slide is about a product, app or company (its launch, an
  update, a deal) and the frame is THAT product's or company's own logo, its app or website
  screenshot, or its official product image or render. False for any other organisation's material,
  a news site's page, a chart, a meme, a generic stock graphic, and on a slide about anything else.`

function reasonCodes(input: {
  semanticRelevance: number
  entityMatch: number
  sameEvent: boolean
  editorialPhoto: boolean
  cropSuitability: number
  textDensity: number
  representative?: boolean
}): string[] {
  const reasons: string[] = []
  if (input.sameEvent) reasons.push('same_event_match')
  if (input.representative) reasons.push(REPRESENTATIVE_PHOTO)
  if (input.entityMatch >= 0.75) reasons.push('exact_named_entity_match')
  else if (input.entityMatch >= 0.4) reasons.push('partial_entity_match')
  if (input.semanticRelevance >= 0.75) reasons.push('strong_semantic_match')
  else if (input.semanticRelevance >= 0.5) reasons.push('general_topic_match')
  if (input.cropSuitability < 0.45) reasons.push('poor_portrait_crop')
  if (input.textDensity > 0.2) reasons.push('text_heavy_image')
  if (!input.editorialPhoto) reasons.push('not_editorial_photo')
  return reasons
}

export function calculateImageMatchScore(input: {
  semanticRelevance: number
  entityMatch: number
  sameEvent: boolean
  editorialPhoto: boolean
  cropSuitability: number
  textDensity: number
  isCover: boolean
  /** ENG-982 — a representative photo on a slide the desk scores that way (never with `sameEvent`). */
  representative?: boolean
  /** ENG-2385 — a plain portrait of the named person on a slide that mentions an event (never with `sameEvent`). */
  namedPortrait?: boolean
}): number {
  const base =
    input.semanticRelevance * 0.52 +
    input.entityMatch * 0.2 +
    (input.sameEvent ? 0.16 : 0) +
    input.cropSuitability * 0.12
  const qualityPenalty =
    (input.editorialPhoto ? 0 : 0.35) +
    Math.max(0, input.textDensity - 0.18) * 0.45
  const coverBonus = input.isCover && input.sameEvent && input.cropSuitability >= 0.6 ? 0.04 : 0
  const representativeBonus = input.representative && !input.sameEvent && input.editorialPhoto ? REPRESENTATIVE_PHOTO_BONUS : 0
  const portraitBonus = input.namedPortrait && !input.sameEvent && input.editorialPhoto ? NAMED_PORTRAIT_BONUS : 0
  return Number(clamp01(base - qualityPenalty + coverBonus + representativeBonus + portraitBonus).toFixed(4))
}

/**
 * The best one-to-one placing of photos on slides ({@link bestAssignment}). ENG-2385 — portraits standing in for an
 * event's photo are dealt only to slides every other photo left empty, so no portrait ever moves another photo off a
 * slide, onto one, or past it.
 */
export function assignCarouselImages(
  slides: CarouselImageMatchSlide[],
  candidates: CarouselImageCandidate[],
  scores: CarouselSlideImageScore[],
  threshold = MIN_IMAGE_MATCH_SCORE,
  sameAs?: Map<string, string>,
): CarouselImageAssignment[] {
  const portraits = scores.filter((score) => isPortraitPlacement(score.reasonCodes))
  if (portraits.length === 0) return bestAssignment(slides, candidates, scores, threshold, sameAs)
  const groupOf = (id: string) => sameAs?.get(id) ?? id
  const first = bestAssignment(slides, candidates, scores.filter((score) => !isPortraitPlacement(score.reasonCodes)), threshold, sameAs)
  const used = new Set(first.map((assignment) => groupOf(assignment.candidateId)))
  const filled = new Set(first.map((assignment) => assignment.slidePosition))
  const second = bestAssignment(
    slides.filter((slide) => !filled.has(slide.position)),
    candidates.filter((candidate) => !used.has(groupOf(candidate.id))),
    portraits, threshold, sameAs,
  )
  return [...first, ...second].sort((a, b) => a.slidePosition - b.slidePosition)
}

/**
 * Maximum-weight one-to-one assignment over a bitmask of candidates (one bit per candidate or
 * near-duplicate group). The pool is the cited-source budget (10) or the photo desk's (16) plus the
 * operator's own photos (at most 8), so it stays under 31 bits; the reachable subsets are bounded by
 * the slides' eligible pairs, which the gates and the score bar keep few.
 */
function bestAssignment(
  slides: CarouselImageMatchSlide[],
  candidates: CarouselImageCandidate[],
  scores: CarouselSlideImageScore[],
  threshold = MIN_IMAGE_MATCH_SCORE,
  /**
   * ENG-891 — candidates that are the same photo (the photo desk's dHash groups: one hero image on
   * two outlets' pages), each mapped to its group's first id. A group is used once, like a candidate.
   */
  sameAs?: Map<string, string>,
): CarouselImageAssignment[] {
  // A group's bit is its first member IN THIS POOL (ENG-983): the group's first id may have been
  // left out of the pool, and its copies must still share one bit.
  const groupIndex = new Map<string, number>()
  const candidateIndex = new Map(candidates.map((candidate, index) => {
    const group = sameAs?.get(candidate.id) ?? candidate.id
    if (!groupIndex.has(group)) groupIndex.set(group, index)
    return [candidate.id, groupIndex.get(group)!]
  }))
  const scoresBySlide = new Map<number, CarouselSlideImageScore[]>()
  for (const score of scores) {
    if (score.totalScore < threshold || !candidateIndex.has(score.candidateId)) continue
    const rows = scoresBySlide.get(score.slidePosition) ?? []
    rows.push(score)
    scoresBySlide.set(score.slidePosition, rows)
  }
  for (const rows of scoresBySlide.values()) {
    rows.sort((a, b) => b.totalScore - a.totalScore || a.candidateId.localeCompare(b.candidateId))
  }

  type State = { total: number; picks: CarouselSlideImageScore[] }
  let states = new Map<number, State>([[0, { total: 0, picks: [] }]])
  for (const slide of slides) {
    const next = new Map(states)
    const eligible = scoresBySlide.get(slide.position) ?? []
    for (const [mask, state] of states) {
      for (const score of eligible) {
        const index = candidateIndex.get(score.candidateId)
        if (index == null || (mask & (1 << index)) !== 0) continue
        const nextMask = mask | (1 << index)
        const proposal = { total: state.total + score.totalScore, picks: [...state.picks, score] }
        const current = next.get(nextMask)
        if (
          !current ||
          proposal.total > current.total ||
          (proposal.total === current.total && proposal.picks.length > current.picks.length)
        ) {
          next.set(nextMask, proposal)
        }
      }
    }
    states = next
  }

  const best = [...states.values()].sort(
    (a, b) => b.total - a.total || b.picks.length - a.picks.length,
  )[0] ?? { total: 0, picks: [] }
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  return best.picks
    .map((score) => ({ ...score, candidate: candidateById.get(score.candidateId)! }))
    .sort((a, b) => a.slidePosition - b.slidePosition)
}

/** The model's reading of one batch of candidates, before any gate: what `scoreCandidates` returns. */
interface ScoredCandidates {
  /** The candidates whose bytes were fetched and sent — the only ones that can carry a score. */
  attachedCandidates: CarouselImageCandidate[]
  analyses: CarouselImageAnalysis[]
  /** Pre-gate: `reasonCodes` hold only the score's own codes. */
  scores: CarouselSlideImageScore[]
  /**
   * ENG-2444 — what the reply left unread, though the batch was read: each photo it dropped (an unreadable row, or none
   * at all: `photo 1: text_density: …`, `photo 3: not in the reply`) and, apart, each score it dropped.
   */
  problems?: { photos: string[]; scores: string[] }
}

type ScoreOutcome = ({ ok: true } & ScoredCandidates) | { ok: false; error: string }

const EMPTY_SCORED: ScoreOutcome = { ok: true, attachedCandidates: [], analyses: [], scores: [] }

/** The score's own reason codes, from the score and its candidate's analysis — no gate codes. */
function scoreReasonCodes(
  score: Pick<CarouselSlideImageScore, 'semanticRelevance' | 'entityMatch' | 'sameEvent' | 'representative'>,
  analysis: Pick<CarouselImageAnalysis, 'editorialPhoto' | 'cropSuitability' | 'textDensity'>,
): string[] {
  return reasonCodes({
    semanticRelevance: score.semanticRelevance,
    entityMatch: score.entityMatch,
    sameEvent: score.sameEvent,
    representative: score.representative,
    editorialPhoto: analysis.editorialPhoto,
    cropSuitability: analysis.cropSuitability,
    textDensity: analysis.textDensity,
  })
}

/**
 * ENG-891 — how a candidate's bytes are fetched. Default: the SSRF-safe validator. The photo desk
 * passes its own, so each candidate is downloaded once for the matcher and its measurements.
 */
export type CarouselCandidatePhotoFetcher = (candidate: CarouselImageCandidate) => Promise<Buffer | null>
const fetchCandidatePhoto: CarouselCandidatePhotoFetcher = (candidate) => fetchUsableSourcePhoto(candidate.imageUrl)

/**
 * ENG-982 — where a representative reading may count (review, round 1: the prompt's limits, held in
 * code too). Never on a slide about a named person (it needs that person) or one that claims an
 * exact event (a stand-in is not that event); on a slide naming an organisation or place, only when
 * the frame visibly shows it (`entity_match` at the gate's own bar for places and organisations).
 * The frame side — no identifiable people — is checked where the analysis is read. Undefined: off.
 */
type RepresentativeRule = (position: number, entityMatch: number) => boolean
function representativeSlidesFor(on: boolean | undefined, requirements: CarouselSubjectRequirement[]): RepresentativeRule | undefined {
  if (!on) return undefined
  const byPosition = new Map(requirements.map((requirement) => [requirement.position, requirement]))
  return (position, entityMatch) => {
    const requirement = byPosition.get(position)
    if (!requirement) return false
    if (requirement.kind === 'named_person' || requirement.requiresExactEvent) return false
    return requirement.kind !== 'named_organization_or_place' || entityMatch >= MIN_ORG_PLACE_ENTITY_MATCH
  }
}

/** One `carousel.image-matcher` call: fetch the candidates, ask the model, read its scores. */
async function scoreCandidates(
  slides: CarouselImageMatchSlide[],
  candidates: CarouselImageCandidate[],
  fetchPhoto: CarouselCandidatePhotoFetcher = fetchCandidatePhoto,
  /** ENG-982 — the photo desk's representative reading: where it counts. Absent: off. */
  representativeFor?: RepresentativeRule,
  /** A product story may show the product's own logo, screenshots or images ({@link OWN_MATERIAL_RULE}). */
  ownMaterial = false,
  /** ENG-1141 — the run and workspace the call is spent on. */
  attribution?: CostAttribution,
  /** ENG-2385 — the slides that may take a portrait of their named person ({@link namedPortraitRule}). */
  portraitPositions: number[] = [],
  /** ENG-2403 — the carousel slides about one event, asked whether a frame is of another occasion ({@link otherOccasionRule}). */
  occasionPositions: number[] = [],
  /** ENG-2444 — of `portraitPositions`, the slides naming a person and no event ({@link pagePortraitRule}). */
  plainPortraitPositions: number[] = [],
): Promise<ScoreOutcome> {
  if (slides.length === 0 || candidates.length === 0) return EMPTY_SCORED

  // Do not ask OpenRouter to hotlink publisher URLs. One protected URL can return 403 and make the
  // provider reject the entire multimodal request. Fetch through our SSRF-safe validator, normalize
  // to bounded JPEG bytes, and drop only the candidate that fails.
  const attached = (await Promise.all(candidates.map(async (candidate) => {
    const raw = await fetchPhoto(candidate)
    if (!raw) return null
    try {
      // Upright (EXIF applied), as it is composited: a box the model gives is read on the same frame (review).
      const jpeg = await sharp(raw)
        .rotate()
        .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer()
      return {
        candidate,
        image: { base64: jpeg.toString('base64'), mimeType: 'image/jpeg' },
      }
    } catch {
      return null
    }
  }))).filter((row): row is NonNullable<typeof row> => Boolean(row))
  if (attached.length === 0) return EMPTY_SCORED
  const attachedCandidates = attached.map((row) => row.candidate)

  const photoWanted = new Set(slides.filter((slide) => slide.photoWanted?.trim()).map((slide) => slide.position))
  const portraits = new Set(portraitPositions.filter((position) => slides.some((slide) => slide.position === position)))
  const plainPortraits = new Set(plainPortraitPositions.filter((position) => portraits.has(position)))
  const occasions = new Set(occasionPositions.filter((position) => slides.some((slide) => slide.position === position)))
  const userText = `Slides:
${JSON.stringify(slides)}

Candidate images are attached in candidate_index order, starting at 0.
A found photo (not the story's own) gives only its site: who, which event and which place it shows must come from the frame itself.
Candidate provenance:
${JSON.stringify(attachedCandidates.map((candidate, candidate_index) => ({ candidate_index, ...provenanceForMatcher(candidate) })))}

Return:
{"candidates":[{"candidate_index":0,"visual_summary":"...","subjects":[],"entities":[],"object_text":[],"depicts_identifiable_people":false,"prominent_people":0,"text_density":0,"editorial_photo":true,"collage":false,"violence":false,"crop_suitability":0,"scene_text_box":null,"slide_scores":[{"slide_position":1,"semantic_relevance":0,"entity_match":0,"same_event":false,"place_mismatch":false,"contradicts_slide":false,${representativeFor ? '"representative":false,' : ''}${ownMaterial ? '"own_material":false,' : ''}${photoWanted.size > 0 ? '"shows_photo_wanted":false,' : ''}${portraits.size > 0 ? '"named_portrait":0,' : ''}"rationale":"..."}]}]}`

  try {
    const completion = await callOpenRouterVisionWithFinishReason(
      [MATCHER_SYSTEM, representativeFor ? REPRESENTATIVE_RULE : '', ownMaterial ? OWN_MATERIAL_RULE : '', photoWanted.size > 0 ? PHOTO_WANTED_RULE : '', portraits.size > 0 ? namedPortraitRule([...portraits], [...plainPortraits]) : '', occasions.size > 0 ? otherOccasionRule([...occasions]) : ''].filter(Boolean).join('\n'),
      attached.map((row) => row.image),
      userText,
      {
        model: CAROUSEL_IMAGE_MATCHER_MODEL,
        temperature: 0,
        maxTokens: CAROUSEL_IMAGE_MATCHER_MAX_TOKENS,
        timeout: 45_000,
        responseFormat: { type: 'json_object' },
        tag: CAROUSEL_IMAGE_MATCHER_TAG,
        attribution,
      },
    )
    if (completion.finishReason === 'length') {
      throw new Error(`matcher hit the token cap (${CAROUSEL_IMAGE_MATCHER_MAX_TOKENS}) before finishing its JSON`)
    }
    const raw = completion.content
    // In JSON mode Gemini sometimes answers with the candidates ARRAY itself rather than the
    // `{"candidates": [...]}` wrapper the prompt shows (staging 5ff3513e: "expected object,
    // received array"). The array is the whole answer; wrap it rather than throw the deck's photos
    // away over the envelope.
    const replyValue = parseAIResponse(raw)
    const reply = readMatcherReply(replyValue)
    const began = raw.trim().slice(0, 120).replace(/\s+/g, ' ')
    // ENG-2444 — only a reply with no readable row at all fails the batch.
    if (!reply) throw new Error(`matcher returned invalid JSON — (root): no candidates list; reply began "${began}"`)
    if (reply.rows.length === 0 && reply.rowProblems.length > 0) {
      const first = reply.rowProblems[0]
      throw new Error(`matcher returned invalid JSON — candidates.${first.rowIndex}.${first.problem}; reply began "${began}"`)
    }

    const validSlides = new Set(slides.map((slide) => slide.position))
    const analyses: CarouselImageAnalysis[] = []
    const scores: CarouselSlideImageScore[] = []
    for (const row of reply.rows) {
      const candidate = attachedCandidates[row.candidate_index]
      if (!candidate) continue
      // A company's own logo prints its own name: that is the subject, not a watermark (any other
      // printed outlet or agency mark, and the model's own flag, still refuse).
      const ownAny = ownMaterial && !row.unsafe && row.slide_scores.some((s) => s.own_material === true)
      const objectText = objectTextOf(row.entities, row.object_text)
      const analysis: CarouselImageAnalysis = {
        candidateId: candidate.id,
        visualSummary: row.visual_summary,
        subjects: row.subjects,
        entities: row.entities,
        ...(objectText.length > 0 ? { objectText } : {}),
        depictsIdentifiablePeople: row.depicts_identifiable_people,
        ...(typeof row.prominent_people === 'number' && row.prominent_people >= 0 ? { prominentPeople: Math.round(row.prominent_people) } : {}),
        textDensity: row.text_density,
        editorialPhoto: row.editorial_photo,
        cropSuitability: row.crop_suitability,
        watermarked: isWatermarked(row, candidate, ownAny),
        ...(row.embedded_text.trim() ? { embeddedText: row.embedded_text.trim() } : {}),
        ...(row.unsafe ? { unsafe: true } : {}),
        ...(row.collage ? { collage: true } : {}),
        ...(row.violence ? { violence: true } : {}),
        // Review — a box across a frame of people (a press backdrop) would shrink their faces onto a blur.
        ...(sceneTextBox(row.scene_text_box) && !((row.prominent_people ?? 0) > 0 && sceneTextBox(row.scene_text_box)!.width > 0.75)
          ? { textBox: sceneTextBox(row.scene_text_box)! }
          : {}),
      }
      analyses.push(analysis)
      for (const score of row.slide_scores) {
        if (!validSlides.has(score.slide_position)) continue
        // A frame of people is never a stand-in: a stranger's face would be read as the story's.
        const representative = Boolean(score.representative) && !score.same_event && row.editorial_photo
          && !row.depicts_identifiable_people && (row.prominent_people ?? 0) <= 0
          && representativeFor?.(score.slide_position, score.entity_match) === true
        const own = ownMaterial && !row.unsafe && score.own_material === true
        // ENG-2444 — on a slide naming no event, only a frame the matcher could not name is a portrait (its page must name
        // them): a photo it is sure of (`entity_match`) is judged as before, never as an unconfirmed portrait.
        const plainSlide = plainPortraits.has(score.slide_position)
        const namedPortrait = portraits.has(score.slide_position) && !score.same_event && row.prominent_people === 1
          && (score.named_portrait ?? 0) >= MIN_PERSON_IDENTITY_ENTITY_MATCH
          && (!plainSlide || score.entity_match < MIN_PERSON_IDENTITY_ENTITY_MATCH)
        const totalScore = calculateImageMatchScore({
          semanticRelevance: score.semantic_relevance,
          entityMatch: score.entity_match,
          sameEvent: score.same_event,
          // A product's own logo or screenshot is scored as a photo of the story: no "not a photo"
          // or text penalty (a screenshot is mostly text).
          editorialPhoto: row.editorial_photo || own,
          cropSuitability: row.crop_suitability,
          textDensity: own ? 0 : row.text_density,
          isCover: score.slide_position === 1,
          representative,
          // ENG-2444 review — on a slide naming no event the bonus waits for the gate: only a page portrait gets it
          // (`withPagePortraitBonus`), never a frame the gate passes under an ordinary code.
          namedPortrait: namedPortrait && !plainSlide,
        })
        const notPhotoWanted = photoWanted.has(score.slide_position) && score.shows_photo_wanted !== true
        const otherOccasion = occasions.has(score.slide_position) && !score.same_event && score.other_occasion === true && !isDecksOwnPhoto(candidate)
        const scored = {
          slidePosition: score.slide_position,
          candidateId: candidate.id,
          semanticRelevance: score.semantic_relevance,
          entityMatch: score.entity_match,
          sameEvent: score.same_event,
          ...(score.place_mismatch ? { placeMismatch: true } : {}),
          ...(score.contradicts_slide ? { contradictsSlide: true } : {}),
          ...(representative ? { representative: true } : {}),
          ...(own ? { ownMaterial: true } : {}),
          ...(notPhotoWanted ? { notPhotoWanted: true } : {}),
          ...(namedPortrait ? { namedPortrait: true } : {}),
          ...(portraits.has(score.slide_position) && typeof score.named_portrait === 'number' ? { namedPortraitReading: score.named_portrait } : {}),
          ...(otherOccasion ? { otherOccasion: true } : {}),
          totalScore: notPhotoWanted ? Math.min(totalScore, PHOTO_WANTED_MISS_MAX_SCORE) : totalScore,
          rationale: score.rationale,
        }
        const codes = scoreReasonCodes(scored, analysis)
        scores.push({
          ...scored,
          reasonCodes: notPhotoWanted ? [...codes.filter((code) => code !== 'strong_semantic_match'), NOT_PHOTO_WANTED_CODE] : codes,
        })
      }
    }
    const answered = new Set(analyses.map((analysis) => analysis.candidateId))
    // Every photo the reply left without a reading, named by its row's problem where that row said which photo it was.
    const problemFor = new Map(reply.rowProblems.flatMap((row) => (row.candidateIndex === undefined ? [] : [[row.candidateIndex, row.problem] as const])))
    const photos = attachedCandidates.flatMap((candidate, index) => (answered.has(candidate.id) ? [] : [`photo ${index}: ${problemFor.get(index) ?? 'not in the reply'}`]))
    const problems = photos.length > 0 || reply.scoreProblems.length > 0 ? { photos, scores: reply.scoreProblems } : undefined
    return { ok: true, attachedCandidates, analyses, scores, ...(problems ? { problems } : {}) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The gates and the assignment, over scores already read. Pure: the same scores and analyses give
 * the same verdict whether they came from one model call or two.
 */
function gateAndAssign(
  slides: CarouselImageMatchSlide[],
  candidates: CarouselImageCandidate[],
  analyses: CarouselImageAnalysis[],
  preGateScores: CarouselSlideImageScore[],
  requirements: CarouselSubjectRequirement[],
  /** ENG-2403 — a carousel: a found photo on a slide about one event is also asked whether its source names another occasion. */
  carousel = false,
): Pick<CarouselImageMatchResult, 'scores' | 'gateResults' | 'assignments'> {
  // Copies: the gate appends its codes to the RECORDED score, never to the caller's.
  // ENG-2444 review — a page portrait's bonus comes from this gate alone: one a previous gate gave is taken off first.
  // ENG-2478 — so is an article photo's lift.
  const scores = preGateScores.map(({ pagePortraitBonus, articlePageLift, corroboratedBy: _corroborated, ...score }) => ({
    ...score,
    totalScore: pagePortraitBonus || articlePageLift ? Number((score.totalScore - (pagePortraitBonus ?? 0) - (articlePageLift ?? 0)).toFixed(4)) : score.totalScore,
    reasonCodes: [...score.reasonCodes],
  }))
  const requirementByPosition = new Map(
    requirements.map((requirement) => [requirement.position, requirement]),
  )
  const analysisByCandidate = new Map(analyses.map((analysis) => [analysis.candidateId, analysis]))
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  const gateResults: CarouselSubjectGateResult[] = []
  const slideText = new Map(slides.map((slide) => [slide.position, `${slide.headline} ${slide.body ?? ''}`]))
  const deckText = [...slideText.values()].join(' . ')
  // ENG-2403 — a carousel's slides about one event, and the deck's places and organisations (a page naming one is of this occasion).
  const occasionSlides = new Set(carousel ? occasionPositionsOf(true, slides, requirements) : [])
  const deckPlaces = requirements.flatMap((entry) => entry.protectedEntities.filter((name) => !(entry.identityEntities ?? []).includes(name)
    && entry.entityKinds?.[carouselEntityKey(name)] !== 'person'))
  // A gate-failed pair never reaches the assignment search. Filtering here rather than penalizing
  // the score keeps the refusal absolute: no amount of semantic relevance can outbid identity.
  const eligibleScores: CarouselSlideImageScore[] = []
  for (const score of scores) {
    const requirement = requirementByPosition.get(score.slidePosition)
    if (!requirement) {
      // Empty requirements is the explicit score-only path used by matcher unit tests.
      // Once ANY requirements were supplied, a missing slide must fail closed — not skip the gate.
      if (requirements.length === 0) {
        eligibleScores.push(score)
        continue
      }
      const gate = {
        slidePosition: score.slidePosition,
        candidateId: score.candidateId,
        kind: 'generic' as const,
        passed: false,
        reasonCodes: ['identity_evidence_unavailable'],
      }
      gateResults.push(gate)
      score.reasonCodes.push(...gate.reasonCodes)
      continue
    }
    const analysis = analysisByCandidate.get(score.candidateId)
    const candidate = candidateById.get(score.candidateId)
    const subjectGate = () => {
      const quotedSpeaker = candidate?.quotedSpeaker
      const still = candidate && isSourceVideoStillCandidate(candidate) ? candidate : undefined
      return evaluateCarouselSubjectGate({
        requirement,
        candidateId: score.candidateId,
        ...(quotedSpeaker ? { quotedSpeaker } : {}),
        analysis: analysis
          ? {
              entities: analysis.entities,
              ...(analysis.objectText ? { objectText: analysis.objectText } : {}),
              subjects: analysis.subjects,
              depictsIdentifiablePeople: analysis.depictsIdentifiablePeople,
              prominentPeople: analysis.prominentPeople,
            }
          : undefined,
        score: {
          entityMatch: score.entityMatch,
          sameEvent: score.sameEvent,
          placeMismatch: score.placeMismatch,
          contradictsSlide: score.contradictsSlide,
          namedPortrait: score.namedPortrait,
          otherOccasion: score.otherOccasion,
        },
        // ENG-1893 — a still from the deck's own video, with its video page's words.
        ...(still ? { sourceVideoStill: { pageText: still.pageText } } : {}),
        ...(score.namedPortrait && candidate ? { portraitSource: portraitSourceOf(candidate, slideText.get(score.slidePosition) ?? '', takesPagePortrait(requirement)) } : {}),
        ...(occasionSlides.has(score.slidePosition) ? { occasionSlide: true, ...withOccasionSource(candidate ? occasionSourceOf(candidate, deckText, deckPlaces) : undefined) } : {}),
        ...(candidate && isStoryArticlePhoto(candidate) ? { articlePage: { words: candidate.pageText, addresses: [readableAddress(candidate.sourceUrl), readableAddress(candidate.imageUrl)].filter(Boolean).join(' . ') } } : {}),
      })
    }
    // ENG-763 — a watermarked photo fails for every slide, before the subject gate and outside
    // every relaxation: no policy admits a publisher's mark onto a client's slide. ENG-891 — nor
    // an unsafe frame. ENG-2445 — an outlet's mark (never an agency's) is noted with the subject gate's verdict without
    // it, for the fix round: the photo is placed only once cleaned and read again.
    if (analysis?.watermarked || analysis?.unsafe) {
      const cleaned = analysis.watermarked && !analysis.unsafe && watermarkCleanable(analysis.embeddedText) ? subjectGate() : undefined
      const gate = {
        slidePosition: score.slidePosition,
        candidateId: score.candidateId,
        kind: requirement.kind,
        passed: false,
        reasonCodes: [analysis.watermarked ? SOURCE_PHOTO_WATERMARKED : SOURCE_PHOTO_UNSAFE],
        ...(cleaned ? { ifCleaned: { passed: cleaned.passed, reasonCodes: cleaned.reasonCodes } } : {}),
      }
      gateResults.push(gate)
      score.reasonCodes.push(...gate.reasonCodes)
      continue
    }
    const gate = subjectGate()
    gateResults.push(gate)
    if (gate.passed) {
      // ENG-1893 — the gate's codes the slide and the desk read on: a still placed on an unconfirmed face
      // (its review code), and a still cut at the named person's own quote (ENG-1907; not re-judged).
      // ENG-2385 — and a portrait standing in for the event's photo; ENG-2444 — or one its page names, on a slide with no event.
      for (const code of GATE_CODES_ON_SCORE) {
        if (gate.reasonCodes.includes(code) && !score.reasonCodes.includes(code)) score.reasonCodes.push(code)
      }
      if (gate.reasonCodes.includes(NAMED_PERSON_PAGE_PORTRAIT)) withPagePortraitBonus(score, analysis?.editorialPhoto === true || score.ownMaterial === true)
      if (gate.reasonCodes.includes(ARTICLE_PAGE_NAMES_PERSON)) withArticlePageFloor(score, analysis?.editorialPhoto !== false || score.ownMaterial === true)
      eligibleScores.push(score)
    } else score.reasonCodes.push(...gate.reasonCodes)
  }
  return { scores, gateResults, assignments: assignCarouselImages(slides, candidates, eligibleScores) }
}

/**
 * ENG-2444 review — a page portrait's score: the portrait's {@link NAMED_PORTRAIT_BONUS}, as an event slide's portrait
 * gets it when scored, given only once the gate has passed the pair as `named_person_page_portrait` (a frame the gate
 * passes under any other code keeps its plain score), and recorded so a later gate (`extendCarouselImageMatch`) starts
 * from the plain score again.
 */
function withPagePortraitBonus(score: CarouselSlideImageScore, editorialPhoto: boolean): void {
  if (!editorialPhoto || score.sameEvent) return
  const raised = Number(clamp01(score.totalScore + NAMED_PORTRAIT_BONUS).toFixed(4))
  const capped = score.notPhotoWanted ? Math.min(raised, PHOTO_WANTED_MISS_MAX_SCORE) : raised
  if (capped <= score.totalScore) return
  score.pagePortraitBonus = Number((capped - score.totalScore).toFixed(4))
  score.totalScore = capped
}

/**
 * ENG-2478 — the story's own article photo the gate passed by its page's name ({@link ARTICLE_PAGE_NAMES_PERSON}): the
 * matcher scored it as a photo of the someone else it guessed (production reel 4b2dd356: 0.30 for Tua Tagovailoa's Reuters
 * portrait, read as "Marcus Mariota"), so its score is raised to the bar. Only an editorial photo, never past an editor's
 * unmet picture note; recorded, so a later gate starts from the plain score again.
 */
export function withArticlePageFloor(score: CarouselSlideImageScore, editorialPhoto: boolean): void {
  if (!editorialPhoto || score.notPhotoWanted || score.totalScore >= MIN_IMAGE_MATCH_SCORE) return
  score.articlePageLift = Number((MIN_IMAGE_MATCH_SCORE - score.totalScore).toFixed(4))
  score.totalScore = MIN_IMAGE_MATCH_SCORE
}

/** ENG-2478 — the story's own article photo, as a carousel's or a styled reel's candidate ({@link ResolvedSourceImage.storyPhoto}). */
function isStoryArticlePhoto(candidate: CarouselImageCandidate): boolean {
  return candidate.storyPhoto === true && [VERIFIED_SOURCE_IMAGE_ID_PREFIX, REEL_SOURCE_PHOTO_ID_PREFIX].some((prefix) => candidate.id.startsWith(prefix))
}

/** ENG-2444 (Andre, 27 Nov) — the page-portrait refusal when no second site's photo was judged the same person. */
export const PAGE_PORTRAIT_NOT_CORROBORATED = 'page_portrait_not_corroborated'
/** ENG-2444 — at most this many two-photo comparisons per carousel (each one small vision call). */
export const MAX_PAGE_PORTRAIT_CHECKS = 2

const PORTRAIT_COMPARE_SYSTEM = `You compare two photos for a news carousel. Answer with JSON only:
{"same_person":"yes"|"no"|"unsure","same_photo":true|false,"rationale":"one short sentence"}
- same_person: about the one main person in each photo. "yes" only when you are sure both show the SAME individual (the
  same face); "no" when they are different people; "unsure" when you cannot tell (a face too small, turned away, covered,
  or simply not clear enough). Never guess "yes".
- same_photo: true when the two are the very same photograph (the same shot, even cropped, resized, recoloured or
  with text added), false when they are two different photographs.`

const portraitCompareSchema = z.object({
  same_person: z.enum(['yes', 'no', 'unsure']),
  same_photo: z.boolean(),
  rationale: z.string().optional(),
})

/** ENG-2444 — the site a found photo is from: its page's registrable domain ('' when its page has no web address). */
function photoSite(candidate: Pick<CarouselImageCandidate, 'sourceUrl'>): string {
  return registrableDomainOf(candidate.sourceUrl)
}

const hostOfUrl = (url: string): string => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, '') } catch { return '' } }
const outletKey = (candidate: Pick<CarouselImageCandidate, 'outlet'>): string => (candidate.outlet ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * ENG-2444 — two photos from two DIFFERENT sites: different registrable domains for their pages, different outlets, and
 * neither's file on the other's site or on the same image host (one outlet's bucket or mirror is still that outlet). PURE.
 */
export function photosFromDifferentSites(a: Pick<CarouselImageCandidate, 'sourceUrl' | 'imageUrl' | 'outlet'>, b: Pick<CarouselImageCandidate, 'sourceUrl' | 'imageUrl' | 'outlet'>): boolean {
  const [siteA, siteB] = [photoSite(a), photoSite(b)]
  if (!siteA || !siteB || siteA === siteB) return false
  if (outletKey(a) && outletKey(a) === outletKey(b)) return false
  const [hostA, hostB] = [hostOfUrl(a.imageUrl), hostOfUrl(b.imageUrl)]
  if (!hostA || hostA === hostB || a.imageUrl === b.imageUrl) return false
  return registrableDomainOf(a.imageUrl) !== siteB && registrableDomainOf(b.imageUrl) !== siteA
}

/** ENG-2444 — one small vision call: are the two photos the same person, and are they two different photographs? */
async function comparePortraits(params: { images: [string, string]; timeoutMs: number; attribution?: CostAttribution }): Promise<{ verdict: PagePortraitCheck['verdict']; called: boolean }> {
  const { images } = params
  try {
    const completion = await callOpenRouterVisionWithFinishReason(
      PORTRAIT_COMPARE_SYSTEM,
      images.map((base64, index) => ({ base64, mimeType: 'image/jpeg', label: index === 0 ? 'Photo A:' : 'Photo B:' })),
      'Are Photo A and Photo B the same person? Are they the same photograph?',
      { model: CAROUSEL_IMAGE_MATCHER_MODEL, temperature: 0, maxTokens: 1024, timeout: params.timeoutMs, responseFormat: { type: 'json_object' }, tag: `${CAROUSEL_IMAGE_MATCHER_TAG}.portrait-compare`, attribution: params.attribution },
    )
    const reply = portraitCompareSchema.safeParse(parseAIResponse(completion.content))
    if (!reply.success) return { verdict: 'unavailable', called: true }
    if (reply.data.same_photo) return { verdict: 'same_photo', called: true }
    return { verdict: reply.data.same_person === 'yes' ? 'same' : reply.data.same_person === 'no' ? 'different' : 'unsure', called: true }
  } catch {
    // Review — the call was made (and may be billed) whatever became of it: it counts toward the cap.
    return { verdict: 'unavailable', called: true }
  }
}

/** ENG-2444 — a placed portrait its page names and a second site confirmed: noted on the slide beside its hold code. */
export const PAGE_PORTRAIT_SECOND_SITE = 'page_portrait_second_site'
/** ENG-2444 — a comparison (its downloads and its call) is not started with less than this to spend: it fails closed. */
const MIN_PORTRAIT_COMPARE_MS = 5_000
/** ENG-2444 review — at most this many photos are downloaded for one slide's comparisons: dead hosts never stall a render. */
const MAX_PORTRAIT_DOWNLOADS_PER_SLIDE = 3

/**
 * ENG-2444 review — what an assignment the deal makes really shows: never a slide the operator's own photo takes, nor one
 * whose picture is the operator's chosen artwork (`hidden`), nor the operator's photo itself. A page portrait is compared
 * only where it will be seen, so the carousel's few comparisons are never spent on a slide that does not show it. PURE.
 */
export function assignmentsShown<A extends { slidePosition: number; candidateId: string }>(assignments: readonly A[], hidden: ReadonlySet<number>, isOperatorPhoto: (candidateId: string) => boolean = () => false): A[] {
  return assignments.filter((assignment) => !hidden.has(assignment.slidePosition) && !isOperatorPhoto(assignment.candidateId))
}

/**
 * ENG-2456 (staging 067b6c43, 28 Nov) — a photo the gate passed as the slide's person (the matcher read their name), or
 * refused only as `identity_evidence_unavailable` (a face read as no one; staging df982db7), on a
 * slide naming a person and no event, whose own page the desk would not take as naming them (`rightPersonCheck`: Vogue
 * India's "Rupa's 'Aaj Shanibar' bombed…" for Rupa Biswas Sen), but whose own source names them in part
 * ({@link pagePortraitPersonInPart}): a plain portrait of one person, found on the web or cited by the story. Since the
 * matcher is told only a found photo's site (#2879), a less-famous face it "reads" may be a guess, so such a photo becomes
 * a page portrait ({@link NAMED_PERSON_PAGE_PORTRAIT}), placed only once a second site's photo whose page names the
 * person in full is judged the same face, and held. PURE.
 */
export function isPortraitInPart(params: {
  requirement: CarouselSubjectRequirement
  candidate: CarouselImageCandidate
  score: Pick<CarouselSlideImageScore, 'namedPortraitReading' | 'sameEvent' | 'reasonCodes'>
  gate: Pick<CarouselSubjectGateResult, 'passed' | 'reasonCodes'> | undefined
  analysis: Pick<CarouselImageAnalysis, 'entities' | 'prominentPeople'> | undefined
}): boolean {
  const { requirement, candidate } = params
  if (!takesPagePortrait(requirement) || isSuppliedPhoto(candidate)) return false
  if (!params.gate || params.score.reasonCodes.includes(NAMED_PERSON_PAGE_PORTRAIT)) return false
  // The gate passed it as them (the matcher read their name), or refused it only because no name was read off it
  // (staging df982db7: Vogue's portrait, read as no one): never for any other refusal.
  const read = params.gate.passed && params.gate.reasonCodes.includes('named_entity_confirmed')
  const unread = !params.gate.passed && params.gate.reasonCodes.length === 1 && params.gate.reasonCodes[0] === 'identity_evidence_unavailable'
  if (!read && !unread) return false
  // Review — as the gate's own page portrait: nothing read off an unread frame could be a name, and its source is of no
  // other occasion (an earlier portrait is fine; a named event no slide names is not).
  if (unread && !framePortraitReadsNoOne(requirement, params.analysis?.entities ?? [])) return false
  if (!candidate.id.startsWith(VERIFIED_SOURCE_IMAGE_ID_PREFIX) && sourceIsAnotherOccasion(ownSourceText(candidate), '', new Date().getUTCFullYear(), true)) return false
  // The matcher sure it is a plain portrait of one person alone (`namedPortrait` itself is left unset where it "read" them).
  if (params.score.sameEvent || (params.score.namedPortraitReading ?? 0) < MIN_PERSON_IDENTITY_ENTITY_MATCH || params.analysis?.prominentPeople !== 1) return false
  const person = inPartPersonOf(requirement, candidate)
  if (person === undefined) return false
  return !pageAndReadingName(requirement, person, candidate.pageText, params.analysis.entities, addressesOf(candidate)).named
}

/** A candidate's page and file addresses, as a person reads them. */
const addressesOf = (candidate: CarouselImageCandidate): string => [readableAddress(candidate.sourceUrl), readableAddress(candidate.imageUrl)].filter(Boolean).join(' . ')

/** ENG-2456 — the person a candidate's own page names in part ({@link pagePortraitPersonInPart}): its words, then its addresses. */
const inPartPersonOf = (requirement: CarouselSubjectRequirement, candidate: CarouselImageCandidate): string | undefined =>
  pagePortraitPersonInPart(requirement, [candidate.pageText, candidate.sourceName].filter(Boolean).join(' . '), addressesOf(candidate))

/** A promise that settles as `fallback` after `ms`, whatever `work` does. */
function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), Math.max(0, ms)) })])
    .finally(() => clearTimeout(timer))
}

/**
 * ENG-2444 (Andre, 27 Nov; review of PR #2874) — at final placement: a page portrait (`named_person_page_portrait`, nobody
 * recognised the face, its own page names the person) is placed only when a second photo from a DIFFERENT site
 * ({@link photosFromDifferentSites}) whose own source names the same person in full was judged the same person in a
 * different photograph ({@link comparePortraits}). ENG-2456 — that second photo is another page portrait of the slide, or
 * any photo of one person the slide's gate passed (never one any slide's gate found shows someone else, nor the
 * operator's, the deck's video still or the brand's); and on a slide the deal leaves with no photo it places outright, a
 * photo its page names only in part ({@link isPortraitInPart}) is made a page portrait here first, with its own
 * {@link MAX_PAGE_PORTRAIT_CHECKS} comparisons, confirmed only by a second whose source names them in full and confirming
 * no one itself. `place` is the caller's whole deal (the desk's checks,
 * its person refusals, its duplicates, the photo policy) over a match: the portraits it actually places are compared,
 * best other photo first and the next one after a "no" while calls are left ({@link MAX_PAGE_PORTRAIT_CHECKS} per
 * carousel, each made call counted); a photo in the same dHash group (`samePhoto`: one wire photo on two outlets) is the
 * same photograph without asking, and an earlier "same" for the placed photo on that slide stands (`previousChecks`). A
 * placed portrait no second photo confirmed is refused ({@link PAGE_PORTRAIT_NOT_CORROBORATED}) and the deal runs again,
 * so its slide falls through to its next photo. At the end every page portrait left unconfirmed is refused too, so
 * nothing after (a scene re-deal, a further panel) places one. A confirmed one keeps its hold and gains
 * {@link PAGE_PORTRAIT_SECOND_SITE} and `corroboratedBy`. PURE but for the comparisons.
 */
export async function settlePagePortraits(params: {
  match: CarouselImageMatchResult
  candidates: CarouselImageCandidate[]
  requirements: CarouselSubjectRequirement[]
  place: (match: CarouselImageMatchResult) => ReadonlyArray<Pick<CarouselImageAssignment, 'slidePosition' | 'candidateId' | 'reasonCodes'>>
  samePhoto?: ReadonlyMap<string, string>
  fetchPhoto?: CarouselCandidatePhotoFetcher
  attribution?: CostAttribution
  /** One comparison's longest call (default 20 s), cut to the time left. */
  timeoutMs?: number
  /**
   * Review — the render's deadline: before each comparison (its downloads and its call) the time left, less `reserveMs`
   * for the paint stage, is read again; under {@link MIN_PORTRAIT_COMPARE_MS} none starts and the portrait is refused.
   */
  deadlineAt?: number
  reserveMs?: number
  /** The clock (tests). */
  now?: () => number
  previousChecks?: PagePortraitCheck[]
  maxChecks?: number
}): Promise<{ match: CarouselImageMatchResult; checks: PagePortraitCheck[] }> {
  const checks = [...(params.previousChecks ?? [])]
  const key = (position: number, candidateId: string) => `${position}:${candidateId}`
  const gateResults = params.match.gateResults.map((gate) => ({ ...gate, reasonCodes: [...gate.reasonCodes] }))
  const gateByPair = new Map(gateResults.map((gate) => [key(gate.slidePosition, gate.candidateId), gate]))
  const scores = params.match.scores.map((score) => ({ ...score, reasonCodes: [...score.reasonCodes] }))
  const scoreByPair = new Map(scores.map((score) => [key(score.slidePosition, score.candidateId), score]))
  const isOpen = (position: number, candidateId: string) => {
    const score = scoreByPair.get(key(position, candidateId))
    return score !== undefined && score.reasonCodes.includes(NAMED_PERSON_PAGE_PORTRAIT) && gateByPair.get(key(position, candidateId))?.passed === true
  }
  const candidateById = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
  const requirementByPosition = new Map(params.requirements.map((requirement) => [requirement.position, requirement]))
  const analysisById = new Map(params.match.analyses.map((analysis) => [analysis.candidateId, analysis]))
  const inPartPairs = params.match.status !== 'matched' ? [] : scores.filter((score) => {
    const requirement = requirementByPosition.get(score.slidePosition)
    const candidate = candidateById.get(score.candidateId)
    return requirement !== undefined && candidate !== undefined
      && isPortraitInPart({ requirement, candidate, score, gate: gateByPair.get(key(score.slidePosition, score.candidateId)), analysis: analysisById.get(score.candidateId) })
  })
  /** Review — a face read as no one taken up here: its gate's own refusal codes, put back if it is refused. */
  const takenUp = new Map<string, string[]>()
  if (inPartPairs.length > 0) {
    // Review — only on a slide the deal leaves with no photo it places outright: never instead of one that needs no hold.
    const covered = new Set(params.place(params.match).filter((assignment) => !isOpen(assignment.slidePosition, assignment.candidateId)).map((assignment) => assignment.slidePosition))
    for (const score of inPartPairs) {
      if (covered.has(score.slidePosition)) continue
      score.reasonCodes.push(NAMED_PERSON_PAGE_PORTRAIT, PAGE_NAMES_PERSON_IN_PART)
      const gate = gateByPair.get(key(score.slidePosition, score.candidateId))!
      // A face read as no one passes here only as this page portrait, settled below like every other, with the score
      // the gate gives one (`withPagePortraitBonus`), taken back if it is refused.
      if (!gate.passed) {
        takenUp.set(key(score.slidePosition, score.candidateId), gate.reasonCodes)
        gate.passed = true
        gate.reasonCodes = []
        score.reasonCodes = score.reasonCodes.filter((code) => code !== 'identity_evidence_unavailable')
        const analysis = analysisById.get(score.candidateId)
        withPagePortraitBonus(score, analysis?.editorialPhoto === true || score.ownMaterial === true)
      }
      gate.reasonCodes.push(NAMED_PERSON_PAGE_PORTRAIT, PAGE_NAMES_PERSON_IN_PART)
    }
  }
  if (params.match.status !== 'matched' || !scores.some((score) => isOpen(score.slidePosition, score.candidateId))) return { match: params.match, checks }
  /**
   * ENG-2456 — a photo that may confirm a page portrait: an open one, or any photo of this slide the subject gate passed,
   * of one person, from a found or cited source (never the operator's, the deck's video still or the brand's). Whose
   * face it is comes from its own source naming the person in full, asked in `secondFor`.
   */
  // Review — never a photo any slide's gate found shows someone else (the desk's carousel-wide person check).
  const someoneElse = new Set(gateResults.filter((gate) => ['depicts_different_person_than_named', NAME_ONLY_ON_OBJECT_IN_FRAME].some((code) => gate.reasonCodes.includes(code))).map((gate) => gate.candidateId))
  const mayConfirm = (position: number, candidateId: string): boolean => {
    if (someoneElse.has(candidateId)) return false
    if (isOpen(position, candidateId)) return true
    const candidate = candidateById.get(candidateId)
    return candidate !== undefined && !isSuppliedPhoto(candidate)
      && gateByPair.get(key(position, candidateId))?.passed === true
      && analysisById.get(candidateId)?.prominentPeople === 1
  }
  const callMs = params.timeoutMs ?? 20_000
  const now = params.now ?? Date.now
  /** Review — what one comparison may spend now: the call's time, cut to what the deadline leaves past the paint reserve. */
  const budget = () => (params.deadlineAt === undefined ? callMs : Math.min(callMs, params.deadlineAt - now() - (params.reserveMs ?? 0)))
  const maxChecks = params.maxChecks ?? MAX_PAGE_PORTRAIT_CHECKS
  const fetchPhoto = params.fetchPhoto ?? fetchCandidatePhoto
  /** Review — each photo downloaded and resized once, and at most a few downloads per slide. */
  const jpegs = new Map<string, Promise<string | null>>()
  const downloadsBySlide = new Map<number, number>()
  const jpegOf = (position: number, candidate: CarouselImageCandidate, ms: number): Promise<string | null> | undefined => {
    const cached = jpegs.get(candidate.id)
    if (cached) return cached
    const started = downloadsBySlide.get(position) ?? 0
    if (started >= MAX_PORTRAIT_DOWNLOADS_PER_SLIDE) return undefined
    downloadsBySlide.set(position, started + 1)
    const pending = within((async () => {
      const raw = await fetchPhoto(candidate)
      if (!raw) return null
      const jpeg = await sharp(raw).rotate().resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
      return jpeg.toString('base64')
    })(), ms, null)
    jpegs.set(candidate.id, pending)
    return pending
  }
  let calls = 0
  let inPartCalls = 0
  const current = (): CarouselImageMatchResult => ({
    ...params.match,
    scores,
    gateResults,
    // The match's own deal, less what is refused here (callers deal again with `place`).
    assignments: params.match.assignments.filter((assignment) => gateByPair.get(key(assignment.slidePosition, assignment.candidateId))?.passed !== false),
  })
  const confirm = (position: number, id: string, other: string) => {
    const score = scoreByPair.get(key(position, id))!
    score.corroboratedBy = { candidateId: other, site: photoSite(candidateById.get(other)!) }
    if (!score.reasonCodes.includes(PAGE_PORTRAIT_SECOND_SITE)) score.reasonCodes.push(PAGE_PORTRAIT_SECOND_SITE)
  }
  const refuse = (position: number, id: string) => {
    const score = scoreByPair.get(key(position, id))!
    score.reasonCodes = [...score.reasonCodes.filter((code) => code !== NAMED_PERSON_PAGE_PORTRAIT), PAGE_PORTRAIT_NOT_CORROBORATED]
    if (score.pagePortraitBonus) {
      score.totalScore = Number((score.totalScore - score.pagePortraitBonus).toFixed(4))
      delete score.pagePortraitBonus
    }
    const gate = gateByPair.get(key(position, id))
    // Review — the gate's other codes stay on the record.
    if (gate) { gate.passed = false; gate.reasonCodes = [...(takenUp.get(key(position, id)) ?? []), ...gate.reasonCodes.filter((code) => code !== NAMED_PERSON_PAGE_PORTRAIT), PAGE_PORTRAIT_NOT_CORROBORATED] }
    const original = takenUp.get(key(position, id))
    if (original) score.reasonCodes = [...original.filter((code) => !score.reasonCodes.includes(code)), ...score.reasonCodes]
  }
  /** The other photo that confirms `firstId` on this slide, asking at most as the cap allows; undefined: none did. */
  const secondFor = async (position: number, firstId: string): Promise<string | undefined> => {
    const pairOf = (check: PagePortraitCheck) => check.slidePosition === position && check.candidateIds.includes(firstId)
    const otherOf = (check: PagePortraitCheck) => check.candidateIds.find((id) => id !== firstId)!
    // Review — an earlier "same" for this photo stands, whatever better second photo a later round found.
    const earlier = checks.find((check) => pairOf(check) && check.verdict === 'same' && mayConfirm(position, otherOf(check)))
    if (earlier) return otherOf(earlier)
    const first = candidateById.get(firstId)
    const requirement = requirementByPosition.get(position)
    if (!first || !requirement) return undefined
    // ENG-2456 — a portrait its page names only in part is that slide's one person; its second must name them in full.
    const inPart = scoreByPair.get(key(position, firstId))?.reasonCodes.includes(PAGE_NAMES_PERSON_IN_PART) === true
    const person = inPart ? inPartPersonOf(requirement, first) : pagePortraitPersonFor(requirement, ownSourceText(first))
    if (person === undefined) return undefined
    const asked = new Set(checks.filter(pairOf).map(otherOf))
    const seconds = scores
      .filter((score) => score.slidePosition === position && score.candidateId !== firstId && mayConfirm(position, score.candidateId) && !asked.has(score.candidateId))
      .filter((score) => !score.reasonCodes.includes(PAGE_NAMES_PERSON_IN_PART))
      .sort((x, y) => y.totalScore - x.totalScore)
      .map((score) => candidateById.get(score.candidateId))
      .filter((candidate): candidate is CarouselImageCandidate => candidate !== undefined
        && pagePortraitPersonFor(requirement, ownSourceText(candidate)) === person && photosFromDifferentSites(first, candidate))
    for (const second of seconds) {
      const check: PagePortraitCheck = { slidePosition: position, candidateIds: [first.id, second.id], sites: [photoSite(first), photoSite(second)], verdict: 'unavailable' }
      const group = (id: string) => params.samePhoto?.get(id) ?? id
      if (group(first.id) === group(second.id)) {
        // Review — one photo on two outlets (a wire picture) never confirms itself.
        checks.push({ ...check, verdict: 'same_photo' })
        continue
      }
      // Review — a portrait named in part has its own comparisons: it never spends those an ordinary page portrait needs.
      if ((inPart ? inPartCalls : calls) >= maxChecks || budget() < MIN_PORTRAIT_COMPARE_MS) return undefined
      const downloads = [jpegOf(position, first, budget()), jpegOf(position, second, budget())]
      if (downloads.some((download) => download === undefined)) return undefined
      const images = await Promise.all(downloads as Array<Promise<string | null>>)
      if (images.some((image) => image === null)) {
        checks.push(check)
        continue
      }
      // Review — the downloads took time too: read the clock again before the call.
      const ms = budget()
      if (ms < MIN_PORTRAIT_COMPARE_MS) return undefined
      const outcome = await comparePortraits({ images: images as [string, string], timeoutMs: ms, attribution: params.attribution })
      if (outcome.called) {
        if (inPart) inPartCalls += 1
        else calls += 1
      }
      checks.push({ ...check, verdict: outcome.verdict })
      if (outcome.verdict === 'same') return second.id
    }
    return undefined
  }
  const settled = new Set<string>()
  for (let round = 0; round < 12; round++) {
    const open = params.place(current()).filter((assignment) => isOpen(assignment.slidePosition, assignment.candidateId) && !settled.has(key(assignment.slidePosition, assignment.candidateId)))
    if (open.length === 0) break
    for (const assignment of open) {
      const second = await secondFor(assignment.slidePosition, assignment.candidateId)
      if (second) {
        confirm(assignment.slidePosition, assignment.candidateId, second)
        settled.add(key(assignment.slidePosition, assignment.candidateId))
        // A photo that confirmed it but was no page portrait passed on its own: nothing of it to settle. A portrait its
        // page names only in part confirms no one (review): an open second still needs its own second site.
        const inPart = scoreByPair.get(key(assignment.slidePosition, assignment.candidateId))?.reasonCodes.includes(PAGE_NAMES_PERSON_IN_PART) === true
        if (isOpen(assignment.slidePosition, second) && !inPart) {
          confirm(assignment.slidePosition, second, assignment.candidateId)
          settled.add(key(assignment.slidePosition, second))
        }
      } else refuse(assignment.slidePosition, assignment.candidateId)
    }
  }
  // Every page portrait still unconfirmed: refused, so no later deal places one.
  for (const score of scores) {
    if (isOpen(score.slidePosition, score.candidateId) && !settled.has(key(score.slidePosition, score.candidateId))) refuse(score.slidePosition, score.candidateId)
  }
  return { match: current(), checks }
}

const withOccasionSource = (source: { anotherOccasion: boolean; strong: boolean } | undefined) => (source ? { occasionSource: source } : {})

/** ENG-2403 — the slides {@link otherOccasionRule} is asked about: a carousel's slides about one event by their words (`portraits`). */
function occasionPositionsOf(on: boolean | undefined, slides: CarouselImageMatchSlide[], requirements: readonly CarouselSubjectRequirement[]): number[] {
  // ENG-2385 — never a slide whose events are past background: it is about the person, not an event happening now.
  const past = new Set(requirements.filter((requirement) => requirement.reasonCodes.includes(PAST_EVENT_BACKGROUND)).map((requirement) => requirement.position))
  return on !== true ? [] : slides.filter((slide) => !past.has(slide.position) && isOccasionSlide(`${slide.headline} ${slide.body ?? ''}`)).map((slide) => slide.position)
}

/** ENG-2385 — the slides {@link namedPortraitRule} is asked about: carousels only (`portraits`). ENG-2444 — every named-person slide. */
function portraitPositionsOf(on: boolean | undefined, requirements: CarouselSubjectRequirement[]): number[] {
  return on !== true ? [] : requirements.filter(takesPortrait).map((requirement) => requirement.position)
}

/** ENG-2444 — of those, the slides naming a person and no event ({@link pagePortraitRule}). */
function plainPortraitPositionsOf(on: boolean | undefined, requirements: CarouselSubjectRequirement[]): number[] {
  return on !== true ? [] : requirements.filter(takesPagePortrait).map((requirement) => requirement.position)
}

function emptyMatch(): CarouselImageMatchResult {
  return { model: CAROUSEL_IMAGE_MATCHER_MODEL, status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] }
}

export async function matchCarouselImages(
  slides: CarouselImageMatchSlide[],
  candidates: CarouselImageCandidate[],
  requirements: CarouselSubjectRequirement[],
  options: {
    fetchPhoto?: CarouselCandidatePhotoFetcher
    /** ENG-982 — the photo desk's representative reading (see {@link REPRESENTATIVE_PHOTO_BONUS}). */
    representative?: boolean
    /** A product story may show the product's own logo, screenshots or images (styled video only). */
    ownMaterial?: boolean
    /**
     * ENG-2385 — a carousel: a slide naming a person and an event may take a portrait of them (see {@link namedPortraitRule}).
     * ENG-2403 — and on any slide about one event, a photo of people at another occasion is refused ({@link otherOccasionRule}).
     */
    portraits?: boolean
    /** ENG-1141 — the run and workspace the matcher's call is spent on. */
    attribution?: CostAttribution
  } = {},
): Promise<CarouselImageMatchResult> {
  const scored = await scoreCandidates(slides, candidates, options.fetchPhoto, representativeSlidesFor(options.representative, requirements), options.ownMaterial, options.attribution, portraitPositionsOf(options.portraits, requirements), occasionPositionsOf(options.portraits, slides, requirements), plainPortraitPositionsOf(options.portraits, requirements))
  if (!scored.ok) {
    return { ...emptyMatch(), status: 'vision_unavailable', error: scored.error }
  }
  if (scored.attachedCandidates.length === 0) return emptyMatch()
  // ENG-2444 review — the photos (and scores) the reply left unread are on the record, though the call was read.
  const unread = unreadText(scored.problems)
  return {
    model: CAROUSEL_IMAGE_MATCHER_MODEL,
    status: 'matched',
    analyses: scored.analyses,
    // ENG-2444 review — a page portrait stays eligible here, uncorroborated: it is compared with a second site's photo
    // only where it is finally placed (`settlePagePortraits`), never inside a time-boxed search round.
    ...gateAndAssign(slides, scored.attachedCandidates, scored.analyses, scored.scores, requirements, options.portraits === true),
    ...(unread ? { error: unread } : {}),
  }
}

/** ENG-2444 — what replies left unread, as one line: dropped photos and dropped scores counted apart. PURE. */
function unreadText(...problems: Array<ScoredCandidates['problems']>): string | undefined {
  const photos = problems.flatMap((entry) => entry?.photos ?? [])
  const scores = problems.flatMap((entry) => entry?.scores ?? [])
  const parts = [
    ...(photos.length > 0 ? [`${photos.length} photo${photos.length === 1 ? '' : 's'} unread (${photos[0]})`] : []),
    ...(scores.length > 0 ? [`${scores.length} score${scores.length === 1 ? '' : 's'} unread (${scores[0]})`] : []),
  ]
  return parts.length > 0 ? parts.join('; ').slice(0, 300) : undefined
}

/**
 * ENG-848 — add the web search's photos to a match that already scored the story's own photos.
 *
 * The photo search used to make a SECOND matcher call over every photo — the source photos call 1
 * had just scored, plus the web photos — and let it replace call 1 (staging: 10 photos, 6 new,
 * 26 s). Now only the NEW photos go to the model; call 1's reading of the source photos (analyses
 * and per-slide scores) is reused, the two are merged, and the SAME gates and the SAME one-to-one
 * assignment run over the merged set exactly as they run over one call's answer.
 *
 * Why merging is sound: nothing downstream reads a rank the model gave. Each pair's `totalScore` is
 * our own formula over absolute 0–1 fields the prompt defines without reference to the other photos
 * (`calculateImageMatchScore`), the threshold is absolute, and every gate reads one photo's own
 * analysis. What a joint call can do that two cannot is let the model grade on a curve — mark a
 * source photo down because a sharper web photo of the same event sits next to it. That comparison
 * is lost; two near-equal photos from different calls may rank the other way round. The prompt is
 * unchanged (it never asks for a comparison), so each call is asked for the same absolute scale.
 *
 * Failure: call 2 failing leaves call 1's match whole — assignments included — and the failure is
 * recorded on `webPhotoMatch`. (The joint call's failure used to discard call 1's matches too.)
 * When call 1 itself failed there is nothing to reuse, and every photo is scored jointly as before.
 */
export async function extendCarouselImageMatch(params: {
  slides: CarouselImageMatchSlide[]
  /** Call 1's result, over `previousCandidates`. */
  previous: CarouselImageMatchResult
  previousCandidates: CarouselImageCandidate[]
  /** The web search's photos — never one of `previousCandidates`. */
  newCandidates: CarouselImageCandidate[]
  requirements: CarouselSubjectRequirement[]
  /** ENG-891 — the photo desk's shared fetcher (one download per candidate). */
  fetchPhoto?: CarouselCandidatePhotoFetcher
  /**
   * ENG-891 — score the new photos in parallel calls of at most this many. The photo desk hands the
   * matcher up to ~15 web and Commons photos; in one call that timed out three times (45 s each) in
   * its first real run. A failed batch drops only its own photos. Absent: one call, as before.
   */
  batchSize?: number
  /** ENG-982 — the photo desk's representative reading (see {@link REPRESENTATIVE_PHOTO_BONUS}). */
  representative?: boolean
  /** A product story may show the product's own logo, screenshots or images (styled video only). */
  ownMaterial?: boolean
  /** ENG-2385 — a carousel: portraits of a named person on an event slide (see {@link namedPortraitRule}). */
  portraits?: boolean
  /** ENG-1141 — the run and workspace the matcher's calls are spent on. */
  attribution?: CostAttribution
}): Promise<CarouselImageMatchResult> {
  const previousIds = new Set(params.previousCandidates.map((candidate) => candidate.id))
  const newCandidates = params.newCandidates.filter((candidate) => !previousIds.has(candidate.id))
  if (params.previous.status !== 'matched') {
    const all = [...params.previousCandidates, ...newCandidates]
    if (!params.batchSize || params.batchSize <= 0 || all.length <= params.batchSize) {
      return matchCarouselImages(params.slides, all, params.requirements, { fetchPhoto: params.fetchPhoto, representative: params.representative, ownMaterial: params.ownMaterial, portraits: params.portraits, attribution: params.attribution })
    }
    // ENG-891 — call 1 failed: every photo is scored again, in batches too (one call of 16 photos
    // timed out; review, 1 Oct). All batches failing leaves call 1's failure standing.
    const batched = await extendCarouselImageMatch({
      ...params,
      previous: { model: CAROUSEL_IMAGE_MATCHER_MODEL, status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
      previousCandidates: [],
      newCandidates: all,
    })
    return batched.analyses.length === 0
      ? { ...params.previous, webPhotoMatch: batched.webPhotoMatch ?? { status: 'vision_unavailable', candidateCount: all.length } }
      : batched
  }
  if (newCandidates.length === 0) return params.previous

  const size = params.batchSize && params.batchSize > 0 ? params.batchSize : newCandidates.length
  const batches = Array.from({ length: Math.ceil(newCandidates.length / size) }, (_, index) => newCandidates.slice(index * size, (index + 1) * size))
  const representativeFor = representativeSlidesFor(params.representative, params.requirements)
  const outcomes = await Promise.all(batches.map((batch) => scoreCandidates(params.slides, batch, params.fetchPhoto, representativeFor, params.ownMaterial, params.attribution, portraitPositionsOf(params.portraits, params.requirements), occasionPositionsOf(params.portraits, params.slides, params.requirements), plainPortraitPositionsOf(params.portraits, params.requirements))))
  const succeeded = outcomes.filter((outcome): outcome is Extract<ScoreOutcome, { ok: true }> => outcome.ok)
  const failed = outcomes.filter((outcome): outcome is Extract<ScoreOutcome, { ok: false }> => !outcome.ok)
  if (succeeded.length === 0) {
    return {
      ...params.previous,
      webPhotoMatch: { status: 'vision_unavailable', candidateCount: newCandidates.length, error: failed[0]?.error },
    }
  }
  const unread = unreadText(...succeeded.map((outcome) => outcome.problems))
  const scored = {
    attachedCandidates: succeeded.flatMap((outcome) => outcome.attachedCandidates),
    analyses: succeeded.flatMap((outcome) => outcome.analyses),
    scores: succeeded.flatMap((outcome) => outcome.scores),
  }
  const analyses = [...params.previous.analyses, ...scored.analyses]
  const analysisByCandidate = new Map(analyses.map((analysis) => [analysis.candidateId, analysis]))
  // Call 1's scores as call 1 read them, before its gate appended its codes: the gate runs again below.
  const previousScores = params.previous.scores.flatMap((score) => {
    const analysis = analysisByCandidate.get(score.candidateId)
    return analysis ? [{ ...score, reasonCodes: scoreReasonCodes(score, analysis) }] : []
  })
  return {
    model: CAROUSEL_IMAGE_MATCHER_MODEL,
    status: 'matched',
    analyses,
    ...gateAndAssign(
      params.slides,
      [...params.previousCandidates, ...scored.attachedCandidates],
      analyses,
      [...previousScores, ...scored.scores],
      params.requirements,
      params.portraits === true,
    ),
    webPhotoMatch: {
      status: 'matched',
      candidateCount: scored.attachedCandidates.length,
      ...(failed.length > 0 || unread
        ? {
            error: [
              ...(failed.length > 0 ? [`${failed.length} of ${outcomes.length} batches failed: ${failed[0].error}`] : []),
              // ENG-2444 — photos and scores dropped from a batch that was otherwise read.
              ...(unread ? [unread] : []),
            ].join('; '),
          }
        : {}),
    },
  }
}
