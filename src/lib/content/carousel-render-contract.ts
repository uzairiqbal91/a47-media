export const CAROUSEL_RENDER_WIDTH = 1080 as const
/**
 * New carousel renders are 4:5, the same frame Instagram shows in the feed (1080x1350).
 * A slide this size is not cropped again at post time. GPT Image still paints 3:4 and the
 * renderer centre-crops that paint down to this frame.
 */
export const CAROUSEL_RENDER_HEIGHT = 1350 as const
/** The shape new renders ask the painters for. Matches the canvas above. */
export const CAROUSEL_ASPECT_RATIO = '4:5' as const
/**
 * Slides painted while the default was 3:4 (ENG-1591). Those drafts stay this tall.
 * Posting still centre-crops them to the feed frame. Do not rewrite their stored size.
 */
export const CAROUSEL_3_4_RENDER_HEIGHT = 1440 as const
/**
 * Rows that saved no size were painted on the 4:5 canvas, and the type minimums are measured
 * against it. Same number as {@link CAROUSEL_RENDER_HEIGHT}.
 */
export const LEGACY_CAROUSEL_RENDER_HEIGHT = 1350 as const

/**
 * The two frames a carousel slide is: the new 4:5, or a stored 3:4 deck.
 * An equal distance keeps 4:5.
 */
export function snapCarouselFrameHeight(height: number): number {
  const shapes = [CAROUSEL_RENDER_HEIGHT, CAROUSEL_3_4_RENDER_HEIGHT]
  return shapes.reduce((best, candidate) =>
    Math.abs(height - candidate) < Math.abs(height - best) ? candidate : best)
}

/** True when a stored canvas is already the feed frame. An unknown or 3:4 size is not. */
export function carouselCanvasMatchesFeedFrame(width: number, height: number): boolean {
  if (!(width > 0) || !(height > 0)) return false
  const target = CAROUSEL_RENDER_WIDTH / CAROUSEL_RENDER_HEIGHT
  return Math.abs(width / height - target) <= 0.015
}

export type CarouselSlideKind = 'cover' | 'news' | 'receipt' | 'decode' | 'close'
export type CarouselAssetType = 'real_photo' | 'ai_fallback' | 'typographic_fallback'

/** ENG-1358 — the photo-style story picture check's verdict (`asset.photoStyleCheck`). */
export interface PhotoStylePictureCheck {
  status: 'clear' | 'flagged' | 'unread'
  /** What it showed that a photo-style picture may not: `people`, `writing` (ENG-2233; `signage`, `buildings` on older records). */
  flags?: string[]
  /** ENG-2233 — clear, and it shows a real-looking named place or a thing's own mark (an AI picture of a named thing). */
  named?: true
  /** Why it could not be read (no time, no answer, a reply that did not say). */
  reason?: string
}

