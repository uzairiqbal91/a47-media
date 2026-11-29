/**
 * ENG-1000 — what the piece screen says about where a carousel came from: the articles it cites,
 * and, slide by slide, where its photo came from and why it was picked (or why the slide has none).
 *
 * ── One list, one record ──
 * Sources: the STORED `content_outputs.sources`, through `pieceCaptionSourcesFields` (ENG-1003) — the
 * same normaliser the chat and the publish-time claim check read, so the screen never lists a source
 * the gate does not know about, or misses one it does.
 *
 * Photos: the snapshot of the variant that SHIPS (`carousel_copy.render_metadata.qa_snapshot`, which
 * `select_content_render_variant` projects with its pixels — the same record the caption's photo
 * credits are read from, `photo-credits.ts`). Why a slide got NO photo also reads the selected
 * variant's `semantic_image_assignments`, where the subject gate's refusals are kept (a painted
 * snapshot does not carry them).
 *
 * ── What it never says ──
 * External client reviewers read this screen (ENG-925), so only plain sentences, outlets and links
 * leave here: no scores, thresholds, candidate ids, model names or anyone else's data.
 *
 * Every sentence lives in the tables below, typed exhaustively over the codes the renderer writes,
 * so a new code is a compile error here rather than a silent gap on screen. Codes this file does not
 * know (an older or newer record) fall back to the slide's main reason, never to an invented one.
 */
import type { CarouselSlideAssetDecision } from '@/lib/content/carousel-render-contract'
import type { PhotoDeskCheck } from '@/lib/content/carousel-photo-desk'
import { pieceCaptionSourcesFields } from '@/lib/agent/piece-caption-sources'
import { normalizeSources } from '@/lib/content/sources'
import { creditedOutlet, slideShipsAiPhotoStylePicture } from '@/lib/content/photo-credits'
import { AI_PERSON_LIKENESS_CODE, AI_PERSON_LIKENESS_REFUSED_CODE } from '@/lib/content/no-photo-picture-subject'

export interface ReviewSource {
  /** The outlet, e.g. "aljazeera.com" or the stored source name. */
  name: string
  url: string
  /** The article's headline, when the research stored one. */
  title?: string
}

/** The piece's cited sources, in the order the piece stores them. */
export function reviewSources(raw: unknown): ReviewSource[] {
  const titleByUrl = new Map(normalizeSources(raw).map((source) => [source.url, source.title?.trim()]))
  return pieceCaptionSourcesFields({ sources: raw }).sources.map((source) => {
    const title = titleByUrl.get(source.url)
    return title ? { ...source, title: title.slice(0, 200) } : source
  })
}

// ───────────────────────────── per-slide photo reasons ─────────────────────────────

export type SlidePhotoOutcome =
  /** A real photo is on the slide. */
  | 'photo'
  /** An older record: the slide was drawn in the brand's style from a real photo. */
  | 'photo_redrawn'
  /** No real photo: the slide carries artwork or text only. */
  | 'no_photo'
  /**
   * ENG-1358 — no real photo: the slide carries a photo-style AI picture (no people, writing or real
   * places). Labelled "AI-generated picture (photo style)" for the reviewer.
   */
  | 'ai_photo_style'
  /** The slide's design has no picture, so none was looked for. */
  | 'no_picture_by_design'

/**
 * ENG-2447 (phase 5) — what the slide's picture is, at a glance: a real photo as found, one cleaned or enlarged by AI
 * (`photo_cleaned_by_ai` / `photo_upscaled_by_ai`), one edited on request (a "Fix slides" or chat edit), a drawing
 * made from a real photo, or an AI picture.
 */
export type SlidePictureTag = 'real' | 'cleaned' | 'edited' | 'painted_from_photo' | 'ai'

/** ENG-2447 — a photo the desk also passed for the slide, offered as a one-tap swap. */
export interface SlideRunnerUp {
  candidateId: string
  imageUrl: string
  outlet: string
  url?: string
}

export interface SlidePhotoReason {
  position: number
  outcome: SlidePhotoOutcome
  /** ENG-2447 — the picture's tag; absent on a slide with no picture. */
  tag?: SlidePictureTag
  /** ENG-2447 — up to three other photos that passed for the slide (painted decks). */
  runnerUps?: SlideRunnerUp[]
  /** Where the photo came from — on `photo` and `photo_redrawn`; absent for a photo supplied for the piece. */
  from?: { outlet: string; url?: string }
  /** ENG-1893 — where the slide's further panel photos came from, in panel order (a several-panel slide). */
  alsoFrom?: Array<{ outlet: string; url?: string }>
  /** Plain English: why this photo, or why no photo. */
  why: string
}

/** ENG-891 — the painted record's reason code on a slide redrawn from a photo (pre-ENG-986 decks). */
const REDRAWN_REASON = 'photo_redrawn_in_style'

type MainReasonCode = CarouselSlideAssetDecision['reasonCode'] | typeof REDRAWN_REASON