export interface CarouselSlideAssetDecision {
  assetType: CarouselAssetType
  /**
   * ENG-476 — the MEDIUM a generated image was asked for. Present only on `ai_fallback`.
   *
   * `assetType` says the image was generated; this says what it was generated AS. The two are not
   * interchangeable: a synthetic photograph filling a gap in the evidence is the thing this ticket
   * exists to stop, while an illustration of the same subject is ordinary editorial practice.
   * Recorded so the difference is measurable rather than assumed, and so a reviewer can label the
   * slide honestly. ENG-1358 (Andre, 20 Oct) — `photographic`: a photo-style AI picture of objects,
   * materials or nature with no people, writing or real places; the caption then says some images are
   * AI-generated (`photo-credits.ts`).
   */
  imageRegister?: 'illustration' | 'photographic'
  /**
   * ENG-476 — how many researched photo candidates the matcher had when this slide fell back.
   * Distinguishes "pool empty" from "pool had N options and none fitted". Present on fallbacks;
   * absent when a real photo won the slide.
   */
  candidateCount?: number
  reasonCode:
    | 'operator_source_primary_image'
    | 'verified_source_relevant_image'
    // ENG-757 C — the photo came from the web photo search, not a cited source. ENG-845: credited
    // in the post caption (`credit`), never on the slide.
    | 'web_search_relevant_image'
    | 'operator_upload_selected'
    // ENG-2326 — the brand's own saved product photo, on a slide that shows its product.
    | 'brand_product_photo'
    | 'no_eligible_real_image'
    // ENG-762 — the slide's layout has no picture box (a text card on plain background), so no
    // photo was tried and no picture generated. Not a failure; nothing to review for it.
    | 'layout_has_no_picture'
    | 'no_semantic_image_match'
    | 'vision_matcher_unavailable'
    | 'research_source_limit_exhausted'
    | 'real_image_fetch_failed'
    | 'rights_review_required'
    | 'ai_generation_failed'
    // ENG-409 — the subject/event gate refused every candidate for this slide.
    | 'exact_person_photo_unavailable'
    | 'exact_event_photo_unavailable'
  sourceUrl?: string
  credit?: string
  candidateId?: string
  matchScore?: number
  reasonCodes?: string[]
  rationale?: string
  matcherModel?: string
  /** Subject-gate verdict for the candidate that won this slide, or for why none did. */
  subjectGate?: { kind: string; passed: boolean; reasonCodes: string[] }
  /**
   * ENG-720 — the slide's subject requirement kind, on the asset so the whole-slide prompt can
   * key its figure ban on the CONDITION (a named-person slide) rather than on one outcome of it.
   * Present on generated and typographic fallbacks; a real photo carries `subjectGate` instead.
   */
  subjectKind?: CarouselSubjectKind
  /** Sanitized record of the references actually carried into the image model. */
  referenceTrace?: Array<{ index: number; label?: string; host?: string; status: string; reason?: string }>
  generationModel?: string
  generationPrompt?: string
  fellBackFrom?: Array<{ model: string; error: string }>
  /**
   * ENG-720 — the figure check run on a named-person slide's generated picture. `figure` means the
   * picture was refused and the slide went text-only (`reasonCodes` carries
   * `generated_figure_refused`); `unavailable` means the check could not run and the picture was
   * let through, which is a fact for the record, not a pass.
   */
  figureCheck?: GeneratedFigureCheck
  /**
   * ENG-1358 — the check every photo-style story picture gets before it ships (the ENG-985 probe:
   * people, signs or written text, buildings or places). `clear` shipped it; `flagged` or `unread`
   * sent it back to be drawn as an illustration.
   */
  photoStyleCheck?: PhotoStylePictureCheck
  /**
   * ENG-723 — why this generated picture was held to the no-figure rule. `slide`: the slide itself
   * names a person. `piece`: the slide is generic ("the minister", "he") but the PIECE names a
   * person, so a figure here would read as that person. Measured 20 Sept: 248 such slides in 14
   * days had an AI picture with no rule at all.
   */
  figureBan?: 'slide' | 'piece'
  /**
   * ENG-2231 (Andre, 22 Nov) — the slide's words, or an editor's picture note, name these real people and no real
   * photo of them was found: the picture shows them, photo-real on a photographic deck, drawn in the deck's style
   * on a drawn one. Set beside `figureBan` (which still keeps an unchecked stock photo off the slide); the figure
   * ban itself stands down (`isNamedPersonSlideAsset`). The slide carries `ai_person_likeness`, a publish hold.
   */
  personLikeness?: {
    names: string[]
    depiction: import('@/lib/content/no-photo-picture-subject').PersonLikenessDepiction
    /**
     * ENG-2446 — a real photo of the person the render found (never placed): a slide the painter reads as drawn draws
     * them from it, so the drawing looks like them.
     */
    photo?: import('@/lib/content/carousel-likeness-reference').LikenessPhoto
  }
  /**
   * ENG-2231 (closing-slide gap) — the render checked this slide's editor picture note for real people (and set
   * `personLikeness`, or the figure ban and its hold, from it). A painter hands a picture note on only to a slide
   * carrying this, so a path that skipped the check can never paint an unheld real person from a note.
   */
  pictureNoteChecked?: true
  /**
   * ENG-2231 PR B — the likeness was refused by its image model and made by a second one (the one exception to
   * "a refusal is never shopped to another vendor"). Recording only.
   */
  likenessModelFallback?: import('@/lib/ai/likeness-second-model').LikenessModelFallback
  /**
   * ENG-825 — why a generated content picture failed (`reasonCode: 'ai_generation_failed'`): the
   * error class, a short sanitized detail, and the provider/model whose failure decided it. The
   * class is also in `reasonCodes` as `picture_failed_<class>`. Recording only.
   */
  pictureFailure?: import('@/lib/ai/image-failure-class').PictureFailure
  /**
   * ENG-891 — the photo desk's record for a slide it chose a photo for: the photo it placed (source,
   * outlet, scores, the checks it passed) or why none passed. Present only where the desk ran.
   */
  photoDesk?: import('@/lib/content/carousel-photo-desk').PhotoDeskRecord
  /**
   * ENG-1893 — a slide whose reference shows several photographs (a 3-panel stack) takes a DIFFERENT
   * real photo in each panel: these are the photos for panels 2..n, in order, each passed by the desk
   * for this slide and shown on no other slide. The main photo (`candidateId`, `resolvedImageUrl`)
   * stays panel 1, so a reader that ignores this field still gets the slide it always did. With none,
   * the main photo repeats in every panel. Their pixels are `CarouselRenderSlide.extraResolvedImageUrls`.
   */
  extraPhotos?: CarouselExtraPhoto[]
  /**
   * ENG-2326 — the slide's picture is the brand's own saved product photo (`brand-product-pictures.ts`): which saved
   * photo, what it shows, why this slide, and the words printed on the product. `use`: `reference` — the painter
   * paints the product from it; `photo` — the photo itself is placed (a window, a real-photo deck, the layered page).
   */
  brandProduct?: {
    assetId: string
    product: string
    why: string
    labelWords?: string[]
    visibleParts?: string[]
    use: 'reference' | 'photo'
    /** ENG-2421 — the slide's words are about something else (a step, a tool, a place): that is the scene, with the product in frame. */
    scene?: true
    /**
     * ENG-2421 (Andre, 27 Nov) — the part its words are about that the saved photo does not show (a chug lid, a straw
     * lid): the WHOLE product from the photo, framed or angled toward it, never a separate made-up part.
     */
    focus?: string
    /**
     * ENG-2330 (Andre, 27 Nov) — other items of the brand its words name that no saved photo shows ("Camp Mug"): left out
     * of the picture, which shows only the photo's product. Never invented.
     */
    without?: string[]
  }
}