/** The slide's main reason, in one sentence. Exhaustive over every reason code the renderers write. */
const MAIN_REASON_TEXT: Record<MainReasonCode, string> = {
  operator_source_primary_image: 'The main photo from a link given for this piece.',
  verified_source_relevant_image: 'From one of the articles this piece cites.',
  web_search_relevant_image: 'Found by the web photo search, not in a cited article. The caption credits the site.',
  operator_upload_selected: 'A photo supplied for this piece.',
  brand_product_photo: 'The brand’s own product, from its saved brand photo.',
  [REDRAWN_REASON]: 'Drawn in the brand’s style from a real photo. The caption credits the photo.',
  no_eligible_real_image: 'No photo passed: the research found no usable photo for this slide.',
  layout_has_no_picture: 'No photo needed: this slide’s design has no picture.',
  no_semantic_image_match: 'No photo passed: none of the photos found matched what this slide says.',
  vision_matcher_unavailable: 'No photo: the photo check could not run for this render.',
  research_source_limit_exhausted: 'No photo: the photo search ran out of places to look.',
  real_image_fetch_failed: 'No photo: the chosen photo could not be downloaded.',
  rights_review_required: 'This photo’s rights need checking before it is published.',
  ai_generation_failed: 'No photo, and the picture drawn for this slide failed.',
  exact_person_photo_unavailable: 'No photo passed: none could be confirmed to show the person this slide names.',
  exact_event_photo_unavailable: 'No photo passed: none could be confirmed to show the event this slide describes.',
}

/** The reason codes that mean a real photo is on the slide. */
const PHOTO_REASONS = new Set<MainReasonCode>([
  'operator_source_primary_image',
  'verified_source_relevant_image',
  'web_search_relevant_image',
  'operator_upload_selected',
  'brand_product_photo',
  'rights_review_required',
])

/** Codes the subject gate and the matcher record when they refuse a photo (`carousel-subject-requirement.ts`). */
type GateRefusalCode =
  | 'exact_event_not_confirmed'
  | 'photo_from_another_occasion'
  | 'photo_shows_wrong_place'
  | 'photo_contradicts_slide'
  | 'unnamed_person_in_frame'
  | 'depicts_different_person_than_named'
  | 'name_only_on_object_in_frame'
  | 'depicts_unverified_person'
  | 'identity_confidence_below_threshold'
  | 'identity_evidence_unavailable'
  | 'source_photo_watermarked'
  | 'source_photo_unsafe'
  | 'page_portrait_not_corroborated'

/**
 * Why the photos found were refused — each completes "the photos found …". Exhaustive over the gate's
 * refusal codes and the photo desk's checks (`PhotoDeskCheck`). Two codes that mean the same thing to
 * a reader share a phrase, and the phrase is printed once.
 */
const REFUSAL_TEXT: Record<GateRefusalCode | PhotoDeskCheck, string> = {
  exact_event_not_confirmed: 'could not be confirmed to show this event',
  photo_from_another_occasion: 'were taken at another event or in another year',
  photo_shows_wrong_place: 'showed a different place',
  photo_contradicts_slide: 'showed something the slide says is not so',
  unnamed_person_in_frame: 'showed people the slide does not name',
  depicts_different_person_than_named: 'showed a different person from the one named',
  // ENG-2471 — the only name read off it was printed on something in it (an album cover, a poster, a sign).
  name_only_on_object_in_frame: 'showed a name printed on something in them, but not who is in them',
  // A name WAS read from the frame, and it is nobody in the story.
  depicts_unverified_person: 'showed someone the story does not mention',
  identity_confidence_below_threshold: 'could not be confirmed to show the person named',
  identity_evidence_unavailable: 'could not be checked for who is in them',
  source_photo_watermarked: 'carried a watermark or logo',
  watermark: 'carried a watermark or logo',
  source_photo_unsafe: 'were not safe to publish',
  // ENG-2444/2456 — a portrait its page names that no second site's photo of the same face confirmed.
  page_portrait_not_corroborated: 'could not be confirmed by a second site\'s photo of the same face',
  unsafe: 'were not safe to publish',
  size: 'were too small for the slide',
  sharpness: 'were too blurry at slide size',
  editorial_photo: 'were graphics or screenshots, not photos',
  relevance: 'did not match what the slide says',
  right_person: 'did not show the right person',
  paid_stock: 'came from a paid stock library',
  measured: 'could not be downloaded',
  // ENG-2444 phase 2b — the desk's carousel-wide person check and collage refusal.
  collage: 'were collages of several photos',
  person_refused_on_another_slide: 'showed someone found to be a different person on another slide',
  person_on_non_person_slide: 'showed a person on a slide that is not about a person',
  // ENG-2444 phase 2c — refused unless the brand allows game and film violence (Agent Config).
  violence: 'showed violence (weapons, blood or fighting)',
}