/** ENG-1893 — one further photo of a several-panel slide (`CarouselSlideAssetDecision.extraPhotos`). */
export interface CarouselExtraPhoto {
  /** The candidate's own image address (what an export re-fetches). */
  imageUrl: string
  sourceUrl: string
  credit?: string
  candidateId: string
  /** Found by the web photo search: the caption credits its site (ENG-845). */
  web?: true
}

/**
 * ENG-720 — is this slide about a named person with no verified photograph of them? The one
 * predicate both painters key their figure ban on. A real photograph of the person is never a
 * named-person gap, whatever its gate says.
 */
export function isNamedPersonSlideAsset(asset: CarouselSlideAssetDecision | undefined): boolean {
  if (!asset || asset.assetType === 'real_photo') return false
  // ENG-2231 — a slide showing the person's likeness on purpose has no figure ban: its picture IS the person.
  if (personLikenessOf(asset)) return false
  // ENG-889 — the render decides the ban (a CONFIRMED person) and records it as `figureBan` on every
  // asset it builds. The subject kind and `exact_person_photo_unavailable` no longer decide it: both
  // follow the photo gate's wider "might be a person", which includes the unsure.
  return asset.figureBan === 'slide' || asset.figureBan === 'piece'
}

/**
 * ENG-2231 (closing-slide gap) — may a painter use this slide's editor picture note as its picture? Only when the
 * render checked the note for real people on this slide (`pictureNoteChecked`, or a likeness it decided).
 */