/** ENG-921 — one refusal's phrase, completing "the photos found …"; undefined for a code with none. */
export function photoRefusalPhrase(code: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(REFUSAL_TEXT, code) ? REFUSAL_TEXT[code as keyof typeof REFUSAL_TEXT] : undefined
}

/** Why a placed photo fits — each completes "Picked because it …". */
const PICK_TEXT: Record<string, string> = {
  // ENG-2385 — a portrait on a slide that mentions an event whose photo was not found (`NAMED_PERSON_PORTRAIT`).
  named_person_portrait: 'is a portrait of the person the slide names (not a photo of the event it mentions)',
  // ENG-2444 — a portrait on a slide naming no event, named only by its own page (`NAMED_PERSON_PAGE_PORTRAIT`).
  named_person_page_portrait: 'is a portrait its own page names as the person the slide names',
  // ENG-2478 — the story's own article photo, its page naming the person in full (`ARTICLE_PAGE_NAMES_PERSON`).
  article_page_names_person: 'is the story\'s own article photo, and that article names the person in full',
  // ENG-2444 — only beside it: a second site's photo was judged the same face.
  page_portrait_second_site: 'was confirmed by a second site\'s photo of the same face',
  // ENG-982 — the photo desk's representative reading (`REPRESENTATIVE_PHOTO`).
  representative_photo: 'shows the kind of thing the slide is about (not this exact event)',
  exact_named_entity_match: 'shows who or what the slide names',
  same_event_match: 'is from the same event',
  strong_semantic_match: 'closely matches what the slide says',
  partial_entity_match: 'shows part of what the slide names',
  general_topic_match: 'fits the story’s topic',
}

/** A placed photo the checks let through without confirming — the reviewer should look. */
const CAVEAT_TEXT: Record<string, string> = {
  unverified_web_photo_admitted: 'Check it: the exact event, or who is in it, could not be confirmed.',
  // ENG-1893 — a still from the piece's own video on a slide naming a person, the face unconfirmed.
  source_video_frame_unconfirmed: 'Check the photo: it is a still from the video this piece was made from, the person the slide names could not be confirmed in it (or someone else is in the frame too), so it waits for a person to check it before it posts.',
  // ENG-2385 — a portrait on a slide that mentions an event: held from posting on its own.
  named_person_portrait: 'Check the photo: it is a portrait, not a photo of the event this slide mentions, so it waits for a person before it posts. Check it really is them, and that it suits the slide.',
  // ENG-2402 — its page names the person only by a short form of their name.
  person_named_by_short_name: 'Check the photo: its page names the person only by a shorter form of their name, so it waits for a person before it posts. Check it really is them.',
  // ENG-2444 — a portrait found by its page's caption: nothing in the photo itself confirms who it is.
  named_person_page_portrait: 'Check the photo: it is a portrait found by its page\'s caption, not confirmed from the photo itself, so it waits for a person before it posts. Check it really is them, and that it suits the slide.',
  depicts_unverified_person: 'Check it: the person in it is not one the story mentions.',
  exact_event_not_confirmed: 'Check it: it could not be confirmed to show this exact event.',
}
/**
 * ENG-2061 — the slide's picture note could not be followed (written by the painted renderer; defined
 * here, as `carousel-slide-photo-request.ts` imports this module and re-exports it).
 */
export const PHOTO_NOTE_NOT_FOLLOWED_CODE = 'photo_note_not_followed'
const PHOTO_NOTE_NOT_FOLLOWED_TEXT = 'Your picture note for this slide could not be followed: no photo or AI picture of what it asked for could be made. Try a different note, or attach your own photo.'
/** A slide whose layout or style has no picture: a different note or photo cannot help there. */
const PHOTO_NOTE_NO_PICTURE_TEXT = 'Your picture note can\'t be used on this slide: its layout has no picture.'

/** Said of a placed photo whose own gate verdict is a refusal: a photo policy let it through. */
const PLACED_DESPITE_GATE = 'Placed although the checks could not confirm it shows this exact event or person. Check it.'

/**
 * What a slide without a photo got instead, from the notes the renderer leaves on it. First match
 * wins, so the most specific note comes first. `painted` / `layered` because the two renderers do
 * different things with a slide that has no picture of its own: a painted slide keeps the style
 * set's kind of picture as artwork (`noContentPictureRule`), a layered slide goes text only.
 */
const INSTEAD_TEXT: Array<{ code: string; painted: string; layered: string }> = [
  // ENG-2231 — first: the slide shows an AI image of the real person it (or the picture note) names.
  { code: AI_PERSON_LIKENESS_CODE, painted: 'AI made an image of the real person it names, as no real photo of them was found. It waits for someone to approve it before it posts.', layered: 'AI made an image of the real person it names, as no real photo of them was found. It waits for someone to approve it before it posts.' },
  // ENG-2231 PR B — every image model refused to make the real person, so the picture shows no person.
  { code: AI_PERSON_LIKENESS_REFUSED_CODE, painted: 'No real photo of the person it names was found, and the image model refused to make one, so the picture shows no person.', layered: 'No real photo of the person it names was found, and the image model refused to make one, so the picture shows no person.' },
  // ENG-985 — the painting looked like a real photo of people, signs or buildings, even after one repaint.
  { code: 'painted_photoreal_text_only', painted: 'Its painted picture looked like a real photo of people, signs or buildings, so the slide was set text only in the brand template.', layered: 'Its painted picture looked like a real photo of people, signs or buildings, so the slide was set text only in the brand template.' },
  // ENG-1358 — the photo-style picture could not be checked, and no repaint read clean.
  { code: 'photo_style_unread_text_only', painted: 'Its AI photo-style picture could not be checked for people, signs or places, so the slide was set text only in the brand template.', layered: 'Its AI photo-style picture could not be checked for people, signs or places, so the slide was set text only in the brand template.' },
  { code: 'no_real_photo_text_only', painted: 'The request asked for no illustrations, so the slide is text only.', layered: 'The request asked for no illustrations, so the slide is text only.' },
  { code: 'no_illustrations_text_card', painted: 'The request asked for no illustrations, so the slide is text only.', layered: 'The request asked for no illustrations, so the slide is text only.' },
  // ENG-1358 — a photo-style picture failed its check and no illustration could replace it.
  { code: 'photo_style_picture_refused', painted: 'An AI photo-style picture failed its check for people, signs or places and could not be redrawn as an illustration, so it was dropped.', layered: 'An AI photo-style picture failed its check for people, signs or places and could not be redrawn as an illustration, so the slide is text only.' },
  // ENG-2431 (Andre, 27 Nov) — a slide naming a real venue or landmark is drawn; among photos, held for a person.
  { code: 'landmark_drawn_among_photos', painted: 'This slide names a real place such as a stadium or landmark, so its picture is a drawing: a realistic AI picture of it would look like a real photo. It waits for approval, as the rest of the carousel is photos.', layered: 'This slide names a real place such as a stadium or landmark, so its picture is a drawing: a realistic AI picture of it would look like a real photo. It waits for approval, as the rest of the carousel is photos.' },
  // ENG-1358 — it failed its check (or could not be read) and an illustration was drawn in its place.
  // ENG-2292 — the painter's drawn backup, in a carousel of photos: held for a person.
  { code: 'drawn_in_photo_carousel', painted: 'An AI photo-style picture failed its check for people, signs or places, so a simple drawing was made instead. It waits for approval, as the rest of the carousel is photos.', layered: 'An AI photo-style picture failed its check for people, signs or places, so a simple drawing was made instead. It waits for approval, as the rest of the carousel is photos.' },
  { code: 'photo_style_picture_illustrated', painted: 'An AI photo-style picture failed its check for people, signs or places, so an illustration was drawn instead.', layered: 'An AI photo-style picture failed its check for people, signs or places, so an illustration was drawn instead.' },
  { code: 'generated_figure_refused', painted: 'A drawn picture showed a person, so it was dropped.', layered: 'A drawn picture showed a person, so it was dropped and the slide is text only.' },
  { code: 'generated_figure_redraw_failed', painted: 'A drawn picture showed a person and could not be redrawn without one, so it was dropped.', layered: 'A drawn picture showed a person and could not be redrawn without one, so the slide is text only.' },
  { code: 'content_picture_out_of_time', painted: 'There was not enough time left to draw a picture for it.', layered: 'There was not enough time left to draw a picture for it, so the slide is text only.' },
  { code: 'no_real_photo_artwork_chosen', painted: 'Artwork was drawn instead, as chosen for this piece.', layered: 'Artwork was drawn instead, as chosen for this piece.' },
  { code: 'photo_desk_no_photo_artwork', painted: 'The style set’s kind of artwork was drawn instead.', layered: 'The style set’s kind of artwork was drawn instead.' },
  { code: 'html_fallback', painted: 'The slide was set in the brand template without a photo.', layered: 'The slide was set in the brand template without a photo.' },
  { code: 'deck_no_picture', painted: 'No photo passed and no picture could be drawn in time, so the slide shows its words on the brand colour.', layered: 'No photo passed and no picture could be drawn in time, so the slide shows its words on the brand colour.' },
]
/** No note: what each renderer does with a slide that has no photo. */
const INSTEAD_DEFAULT = {
  painted: 'It was painted from the style set without a real photo.',
  drawn: 'A picture was drawn instead.',
  textOnly: 'The slide is text only.',
}

/** "Illustrations only": no photo was looked for, whatever the main code says. */
const ILLUSTRATIONS_BY_REQUEST = 'illustrations_by_request'

/** ENG-1358 — the reviewer's note on a slide whose shipped picture is a photo-style AI picture. */
export const AI_PHOTO_STYLE_PICTURE_NOTE = 'AI-generated picture (photo style)'
/** ENG-1358 — what such a slide got instead of a real photo. */
const AI_PHOTO_STYLE_INSTEAD = `${AI_PHOTO_STYLE_PICTURE_NOTE}: made by AI with no people, writing or real places, and the caption says some images are AI-generated.`