export function pictureNoteCleared(asset: CarouselSlideAssetDecision | undefined): boolean {
  return Boolean(asset && (asset.pictureNoteChecked === true || personLikenessOf(asset)))
}

/**
 * ENG-2231 — the likeness this slide's picture shows, when it shows one (a real person no real photo was found
 * for, named by the slide's words or an editor's note); else undefined.
 */
export function personLikenessOf(asset: CarouselSlideAssetDecision | undefined): CarouselSlideAssetDecision['personLikeness'] {
  if (!asset || asset.assetType === 'real_photo') return undefined
  const likeness = asset.personLikeness
  return likeness && Array.isArray(likeness.names) && likeness.names.some((name) => typeof name === 'string' && name.trim())
    ? likeness
    : undefined
}

export interface CarouselRenderTheme {
  background: string
  surface: string
  foreground: string
  muted: string
  accent: string
  /** Winning source for each semantic role, exposed in render details for debugging. */
  colorProvenance?: Partial<Record<
    import('@/lib/brand/brand-color-overrides').BrandColorRole,
    import('@/lib/brand/brand-color-overrides').BrandColorSource
  >>
  headingFont: string
  headingFontCategory?: 'sans' | 'condensed_sans' | 'serif' | 'monospace'
  headingFontDataUrl?: string
  headingFontResolvedName?: string
  headingFontResolvedFile?: string
  headingFontMatched?: boolean
  headingFontWeight?: number
  headingFontVariable?: boolean
  bodyFont: string
  bodyFontDataUrl?: string
  bodyFontWeight?: number
  bodyFontVariable?: boolean
  bodyBoldFontDataUrl?: string
  bodyBoldFontWeight?: number
  bodyBoldFontVariable?: boolean
  accentFont?: string
  accentFontDataUrl?: string
  accentFontWeight?: number
  accentFontVariable?: boolean
  fontProvenance?: Partial<Record<'heading' | 'body' | 'bodyBold' | 'accent', CarouselFontProvenance>>
  brandName: string
  brandMarkUrl?: string
  /** Durable private-storage identity used by server-side exports after signed display URLs expire. */
  brandMarkStoragePath?: string
  /**
   * ENG-979 — `brandMarkUrl` is the logo the operator attached for this piece, not the brand kit's.
   * The painter never paints it: the exact file is stamped wherever the deck shows a logo.
   */
  operatorLogo?: boolean
  /**
   * ENG-979 follow-up — the operator asked for the logo on every slide (`FormatIntent.logoEverySlide`):
   * a painted slide whose style has no logo spot gets a stamped corner logo (`withLogoOnEverySlide`).
   */
  logoEverySlide?: boolean
  /** ENG-803 — the brand's own logo position and size; when set it wins over the reference's slot. */
  logoPlacement?: LogoPlacement | null
}

export interface CarouselFontProvenance {
  family: string
  file: string
  weight: number
  style: string
  source: 'workspace_upload' | 'system_catalog' | 'bundled'
  selectionSource: 'manual' | 'detector' | 'fallback' | 'uploaded_match' | 'bundled_fallback'
  confidence: number | null
  exact: boolean
  fallbackReason?: string
  variable?: boolean
  /** ENG-1796 — a font the brand saved for this role, never a guess; the painter is told to use it. */
  chosen?: boolean
}