const MAX_REFUSALS = 3

/** ENG-2326 — the slide shows the brand's own saved product photo, or a picture painted from it. */
const BRAND_PRODUCT_REASON = 'brand_product_photo' satisfies MainReasonCode
/** ENG-2326 — a found photo was left off: it shows another company's product. */
const OTHER_PRODUCT_DROPPED = 'other_product_photo_dropped'

/** ENG-2326 — the photo itself is on the slide, or a picture AI painted or drew from it. A painted slide whose record does not say is never called a photo. */
function brandProductShown(slide: SlideRecord): 'photo' | 'painted' | 'drawn' {
  if (!slide.painted) return 'photo'
  if (slide.aiPhotoStyle) return 'painted'
  return slide.brandProduct?.shown === 'photo' ? 'photo' : slide.brandProduct?.shown === 'painted' ? 'painted' : 'drawn'
}
const BRAND_PRODUCT_MADE = {
  photo: '',
  painted: ' AI painted the picture from that photo, and the caption says some images are AI-generated.',
  drawn: ' AI drew the picture from that photo; it is not the photo itself.',
} as const

/** ENG-2326 — which product the picture shows, how it was made, and why this slide. */
function brandProductWhy(slide: SlideRecord): string {
  const product = slide.brandProduct?.product ? ` It shows: ${slide.brandProduct.product}.` : ''
  const why = slide.brandProduct?.why ? ` Why this slide: ${slide.brandProduct.why.replace(/\.$/, '')}.` : ''
  const made = BRAND_PRODUCT_MADE[brandProductShown(slide)]
  return `${MAIN_REASON_TEXT[BRAND_PRODUCT_REASON]}${product}${why}${made}`
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.hostname.replace(/^www\./i, '') : ''
  } catch {
    return ''
  }
}

function httpUrl(value: unknown): string | undefined {
  const url = text(value)
  return url && hostOf(url) ? url : undefined
}

/** ENG-2401 — the caption's reading of a credit (`creditedOutlet`), so an older record's headline never names the outlet. */
function outletOf(credit: string, url: string | undefined, deskOutlet: string): string {
  return (creditedOutlet(credit) || creditedOutlet(deskOutlet) || (url ? hostOf(url) : '')).replace(/^www\./i, '').slice(0, 80)
}

function isMainReason(code: string): code is MainReasonCode {
  return Object.prototype.hasOwnProperty.call(MAIN_REASON_TEXT, code)
}

function isRefusal(code: string): code is GateRefusalCode | PhotoDeskCheck {
  return Object.prototype.hasOwnProperty.call(REFUSAL_TEXT, code)
}

/** "a or b", "a, b, or c" — the serial comma keeps "a watermark or logo" from running into the next. */
function joinOr(phrases: string[]): string {
  if (phrases.length <= 1) return phrases[0] ?? ''
  if (phrases.length === 2) return `${phrases[0]} or ${phrases[1]}`
  return `${phrases.slice(0, -1).join(', ')}, or ${phrases[phrases.length - 1]}`
}

function joinAnd(phrases: string[]): string {
  if (phrases.length <= 1) return phrases[0] ?? ''
  return `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`
}

/** One slide, read the same way from either snapshot shape. */
interface SlideRecord {
  position: number
  painted: boolean
  assetType: string
  reasonCode: string
  /** Every note on the slide and its picture (match codes, review codes). */
  codes: string[]
  sourceUrl?: string
  credit: string
  rendered: boolean
  /** ENG-2326 — the brand's own product this slide shows, and why (painted snapshots). */
  brandProduct?: { product: string; why: string; shown: string }
  redrawFrom?: { url?: string; credit: string }
  /** The photo desk's record — painted snapshots only; the layered snapshot does not keep it. */
  desk: Record<string, unknown>
  /** ENG-1358 — the slide ships a photo-style AI picture (`slideShipsAiPhotoStylePicture`). */
  aiPhotoStyle: boolean
  /** ENG-1893 — where the further panel photos came from (painted snapshots only). */
  extraPhotos: Array<{ outlet: string; url?: string }>
  /** ENG-2447 — the slide's picture was edited on request (its record carries the edit's people check). */
  edited: boolean
}

function readSlide(value: unknown, index: number): SlideRecord | null {
  const slide = record(value)
  const position = typeof slide.position === 'number' ? slide.position : index + 1
  // Layered snapshot (`buildCarouselQaSnapshot`).
  const asset = record(slide.asset)
  if (Object.keys(asset).length > 0) {
    return {
      position,
      painted: false,
      assetType: text(asset.type),
      reasonCode: text(asset.reasonCode),
      codes: strings(slide.reasonCodes),
      sourceUrl: httpUrl(asset.sourceUrl),
      credit: text(asset.credit),
      // `rendered: false` on a photo: the layout had no picture box, so it never reached the slide.
      rendered: asset.rendered !== false,
      desk: {},
      aiPhotoStyle: slideShipsAiPhotoStylePicture(value),
      extraPhotos: [],
      edited: slide.edit_people_check !== undefined,
    }
  }
  // Painted snapshot (`render-ai-reference-carousel`).
  const content = record(slide.content_asset)
  if (Object.keys(content).length === 0) return null
  const redraw = record(content.redraw_source)
  return {
    position,
    painted: true,
    assetType: text(content.asset_type),
    reasonCode: text(content.reason_code),
    codes: [...strings(content.reason_codes), ...strings(slide.reason_codes)],
    sourceUrl: httpUrl(content.source_url),
    credit: text(content.credit),
    // `rendered: false` on a product photo: the template page had no picture box for it (ENG-2326).
    rendered: content.reason_code !== BRAND_PRODUCT_REASON || content.rendered !== false,
    ...(Object.keys(record(content.brand_product)).length > 0
      ? { brandProduct: { product: text(record(content.brand_product).product), why: text(record(content.brand_product).why), shown: text(record(content.brand_product).shown) } }
      : {}),
    redrawFrom: Object.keys(redraw).length > 0
      ? { url: httpUrl(redraw.source_url), credit: text(redraw.credit) }
      : undefined,
    desk: record(slide.photo_desk),
    aiPhotoStyle: slideShipsAiPhotoStylePicture(value),
    // ENG-1893 — the further photos the composite placed in the slide's other panels.
    extraPhotos: (Array.isArray(content.extra_photos) ? content.extra_photos : []).map((entry) => {
      const extra = record(entry)
      const url = httpUrl(extra.source_url)
      return { outlet: outletOf(text(extra.credit), url, '') || 'web', ...(url ? { url } : {}) }
    }),
    edited: slide.edit_people_check !== undefined,
  }
}

const CLEANED_CODES = new Set(['photo_cleaned_by_ai', 'photo_upscaled_by_ai'])
/** The codes of a slide that shipped text only (no picture): `no_real_photo_text_only` and the painter's own three. */
const TEXT_ONLY_CODES = new Set(['no_real_photo_text_only', 'painted_photoreal_text_only', 'photo_style_unread_text_only', 'style_text_only_slide'])

/** ENG-2447 — the tag a slide's picture carries in review, from its outcome and its record. PURE. */
function pictureTag(slide: SlideRecord, outcome: SlidePhotoOutcome): SlidePictureTag | undefined {
  if (outcome === 'no_picture_by_design') return undefined
  // Review of #2887 — the brand's product painted from its own photo is painted from a photo; an AI picture stays "AI"
  // though it was edited since.
  if (slide.reasonCode === BRAND_PRODUCT_REASON && outcome !== 'photo') return 'painted_from_photo'
  if (outcome === 'ai_photo_style') return 'ai'
  if (slide.edited) return 'edited'
  if (outcome === 'photo') return slide.codes.some((code) => CLEANED_CODES.has(code)) ? 'cleaned' : 'real'
  if (outcome === 'photo_redrawn') return 'painted_from_photo'
  // A slide that shipped with no picture at all (text only) is tagged nothing.
  if (outcome === 'no_photo' && slide.codes.some((code) => TEXT_ONLY_CODES.has(code))) return undefined
  return 'ai'
}

/** ENG-2447 — the runner-up photos the desk kept on a placed slide's record. PURE. */
function runnerUpsOf(desk: Record<string, unknown>): SlideRunnerUp[] {
  if (desk.outcome !== 'placed' || !Array.isArray(desk.runner_ups)) return []
  return desk.runner_ups.flatMap((entry) => {
    const runnerUp = record(entry)
    // Review of #2887 — https only, as the swap route takes it (and an http preview is blocked on the page).
    const imageUrl = httpUrl(runnerUp.image_url)?.startsWith('https://') ? httpUrl(runnerUp.image_url) : undefined
    const url = httpUrl(runnerUp.source_url)
    const candidateId = text(runnerUp.candidate_id)
    if (!imageUrl || !candidateId) return []
    return [{ candidateId, imageUrl, outlet: outletOf(text(runnerUp.credit), url, text(runnerUp.outlet)) || 'web', ...(url ? { url } : {}) }]
  }).slice(0, 3)
}

type GateVerdict = { passed: boolean; codes: string[] }

/**
 * The subject gate's verdict for each slide, by position — but only from a render that is the one
 * shipping. A one-slide redo (`regenerate-slide`) rewrites `carousel_copy`'s snapshot without a new
 * variant, so the selected variant's gate record can describe an older render: then its snapshot no
 * longer matches the one on `carousel_copy`, and no gate reason is used at all.
 */