export interface CarouselRenderSlide {
  position: number
  kind: CarouselSlideKind
  eyebrow?: string
  dateLabel?: string
  headline: string
  highlightPhrase?: string
  body?: string
  /** ENG-762 — the slide's second text block (panel rows, a title line); only where the reference has one. */
  secondaryBody?: string
  attribution?: string
  sourceLine?: string
  resolvedImageUrl?: string
  /**
   * ENG-1893 — the pixels of `asset.extraPhotos`, in the same order (a data URI each on a render, the
   * stored address on a `stored_only` replay).
   */
  extraResolvedImageUrls?: string[]
  styleArchetypeId?: string
  styleArchetypeRole?: import('@/lib/content/carousel-style-profile').CarouselArchetypeRole
  styleArchetypeReason?: string
  /**
   * ENG-2060 — the position of the STYLE reference this slide was painted from (its manifest). A
   * template rescue sets it so the slide is drawn from that same reference
   * (`resolveCarouselReferenceEntry`), not one re-picked by slide class. Absent everywhere else.
   */
  routedReferencePosition?: number
  /**
   * ENG-1539 — a video page inside a carousel. The Instagram zone then keeps the bottom 120 px
   * clear for the mute button and tag icons. Absent on an image slide.
   */
  videoSlide?: boolean
  /**
   * ENG-995 — the deck's closing call to action (the brand end card, or the style's own CTA closer:
   * `isCarouselEndCardSlide` on the stored copy meaning), never a story slide on a closer's layout.
   */
  endCard?: true
  /**
   * ENG-2330 — with `endCard`: the closing slide of a product brand's deck, the product's name as its words. Its picture
   * is the brand's own saved product photo (`asset.brandProduct`), matched when the deck was written; that photo gone
   * since, it has no picture at all and is held for a person.
   */
  productClose?: true
  /** ENG-2330 — a product brand's last slide that closes on no card: a story slide's layout (`resolveCarouselReferenceEntry`). */
  endsOnStory?: true
  asset: CarouselSlideAssetDecision
}

export interface CarouselRenderInput {
  runId: string
  contentOutputId: string
  width: typeof CAROUSEL_RENDER_WIDTH
  /** CAROUSEL_RENDER_HEIGHT for a new render. An export of a deck painted 3:4 describes its 1440 slides. */
  height: number
  theme: CarouselRenderTheme
  styleProfile: CarouselStyleProfile
  /**
   * True when the operator attached a reference image for this piece. The brand's saved look has
   * already stood down by this point (neutral style profile, no brand reference images); this flag
   * is what stops the PROMPT from re-asserting it as authoritative colour and type guidance.
   */
  referenceLed?: boolean
  /**
   * ENG-1890 — with `referenceLed`: the brand kit's own palette (its roles are already on `theme`).
   * The example sets the layout, type and treatment; these are the only colours the slides use.
   * ENG-1893 — also sent WITHOUT `referenceLed` for a look copied from an example in chat (a one-off
   * style set, `style_choice.source = 'chat_reference'`): the set's fonts keep their strength, the
   * colours are still the brand's.
   * Absent when the kit has no colour of its own: the example's colours stay, as before.
   */
  referenceBrandPalette?: string[]
  /**
   * ENG-892 — the client's visual corrections from rejected pieces (`targets ∋ visual`), the run's
   * pinned lessons re-read from the table. The whole-slide painter states them as CLIENT CORRECTIONS.
   */
  lessons?: string[]
  slides: CarouselRenderSlide[]
}

export interface RenderedCarouselSlide {
  position: number
  htmlPath: string
  pngPath: string
  fitScale: number
  headingFontLoaded?: boolean
  bodyFontLoaded?: boolean
  bodyBoldFontLoaded?: boolean
  accentFontLoaded?: boolean
  renderReady?: boolean
  width?: number
  height?: number
  contentBottom?: number
  contentOverflow?: boolean
  imageAssigned?: boolean
  imageRendered?: boolean
  styleArchetypeId?: string
  styleArchetypeRole?: string
  slotMetrics?: Record<string, {
    x: number
    y: number
    width: number
    height: number
    lines: number
    overflow: boolean
    initialFontSizePx?: number
    finalFontSizePx?: number
    minimumFontSizePx?: number
    computedFontFamily?: string
  }>
}
import type { CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import type { GeneratedFigureCheck } from '@/lib/content/generated-figure-check'
import type { CarouselSubjectKind } from '@/lib/content/carousel-subject-requirement'
import type { LogoPlacement } from '@/lib/brand/logo-placement'