function gateByPosition(
  shippingSnapshot: Record<string, unknown>,
  selected: { qaSnapshot?: unknown; renderMetadata?: unknown } | undefined,
): Map<number, GateVerdict> {
  const out = new Map<number, GateVerdict>()
  if (!selected || JSON.stringify(selected.qaSnapshot ?? null) !== JSON.stringify(shippingSnapshot)) return out
  const manifest = record(record(selected.renderMetadata).semantic_image_assignments)
  for (const entry of Array.isArray(manifest.assignments) ? manifest.assignments : []) {
    const row = record(entry)
    if (typeof row.position !== 'number') continue
    const gate = record(row.gate)
    if (Object.keys(gate).length === 0) continue
    out.set(row.position, { passed: gate.passed === true, codes: strings(gate.reasonCodes) })
  }
  return out
}

/**
 * ENG-2456 — why the right-person check refused a photo (`person_check` on a refused photo), in place of the plain
 * "did not show the right person": each completes "the photos found …".
 */
const PERSON_CHECK_TEXT: Record<string, string> = {
  page_text_does_not_name_person: 'were on pages that do not name the person',
  matcher_does_not_confirm_person: 'were not recognised as the person named',
}

function refusalPhrases(slide: SlideRecord, gateCodes: string[]): string[] {
  const deskRejected = slide.desk.outcome === 'no_photo_passed' && Array.isArray(slide.desk.rejected)
    ? slide.desk.rejected.flatMap((entry) => {
        const row = record(entry)
        const person = typeof row.person_check === 'string' ? PERSON_CHECK_TEXT[row.person_check] : undefined
        return strings(row.failed).map((code) => (code === 'right_person' && person ? { phrase: person } : code))
      })
    : []
  const phrases: string[] = []
  for (const code of [...gateCodes, ...deskRejected]) {
    const phrase = typeof code === 'string' ? (isRefusal(code) ? REFUSAL_TEXT[code] : undefined) : code.phrase
    if (phrase && !phrases.includes(phrase)) phrases.push(phrase)
  }
  return phrases.slice(0, MAX_REFUSALS)
}

function photoWhy(slide: SlideRecord, gate: GateVerdict | undefined): string {
  const origin = MAIN_REASON_TEXT[slide.reasonCode as MainReasonCode] ?? 'A real photo.'
  const picks = Array.from(new Set(slide.codes.filter((code) => PICK_TEXT[code]).map((code) => PICK_TEXT[code])))
  const sentences = [origin]
  if (picks.length > 0) sentences.push(`Picked because it ${joinAnd(picks.slice(0, 3))}.`)
  if (slide.desk.outcome === 'placed') {
    if (slide.desk.operator_supplied === true) {
      sentences.push('Supplied for this piece, so the photo checks did not rule on it.')
    } else if (strings(slide.desk.failed_checks).length === 0) {
      sentences.push('It passed the photo checks: big and sharp enough, no watermark, and it matched the slide.')
    }
  }
  // A supplied photo is never gated; its slide's verdict can be a refusal of OTHER candidates.
  const caveat = slide.codes.map((code) => CAVEAT_TEXT[code]).find(Boolean)
    ?? (gate && !gate.passed && slide.reasonCode !== 'operator_upload_selected' ? PLACED_DESPITE_GATE : undefined)
  if (caveat) sentences.push(caveat)
  return sentences.join(' ')
}

function noPhotoWhy(slide: SlideRecord, gateCodes: string[]): string {
  if (slide.codes.includes(ILLUSTRATIONS_BY_REQUEST) && slide.assetType === 'ai_fallback') {
    return 'No photo looked for: the request asked for illustrations only, so a picture was drawn.'
  }
  const refusals = refusalPhrases(slide, gateCodes)
  const main = slide.codes.includes(OTHER_PRODUCT_DROPPED)
    ? 'No photo used: the photo found showed another company’s product.'
    : refusals.length > 0
    ? `No photo passed: the photos found ${joinOr(refusals)}.`
    : isMainReason(slide.reasonCode)
      ? MAIN_REASON_TEXT[slide.reasonCode]
      : 'No photo passed the checks for this slide.'
  const note = INSTEAD_TEXT.find(({ code }) => slide.codes.includes(code))
  // ENG-1358 — a photo-style AI picture shipped: that is what the slide got, whatever the desk's note says.
  // ENG-2231 — unless it is an AI image of a named real person: "no people" would be false there.
  const instead = note?.code === AI_PERSON_LIKENESS_CODE
    ? (slide.painted ? note.painted : note.layered)
    // ENG-2231 PR B — the models refused the person: say so, then what the slide got instead.
    : note?.code === AI_PERSON_LIKENESS_REFUSED_CODE && slide.aiPhotoStyle
    ? `${slide.painted ? note.painted : note.layered} ${AI_PHOTO_STYLE_INSTEAD}`
    : slide.aiPhotoStyle
    ? AI_PHOTO_STYLE_INSTEAD
    : note
    ? (slide.painted ? note.painted : note.layered)
    : slide.painted
      ? INSTEAD_DEFAULT.painted
      : slide.assetType === 'ai_fallback' ? INSTEAD_DEFAULT.drawn : INSTEAD_DEFAULT.textOnly
  return `${main} ${instead}`
}

/**
 * One line per slide of the carousel that ships: where its photo came from and why, or why it has
 * none. Empty when the piece has no render snapshot (not a carousel, or never rendered).
 *
 * @param carouselCopy `content_outputs.carousel_copy` — its `render_metadata.qa_snapshot` is the
 *   shipping render's.
 * @param selected the SELECTED variant (its snapshot and `render_metadata`), for the gate's verdicts.
 */
export function slidePhotoReasons(
  carouselCopy: unknown,
  selected?: { qaSnapshot?: unknown; renderMetadata?: unknown },
): SlidePhotoReason[] {
  const snapshot = record(record(record(carouselCopy).render_metadata).qa_snapshot)
  const slides = Array.isArray(snapshot.slides) ? snapshot.slides : []
  const gates = gateByPosition(snapshot, selected)
  const out: SlidePhotoReason[] = []
  const noteNotFollowed = new Set<number>()
  const records = new Map<number, SlideRecord>()
  slides.forEach((value, index) => {
    const slide = readSlide(value, index)
    if (!slide) return
    if (slide.codes.includes(PHOTO_NOTE_NOT_FOLLOWED_CODE)) noteNotFollowed.add(slide.position)
    records.set(slide.position, slide)
    const gate = gates.get(slide.position)

    // ENG-2326 — first: the picture is the brand's own product, painted from its photo or the photo itself.
    if (slide.reasonCode === BRAND_PRODUCT_REASON && slide.assetType === 'real_photo' && slide.rendered) {
      out.push({ position: slide.position, outcome: ({ photo: 'photo', painted: 'ai_photo_style', drawn: 'no_photo' } as const)[brandProductShown(slide)], why: brandProductWhy(slide) })
      return
    }
    // ENG-2446 — a likeness drawn from the person's real photo (its AI caption line aside) is a drawing from that photo.
    if (slide.reasonCode === REDRAWN_REASON) {
      const url = slide.redrawFrom?.url
      out.push({
        position: slide.position,
        outcome: 'photo_redrawn',
        from: { outlet: outletOf(slide.redrawFrom?.credit ?? '', url, '') || 'web', ...(url ? { url } : {}) },
        why: MAIN_REASON_TEXT[REDRAWN_REASON],
      })
      return
    }
    // ENG-1358 — the picture that ships is a photo-style AI picture: labelled so, whatever else the record says.
    if (slide.aiPhotoStyle) {
      out.push({ position: slide.position, outcome: 'ai_photo_style', why: noPhotoWhy(slide, gate && !gate.passed ? gate.codes : []) })
      return
    }
    if (slide.reasonCode === 'layout_has_no_picture') {
      out.push({ position: slide.position, outcome: 'no_picture_by_design', why: MAIN_REASON_TEXT.layout_has_no_picture })
      return
    }
    if (slide.assetType === 'real_photo' && isMainReason(slide.reasonCode) && PHOTO_REASONS.has(slide.reasonCode)) {
      if (!slide.rendered) {
        out.push({ position: slide.position, outcome: 'no_picture_by_design', why: MAIN_REASON_TEXT.layout_has_no_picture })
        return
      }
      const url = slide.sourceUrl ?? httpUrl(slide.desk.source_url)
      // A photo supplied for the piece has no outlet to credit (its credit reads "Operator-supplied photo").
      const supplied = slide.reasonCode === 'operator_upload_selected'
      out.push({
        position: slide.position,
        outcome: 'photo',
        ...(supplied ? {} : { from: { outlet: outletOf(slide.credit, url, text(slide.desk.outlet)) || 'web', ...(url ? { url } : {}) } }),
        ...(slide.extraPhotos.length ? { alsoFrom: slide.extraPhotos } : {}),
        why: slide.extraPhotos.length
          ? `${photoWhy(slide, gate)} ${slide.extraPhotos.length === 1 ? 'Its other panel shows a second photo' : `Its other ${slide.extraPhotos.length} panels show further photos`} that passed the same checks for this slide.`
          : photoWhy(slide, gate),
      })
      return
    }
    out.push({
      position: slide.position,
      outcome: 'no_photo',
      why: noPhotoWhy(slide, gate && !gate.passed ? gate.codes : []),
    })
  })
  return out
    .map((reason) => (noteNotFollowed.has(reason.position)
      ? { ...reason, why: `${reason.why} ${reason.outcome === 'no_picture_by_design' ? PHOTO_NOTE_NO_PICTURE_TEXT : PHOTO_NOTE_NOT_FOLLOWED_TEXT}` }
      : reason))
    .map((reason) => {
      const slide = records.get(reason.position)
      const tag = slide ? pictureTag(slide, reason.outcome) : undefined
      const runnerUps = slide && reason.outcome === 'photo' ? runnerUpsOf(slide.desk) : []
      return { ...reason, ...(tag ? { tag } : {}), ...(runnerUps.length > 0 ? { runnerUps } : {}) }
    })
    .sort((a, b) => a.position - b.position)
}
