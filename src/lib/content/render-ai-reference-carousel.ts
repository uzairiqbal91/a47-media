import { AI_IMAGE_LABEL_FAILED_CODE, AI_PERSON_LIKENESS_CODE, AI_PICTURE_NAMED_SUBJECT_CODE, PERSON_DRAWN_FROM_PHOTO_CODE, PERSON_SKETCH_KEEP_DRAWN_CLOSING_NOTE, PICTURE_NOTE_PERSON_UNCONFIRMED_CODE, personLikenessClosingNote, personLikenessNames, REQUESTED_PERSON_SKETCH_CODE, subjectShowsPeople } from '@/lib/content/no-photo-picture-subject'
import { composedSlideLabelAvoid, photoStyleLabelApplies, stampAiImageLabel } from '@/lib/content/ai-image-label'
import { planCarouselPictures, type CarouselPicturePlan } from '@/lib/content/carousel-picture-plan'
import { landmarksNamedIn } from '@/lib/content/carousel-landmarks'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { AUTO_GRAPHIC_LADDER, MAX_REFERENCES, MIN_LADDER_RUNG_MS } from '@/lib/ai/graphic-ladder-limits'
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, SOURCE_VIDEO_FRAME_UNCONFIRMED } from '@/lib/content/carousel-subject-requirement'
import { PAGE_PORTRAIT_SECOND_SITE } from '@/lib/content/carousel-image-matcher'
import {
  generateGraphicImage,
  GraphicLadderExhaustedError,
  GraphicModerationError,
  type GraphicImageResult,
} from '@/lib/ai/generate-graphic-image'
import { createReferenceLoadCache } from '@/lib/ai/reference-load-cache'
import { awaitPreparedReferences } from '@/lib/ai/await-prepared-references'
import { graphicLadderReportOf, type GraphicLadderReport } from '@/lib/ai/graphic-ladder-report'
import {
  buildCarouselAiGuidanceContract,
  buildCarouselAiRawReferencePrompt,
  buildCarouselAiReferencePrompt,
  buildCarouselDeckConstants,
  CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION,
  CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
  carouselPaintedCopyFields,
  carouselPaintedCopyLines,
  capHeightFloorPx,
  capHeightPx,
  fontSizeForCapHeightPx,
  NO_PICTURE_CLOSING_NOTE,
  END_CARD_COVER_LOOK_CLOSING_NOTE,
  PRODUCT_NAME_CARD_CLOSING_NOTE,
  productCloseClosingNote,
  END_CARD_SET_ENDING_CLOSING_NOTE,
  referenceTypeSizes,
  routedStylePosition,
  typeSizeRepaintClosingNote,
  hasCopyCorrections,
  paintedCopyCorrections,
  type CarouselAiProviderCanvas,
  type CarouselDeckConstants,
  type CarouselPaintedCopyCorrections,
  type CarouselPhotoPromptRules,
  type CarouselPictureSubject,
  assignRepaintTargets,
  repeatRepaintClosingNote,
  pictureNoteClosingNote,
  plannedPictureClosingNote,
  typefaceRepaintClosingNote,
  legibilityRepaintClosingNote,
  slidePictureSubject,
  paintedLogoArea,
  spilledCopyLines,
  STYLE_TEXT_BLURRED_CLOSING_NOTE,
} from '@/lib/content/carousel-ai-reference-prompt'
import { createReferenceTextMask } from '@/lib/content/carousel-reference-text-mask'
import { FALLBACK_RUNG_RESERVE_MS } from '@/lib/ai/graphic-ladder-limits'
import { AI_PERSON_LIKENESS_REFUSED_CODE, likenessRefusal, likenessRefusalForcedForTests, likenessRefusedWhy, likenessSecondModel, likenessSecondModelFits, LIKENESS_SECOND_MODEL_USAGE_TAG, type LikenessModelFallback } from '@/lib/ai/likeness-second-model'
import { checkGeneratedFigure } from '@/lib/content/generated-figure-check'
import {
  checkGraphicWords,
  PAINTED_LETTERS_MALFORMED_CODE,
  PAINTED_TEXT_CUT_AT_EDGE_CODE,
  PAINTED_TEXT_MISMATCH_CODE,
  PAINTED_TEXT_OUTSIDE_SHAPE_CODE,
  WORD_CHECK_MIN_TIMEOUT_MS,
  WORD_CHECK_TIMEOUT_MS,
  WORD_CHECK_UNAVAILABLE_CODE,
  type GraphicWordCheck,
} from '@/lib/content/graphic-word-check'
import type { GraphicModel } from '@/lib/ai/graphic-ladder-limits'
import {
  findRepeatedCarouselPictures,
  probeCarouselSlideMedia,
  photographicPictureFindings,
  probeCarouselSlideMediaAt,
  repeatsWithoutPairs,
  settleDisputedPictureRepeats,
  slideMediaIsPicture,
  styleSetDrawnByPage,
  type CarouselPictureRepeats,
  type CarouselSlideMediaProbe,
} from '@/lib/content/extract-carousel-media-layer'
import { currentProductView, fallbackProductView, productViewClosingNote } from '@/lib/content/brand-product-views'
import { describeStyleReference } from '@/lib/ai/describe-style-reference'
import { isGptImageModelId } from '@/lib/ai/ai-image-models'
import {
  GPT_IMAGE_PROVIDER_ASPECT,
  projectSafeMarginsOntoProviderCanvas,
  resolveCarouselSafeAreaContract,
  resolveInstagramCarouselSafeZone,
  stampedLogoPlaces,
  type StampedLogoBox,
} from '@/lib/content/carousel-safe-areas'
import {
  auditPaintedText,
  brandJudgeAllowedText,
  brandTextTokens,
  brandTokensFor,
  chooseCarouselCropWindow,
  collectPaintedWords,
  isBrandText,
  isPaintedCopyText,
  PAINTED_MARK_DRIFT_PX,
  paintedCopyVocabulary,
  paintedNumbersNotInCopy,
  copyLinesPaintedTwice,
  copyWordsUnread,
  copyWordsLostInPaste,
  closeUpReadsAs,
  missingAppearancesOf,
  type PaintedWordBox,
  medianOf,
  paintedHeadlineCapHeightPx,
  paintedCopyBlockEdgesPx,
  paintedNumberWords,
  paintedTextBoxes,
  paintedTextSafeArea,
  placeholderWordsIn,
  shiftPaintedWords,
  type CarouselCropWindow,
  type PaintedTextBoundary,
  type PaintedTextVerdict,
} from '@/lib/content/carousel-painted-text'
import { createLazyCarouselOcrSession, type LazyCarouselOcrSession } from '@/lib/content/eval/carousel-ocr-worker'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'
import type { NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import {
  buildCarouselReferenceManifests,
  carouselBrandIsolationReasonCodes,
  sanitizeCarouselReferenceManifest,
  isDeckReference,
  withBodyTypeReference,
  withDeckAnchor,
  slideShowsBrandMark,
  fitStyleMarksToLogo,
  withOperatorLogoStamped,
  withBrandLogoStamped,
  withLogoOnEverySlide,
  withStyleLogoPlacement,
  type CarouselReferenceManifest,
} from '@/lib/content/carousel-reference-manifest'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { createPaintProgressReporter } from '@/lib/content/render-paint-progress'
import {
  CAROUSEL_PAINT_HEDGE_AFTER_MS,
  CAROUSEL_PAINT_HEDGE_MODELS,
  CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS,
  CAROUSEL_PAINT_HEDGE_USAGE_TAG,
  createPaintSlots,
  createProviderCallGate,
  isGraphicRefusal,
  paintSlideWithHedge,
  slideCarriesStoryPicture,
  type PaintHedgeRecord,
} from '@/lib/content/carousel-paint-hedge'
import { readVariantCanvas, variantCanvasIsStored } from '@/lib/content/variant-canvas'
import { probedCarouselFrameHeight } from '@/lib/content/carousel-slide-canvas'
import {
  CAROUSEL_ASPECT_RATIO,
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
  isNamedPersonSlideAsset,
  personLikenessOf,
  pictureNoteCleared,
  type CarouselRenderSlide,
} from '@/lib/content/carousel-render-contract'
import { composeDeckTemplateSlide, type DeckTemplateFit, composeHtmlFallbackSlide, composeHtmlFallbackSlideAtHeadlineSize, loadHtmlCarouselContext, measureDeckTemplateSlide, storyPictureTextBand, underTintFallbackLayout, type CarouselContentStageRecord, type HtmlFallbackSlideResult } from '@/lib/content/render-html-carousel'
import { LOGO_OVER_PRODUCT_CODE, LOGO_OVER_WORDS_CODE, LOGO_WORDS_BUDGET_MS, LOGO_WORDS_RESERVE_MS, type LogoWordsCheck, placeLogoOffWords } from '@/lib/content/logo-over-words'
import { rescueSlidePicture } from '@/lib/content/carousel-rescue-picture'
import { BRAND_PRODUCT_NOT_SHOWN_CODE, brandProductDeckNote, brandProductIllustratedRules, brandProductNoProductNote, brandProductOf, brandProductPromptRules, CLOSING_WITHOUT_PRODUCT_CODE, OTHER_PRODUCT_PHOTO_DROPPED_CODE, type BrandProductDeck } from '@/lib/content/brand-product-pictures'
import {
  DECK_BODY_OVERFLOW_CODE,
  DECK_HEADLINE_OVERFLOW_CODE,
  DECK_HEADLINE_SHORTENED_CODE,
  DECK_LAYOUT_VERSION,
  DECK_NO_PICTURE_CODE,
  DECK_PICTURE_CONCURRENCY,
  DECK_SIZE_UNMATCHED_CODE,
  DECK_SUMMARY_CODES,
  DECK_TEXT_OVER_TEMPLATE_CODE,
  DECK_TYPE_LIMITS,
  DECK_WORDS_CUT_CODE,
  DECK_WORDS_LOW_CONTRAST_CODE,
  DECK_WORDS_TOO_SMALL_CODE,
  deckHeadlineCapacity,
  deckSizeGroup,
  deckSlideManifest,
  deckWordsReadable,
  fitDeckGroupScale,
  readDeckLayoutRecord,
  type DeckGroupScale,
  type DeckLayoutRecord,
  type DeckLayoutSlideRecord,
  type DeckSizeGroup,
  type DeckTypeScale,
} from '@/lib/content/carousel-deck-layout'
import { resolveCarouselCopySlots, rewriteCarouselCopyRemembering } from '@/lib/content/carousel-copy-fit'
import { OPERATOR_WORDS_FIELDS, readOperatorWordFields } from '@/lib/content/carousel-copy-meaning'
import { PHOTO_NOTE_NOT_FOLLOWED_CODE, photoNoteFollowed, readSlidePhotoRequest } from '@/lib/content/carousel-slide-photo-request'
import { carouselSlideClassForArchetypeRole, referenceSlideHasPictureBox, resolveCarouselReferenceEntry } from '@/lib/content/carousel-style-profile'
import { reducedReferenceIndexes, referencePrewarmTimings, slowReferencesForcedForTests } from '@/lib/content/carousel-reference-prewarm'
import { carouselCopyFingerprint } from '@/lib/content/carousel-no-photo-slides'
import { classifyImageErrorMessage, pictureFailureRecord } from '@/lib/ai/image-failure-class'
import { brandLogoOverlay, composeSatoriCarouselSlide, type LogoBackingPlate } from '@/lib/content/carousel-satori-compositor'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { storableContentReference } from '@/lib/storage/compact-picture'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'
import { uploadWithRetry } from '@/lib/storage/upload-retry'
import { serializeCarouselSemanticAssignments } from '@/lib/content/carousel-semantic-assignment'
import {
  DRAWN_IN_PHOTO_CAROUSEL_CODE,
  PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE,
  NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE,
  NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE,
  NO_REAL_PHOTO_TEXT_ONLY_CODE,
  noPhotoPictureRegister,
  landmarkDrawnAmongPhotos,
  LANDMARK_DRAWN_AMONG_PHOTOS_CODE,
  paintsNoPictureByRequest,
  noRealPhotoArtworkNote,
  noRealPhotoTextOnlyNote,
  paintedSlideReviewNote,
  withTextOnlyNote,
  COPY_FIT_BELOW_THRESHOLD_CODE,
  COPY_FIT_FALLBACK_USED_CODE,
  COPY_FIT_SCALE_THRESHOLD,
  HEADLINE_OVER_CONTENT_CODE,
  UNDRAWABLE_SCRIPT_CODE,
  SECONDARY_BODY_SHORTENED_CODE,
  type NoPhotoPictureRegister,
} from '@/lib/content/carousel-qa-snapshot'
import {
  CAROUSEL_AI_PAINT_CONCURRENCY,
  CAROUSEL_DECK_ANCHOR_ENABLED,
  CAROUSEL_STORY_PICTURE_SETTINGS,
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  DEFAULT_CAROUSEL_AI_REFERENCE_MODE,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiProviderWindowMs,
  CAROUSEL_AI_ROUTE_HEADROOM_MS,
  carouselAiSlideBudgetMs,
  carouselAiSlidePlan,
  carouselDeckAnchorPlan,
  carouselReferencesAllowanceMs,
  type CarouselAiSlidePlan,
  type CarouselAiReferenceMode,
  type CarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'
import {
  resolveCarouselHeadingTypography,
} from '@/lib/content/carousel-typography-resolution'
import { PHOTO_DESK_NO_PHOTO_ARTWORK } from '@/lib/content/carousel-photo-desk'
import { carouselPhotoAsk } from '@/lib/content/format-intent'
import { dataImagePayload } from '@/lib/content/data-image-payload'
import { carouselSetHasPhotoSpot, photosForSpots, type CarouselPhotoSpot } from '@/lib/content/carousel-photo-spots'
import { OPERATOR_PHOTO_CENTRE, personKeepBoxes, PHOTOGRAPHIC_REPAINT_CLOSING_NOTE, PHOTOREAL_REPAINT_CLOSING_NOTE, SIMPLIFIED_REPAINT_CLOSING_NOTE, slideWindowBox, withPhotoExtender, type PhotoWindowKey, type PixelBox } from '@/lib/content/carousel-photo-window'
import { createPhotoExtender } from '@/lib/content/carousel-photo-fix'
import { detectReferenceFaces } from '@/lib/ai/mask-reference-faces'
import { isFullBleedSpot } from '@/lib/content/carousel-photo-full-bleed'
import {
  approvedPhotoBytes,
  extraWindowPhotos,
  dealPhotosToWindows,
  type WindowPhoto,
  checkPhotoWindow,
  anchorWithoutPlacedPhoto,
  maskPlacedPhotos,
  PAINTED_PEOPLE_FALLBACK_REASON,
  paintedPeopleRead,
  compositeApprovedPhoto,
  compositePhotoIntoSpot,
  describePhotoSpotReferences,
  fullBleedCompositeApprovedPhoto,
  hardCompositeApprovedPhoto,
  photoWindowMovedUsable,
  isCutoutTreatment,
  isRetryablePhotoWindowReason,
  otherPhotoWindowKey,
  photoArtworkPromptRules,
  photographicRepaintPromptRules,
  photorealRepaintPromptRules,
  PHOTO_WINDOW_CODES,
  PHOTO_WINDOW_SUMMARY_CODES,
  photoSpotPromptRules,
  photoWindowAttemptRecord,
  photoWindowFit,
  photoWindowPrewarm,
  photoWindowPromptRules,
  photoWindowReach,
  photoWindowReasonCodes,
  photoWindowTreatment,
  photoWindowUnpreparedReason,
  planPhotoSlides,
  planStructuredPhotoSlides,
  preparePhotoWindow,
  PREKEYED_WINDOW_URL_PREFIX,
  readPhotoText,
  type DescribedStyleReference,
  type PhotoSlidePlan,
  type PhotoWindowCheck,
  type PhotoWindowFinish,
  type PhotoWindowFit,
  type PhotoWindowShortPaint,
  type PreparedPhotoWindow,
} from '@/lib/content/carousel-photo-window-render'
import { cleanStyleReferencePng, paintedSampleAssetIds, STYLE_REFERENCE_CLEANED_CLOSING_NOTE, styleReferenceCleaning, type StyleReferenceCleaning } from '@/lib/content/carousel-style-reference-clean'
import {
  DEFAULT_CAROUSEL_TYPOGRAPHY_MODE,
  type CarouselTypographyMode,
} from '@/lib/content/carousel-typography-mode'
import { withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { COVER_READABILITY_MIN_MS, COVER_READABILITY_TIMEOUT_MS, COVER_WORDS_HARD_TO_READ_CODE, coverWordsHardToRead, SLIDE_WORDS_HARD_TO_READ_CODE, type CoverReadability } from '@/lib/content/carousel-cover-readability'
import { runCostAttribution } from '@/lib/costs/attribution'

export const WIDTH = CAROUSEL_RENDER_WIDTH
export const HEIGHT = CAROUSEL_RENDER_HEIGHT

/**
 * ENG-853 — the size the Seedream rung is asked for: the slide's shape at twice its size (2160x2700
 * for a 4:5 slide, 5.8 MP). A stored 3:4 deck is not repainted by this constant.
 *
 * Seedream 5.0 Lite refuses anything under 3,686,400 px ("image size must be at least 3686400
 * pixels", prod variant d626ef25, 17 Sept), and the slide itself is about 1.5 MP — so this rung,
 * asked for the slide's own size, could never paint. It paints twice the size instead, the same
 * shape, and {@link normalizePaintedSlide} scales it down to the slide (sharp, as every painted slide
 * is scaled) before its words are read; nothing is cropped.
 */
export const CAROUSEL_SEEDREAM_SIZE = `${WIDTH * 2}x${HEIGHT * 2}`

/**
 * ENG-863 — the long edge, in pixels, of the story picture (a slide's `content` reference) as the
 * painter is handed it: a JPEG, not the full-size PNG it is stored as.
 *
 * Slides with a story picture were the only slow ones (prod, 14 days: 16 of 81 over 40 s; none of
 * 150 without one), and the slow ones carried the biggest files. A/B on 27 Sept, 12 painted slides
 * from 8 workspaces, same prompt and references, one paint at a time: the full-size picture went
 * past 60 s on 8 of 32 paints; this size on none of 29 (median 36 s against 40 s). Side by side the
 * slides looked the same: same subject, likeness, colour and copy.
 */
export const CAROUSEL_PAINTER_STORY_PICTURE_MAX_EDGE_PX = 1536

/**
 * ENG-889 — a painted slide with no story picture whose own STYLE reference shows a photograph or
 * artwork, and whose paint carries none: text on a flat field, or icons and an infographic card.
 */
export const STYLE_TEXT_ONLY_SLIDE_CODE = 'style_text_only_slide'

/**
 * ENG-2424 review — the last word on a scene slide (its words are about a step, a tool, a place): the product turns
 * to show what they are about, whatever view a redraw's brief or the plan named.
 */
export const PRODUCT_SCENE_TURN_CLOSING_NOTE = 'THE PRODUCT IN THIS SCENE IS TURNED TO SHOW WHAT THE WORDS ARE ABOUT: its sole facing the camera when they are about the sole, its opening and inside when about the inside, the part they handle in view. Any angle a view above names gives way to that. No word of the copy sits on the product.'

/**
 * ENG-2326 / ENG-2330 — the last word on a slide of a product brand's deck that is not painted from the saved photo:
 * on a painted deck no product at all (never a blank look-alike); else no other company's product. PURE.
 */
export function productNoteOf(deck: BrandProductDeck | undefined, position: number, options: { rescue?: boolean } = {}): string | undefined {
  // A rescue picture with a note takes no stock photo: only a slide about the brand's product gets one there, as before.
  if (options.rescue && !deck?.guarded.has(position)) return undefined
  if (deck?.withoutProduct?.has(position)) return brandProductNoProductNote(deck, deck.notShownNames?.get(position))
  return deck?.guarded.has(position) ? brandProductDeckNote(deck) : undefined
}
/**
 * ENG-889 — the paint is a photograph showing a person a reader could take for a real individual,
 * with no real photo behind the slide: possibly a fake photo of a real person (28 Sep audit: a
 * photoreal minister holding a Medicare card, a painted "protest photo").
 */
export const PAINTED_PERSON_WITHOUT_SOURCE_CODE = 'painted_person_without_source'
/**
 * Staging, 29 Sep — a slide whose picture must read as MADE (artwork because no real photo passed the
 * photo desk, photo ask or not) that would pass for a
 * photograph (the probe reads it as an editorial photo, or as photoreal): slide 3 of run 3b546bef, a
 * photoreal train interior. Andre's rule: no passing photo → artwork in the set's style, never a fake
 * photo. Held for a person before an unattended publish.
 */
export const PAINTED_ARTWORK_READS_AS_PHOTO_CODE = 'painted_artwork_reads_as_photo'
/**
 * Staging, 29 Sep (review round 2, item 16) — a slide painted with no story picture under the deck
 * anchor whose picture shows the SAME main subject as the cover's (run 7bd4c0d9: the cover's factory on
 * slides 2 and 6; A47's reviewer rejects "repetitive building imagery"). ENG-1501 — found by the deck's
 * repeat check (every slide against every other), still so after its one repeat repaint: a publish hold.
 */
export const ARTWORK_REPEATS_COVER_SUBJECT_CODE = 'artwork_repeats_cover_subject'
/**
 * ENG-1501 — a slide's picture shows the same main subject as another slide's (not the cover's), still
 * so after its one repeat repaint, or with no time for one. Like the cover's, it holds an unattended
 * publish (`painted_picture_repeated`).
 */
export const ARTWORK_REPEATS_OTHER_SLIDE_CODE = 'artwork_repeats_other_slide'
/**
 * ENG-1501 (C6, Aurum 13d3668a: a mountain path on "use of proceeds") — a slide's picture has nothing to
 * do with its words, still so after its one repaint. A review note, not a hold.
 */
export const ARTWORK_OFF_COPY_CODE = 'artwork_off_copy'
/** ENG-1822 — a slide whose lettering is still another typeface family from the cover's after its repaint. */
export const TYPEFACE_DIFFERS_FROM_COVER_CODE = 'typeface_differs_from_cover'
/**
 * ENG-2133 (A47 News, prod) — a painted slide whose headline's measured capitals are well under what its
 * STYLE reference sets, or under the rest of the deck's, with no repaint (or one that did not fix it). A
 * review note, not a hold.
 */
export const PAINTED_TYPE_TOO_SMALL_CODE = 'painted_type_too_small'
/** ENG-2133 — under this share of the STYLE reference's capital height, a painted headline is too small. */
const TYPE_TOO_SMALL_OF_TARGET = 0.65
/** ENG-2133 — under this share of the deck's median painted capital height, too. */
const TYPE_TOO_SMALL_OF_DECK = 0.7
/** ENG-2133 — the least measured inner slides (never the cover or an end card) a deck median is read from. */
const TYPE_SIZE_DECK_MIN_SLIDES = 3
/** ENG-2133 — a template headline under this share of its painted siblings' median capitals is composed again. */
const TEMPLATE_MATCH_SHARE = 0.85
/** ENG-2133 — the least measured painted inner slides that median is read from (ENG-2207: one is enough). */
const TEMPLATE_MATCH_MIN_PAINTED = 1
/** ENG-2207 review — a match short of 85% of the wanted capitals ships only when its headline grew by this much. */
const TEMPLATE_MATCH_MIN_GAIN = 1.15
/** ENG-2133 — the least time a template headline match starts with (a few layouts, one compose, two uploads). */
const TEMPLATE_MATCH_MIN_MS = 8_000
/**
 * ENG-2207 (prod: two decks reached the match with 5–10 s of the route-headroom budget left) — what the first
 * match keeps back before the caller's real deadline when the repeat-picture check has no window to protect.
 */
const TEMPLATE_MATCH_RESERVE_MS = 20_000
/** ENG-2207 review — a second match runs only when the painted median rose by this much since the first. */
const TEMPLATE_MATCH_SECOND_PASS_RISE = 1.1
/**
 * ENG-2133 review — a matched template headline is never set past the largest heading size an archetype may
 * set (`headingSizePx` in the profile schema).
 */
const TEMPLATE_HEADLINE_MAX_PX = 112
/**
 * ENG-2207 — the share the painter enlarges its STYLE reference's headline by (a painted slide's measured capitals
 * over its STYLE target) is read within these bounds: never below the set's own size, never past 2.5×.
 */
const TEMPLATE_STYLE_SET_RATIO_MIN = 1
const TEMPLATE_STYLE_SET_RATIO_MAX = 2.5
/** ENG-2207 review — a style-set match never sets a template headline past this multiple of its first compose's size. */
const TEMPLATE_STYLE_SET_FIRST_SIZE_MAX = 2.5
/**
 * ENG-2207 — why a template slide's headline (or, with `too_few_measured`, its body) was not set at the size wanted.
 * `too_few_measured` is the BODY match's only (no painted body measured); the headline's is `no_size_source`: no
 * painted sibling's headline measured AND no style-set headline size to fall back to (prod 7fd8dab2, 22 Nov).
 */
type TemplateHeadlineMatchReason = 'too_few_measured' | 'not_inner'
  | 'no_size_source' | 'not_picture_branch' | 'not_measured'
  | 'already_close' | 'at_max_size' | 'no_time' | 'no_size_fit' | 'too_little_gain' | 'copy_changed' | 'upload_failed' | 'error'
  // ENG-2208 — it would have shipped, but the other slot changed in the same compose without reaching its own bar.
  | 'held_by_other'
/**
 * ENG-2207 — where a template headline match took its wanted size from: its painted inner siblings' measured
 * capitals, or (none measured) the style set's own headline size for that slide's reference, scaled by how much
 * the painter enlarged its references in this deck (`paintToReferenceRatio`).
 */
type TemplateHeadlineTargetSource = 'painted_siblings' | 'style_set'

/**
 * ENG-2207 — what the template headline match did on a slide (`headline_match`): `matched` at 85% or more of
 * the wanted capitals, `partial` when it grew 15% or more but less, `skipped` with the reason. `target_source`:
 * where `median_cap_px` (the capitals aimed at) came from — the painted siblings' median (they win whenever one was
 * measured, but for a cover with a style-set size of its own: ENG-2318), or `style_set`: the slide's reference
 * size (`style_set_cap_px`) × `scale_ratio`, the median painted / STYLE-target ratio of the painted slides at `ratio_from_slides` (cover and end cards included; 1 with none).
 * `cap_applied`: what held the wanted size below that (the 112 px archetype maximum; twice the first compose's
 * size when one sibling was measured; 2.5× it on the style set's). `second_pass`: written by the pass after the
 * review passes, with what the first pass did under `first_pass`. A pass-2 match to painted siblings of a slide
 * pass 1 raised to the style set past them sets it back down: `lowered` (to a size still above its first
 * compose's) or `reverted` (to its first compose's), from `lowered_from_px`. Raw decks only.
 */
interface TemplateHeadlineMatch {
  status: 'matched' | 'partial' | 'skipped' | 'lowered' | 'reverted'
  reason?: TemplateHeadlineMatchReason
  target_source?: TemplateHeadlineTargetSource
  median_cap_px?: number
  style_set_cap_px?: number
  scale_ratio?: number
  ratio_from_slides?: number[]
  wanted_px?: number
  to_px?: number
  lowered_from_px?: number
  left_ms?: number
  cap_applied?: number | 'single_sibling' | 'style_set_first_size'
  /** ENG-2207 staging test switch — the painted siblings' headlines were treated as unread (`styleSetHeadlineForcedForTests`). */
  forced_for_test?: true
  second_pass?: true
  first_pass?: TemplateHeadlineMatch
}

/**
 * ENG-2207 staging test switch (staging re-renders only reach the painted-siblings path): the template headline
 * match treats every painted sibling's measured headline as unread, in both passes, so its template slides take
 * the style-set target (the paint-to-reference ratio still reads the measures). Only when ALL hold:
 * - `A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE` names this render's workspace (one test workspace, never all of staging);
 * - the deployment is a Vercel preview (staging). Production, local runs and scripts (VERCEL_ENV unset) never honour it.
 */
export function styleSetHeadlineForcedForTests(workspaceId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const target = env.A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE?.trim()
  return Boolean(target && workspaceId && target === workspaceId && env.VERCEL_ENV === 'preview')
}

/** ENG-2208 — a template body is never set past the largest body size an archetype may set (`bodySizePx`). */
const TEMPLATE_BODY_MAX_PX = 42
/**
 * ENG-2208 — what the template body match did on a slide (`body_match`), the headline match's way: its painted
 * inner siblings' median body capitals (`text_geometry.body_cap_px`), the size wanted, and the size it shipped
 * at, or why it did not. The body is only ever set larger; the headline stays at the size that ships.
 */
interface TemplateBodyMatch {
  status: 'matched' | 'partial' | 'skipped'
  reason?: TemplateHeadlineMatchReason
  median_cap_px?: number
  wanted_px?: number
  from_px?: number
  to_px?: number
  left_ms?: number
  second_pass?: true
  first_pass?: TemplateBodyMatch
}

/** ENG-2133 — a template slide: what composed it and where it was uploaded. */
interface TemplateRescue {
  slide: CarouselRenderSlide
  logo: Buffer | undefined
  url: string
  fileStem: string
  bgPath: string
  /** The compose the slide ships (its first, or a headline match that replaced it). */
  first: HtmlFallbackSlideResult
  /** ENG-2207 review — the slide's FIRST compose, whatever a match shipped since (a lowered style-set match starts from it). */
  original: HtmlFallbackSlideResult
  /** ENG-2207 review — the headline size the FIRST compose drew, whatever a match set since. */
  firstHeadlinePx?: number
  ownComposeCodes: string[]
  referencePosition?: number
  /**
   * ENG-2207 — the headline size (px) the style set's analysis measured on this slide's STYLE reference (its own
   * template reference, else the reference it was routed to paint from: the painted slides' TYPE SIZE target).
   */
  styleSetHeadlinePx?: number
  /** ENG-2207 review — what the headline match that shipped was aimed at (absent: none shipped, or it was reverted). */
  headlineSource?: TemplateHeadlineTargetSource
  /** ENG-2208 — a headline match shipped (its size is the export's), and a body match did (its size too). */
  headlineRaised?: true
  bodyRaised?: true
}

/**
 * ENG-2208 — a template slide's text as the painted slides record theirs (`text_geometry`): the capitals its
 * headline and body were set at, and where its copy block's ink starts (top and left edge, slide px). Null
 * with no text laid. PURE.
 */
export function templateTextGeometry(metrics: NonNullable<HtmlFallbackSlideResult['metrics']>): { headline_cap_px?: number; body_cap_px?: number; copy_top_px?: number; copy_left_px?: number } | null {
  const blocks = (metrics.textBlocks ?? []).filter((block) => block.slot === 'headline' || block.slot === 'body')
  if (!metrics.headline && !metrics.body && blocks.length === 0) return null
  return {
    ...(metrics.headline ? { headline_cap_px: capHeightPx(metrics.headline.fontSizePx) } : {}),
    ...(metrics.body ? { body_cap_px: capHeightPx(metrics.body.fontSizePx) } : {}),
    ...(blocks.length ? { copy_top_px: Math.round(Math.min(...blocks.map((block) => block.top))), copy_left_px: Math.round(Math.min(...blocks.map((block) => block.left))) } : {}),
  }
}

/** ENG-2433 — where a deck's story is set, in its own words: the cover's headline and body. PURE. */
function storyOf(slides: ReadonlyArray<Pick<CarouselRenderSlide, 'headline' | 'body'>>): string {
  const cover = slides[0]
  return [cover?.headline, cover?.body].map((text) => text?.trim()).filter(Boolean).join('. ').slice(0, 400)
}

/**
 * ENG-2133 — what a template compose writes: its review codes, the slide record's fields, and its layout
 * metric's (the editable export reads those). `headlineMatched`: the headline was set at the painted
 * slides' size, which the export then uses too. PURE.
 */
function templateComposeRecord(fallback: HtmlFallbackSlideResult, options: { headlineMatched?: boolean; bodyMatched?: boolean } = {}) {
  const metrics = fallback.metrics
  const geometry = metrics ? templateTextGeometry(metrics) : null
  return {
    codes: [
      ...(fallback.copyFitFallback ? [COPY_FIT_FALLBACK_USED_CODE] : []),
      ...(fallback.copyShortening ?? []),
      // ENG-2219 — the headline ran past its box onto something else: set smaller for it, or left over it.
      ...(fallback.headlineClear?.outcome === 'smaller' && fallback.headlineClear.scale < COPY_FIT_SCALE_THRESHOLD ? [COPY_FIT_BELOW_THRESHOLD_CODE] : []),
      ...(fallback.headlineClear?.outcome === 'left' ? [HEADLINE_OVER_CONTENT_CODE] : []),
      ...(metrics?.undrawableScript ? [UNDRAWABLE_SCRIPT_CODE] : []),
      ...(metrics?.secondaryBody?.truncated ? [SECONDARY_BODY_SHORTENED_CODE] : []),
    ],
    fields: {
      ...(fallback.headlineClear
        ? { headline_clear: { outcome: fallback.headlineClear.outcome, from_px: fallback.headlineClear.fromPx, to_px: fallback.headlineClear.toPx } }
        : {}),
      ...(metrics?.headline ? { headline_font_px: metrics.headline.fontSizePx } : {}),
      ...(metrics?.body ? { body_font_px: metrics.body.fontSizePx } : {}),
      // ENG-2208 — the template's text, photo crop, gradient and logo on the record, in the painted slides' terms
      // (`text_geometry`, `photo_window.full_bleed`, `logo_stamp`), so the two can be compared slide by slide.
      ...(geometry ? { template_text_geometry: geometry } : {}),
      ...(metrics?.photoFit ? { photo_fit: metrics.photoFit } : {}),
      ...(metrics?.underCopyGradient
        ? { under_copy_gradient: 'scrims' in metrics.underCopyGradient
          ? { copy_scrims: metrics.underCopyGradient.scrims, min_contrast: metrics.underCopyGradient.minContrast }
          : metrics.underCopyGradient }
        : {}),
      ...(metrics?.logo
        ? { logo_stamp: { box: metrics.logo.box, moved_off_text: metrics.logo.movedOffText, ...(metrics.logoBackingPlate ? { backing_plate: metrics.logoBackingPlate } : {}) } }
        : {}),
      ...(fallback.copyFitFallback
        ? { copy_fit_fallback: fallback.copyFitFallback, ...(fallback.drawnCopy ? { drawn_copy: fallback.drawnCopy } : {}) }
        : {}),
    },
    metric: {
      ...(fallback.textBackdropPainted ? { textBackdropPainted: true as const } : {}),
      ...(fallback.copyFitFallback ? { copyFitFallback: fallback.copyFitFallback } : {}),
      ...(fallback.copyShortening ? { copyShortening: fallback.copyShortening } : {}),
      ...(fallback.headlineClear ? { headlineClear: fallback.headlineClear } : {}),
      ...(options.headlineMatched && fallback.metrics?.headline ? { headlineFontPx: fallback.metrics.headline.fontSizePx } : {}),
      ...(options.bodyMatched && fallback.metrics?.body ? { bodyFontPx: fallback.metrics.body.fontSizePx } : {}),
      // ENG-2208 — where the logo was stamped, so the editable export puts it there (as a template deck's slides do).
      ...(metrics?.logo
        ? { logoStamp: { box: metrics.logo.box, alignX: metrics.logo.alignX, alignY: metrics.logo.alignY, movedOffText: metrics.logo.movedOffText, ...(metrics.logoBackingPlate ? { backingPlate: metrics.logoBackingPlate } : {}) } }
        : {}),
    },
  }
}
/**
 * How long a slide's prompt waits for the cover's picture subject (or its own reference's probe) before
 * painting without it — review, round 3: not the paint's critical path (it was 12 s on every anchored
 * slide, outside the anchor plan's budget). Late, the cover is named by its copy, and "no picture" is
 * not assumed.
 */
const COVER_SUBJECT_WAIT_MS = 2_000
/**
 * ENG-2241 — how long a slide waits for the deck's picture plan before it paints without one. Under the deck anchor
 * the plan is done long before (the slides wait for the cover); only a deck with none ever waits on it.
 */
const PICTURE_PLAN_WAIT_MS = 14_000
/** ENG-1501 — the deck's repeat check: its ceiling, and the least time worth starting it with. */
const PICTURE_REPEAT_CHECK_TIMEOUT_MS = 45_000
const PICTURE_REPEAT_CHECK_MIN_MS = 20_000
/** ENG-2241 — the tie-break on a pair two looks disagree about (13–25 s measured), and the least time worth it. */
const PICTURE_REPEAT_TIEBREAK_TIMEOUT_MS = 30_000
const PICTURE_REPEAT_TIEBREAK_MIN_MS = 20_000
/**
 * ENG-2241 review — the most redraws one deck pays for, both rounds together. Seven is the most any deck paid for in
 * the month to 25 Nov (280 decks with a flag; six of them paid six or seven), so the redraws this ticket adds (decks
 * with no painted cover, a second try) never cost a deck more than its worst did before.
 */
const MAX_PICTURE_REDRAWS = 7
/** ENG-2241 — how long a round of redraws waits for the subjects the check did not give. */
const REPAINT_PLAN_TIMEOUT_MS = 8_000
const REPAINT_PLAN_MIN_MS = 3_000
/** ENG-1501 — the least slide time a repeat repaint starts with (a paint and its own checks). */
const PICTURE_REPEAT_REPAINT_MIN_MS = 75_000
/**
 * ENG-889 — OCR read a confident word that is in neither the copy nor the brand name: a real
 * company's logo or signage painted in (Paramount, OpenAI, Avengers in the 28 Sep audit), or stray
 * lettering. A review note; never a repaint.
 */
export const PAINTED_UNEXPECTED_TEXT_CODE = 'painted_unexpected_text'
/** ENG-1609 — `ai_call_usage.tag` on a slide's own paint (no repaint or hedge tag of its own). */
export const CAROUSEL_PAINT_USAGE_TAG = 'carousel.paint'
/** ENG-889 — `ai_call_usage.tag` on the one repaint after the painted-words check failed. */
export const CAROUSEL_COPY_REPAINT_USAGE_TAG = 'carousel.copy-repaint'
/**
 * ENG-1910 — `ai_call_usage.tag` on the one repaint of a raw slide its first paint had refused by the
 * provider's safety system: painted again with its STYLE reference's words blurred too.
 */
export const CAROUSEL_REFUSAL_REPAINT_USAGE_TAG = 'carousel.refusal-repaint'
/** ENG-1910 — the reason code a slide carries when its refused first paint was painted again. */
export const REFUSAL_REPAINTED_CODE = 'image_model_refused_repainted'
/**
 * ENG-1910 (prod, 6 Nov) — the blurred repaint was refused too, so the slide was painted from this deck's
 * own painted cover alone, without the outside example: its tag and its reason code.
 */
export const CAROUSEL_REFUSAL_DECK_REPAINT_USAGE_TAG = 'carousel.refusal-repaint-deck'
export const REFUSAL_REPAINTED_FROM_DECK_CODE = 'image_model_refused_repainted_from_deck'
/** ENG-891 — `ai_call_usage.tag` on a photo window's repaint (the other key). */
export const PHOTO_WINDOW_REPAINT_USAGE_TAG = 'carousel.photo-window-repaint'
/** ENG-891 (staging run 51373c39) — `ai_call_usage.tag` on the one repaint of a window that passed the gate short. */
export const PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG = 'carousel.photo-window-height-repaint'
/** ENG-891 — the most the deck waits for its window slides' STYLE references to be described (usually prewarmed). */
const PHOTO_WINDOW_DESCRIBE_TIMEOUT_MS = 25_000
/**
 * ENG-916 — the one retry of a window reference that was not ready (prod 30 Sep: the references
 * prewarm took 101 s for six, and the 25 s wait above ran out on 4 of 8 window slides). Bounded, and
 * taken out of the slide's own budget; never started with less than the painter's floor left after it.
 */
const PHOTO_WINDOW_RETRY_TIMEOUT_MS = 15_000
const PHOTO_WINDOW_RETRY_MIN_MS = 3_000
/** ENG-889 — one media probe (reference or paint); Gemini Flash reads a 768 px JPEG in a few seconds. */
const STYLE_MEDIA_PROBE_TIMEOUT_MS = 15_000
const STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS = 5_000

/**
 * ENG-985 — a paint the probe reads as a photograph (an editorial photo, or photoreal) that shows
 * people or real-world signage, with no real photo behind the slide: Aurum's photoreal founders, a
 * traveller from behind on an end card, an invented logo on the Bursa Malaysia building. ENG-985
 * follow-up (Andre, 3 Oct: "Yes, repaint them too") — or a building, skyline, landmark or real-looking
 * place, sign or not. The code keeps its name: it is stored on slides and read by the publish hold.
 */
export const PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE = 'painted_photoreal_people_or_signs'
/** ENG-2233 — re-exported: the review note on an AI picture of a named product or place. */
export { AI_PICTURE_NAMED_SUBJECT_CODE }
/**
 * ENG-985 — the picture codes that buy the slide's ONE repaint, as an illustration; still there after
 * it (or with no time for it), the slide becomes text-only.
 */
export const PHOTOREAL_REPAINT_CODES: ReadonlySet<string> = new Set([
  PAINTED_PERSON_WITHOUT_SOURCE_CODE,
  PAINTED_ARTWORK_READS_AS_PHOTO_CODE,
  PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE,
])
/** ENG-985 — the slide was drawn text-only with the template: its paint read as a fake photo. */
export const PAINTED_PHOTOREAL_TEXT_ONLY_CODE = 'painted_photoreal_text_only'
/**
 * ENG-1358 — the slide was drawn text-only with the template: its photo-style picture could not be
 * checked for people, signs or places (and no repaint read clean), so it was not shipped unread.
 */
export const PHOTO_STYLE_UNREAD_TEXT_ONLY_CODE = 'photo_style_unread_text_only'
/**
 * ENG-1377 — the brand END CARD was drawn with the template on purpose: its paint still failed the word
 * check after its repaint. The template sets its fixed line exactly, so it does not hold the piece.
 */
export const END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE = 'end_card_template_after_word_check'

/**
 * ENG-2133 (A47 News, prod: 61 of 91 template slides in a week recorded no cause) — why a slide went to
 * the template, as one word a query can count. Record-only: nothing decides on it.
 */
export type HtmlFallbackCause =
  | 'text_outside_safe_area'
  | 'photoreal_rejected'
  | 'photo_check_failed'
  | 'end_card_word_check'
  | 'kept_real_photo'
  | 'safety_refusal'
  | 'references_budget'
  | 'render_time_budget'
  | 'model_error'
  | 'pipeline_error'
  | 'unknown'

/**
 * ENG-2244 — whether a ladder error says the reference images were not ready inside the image budget
 * (`withDeadline(…, '<model> references')`), in either shape it was recorded in: the rung's own
 * "gpt-image-2.5-flare references exceeded the image budget", or the older one-model wrapper
 * "Selected image model gpt-image-2.5-flare failed: gpt-image-2.5-flare references exceeded the image
 * budget". PURE.
 */
export function isReferencesBudgetError(message: string): boolean {
  return /\breferences exceeded(?: the image budget)?\b/i.test(message)
}

/**
 * ENG-2133 — the cause a template slide records, from its rescue's code and the last error it fell back
 * from. `afterPaint`: the slide had painted, and what failed came after (OCR, sharp, the upload): ours,
 * not the model's. PURE.
 */
export function htmlFallbackCause(
  causeCode: string,
  fellBackFrom: ReadonlyArray<{ error: string }>,
  options: { afterPaint?: boolean } = {},
): HtmlFallbackCause {
  switch (causeCode) {
    case 'text_outside_safe_area': return 'text_outside_safe_area'
    case PAINTED_PHOTOREAL_TEXT_ONLY_CODE: return 'photoreal_rejected'
    case PHOTO_STYLE_UNREAD_TEXT_ONLY_CODE: return 'photo_check_failed'
    case END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE: return 'end_card_word_check'
    case PHOTO_WINDOW_CODES.inTemplate: return 'kept_real_photo'
    case 'image_model_refused': return 'safety_refusal'
    case 'ai_reference_render_failed': {
      if (options.afterPaint) return 'pipeline_error'
      const last = fellBackFrom.at(-1)?.error ?? ''
      if (isReferencesBudgetError(last)) return 'references_budget'
      const ranOutOfTime = (error: string) => {
        const { errorClass } = classifyImageErrorMessage(error)
        return errorClass === 'timeout' || errorClass === 'out_of_budget'
      }
      if (!ranOutOfTime(last)) return 'model_error'
      // ENG-2244 — a rung whose references used up its window, and every rung after it out of time
      // too (skipped, or timed out on the little left): the references are why.
      const referencesAt = fellBackFrom.findIndex((entry) => isReferencesBudgetError(entry.error))
      return referencesAt >= 0 && fellBackFrom.slice(referencesAt + 1).every((entry) => ranOutOfTime(entry.error))
        ? 'references_budget'
        : 'render_time_budget'
    }
    default: return 'unknown'
  }
}

/**
 * ENG-2133 — whether a painted slide's headline came out too small. With a STYLE target (the capital
 * height its reference sets): only when its measured capitals are under 65% of it; a slide that meets its
 * own target is never flagged. With none: under 70% of the median of the deck's OTHER inner slides
 * (`siblingCapsPx`: never the cover or an end card), read only from at least three of them. `wantedCapPx`
 * is what a repaint is told to reach. Null with no measure, or nothing to measure it against. PURE.
 */
export function paintedTypeTooSmall(params: {
  capPx: number | undefined
  targetCapPx: number | undefined
  siblingCapsPx: readonly number[]
}): { small: boolean; wantedCapPx: number; deckMedianCapPx?: number } | null {
  const { capPx, targetCapPx } = params
  if (!capPx) return null
  if (targetCapPx !== undefined) return { small: capPx < TYPE_TOO_SMALL_OF_TARGET * targetCapPx, wantedCapPx: Math.round(targetCapPx) }
  const median = params.siblingCapsPx.length >= TYPE_SIZE_DECK_MIN_SLIDES ? medianOf(params.siblingCapsPx) : null
  if (median === null) return null
  return { small: capPx < TYPE_TOO_SMALL_OF_DECK * median, wantedCapPx: Math.round(median), deckMedianCapPx: Math.round(median) }
}
/**
 * ENG-1346 — the illustrated repaint shipped with its words checked but its picture check unread
 * (twice): a person looks that it does not pass for a real photo.
 */
export const PAINTED_PICTURE_UNCHECKED_CODE = 'painted_picture_unchecked'
/** ENG-985 — `ai_call_usage.tag` on the one repaint as an illustration (with any copy corrections). */
export const CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG = 'carousel.illustrated-repaint'
/**
 * ENG-1358 — `ai_call_usage.tag` on a photographic slide's FIRST repaint (one photographed object, with
 * any copy corrections). Its second is the ENG-1132 flat icon, tagged as an illustrated repaint.
 */
export const CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG = 'carousel.photographic-repaint'
/**
 * ENG-985 — the time an illustrated repaint needs left in the slide's budget: one paint's floor, then
 * its word check's and its picture check's, so the repaint is read before it can ship. With less, the
 * slide goes straight to the text-only template, which costs no model time (ENG-994: a slide out of
 * time for its repaint shipped flagged).
 */
export const ILLUSTRATED_REPAINT_RESERVE_MS = FALLBACK_RUNG_RESERVE_MS + WORD_CHECK_MIN_TIMEOUT_MS + STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS
/**
 * ENG-2208 — what the first paint's probe retry leaves of the slide's budget: the whole repaint
 * ladder an unread read can still buy, two rungs (ENG-1358's photographed object then flat icon, or
 * ENG-1132's second illustrated repaint).
 */
export const PROBE_RETRY_KEEP_MS = 2 * ILLUSTRATED_REPAINT_RESERVE_MS

/**
 * ENG-2208 — a probe failure worth one more read: a timeout, a dropped connection, a rate limit or a
 * provider 5xx. Never "not configured", an unreadable reply or any other answer a retry would repeat. PURE.
 */
export function transientProbeFailure(reason: string): boolean {
  return /timed? ?out|timeout|abort|connection|network|socket|fetch failed|econnreset|etimedout|eai_again|overloaded|rate limit|\b(408|429|5\d\d)\b/i.test(reason)
}

/** ENG-889 / ENG-985 — the picture checks' verdict on one paint; `unread` when the probe gave no answer. */
interface PaintedPictureCheck {
  reasonCodes: string[]
  record: Record<string, unknown> | null
  unread?: true
}

/** ENG-1358 — the picture check read this paint and found no picture on it (not unread: unknown is not none). */
function probeReadNoPicture(record: Record<string, unknown> | null): boolean {
  const output = record?.output as CarouselSlideMediaProbe | undefined
  return output?.status === 'none' || (output?.status === 'found' && !slideMediaIsPicture(output))
}

/**
 * ENG-2440 — where the picture check read the painted product on the paint that ships, in the slide's pixels; none when it
 * read no picture or gave no box. PURE.
 */
export function paintedProductRect(record: Record<string, unknown> | null | undefined, canvas: { width: number; height: number }): { left: number; top: number; width: number; height: number } | undefined {
  const output = record?.output as CarouselSlideMediaProbe | undefined
  if (output?.status !== 'found' || !slideMediaIsPicture(output) || !output.productBox) return undefined
  const { x, y, width, height } = output.productBox
  return { left: Math.round(x * canvas.width), top: Math.round(y * canvas.height), width: Math.round(width * canvas.width), height: Math.round(height * canvas.height) }
}

/** ENG-985 — the picture codes of a check that buy the illustrated repaint. */
export function photorealRepaintCodes(reasonCodes: readonly string[]): string[] {
  return reasonCodes.filter((code) => PHOTOREAL_REPAINT_CODES.has(code))
}
/** ENG-889 — the workspace logo is read at this long edge for its wordmark (OCR, once per render). */
const LOGO_WORDMARK_LONG_EDGE_PX = 1024

/** ENG-889 — the deck anchor's upload; slides 2..n wait on it. */
const DECK_ANCHOR_UPLOAD_TIMEOUT_MS = 15_000

/** ENG-889 — `render_metadata.deck_anchor`: whether slides 2..n were painted against the cover. */
interface DeckAnchorRecord {
  enabled: boolean
  used: boolean
  reason?: string
  wait_ms?: number
  waited_ms?: number
  cover_ready?: boolean
  anchored_slides?: number
  /** What the deadline spared after slides 2..n's own budgets: the most the wait could have been. */
  spare_ms?: number
  /** Which paint of the cover the anchor is: always one that passed its word check, and shipped. */
  /** ENG-891 — `photo_window`: a window cover's composite, placed by the window chain. */
  source?: { position: number; paint: 'first' | 'hedge' | 'repaint' | 'photo_window'; word_check: 'match' }
  /** ENG-1877 — the kept slide a repaint's slides copied their body lettering from (the kept cover has none). */
  body_type?: { position: number; /** ENG-1908 — the slides whose paint was sent it. */ sent_to?: number[] }
  /** ENG-976 / ENG-453 — a repaint's anchor: the stored deck anchor of this render (the one whose file it is). */
  kept_cover?: { variant_id: string }
}

/** ENG-985 — the slide's references without the story picture (only ever one we generated: a real photo is never repainted). */
function withoutContentReference(manifest: CarouselReferenceManifest): CarouselReferenceManifest {
  return { ...manifest, entries: manifest.entries.filter((entry) => entry.role !== 'content') }
}

/**
 * ENG-1910 (prod, 6 Nov) — the slide's references with the outside example dropped: only this deck's own
 * painted slides (the deck anchor, a body-type slide) and the story picture stay. Null when no deck anchor
 * would remain, so the paint still has a look to copy.
 */
export function deckOnlyReferences(manifest: CarouselReferenceManifest): CarouselReferenceManifest | null {
  const entries = manifest.entries.filter((entry) => entry.role === 'content' || isDeckReference(entry))
  return entries.some((entry) => entry.deckAnchor) ? { ...manifest, entries } : null
}

/** ENG-889 — the slide's OWN style-set reference: its layout anchor, or first style entry that is not the deck anchor. */
function ownStyleReferenceUrl(manifest: CarouselReferenceManifest): string | undefined {
  return (manifest.entries.find((entry) => entry.role === 'layout')
    ?? manifest.entries.find((entry) => entry.role === 'style' && !isDeckReference(entry)))?.url
}

/**
 * ENG-711 — the canvas a model really paints on, so the prompt's safe area is stated for THAT canvas.
 *
 * GPT Image has no 4:5: `openrouter.ts` sends 3:4, and 1080x1440 painted rows become a 1080x1350
 * slide. 45 rows go off each end (`cropPxFor`). The prompt used to describe a 1080x1350 canvas with
 * margins the model never had, and 35% of a week's slides (343 measured, 2026-09-10 to 16) ended
 * with text inside the bottom margin, 15% cut through. Telling the model the truth moved nothing
 * (measured 2026-09-16: it keeps about 45 to 56 px above ITS bottom edge whatever number it is
 * given), so ENG-712 chooses which 90 rows go from the words themselves. See
 * {@link normalizePaintedSlide}. Seedream paints the slide's shape exactly
 * ({@link CAROUSEL_SEEDREAM_SIZE}, scaled down to the slide), so nothing of it is trimmed.
 *
 * A deck already stored at 3:4 is not repainted one slide at a time. The trim still applies to a
 * 4:5 Graphic the same way.
 */
export function providerCanvasFor(model: string): CarouselAiProviderCanvas | undefined {
  return isGptImageModelId(model) ? { aspect: GPT_IMAGE_PROVIDER_ASPECT } : undefined
}

/**
 * Rows a symmetric crop would take off EACH end for a given model — the 45 of "45 top, 45 bottom".
 * Recorded per slide beside `text_geometry.crop_offset_px`, the rows the chosen window really
 * took off the top (the rest came off the bottom).
 */
/**
 * ENG-979 review — a box on the delivered slide, moved to where the painter's cleared area landed
 * after the crop actually chosen: the painter was given the box as if the crop were centred (`cropPx`),
 * and keeping a window that starts at `offsetPx` moves everything `cropPx - offsetPx` rows down. Kept
 * on the slide. No crop known (or a centred one): the box as it is.
 */
export function croppedLogoBox(
  box: { x: number; y: number; width: number; height: number },
  crop: { cropPx: number; offsetPx: number } | undefined,
  slideHeight: number,
): { x: number; y: number; width: number; height: number } {
  if (!crop || crop.cropPx === crop.offsetPx || !(slideHeight > 0)) return box
  const y = Math.min(Math.max(0, box.y + (crop.cropPx - crop.offsetPx) / slideHeight), Math.max(0, 1 - box.height))
  return { ...box, y: Math.round(y * 10_000) / 10_000 }
}

/**
 * ENG-984 — where the painter was told to paint the logo, on the delivered slide: the prompt's box
 * on its canvas (`paintedLogoArea`, as ENG-993's crop keeps it), moved by the crop really chosen,
 * widened by half the measured drift. A full-bleed composite lifts the mark found there with the
 * copy. Null when the painter paints no mark (none, or a stamped logo goes on afterwards).
 */
export function paintedMarkBoxOnSlide(
  manifest: Pick<CarouselReferenceManifest, 'logo' | 'entries' | 'logoStamped' | 'operatorLogo'>,
  crop: { cropPx: number; offsetPx: number },
): PixelBox | null {
  if (manifest.logoStamped || !manifest.logo || manifest.logo.placement === 'none') return null
  if (!manifest.entries.some((entry) => entry.role === 'logo') && !manifest.operatorLogo) return null
  const slide = { width: WIDTH, height: HEIGHT }
  const area = paintedLogoArea(manifest.logo.box, slide, { canvasPx: { width: WIDTH, height: HEIGHT + 2 * crop.cropPx }, cropPx: crop.cropPx })
  const box = slideWindowBox(area, slide, crop.offsetPx)
  const pad = Math.round(PAINTED_MARK_DRIFT_PX / 2)
  const widened = { x0: Math.max(0, box.x0 - pad), y0: Math.max(0, box.y0 - pad), x1: Math.min(WIDTH, box.x1 + pad), y1: Math.min(HEIGHT, box.y1 + pad) }
  return widened.x1 > widened.x0 && widened.y1 > widened.y0 ? widened : null
}

export function cropPxFor(model: string): number {
  const providerCanvas = providerCanvasFor(model)
  if (!providerCanvas) return 0
  return projectSafeMarginsOntoProviderCanvas({
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    canvas: { width: WIDTH, height: HEIGHT },
    providerAspect: providerCanvas.aspect,
  }).cropPx
}
/**
 * ENG-712 — what the measurement of one painted slide records on `qa_snapshot.slides[]`.
 *
 * `status` is the gate's answer; `crop_offset_px` is the row the kept window starts on (a blind
 * centre crop is `crop_px`), so "which rows went" is on the record next to "what was read".
 */
export interface PaintedTextGeometry {
  status: PaintedTextVerdict['status'] | 'unmeasured'
  words: number
  brand_words: number
  gaps_px: PaintedTextVerdict['gapsPx']
  offenders: PaintedTextVerdict['offenders']
  crop_offset_px: number
  crop_range_px: number
  crop_slack_px: number | null
  /** ENG-993 — rows of the painted logo's band the kept window left out (0 = kept); absent with no painted logo. */
  crop_mark_short_px?: number
  provider_px: { width: number; height: number }
  measured_ms: number
  error?: string
  /** ENG-1379 — read off the slide that shipped (its composite), the paint having read no words. */
  read_from?: 'shipped_slide'
  /** ENG-2133 — the headline's median capital height as OCR read it (`paintedHeadlineCapHeightPx`), slide px. */
  headline_cap_px?: number
  /**
   * ENG-2207 — why the headline's capitals were not measured: OCR did not run or failed (`ocr_unavailable`),
   * it read no words on the slide (`no_ocr_words`), or fewer than two headline-only words without a descender
   * (`too_few_headline_words`).
   */
  headline_cap_unmeasured_reason?: 'ocr_unavailable' | 'no_ocr_words' | 'too_few_headline_words'
  /** ENG-2133 — the capital height its STYLE reference sets (0.7 × its measured headline size), slide px. */
  target_headline_cap_px?: number
  /** ENG-2208 — the body's median capital height as OCR read it (its words not also in the rest of the copy), slide px. */
  body_cap_px?: number
  /** ENG-2208 — where the copy block starts: the top and the left edge of the copy's words OCR read, slide px. */
  copy_top_px?: number
  copy_left_px?: number
}

export interface NormalizedPaintedSlide {
  /** The slide at its target size, cropped where the words leave the most room. */
  png: Buffer
  verdict: PaintedTextVerdict | null
  geometry: PaintedTextGeometry
  /**
   * ENG-847 — where the painted words sit on the delivered slide (normalized, brand name left out),
   * so a stamped logo can stay off them. Empty when OCR did not run.
   */
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>
  /**
   * ENG-984 — every word OCR read on the delivered slide, the brand's own included (a headline that
   * names the brand): what a full-bleed composite lifts back over the photo. Empty when OCR did not run.
   */
  wordBoxes: Array<{ x: number; y: number; width: number; height: number }>
  /** ENG-889 — the words OCR read on the delivered slide, in reading order (the placeholder backstop). */
  paintedWords: string[]
  /**
   * ENG-2239 — the same words with their boxes, in delivered-slide pixels: where a composite's close-up re-read looks.
   * Absent on a paint built without OCR boxes (the re-read then reads the paint itself).
   */
  paintedWordBoxes?: PaintedWordBox[]
  /** ENG-996 — of those, the confidently read words with a digit, brand mark left out (`paintedNumberWords`). */
  paintedNumberWords: string[]
}

/**
 * Scale the provider's image to cover the slide, read its words, and keep the rows that serve them.
 *
 * The painting model does not follow pixel margins (ENG-711, measured), so the slide is made safe
 * on this side: OCR on the FULL provider canvas — before any row is dropped — then the
 * {@link chooseCarouselCropWindow} pick, then the crop, then the verdict on what was kept. One
 * recognition per slide. When OCR is unavailable or times out (the ENG-427 bounds), the slide
 * gets the centre crop it always had and is marked `unmeasured`; the gate never hangs a render.
 */
export async function normalizePaintedSlide(params: {
  bytes: Buffer
  ocr: CarouselOcrWorker | null
  contract: PaintedTextBoundary
  brandTokens: Set<string>
  /** ENG-708 — the canvas to keep. A new carousel slide is 1080x1350. A Graphic's shape varies. */
  target?: { width: number; height: number }
  /**
   * ENG-993 — the box the painter was told to paint the LOGO in, normalized on the delivered slide
   * (`manifest.logo.box`). Its rows on the provider canvas ({@link paintedLogoArea}) are kept by the
   * crop, so a mark near the top is not sliced off. Used only when OCR read the slide: without the
   * words, moving the window for the mark could cut copy nobody measured.
   */
  logoBox?: { x: number; y: number; width: number; height: number }
  /** ENG-2133 — the slide's headline and the rest of its copy: its headline's capital height is measured. */
  headlineCopy?: { headline: string; other: string }
  /** ENG-2208 — the slide's body and the rest of its copy: its body's capital height is measured too. */
  bodyCopy?: { body: string; rest: string }
  /** ENG-2387 — the slide's copy: a reading at the edge that is not its own never fails the slide. */
  copyLines?: readonly string[]
}): Promise<NormalizedPaintedSlide> {
  const startedAt = Date.now()
  const target = params.target ?? { width: WIDTH, height: HEIGHT }
  const metadata = await sharp(params.bytes).metadata()
  const sourceWidth = metadata.width ?? target.width
  const sourceHeight = metadata.height ?? target.height
  const scale = Math.max(target.width / sourceWidth, target.height / sourceHeight)
  const provider = {
    width: Math.max(target.width, Math.round(sourceWidth * scale)),
    height: Math.max(target.height, Math.round(sourceHeight * scale)),
  }
  // `fill` at dimensions computed from the source's own aspect is a cover-scale with no crop yet.
  const scaled = await sharp(params.bytes).resize(provider.width, provider.height, { fit: 'fill' }).png().toBuffer()

  let words: ReturnType<typeof collectPaintedWords> | null = null
  let error: string | undefined
  if (params.ocr) {
    try {
      words = collectPaintedWords(await params.ocr.recognize(scaled, {}, { blocks: true }))
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
    }
  } else {
    error = 'OCR not available for this render'
  }

  const markArea = words && params.logoBox
    ? paintedLogoArea(params.logoBox, target, { canvasPx: provider, cropPx: Math.round((provider.height - target.height) / 2) })
    : null
  const window: CarouselCropWindow = chooseCarouselCropWindow({
    words: words ?? [],
    provider,
    target,
    contract: params.contract,
    brandTokens: params.brandTokens,
    ...(markArea ? { marks: [{ y0: markArea.y0, y1: markArea.y1 }] } : {}),
  })
  const left = Math.round((provider.width - target.width) / 2)
  const png = await sharp(scaled)
    .extract({ left, top: window.offsetPx, width: target.width, height: target.height })
    .png()
    .toBuffer()
  const keptWords = words ? shiftPaintedWords(words, { x: left, y: window.offsetPx }) : null
  // A word the crop took off the slide is not on it.
  const onSlide = (keptWords ?? []).filter((word) => (word.y0 + word.y1) / 2 >= 0 && (word.y0 + word.y1) / 2 <= target.height)
  const headlineCapPx = params.headlineCopy && keptWords ? paintedHeadlineCapHeightPx(onSlide, params.headlineCopy) : null
  // ENG-2208 — the body measured the headline's way, its words against the rest of the copy; and where the copy starts.
  const bodyCapPx = params.bodyCopy && keptWords ? paintedHeadlineCapHeightPx(onSlide, { headline: params.bodyCopy.body, other: params.bodyCopy.rest }) : null
  const copyEdges = params.headlineCopy && keptWords ? paintedCopyBlockEdgesPx(onSlide, `${params.headlineCopy.headline} ${params.headlineCopy.other}`) : null
  const verdict = keptWords
    ? auditPaintedText({
        words: keptWords,
        canvas: target,
        contract: params.contract,
        brandTokens: params.brandTokens,
        ...(params.copyLines ? { copyLines: params.copyLines } : {}),
      })
    : null
  return {
    png,
    verdict,
    textBoxes: keptWords ? paintedTextBoxes({ words: keptWords, canvas: target, brandTokens: params.brandTokens }) : [],
    wordBoxes: keptWords ? paintedTextBoxes({ words: keptWords, canvas: target }) : [],
    paintedWords: onSlide.map((word) => word.text),
    ...(keptWords ? { paintedWordBoxes: onSlide } : {}),
    paintedNumberWords: keptWords
      ? paintedNumberWords({ words: keptWords, canvas: target, contract: params.contract, brandTokens: params.brandTokens })
      : [],
    geometry: {
      status: verdict?.status ?? 'unmeasured',
      words: verdict?.wordCount ?? 0,
      brand_words: verdict?.brandWordCount ?? 0,
      gaps_px: verdict?.gapsPx ?? null,
      offenders: verdict?.offenders ?? [],
      crop_offset_px: window.offsetPx,
      crop_range_px: window.rangePx,
      crop_slack_px: window.slackPx,
      ...(window.markShortPx !== undefined ? { crop_mark_short_px: window.markShortPx } : {}),
      provider_px: provider,
      measured_ms: Date.now() - startedAt,
      ...(error ? { error } : {}),
      ...(headlineCapPx !== null ? { headline_cap_px: Math.round(headlineCapPx) } : {}),
      ...(params.headlineCopy && headlineCapPx === null
        ? { headline_cap_unmeasured_reason: !keptWords ? 'ocr_unavailable' as const : onSlide.length === 0 ? 'no_ocr_words' as const : 'too_few_headline_words' as const }
        : {}),
      ...(bodyCapPx !== null ? { body_cap_px: Math.round(bodyCapPx) } : {}),
      ...(copyEdges ? { copy_top_px: copyEdges.top, copy_left_px: copyEdges.left } : {}),
    },
  }
}

/**
 * ENG-1379 — the slide that ships (a photo-window composite), read again when its paint read no
 * words: the painter's key fade behind the copy can leave tesseract nothing at its confidence floor
 * while the composite reads cleanly. Only words of the slide's copy (and the brand's) count: the
 * photo now under it carries texture tesseract reads as words (prod 4d9c9ad9 slide 5: "il", "Za)",
 * "150"). The crop stays the paint's (it is already applied). Null when OCR is missing, fails, or
 * reads none of the copy here either: the paint's geometry stands.
 */
export async function remeasureShippedSlide(params: {
  png: Buffer
  ocr: CarouselOcrWorker | null
  contract: PaintedTextBoundary
  brandTokens: Set<string>
  /** The slide's copy as handed to the painter. */
  copy: string
  geometry: PaintedTextGeometry
}): Promise<PaintedTextGeometry | null> {
  if (!params.ocr) return null
  const startedAt = Date.now()
  const tokenOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const copyTokens = new Set(params.copy.split(/\s+/).map(tokenOf).filter(Boolean))
  try {
    const words = collectPaintedWords(await params.ocr.recognize(params.png, {}, { blocks: true }))
      .filter((word) => copyTokens.has(tokenOf(word.text)) || params.brandTokens.has(tokenOf(word.text)))
    const { width = WIDTH, height = HEIGHT } = await sharp(params.png).metadata()
    const verdict = auditPaintedText({ words, canvas: { width, height }, contract: params.contract, brandTokens: params.brandTokens })
    if (verdict.status === 'no_text_detected') return null
    return {
      ...params.geometry,
      status: verdict.status,
      words: verdict.wordCount,
      brand_words: verdict.brandWordCount,
      gaps_px: verdict.gapsPx,
      offenders: verdict.offenders,
      measured_ms: params.geometry.measured_ms + (Date.now() - startedAt),
      read_from: 'shipped_slide',
    }
  } catch {
    return null
  }
}

/** ENG-2376 — what the logo's stamp is checked against; nothing when OCR did not read the paint. PURE. */
function logoCopy(slide: Pick<NormalizedPaintedSlide, 'paintedWordBoxes'>, lines: readonly string[], leftMs: number): { lines: readonly string[]; words: readonly PaintedWordBox[]; leftMs: number } | undefined {
  return slide.paintedWordBoxes && lines.length > 0 ? { lines, words: slide.paintedWordBoxes, leftMs } : undefined
}

/**
 * ENG-2376 — a repaint puts the logo on words (ENG-2440: or on the product) where the paint before it did not: a hold it must
 * not bring when it clears only a note. The hold it brings, or none. PURE.
 */
function bringsLogoOverWords(before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): typeof LOGO_OVER_WORDS_CODE | typeof LOGO_OVER_PRODUCT_CODE | null {
  const flagged = (record: Record<string, unknown> | undefined, code: string) => Array.isArray(record?.reason_codes) && record.reason_codes.includes(code)
  return ([LOGO_OVER_WORDS_CODE, LOGO_OVER_PRODUCT_CODE] as const).find((code) => flagged(after, code) && !flagged(before, code)) ?? null
}

/** The reason codes a measured slide carries in place of `exact_copy_ocr_pending`. */
export function paintedTextReasonCodes(geometry: PaintedTextGeometry): string[] {
  switch (geometry.status) {
    case 'inside_safe_area': return ['text_inside_safe_area']
    // Whole and clear of the edge, but inside the 5% margin: painted slide kept, reviewer told.
    case 'inside_margin': return ['text_inside_margin']
    case 'outside_safe_area': return ['text_outside_safe_area']
    // Nothing read, or nothing to read with — the copy check is still pending, and says so.
    case 'no_text_detected': return ['exact_copy_ocr_pending', 'text_geometry_no_text']
    case 'unmeasured': return ['exact_copy_ocr_pending', 'text_geometry_unmeasured']
  }
}

// Five bounded workers keep even the 20-slide input ceiling inside a 300s request while avoiding
// an unbounded provider burst. Each worker reuses the shared generated-graphic ladder below.

/**
 * ENG-422. Two different code paths produce a slide's CONTENT image — a generated one
 * (`ai_fallback`) and a researched photograph (`real_photo`) — and both arrive here as a data URI
 * materialized to the same storage path. Without this the record cannot say which ran, and the
 * question "where did that face come from?" is unanswerable after the fact. It was unanswerable
 * for run 86c897a4, which is why it is recorded now. ENG-720 adds what the figure check said about
 * a generated picture on a named-person slide, and the asset's own reason codes (a refused picture
 * carries `generated_figure_refused`), so "why is this slide text-only?" is answerable from the row.
 */
/**
 * ENG-720 — the content picture's review codes, lifted onto the SLIDE's `reason_codes` so the QA
 * summary and the panel see them on this renderer too, not only under `content_asset`.
 */
// ENG-761 — `illustrations_by_request` is informational, lifted so the panel says WHY there is no photo.
// ENG-856 — so is `no_real_photo_text_only`: the operator said no illustrations and no photo passed.
// ENG-891 — and `photo_desk_no_photo_artwork`: no photo passed the desk, the set's picture is artwork.
// ENG-917 — and the two that say a "no illustrations" slide was painted as artwork anyway, and why.
// ENG-1893 — and `source_video_frame_unconfirmed`: the slide's still is unconfirmed, held for a check.
// ENG-2385 — and `named_person_portrait`: a portrait where the slide mentions an event, held for a check.
// ENG-2402 — and `person_named_by_short_name`: a photo its page names only by a short form of the name, held too.
// ENG-2444 — and `named_person_page_portrait`: a portrait only its own page names, on a slide naming no event, held too.
const CONTENT_ASSET_REVIEW_CODES = new Set([OTHER_PRODUCT_PHOTO_DROPPED_CODE, CLOSING_WITHOUT_PRODUCT_CODE, BRAND_PRODUCT_NOT_SHOWN_CODE, SOURCE_VIDEO_FRAME_UNCONFIRMED, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, NAMED_PERSON_PAGE_PORTRAIT, PAGE_PORTRAIT_SECOND_SITE, 'photo_style_picture_refused', 'generated_figure_refused', 'generated_figure_redrawn', 'generated_figure_redraw_failed', 'generated_incidental_figure_kept', 'generated_figure_check_unavailable', 'content_picture_out_of_time', 'illustrations_by_request', NO_REAL_PHOTO_TEXT_ONLY_CODE, PHOTO_DESK_NO_PHOTO_ARTWORK, NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE, NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE, AI_PICTURE_NAMED_SUBJECT_CODE, REQUESTED_PERSON_SKETCH_CODE, AI_PERSON_LIKENESS_CODE, AI_PERSON_LIKENESS_REFUSED_CODE, PICTURE_NOTE_PERSON_UNCONFIRMED_CODE])
/** ENG-2239 — at most this many close-ups per composite: past it, the words left count as lost. */
const REREAD_MAX_CLOSE_UPS = 8
/** ENG-2239 review — the background around a word is read on a ring this many pixels outside its box (OCR boxes hug the glyphs). */
const WORD_SURROUND_RING_PX = 4
/** ENG-2239 review — a letter pixel counts as kept when the composite has it this close to the paint's colour. */
const LIFTED_LETTER_MAX_DRIFT = 45
/** ...and a word counts as lifted intact when this share of its letter pixels were kept. */
const LIFTED_LETTERS_MIN_KEPT = 0.85
/** ENG-2239 review — the kept letters must still stand out from the slide right around the word: 3:1, large text... */
const REREAD_MIN_INK_CONTRAST = 3
/** ...or, where the style itself paints the word at lower contrast, at least this share of the paint's own contrast. */
const PAINTED_CONTRAST_ALLOWANCE = 0.9

/**
 * ENG-2239 review — was this word lifted onto the composite intact and readable? Measured on the letters themselves,
 * not on a guess: the letter pixels are those of the paint's box that differ from the paint's own background around
 * the word (its box border), so a thin font or a light highlight box is judged on its real strokes. A ghost (ENG-2060:
 * lifted too faintly, blended toward the photo) changes those pixels and fails, however well OCR reads it enlarged or
 * however busy the photo behind it; a word whose letters were kept must also stand against the composite right around
 * it at 3:1, or at the paint's own contrast where the style painted it lower (the paste must not make it harder to
 * read than it was painted). The surround is a ring just outside the box: OCR boxes hug the glyphs. Never passes on a
 * box it cannot measure.
 */
async function wordLiftedIntact(painted: Buffer, composite: Buffer, word: PaintedWordBox, size: { width: number; height: number }): Promise<boolean> {
  const ring = WORD_SURROUND_RING_PX
  const x0 = Math.floor(word.x0)
  const y0 = Math.floor(word.y0)
  const x1 = Math.ceil(word.x1)
  const y1 = Math.ceil(word.y1)
  // The box and a ring just outside it (clamped to the slide): the ring is the background the word sits on.
  const left = Math.max(0, x0 - ring)
  const top = Math.max(0, y0 - ring)
  const width = Math.min(size.width, x1 + ring) - left
  const height = Math.min(size.height, y1 + ring) - top
  if (x1 - x0 < 4 || y1 - y0 < 4 || width <= 0 || height <= 0) return false
  const pixels = async (png: Buffer) => (await sharp(png).extract({ left, top, width, height }).removeAlpha().toColourspace('srgb').raw().toBuffer())
  const [paint, after] = await Promise.all([pixels(painted), pixels(composite)])
  const at = (data: Buffer, index: number) => [data[index * 3], data[index * 3 + 1], data[index * 3 + 2]]
  const distance = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const inBox: number[] = []
  const border: number[] = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = left + x
      const sy = top + y
      if (sx >= x0 && sx < x1 && sy >= y0 && sy < y1) inBox.push(y * width + x)
      else border.push(y * width + x)
    }
  }
  if (border.length === 0) return false
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const background = [0, 1, 2].map((channel) => median(border.map((index) => paint[index * 3 + channel])))
  const letters = inBox.filter((index) => distance(at(paint, index), background) > 60)
  if (letters.length < 0.03 * inBox.length) return false
  const kept = letters.filter((index) => distance(at(after, index), at(paint, index)) <= LIFTED_LETTER_MAX_DRIFT).length / letters.length
  if (kept < LIFTED_LETTERS_MIN_KEPT) return false
  const linear = (value: number) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance = (rgb: number[]) => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
  const contrastOf = (data: Buffer) => {
    const ink = median(letters.map((index) => luminance(at(data, index))))
    const around = median(border.map((index) => luminance(at(data, index))))
    return (Math.max(ink, around) + 0.05) / (Math.min(ink, around) + 0.05)
  }
  // The paste must not make the word harder to read than it was painted: 3:1, or the style's own lower contrast
  // (white on an orange highlight box is 2.5:1 by design), less a small allowance.
  const required = Math.min(REREAD_MIN_INK_CONTRAST, contrastOf(paint) * PAINTED_CONTRAST_ALLOWANCE)
  const contrast = contrastOf(after)
  return Number.isFinite(contrast) && Number.isFinite(required) && contrast >= required
}

/**
 * ENG-2239 — the copy words a composite's whole-slide OCR lost, read again close up before the paste is refused.
 * Only the appearances the composite no longer reads are cropped (where the paint had them), enlarged 3x with no
 * contrast boost, and read alone; the read must show the exact word, and the lettering must stand out from what is
 * behind it (`wordLiftedIntact`: the paint's own letter pixels kept, 3:1 against the slide around them). EVERY missing appearance must pass, so a clear copy of a word elsewhere never
 * stands in for a faded one. A clear word over a photo or in a highlight box, which the whole-slide read missed
 * (staging, 21 Nov: "board said" in Design 9's highlight box), passes; a word lifted too faintly (ENG-2060's ghost) does
 * not. The first word that fails ends it: everything not yet recovered is lost. Returns the words still lost.
 */
export async function rereadLostCopyWords(params: {
  worker: CarouselOcrWorker
  painted: Buffer
  composite: Buffer
  /** The composite's whole-slide read, with boxes. */
  compositeWords: PaintedWordBox[]
  /** The paint's own word boxes, from the read `lost` was counted on; absent, the paint is read again. */
  paintedWordBoxes?: PaintedWordBox[]
  lost: string[]
}): Promise<string[]> {
  const meta = await sharp(params.composite).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const paintedWords = params.paintedWordBoxes ?? collectPaintedWords(await params.worker.recognize(params.painted, {}, { blocks: true }))
  const counts = new Map<string, number>()
  for (const token of params.lost) counts.set(token, (counts.get(token) ?? 0) + 1)
  let closeUps = 0
  const recovered: string[] = []
  for (const [token, times] of counts) {
    const missing = missingAppearancesOf(token, paintedWords, params.compositeWords)
    // Every appearance the composite lost must read: a clear one never stands in for a faded one.
    let readable = missing.length >= times
    for (const word of missing) {
      if (!readable) break
      if (closeUps >= REREAD_MAX_CLOSE_UPS) { readable = false; break }
      closeUps += 1
      const pad = Math.round((word.y1 - word.y0) * 0.6)
      const left = Math.max(0, Math.floor(word.x0) - pad)
      const top = Math.max(0, Math.floor(word.y0) - pad)
      const cropWidth = Math.min(width - left, Math.ceil(word.x1 - word.x0) + 2 * pad)
      const cropHeight = Math.min(height - top, Math.ceil(word.y1 - word.y0) + 2 * pad)
      if (cropWidth < 4 || cropHeight < 4) { readable = false; break }
      if (!(await wordLiftedIntact(params.painted, params.composite, word, { width, height }))) { readable = false; break }
      const closeUp = await sharp(params.composite).extract({ left, top, width: cropWidth, height: cropHeight }).resize({ width: cropWidth * 3 }).greyscale().png().toBuffer()
      // Only a read ON the word counts: the crop's padding can take in a neighbouring copy of it.
      const target = { x0: (word.x0 - left) * 3, y0: (word.y0 - top) * 3, x1: (word.x1 - left) * 3, y1: (word.y1 - top) * 3 }
      const read = collectPaintedWords(await params.worker.recognize(closeUp, {}, { blocks: true }))
        .filter((entry) => Math.min(entry.x1, target.x1) > Math.max(entry.x0, target.x0) && Math.min(entry.y1, target.y1) > Math.max(entry.y0, target.y0))
        .map((entry) => entry.text)
      if (!closeUpReadsAs(token, read)) readable = false
    }
    if (!readable) {
      // Not every lost appearance reads close up: this word and every word not yet recovered stay lost.
      const left = [...params.lost]
      for (const token of recovered) left.splice(left.indexOf(token), 1)
      return left
    }
    for (let i = 0; i < times; i++) recovered.push(token)
  }
  return []
}

/**
 * ENG-891 — thrown inside a slide's paint to send it to the template: its real photo has no window
 * to go in (or the window failed), and a real photo is never repainted. The catch places it untouched.
 */
class PhotoPlacedInTemplate extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'PhotoPlacedInTemplate'
  }
}

/**
 * ENG-2231 — a slide showing a likeness of a real person (photo-real or drawn) gets its "AI-generated image" label, clear of
 * its words and logo; a label that could not be drawn is a review code. The record says what shipped: the likeness
 * as it was finally drawn (photo-real or drawn), whatever the loader expected, and where the label went.
 *
 * ENG-2431 (Andre, 27 Nov) — so does a slide whose AI picture is photo-style (`photoStyle`): it reads as a real photo.
 */
async function labelLikeness(
  png: Buffer,
  slide: CarouselRenderSlide,
  /** The slide's words, in PIXELS (a painted slide's normalized boxes go through `wordBoxesPx`). */
  wordBoxes: ReadonlyArray<{ x: number; y: number; width: number; height: number }> = [],
  logoBox?: { x: number; y: number; width: number; height: number },
  /**
   * Record only (the label is stamped either way): whether the picture that shipped is photo-real. A generated
   * story picture says so on its asset; a slide painting its own likeness follows the register it was painted in.
   */
  shippedPhotoReal?: boolean,
  photoStyle = false,
): Promise<{ png: Buffer; reasonCodes: string[]; record?: Record<string, unknown> }> {
  const likeness = personLikenessOf(slide.asset)
  if (!likeness) {
    if (!photoStyle) return { png, reasonCodes: [] }
    const labelled = await stampAiImageLabel(png, { avoid: [
      ...wordBoxes,
      ...(logoBox ? [{ x: logoBox.x * WIDTH, y: logoBox.y * HEIGHT, width: logoBox.width * WIDTH, height: logoBox.height * HEIGHT }] : []),
    ] })
    return labelled.stamped
      ? { png: labelled.png, reasonCodes: [], record: { ai_image_label: { box: labelled.box, picture: 'photo_style' } } }
      : { png, reasonCodes: [AI_IMAGE_LABEL_FAILED_CODE] }
  }
  const photoReal = slide.asset?.assetType === 'ai_fallback' || shippedPhotoReal === undefined
    ? likeness.depiction === 'photo_real'
    : shippedPhotoReal
  const shipped = { person_likeness: { names: likeness.names, depiction: photoReal ? 'photo_real' : 'drawn' } }
  // ENG-2231 (staging 22 Nov, closing slide `d0e52b99`): a slide recorded "drawn" from its register came out
  // photo-real all the same, with no label. Every likeness is labelled, whatever it was meant to be.
  const avoid = [
    ...wordBoxes,
    // The logo's box is normalized (0–1); the label's are pixels.
    ...(logoBox ? [{ x: logoBox.x * WIDTH, y: logoBox.y * HEIGHT, width: logoBox.width * WIDTH, height: logoBox.height * HEIGHT }] : []),
  ]
  const labelled = await stampAiImageLabel(png, { avoid })
  return labelled.stamped
    ? { png: labelled.png, reasonCodes: [], record: { ...shipped, ai_image_label: { box: labelled.box } } }
    : { png, reasonCodes: [AI_IMAGE_LABEL_FAILED_CODE], record: shipped }
}

/**
 * ENG-2294 — a painted slide's word boxes (`paintedTextBoxes`: normalized, 0–1) in the slide's pixels, for its likeness
 * label. Passed unscaled, they sat in the top-left few pixels and were never in the label's way.
 */
function wordBoxesPx(boxes: ReadonlyArray<{ x: number; y: number; width: number; height: number }>): Array<{ x: number; y: number; width: number; height: number }> {
  return boxes.map((box) => ({ x: box.x * WIDTH, y: box.y * HEIGHT, width: box.width * WIDTH, height: box.height * HEIGHT }))
}

/** ENG-2231 — a template-composed slide's words and logo, for its likeness label to keep clear of. */
function templateLabelAvoid(composed: HtmlFallbackSlideResult) {
  return composedSlideLabelAvoid({
    width: WIDTH,
    height: HEIGHT,
    textItems: composed.textItems,
    logoBox: composed.metrics?.logo?.box,
  })
}

/**
 * ENG-2446 (Andre, 27 Nov: "No approval step, because it's clearly a drawing") — each slide drawn from a real photo of its
 * person (`drawnFromPhoto`) trades its `ai_person_likeness` hold for `person_drawn_from_photo`, and its record names the
 * photo it was drawn from (the caption's "Illustration based on a photo from …"), only when it shipped as that drawing:
 * painted (never the template or the deck layout, which lay its story picture), with the photo as its CONTENT, never
 * repainted without it, read as a drawing (a check that never answered is no read), never as photo-real people, never in
 * the photographic register, and with its "AI-generated image" label stamped. Anything else keeps the hold. Mutates
 * `slideMetadata`.
 */
export function liftDrawnFromPhotoHolds(
  slideMetadata: Array<Record<string, unknown>>,
  slides: ReadonlyArray<Pick<CarouselRenderSlide, 'asset'>>,
  drawnFromPhoto: ReadonlySet<number>,
): void {
  for (const index of drawnFromPhoto) {
    const meta = slideMetadata[index]
    const photo = personLikenessOf(slides[index]?.asset)?.photo
    if (!meta || !photo || meta.status === 'failed') continue
    const codes = Array.isArray(meta.reason_codes) ? meta.reason_codes as string[] : []
    if (!codes.includes(AI_PERSON_LIKENESS_CODE)) continue
    const entries = (meta.reference_manifest as { entries?: Array<{ role?: string; source_url?: string }> } | undefined)?.entries ?? []
    const paintedFromPhoto = entries.some((entry) => entry.role === 'content' && entry.source_url === photo.sourceUrl)
    // Review of #2885 — a positive read that it is a drawing: a check that never answered lifts nothing.
    const made = (meta.style_media as { made_picture?: { reads_as_photo?: boolean | null; unread?: string } } | undefined)?.made_picture
    const readAsDrawing = made?.reads_as_photo === false && !made.unread
    const shippedAsDrawing = readAsDrawing && meta.model !== 'html' && meta.model !== 'deck' && !meta.picture_repaint && meta.picture_register !== 'photographic'
      // Review of #2885 — and with its "AI-generated image" label on it: unlabelled, it stays held.
      && !codes.some((code) => code === PAINTED_ARTWORK_READS_AS_PHOTO_CODE || code === PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE || code === 'html_fallback' || code === AI_IMAGE_LABEL_FAILED_CODE)
    if (!paintedFromPhoto || !shippedAsDrawing) continue
    const content = (meta.content_asset ?? {}) as Record<string, unknown>
    const swap = (list: unknown) => [...(Array.isArray(list) ? list as string[] : []).filter((code) => code !== AI_PERSON_LIKENESS_CODE), PERSON_DRAWN_FROM_PHOTO_CODE]
    slideMetadata[index] = {
      ...meta,
      reason_codes: swap(codes),
      content_asset: {
        ...content,
        // Review of #2885 — the review panel reads these too: no "waits for someone to approve it" left behind.
        ...(Array.isArray(content.reason_codes) ? { reason_codes: Array.from(new Set(swap(content.reason_codes))) } : {}),
        reason_code: 'photo_redrawn_in_style',
        redraw_source: { web_photo: photo.candidateId.startsWith('visual-search-image-'), credit: photo.credit, source_url: photo.sourceUrl },
      },
    }
  }
}

/**
 * ENG-2231 review — `ai_person_likeness` holds a slide only while the likeness is on it: a slide that ships no
 * picture (a template with no picture box, a dropped picture) carries no hold for a person who is not there.
 */
function contentAssetReviewCodes(
  slide: CarouselRenderSlide,
  likenessShown: boolean = Boolean(slide.resolvedImageUrl) || slide.asset?.assetType !== 'ai_fallback',
): string[] {
  // ENG-2233 PR B — the sketch note belongs to the picture: a slide shipping without it carries none.
  return (slide.asset?.reasonCodes ?? []).filter((code) => CONTENT_ASSET_REVIEW_CODES.has(code)
    && (code !== REQUESTED_PERSON_SKETCH_CODE || Boolean(slide.resolvedImageUrl))
    && (code !== AI_PERSON_LIKENESS_CODE || likenessShown))
}

/** ENG-889 — the painted slide's own review codes that are lifted onto the variant's summary. */
const PAINTED_SLIDE_REVIEW_CODES = [
  PAINTED_TEXT_MISMATCH_CODE,
  WORD_CHECK_UNAVAILABLE_CODE,
  PAINTED_TEXT_CUT_AT_EDGE_CODE,
  PAINTED_TEXT_OUTSIDE_SHAPE_CODE,
  STYLE_TEXT_ONLY_SLIDE_CODE,
  PAINTED_PERSON_WITHOUT_SOURCE_CODE,
  PAINTED_UNEXPECTED_TEXT_CODE,
  PAINTED_ARTWORK_READS_AS_PHOTO_CODE,
  ARTWORK_REPEATS_COVER_SUBJECT_CODE,
  ARTWORK_REPEATS_OTHER_SLIDE_CODE,
  ARTWORK_OFF_COPY_CODE,
  TYPEFACE_DIFFERS_FROM_COVER_CODE,
  PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE,
  PAINTED_PHOTOREAL_TEXT_ONLY_CODE,
  PHOTO_STYLE_UNREAD_TEXT_ONLY_CODE,
  PAINTED_PICTURE_UNCHECKED_CODE,
  COVER_WORDS_HARD_TO_READ_CODE,
  SLIDE_WORDS_HARD_TO_READ_CODE,
  PAINTED_TYPE_TOO_SMALL_CODE,
  // ENG-2233 — a note, lifted onto the summary like the rest.
  AI_PICTURE_NAMED_SUBJECT_CODE,
  // ENG-2233 PR B — a note: a drawing of a real person, as the operator asked.
  REQUESTED_PERSON_SKETCH_CODE,
  // ENG-2231 — a hold: the picture is an AI likeness of a real person (held for a person before it posts).
  AI_PERSON_LIKENESS_CODE,
  // ENG-2231 PR B — a note: both image models refused the person, so the slide shows no person.
  AI_PERSON_LIKENESS_REFUSED_CODE,
  // ENG-2292 — a hold: the drawn backup shipped in a carousel of photos.
  DRAWN_IN_PHOTO_CAROUSEL_CODE,
  // ENG-2431 — a hold: a slide naming a real landmark was drawn, in a carousel of photos.
  LANDMARK_DRAWN_AMONG_PHOTOS_CODE,
  // ENG-2376 — a hold: the logo sits on words of the copy and no clear place was found for it.
  LOGO_OVER_WORDS_CODE,
  // ENG-2440 — a hold: the logo sits on the brand's product and no clear place was found for it.
  LOGO_OVER_PRODUCT_CODE,
]

/**
 * ENG-1501 — a slide's review problems a repeat repaint must not bring that its first paint did not
 * have: the painted-slide codes (bar the repeat codes it exists to clear) and words past the safe area.
 */
const REPEAT_REPAINT_PROBLEM_CODES: ReadonlySet<string> = new Set([
  ...PAINTED_SLIDE_REVIEW_CODES.filter((code) => code !== ARTWORK_REPEATS_COVER_SUBJECT_CODE && code !== ARTWORK_REPEATS_OTHER_SLIDE_CODE && code !== ARTWORK_OFF_COPY_CODE && code !== TYPEFACE_DIFFERS_FROM_COVER_CODE
    // ENG-1822 — a spill is a note: it never costs a repeat repaint the publish hold depends on.
    && code !== PAINTED_TEXT_OUTSIDE_SHAPE_CODE
    // ENG-1804 — written after the repeat check, on the cover only: never a repeat repaint's problem.
    && code !== COVER_WORDS_HARD_TO_READ_CODE && code !== SLIDE_WORDS_HARD_TO_READ_CODE
    // ENG-2133 — written last, by the deck's size check.
    && code !== PAINTED_TYPE_TOO_SMALL_CODE
    // ENG-2233 — a note, never a problem a repaint brings.
    && code !== AI_PICTURE_NAMED_SUBJECT_CODE && code !== REQUESTED_PERSON_SKETCH_CODE
    // ENG-2231 — the likeness is the slide's subject, never a problem a repaint brings.
    && code !== AI_PERSON_LIKENESS_CODE && code !== AI_PERSON_LIKENESS_REFUSED_CODE
    // ENG-2376 — a hold like the ones these repaints clear: only a repaint for a note is refused for it (`bringsLogoOverWords`).
    && code !== LOGO_OVER_WORDS_CODE && code !== LOGO_OVER_PRODUCT_CODE),
  'text_outside_safe_area',
])

/** ENG-2036 (review) — what the deck's repeat/typeface check flags on a slide: carried onto a legibility repaint. */
const DECK_CHECK_CODES = [ARTWORK_REPEATS_COVER_SUBJECT_CODE, ARTWORK_REPEATS_OTHER_SLIDE_CODE, ARTWORK_OFF_COPY_CODE, TYPEFACE_DIFFERS_FROM_COVER_CODE]
const DECK_CHECK_FIELDS = ['picture_repeats', 'picture_off_copy', 'typeface_mismatch'] as const

/**
 * ENG-889 — the word check's review codes for the paint that shipped, as the Graphic writes them: a
 * mismatch after the repaint, a check that could not run (never a pass), a painted logo or stray
 * words (a mismatch too, named for the reviewer), a line the judge saw cut at the edge.
 */
export function paintedWordCheckReasonCodes(check: GraphicWordCheck): string[] {
  if (check.status === 'unavailable') return [WORD_CHECK_UNAVAILABLE_CODE]
  return [
    ...(check.status === 'mismatch' ? [PAINTED_TEXT_MISMATCH_CODE] : []),
    ...(check.status === 'mismatch' && check.unexpectedText.length > 0 ? [PAINTED_UNEXPECTED_TEXT_CODE] : []),
    ...(check.status === 'mismatch' && (check.malformedLetters?.length ?? 0) > 0 ? [PAINTED_LETTERS_MALFORMED_CODE] : []),
    ...(check.cutAtEdge.length > 0 ? [PAINTED_TEXT_CUT_AT_EDGE_CODE] : []),
    ...((check.outsideShape?.length ?? 0) > 0 ? [PAINTED_TEXT_OUTSIDE_SHAPE_CODE] : []),
  ]
}

/**
 * ENG-889 — is the repaint better than the mismatched first paint? A clean read is; otherwise the
 * one with more of the copy present (fewer missing lines), then fewer misspelled lines, then fewer
 * stray words. A repaint whose check could not run is not known to be better, so the first stands.
 */
export function paintedWordsBetter(candidate: GraphicWordCheck, current: Extract<GraphicWordCheck, { status: 'mismatch' }>): boolean {
  if (candidate.status === 'match') return true
  if (candidate.status === 'unavailable') return false
  // ENG-1366 — a line set twice counts with the stray words.
  const faults = (check: Extract<GraphicWordCheck, { status: 'mismatch' }>) => [check.missing.length, check.misspelled.length, check.unexpectedText.length + (check.repeated?.length ?? 0)]
  const [a, b] = [faults(candidate), faults(current)]
  const firstDifference = a.findIndex((value, index) => value !== b[index])
  return firstDifference >= 0 && a[firstDifference] < b[firstDifference]
}

/**
 * ENG-891 (staging run 51373c39) — the brand mark's proportions (width / height of the FILE, as the
 * stamp and the template composite it: one aspect source for painted and template slides, review round
 * 1, finding 13); undefined when there is no mark or it cannot be read.
 */
export async function brandMarkAspect(logo: Buffer | undefined): Promise<number | undefined> {
  if (!logo) return undefined
  const size = await sharp(logo).metadata().catch(() => null)
  return size?.width && size?.height ? size.width / size.height : undefined
}

/**
 * ENG-616 (review, round 1, finding 2) — a pinned repaint (word, window or height: the painting
 * model, no ladder) that replaces a paint keeps that paint's provenance: the rungs it fell back from.
 * Otherwise a fallback model's repaint reads as the requested model's own work.
 */
function withPaintProvenance(repainted: GraphicImageResult, original: GraphicImageResult): GraphicImageResult {
  return { ...repainted, fellBackFrom: [...original.fellBackFrom, ...repainted.fellBackFrom] }
}

/** A paint whose words were never read (it left the safe area before its check, or no check ran). */
const UNREAD_WORDS: GraphicWordCheck = { status: 'unavailable', reason: 'not read' }

/**
 * ENG-891 — should `candidate` replace `incumbent` as the slide? Words first: a paint whose words
 * pass beats one whose words do not; between two mismatches the one with fewer faults
 * (`paintedWordsBetter`) wins. Only with the words equal does a usable photo window decide. So a
 * window never rescues garbled words, and correct words keep the slide even when its window failed
 * (the photo is then hard-composited or placed by the template). On a slide with no window both are
 * "usable" and this is ENG-889's words-only choice.
 */
export function preferPaint(
  candidate: { words: GraphicWordCheck; windowUsable: boolean; windowFit?: PhotoWindowFit },
  incumbent: { words: GraphicWordCheck; windowUsable: boolean; windowFit?: PhotoWindowFit },
): boolean {
  // A paint whose words were never read is never better than the one standing (ENG-889).
  if (candidate.words.status === 'unavailable') return false
  const pass = (words: GraphicWordCheck) => words.status === 'match'
  if (pass(candidate.words) !== pass(incumbent.words)) return pass(candidate.words)
  if (!pass(candidate.words)) {
    // Never trade known words for garbled ones, whatever the window.
    if (candidate.words.status === 'mismatch' && incumbent.words.status !== 'mismatch') return false
    if (incumbent.words.status === 'mismatch') {
      if (paintedWordsBetter(candidate.words, incumbent.words)) return true
      if (candidate.words.status === 'mismatch' && paintedWordsBetter(incumbent.words, candidate.words)) return false
    }
  }
  // Equal verdicts, both read: only then does a usable window decide — and between two usable ones,
  // on the measure "short" is judged on (ENG-891, staging run 51373c39; review, round 2): a window
  // that is not short beats one that is; else the better `photoWindowFit` score (the rows asked for it
  // covers, less any overshoot), never its height alone — a window shifted off its box is not a fit.
  if (incumbent.words.status === 'unavailable') return false
  if (candidate.windowUsable !== incumbent.windowUsable) return candidate.windowUsable
  // ENG-1822 — after the window's fit, fewer lines spilling out of their panel wins.
  const spills = (words: GraphicWordCheck) => (words.status === 'unavailable' ? 0 : words.outsideShape?.length ?? 0)
  const fewerSpills = () => spills(candidate.words) < spills(incumbent.words)
  const [a, b] = [candidate.windowFit, incumbent.windowFit]
  if (!candidate.windowUsable || !a || !b) return fewerSpills()
  if (a.short !== b.short) return !a.short
  if (a.score !== b.score) return a.score > b.score
  return fewerSpills()
}

/** ENG-889 — the judge's verdict as the painted slide is held to it, and why it was changed if it was. */
export interface SettledPaintedWordCheck {
  check: GraphicWordCheck
  /**
   * `only_brand_text` — the judge's only complaint was the brand's own text; `only_copy_text` (ENG-994)
   * — the slide's own copy (and brand text), painted again as a label or with a number written another
   * way; `named_nothing` — it said mismatch and named nothing. Each a pass: there is nothing to correct.
   */
  note?: 'only_brand_text' | 'only_copy_text' | 'named_nothing'
}

/**
 * ENG-889 — settle the judge's verdict (ENG-708 `checkGraphicWords`) for a painted slide:
 *  - the brand's own text is never unexpected: a string every word of which is the brand's (its
 *    name, a word of it, its handle, its logo's wordmark — {@link isBrandText}) is dropped;
 *  - ENG-994 / ENG-996 — a string the judge called unexpected that is made only of the slide's own
 *    copy ({@link isPaintedCopyText}: its words, and numbers of the same value — "Dh5,785.00" for
 *    "Dh5,785") is not unexpected;
 *  - what OCR read that may never ship — a placeholder word ("HEADLINE" on an empty pill), ENG-996 a
 *    number the slide's copy does not have ("$1,250.00" on a painted phone) — is unexpected text, a
 *    mismatch that buys the repaint, even when the judge passed the slide or could not run;
 *  - a mismatch left naming nothing is a PASS with a note: nothing to correct means no repaint and
 *    no `painted_text_mismatch`.
 */
export function settlePaintedWordCheck(
  check: GraphicWordCheck,
  params: { ocrUnexpected: string[]; brandTokens: Set<string>; copyLines: string[]; ocrRepeated?: string[] },
): SettledPaintedWordCheck {
  const ocrRepeated = params.ocrRepeated ?? []
  const ocrFails = params.ocrUnexpected.length > 0 || ocrRepeated.length > 0
  const ocrMismatch = (cutAtEdge: string[], outsideShape?: string[]): SettledPaintedWordCheck => ({
    check: {
      status: 'mismatch', misspelled: [], missing: [], unexpectedText: params.ocrUnexpected, cutAtEdge,
      ...(outsideShape?.length ? { outsideShape } : {}),
      ...(ocrRepeated.length ? { repeated: ocrRepeated } : {}),
    },
  })
  if (check.status === 'unavailable') return ocrFails ? ocrMismatch([]) : { check }
  if (check.status === 'match') return ocrFails ? ocrMismatch(check.cutAtEdge, check.outsideShape) : { check }
  const repeated = Array.from(new Set([...(check.repeated ?? []), ...ocrRepeated]))
  const vocabulary = paintedCopyVocabulary(params.copyLines)
  const judged = check.unexpectedText.filter((text) => !isBrandText(text, params.brandTokens)
    && !isPaintedCopyText(text, vocabulary, params.brandTokens))
  const unexpectedText = Array.from(new Set([...judged, ...params.ocrUnexpected]))
  // ENG-1366 — a copy line painted twice (the judge's or OCR's) keeps the paint a mismatch.
  if (check.misspelled.length === 0 && check.missing.length === 0 && unexpectedText.length === 0 && repeated.length === 0) {
    return {
      check: { status: 'match', cutAtEdge: check.cutAtEdge, ...(check.outsideShape?.length ? { outsideShape: check.outsideShape } : {}) },
      note: check.unexpectedText.length === 0
        ? 'named_nothing'
        : check.unexpectedText.every((text) => isBrandText(text, params.brandTokens)) ? 'only_brand_text' : 'only_copy_text',
    }
  }
  return { check: { ...check, unexpectedText, ...(repeated.length ? { repeated } : {}) } }
}

/**
 * ENG-1499 — the words that ship after a real photo is pasted onto a paint (spot, full-bleed or hard
 * composite). The paste puts the photo under or beside the paint's words without moving them, so
 * whether a line is cut at the slide's edge is the PAINT's reading. A cut that only the pasted read
 * sees is the photo's own text or its contrast: on 20 Oct "ON YOU SPURS" (a fan banner in the
 * photo) and a headline the first read had cleared each held a morning carousel as "words cut off".
 * A paint that could not be read leaves the pasted read as it is.
 */
export function pastedWordCheck(pasted: GraphicWordCheck, paint: GraphicWordCheck | null): GraphicWordCheck {
  if (pasted.status === 'unavailable' || !paint || paint.status === 'unavailable') return pasted
  // ENG-1822 — and whether a line spills out of its panel: the pasted photo is not the panel.
  const read = { ...pasted, cutAtEdge: paint.cutAtEdge }
  delete read.outsideShape
  return paint.outsideShape?.length ? { ...read, outsideShape: paint.outsideShape } : read
}

/** ENG-2208 — the lines a pasted slide's word check named, bounded for its photo window record. */
function pastedWordsDetail(check: GraphicWordCheck): Record<string, string[]> {
  if (check.status !== 'mismatch') return {}
  const bounded = (lines: string[]) => lines.slice(0, 6).map((line) => line.slice(0, 120))
  return { missing: bounded(check.missing), misspelled: bounded(check.misspelled) }
}

function wordCheckAttemptRecord(attempt: 'first' | 'repaint' | 'repaint_simplified' | 'repaint_again' | 'photo_window' | 'hard_composite' | 'full_bleed_composite', settled: SettledPaintedWordCheck): Record<string, unknown> {
  const { check } = settled
  return {
    attempt,
    verdict: check.status,
    ...(check.status === 'mismatch'
      ? {
        misspelled: check.misspelled,
        missing: check.missing,
        unexpected_text: check.unexpectedText,
        ...(check.repeated?.length ? { repeated: check.repeated } : {}),
        ...(check.malformedLetters?.length ? { malformed_letters: check.malformedLetters } : {}),
      }
      : {}),
    ...(check.status === 'unavailable' ? { reason: check.reason } : { cut_at_edge: check.cutAtEdge }),
    ...(check.status !== 'unavailable' && check.outsideShape?.length ? { outside_shape: check.outsideShape } : {}),
    ...(settled.note ? { note: settled.note } : {}),
  }
}

function slidePositionsWith(slides: Array<Record<string, unknown> | undefined>, code: string): number[] {
  return slides.flatMap((slide) => Array.isArray(slide?.reason_codes) && (slide.reason_codes as string[]).includes(code)
    && typeof slide?.position === 'number'
    ? [slide.position]
    : [])
}

/**
 * ENG-1893 — which photo each window (or each panel of a stacked window) of a several-window slide
 * shows, as `photosForWindows` deals them: the main photo, each further one, then round again — but a
 * stacked window lists each photo once (it is drawn with that many panels, never one frame twice;
 * production 5e161ad3). Empty for one window.
 */
function windowPhotosRecord(spots: readonly Pick<CarouselPhotoSpot, 'panels'>[], slide: CarouselRenderSlide, more: readonly WindowPhoto[]): Record<string, unknown> {
  if (photosForSpots(spots) < 2) return {}
  const ids = [slide.asset?.candidateId ?? 'main', ...more.map((extra) => extra.candidateId)]
  const perWindow = spots.length ? spots.map((spot) => spot.panels?.length ?? 1) : [1]
  return { window_photos: dealPhotosToWindows(ids, perWindow).flat() }
}

/**
 * ENG-1893 — the further photos a several-window slide shipped, on its `content_asset`: the caption
 * credits a web-found one (`webPhotoCreditLines`) and the review panel names each.
 */
function extraPhotosRecord(placed: readonly WindowPhoto[]): Record<string, unknown> {
  if (placed.length === 0) return {}
  return {
    extra_photos: placed.map((extra) => ({
      candidate_id: extra.candidateId,
      source_url: extra.sourceUrl,
      ...(extra.credit ? { credit: extra.credit } : {}),
      ...(extra.web ? { web_photo: true } : {}),
    })),
  }
}

/**
 * ENG-2231 PR B — a likeness slide every image model refused (or with no time for the second): the slide drops the
 * person, keeps the figure ban its words or note put it under, and carries the refusal NOTE instead of the hold.
 */
export function withoutRefusedLikeness(slide: CarouselRenderSlide, why: string): CarouselRenderSlide {
  const { personLikeness: _likeness, ...asset } = slide.asset
  return {
    ...slide,
    asset: {
      ...asset,
      figureBan: asset.figureBan ?? 'slide',
      reasonCodes: Array.from(new Set([...(asset.reasonCodes ?? []).filter((code) => code !== AI_PERSON_LIKENESS_CODE), AI_PERSON_LIKENESS_REFUSED_CODE])),
      rationale: why,
    },
  }
}

function contentAssetRecord(slide: CarouselRenderSlide): Record<string, unknown> {
  return {
    asset_type: slide.asset?.assetType,
    reason_code: slide.asset?.reasonCode,
    ...(slide.asset?.sourceUrl ? { source_url: slide.asset.sourceUrl } : {}),
    // ENG-845 — the photo's credit ("Photo: outlet" for a web-found one): the post caption prints
    // it at publish, so the painted path records it exactly as the layered path does.
    ...(slide.asset?.credit ? { credit: slide.asset.credit } : {}),
    ...(slide.asset?.reasonCodes?.length ? { reason_codes: slide.asset.reasonCodes } : {}),
    // ENG-723 — 'slide' when this slide names the person, 'piece' when only the deck does.
    ...(slide.asset?.figureBan ? { figure_ban: slide.asset.figureBan } : {}),
    // ENG-2231 PR B — a likeness refused by its model and made by a second one.
    ...(slide.asset?.likenessModelFallback ? { likeness_model_fallback: slide.asset.likenessModelFallback } : {}),
    ...(slide.asset?.figureCheck ? { figure_check: slide.asset.figureCheck } : {}),
    // ENG-1358 — a photo-style story picture's own check.
    ...(slide.asset?.photoStyleCheck ? { photo_style_check: slide.asset.photoStyleCheck } : {}),
    // ENG-1358 — what a generated story picture was made AS.
    ...(slide.asset?.imageRegister ? { image_register: slide.asset.imageRegister } : {}),
    // The sentence the panel points the operator at — what was drawn, or how many seconds were left.
    ...(slide.asset?.rationale ? { rationale: slide.asset.rationale } : {}),
    // ENG-2326 — the brand's own product photo: which one, what it shows, and why this slide.
    ...(slide.asset?.brandProduct
      ? { brand_product: { asset_id: slide.asset.brandProduct.assetId, product: slide.asset.brandProduct.product, why: slide.asset.brandProduct.why, shown: 'photo' } }
      : {}),
    // ENG-825 — why the story picture failed (class, detail, provider, model), when it did.
    ...(slide.asset?.pictureFailure ? { picture_failure: pictureFailureRecord(slide.asset.pictureFailure) } : {}),
  }
}

/**
 * ENG-722 — the content-picture stage on the variant, in the record's own casing. `context_load_ms`
 * is what `loadHtmlCarouselContext` cost — brand identity, visual search, the matcher, photo fetches
 * and the content pictures — and `content_stage.elapsed_ms` the pictures alone, so a starved deck
 * says whether the pictures or the search spent it. Reference materialisation and the manifests,
 * between the context load and the painter, are in neither.
 */
function contentStageRecord(stage: CarouselContentStageRecord | undefined, contextLoadMs: number): Record<string, unknown> {
  return {
    context_load_ms: contextLoadMs,
    content_stage: stage
      ? {
          window_ms: stage.windowMs ?? null,
          per_picture_budget_ms: stage.perPictureBudgetMs,
          waves: stage.waves,
          pictures: stage.pictures,
          skipped_out_of_time: stage.skippedOutOfTime,
          elapsed_ms: stage.elapsedMs,
          // ENG-806 — each picture's wall time, so a slow stage names its slow picture.
          picture_ms: stage.pictureMs ?? null,
          // ENG-808 — of that, the picture's references (fetch, size, face scan).
          picture_references_ms: stage.pictureReferencesMs ?? null,
        }
      : null,
  }
}

/**
 * ENG-806 — where one slide's time went, in wall-clock ms. `wait` is how long the slide queued for
 * a painter (five paint at once); `paint` the whole image ladder, success or not — ENG-860: until
 * the kept paint came back, which is the second paint's when it won (`paint_hedge`); `normalize` the
 * ENG-712 OCR + crop (its OCR share is `text_geometry.measured_ms`); `upload` the slide PNG;
 * `rescue` the template fallback when there was one. A step that did not run is null.
 */
interface SlideTiming {
  wait: number
  /**
   * ENG-2244 — how long the kept paint's references took to prepare (fetch, resize, describe, face
   * scan); on a slide whose paint failed, how long they had been preparing when the ladder gave up.
   */
  references: number | null
  /**
   * ENG-2244 (27 Nov) — how long the slide waited for its STYLE examples before its paint clock
   * started (`awaitPreparedReferences`, up to `carouselReferencesAllowanceMs`). Null when it had no
   * allowance (a repaint pass, no deadline, or no time to spare) or never painted.
   */
  references_wait: number | null
  paint: number | null
  normalize: number | null
  /** ENG-2244 — from the kept paint to the upload: the word check, its repaints and the picture checks. */
  checks: number | null
  upload: number | null
  rescue: number | null
}

export async function materializeResolvedContentReferences(params: {
  runId: string
  variantId: string
  slides: CarouselRenderSlide[]
  client: SupabaseClient
}): Promise<Array<string | undefined>> {
  return Promise.all(params.slides.map(async (slide, index) => {
    const resolved = slide.resolvedImageUrl?.trim()
    if (!resolved) return undefined
    if (/^https?:\/\//i.test(resolved)) return resolved

    try {
      const payload = dataImagePayload(resolved)
      if (!payload) return undefined
      // ENG-1660 — the photo at its camera size re-saved as a PNG was up to 59 MB (5712×4284), past
      // every 5 MB reader. It is stored at most 2880 on its long side, a JPEG when it is opaque.
      const stored = await storableContentReference(Buffer.from(payload, 'base64'))
      const path = `CarouselVariants/${params.runId}/${params.variantId}/references/slide-${index + 1}-content.${stored.extension}`
      const { error } = await uploadWithRetry(params.client, 'A47', path, stored.bytes, {
        contentType: stored.mime,
        upsert: true,
      })
      if (error) throw new Error(error.message)
      const { data: signed, error: signedError } = await params.client.storage
        .from('A47')
        .createSignedUrl(path, 3_600)
      if (signedError) throw new Error(signedError.message)
      if (!signed?.signedUrl) throw new Error('signed content reference URL was not returned')
      return signed.signedUrl
    } catch (error) {
      console.warn(`[ai-reference-carousel] existing slide asset ${index + 1} could not be materialized:`, error)
      return undefined
    }
  }))
}

/** ENG-917 — the render a slide repaint keeps its other slides from. */
/** ENG-1889 — a photo's MIME type from its first bytes (PNG, WebP or GIF; JPEG otherwise), for the face scan. PURE. */
export function imageMimeOf(bytes: Buffer): string {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (bytes.length >= 3 && bytes.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return 'image/jpeg'
}

/**
 * ENG-615 — a template (backup) slide's stored clean background, read off
 * `render_metadata.layout_metrics[]` by slide position. ENG-2064 — with the STYLE reference it was
 * drawn from, and whether that background already carries the words' panel, fade or plain page.
 */
type StoredLayoutMetric = { position: number; backgroundUrl: string; referencePosition?: number; textBackdropPainted?: true }

/** ENG-2064 — a stored metric as read back from jsonb: only the fields this code wrote, well formed. */
function readStoredLayoutMetric(entry: unknown): StoredLayoutMetric | null {
  const row = entry as Record<string, unknown> | null
  if (!row || typeof row.position !== 'number' || typeof row.backgroundUrl !== 'string') return null
  const { referencePosition, textBackdropPainted, ...rest } = row
  return {
    ...rest,
    position: row.position,
    backgroundUrl: row.backgroundUrl,
    ...(typeof referencePosition === 'number' && Number.isInteger(referencePosition) ? { referencePosition } : {}),
    ...(textBackdropPainted === true ? { textBackdropPainted: true as const } : {}),
  }
}

interface RepaintSource {
  variantId: string
  /** The slides this repaint paints, numbered as the deck it renders. */
  positions: Set<number>
  /**
   * ENG-976 — per slide of the deck this repaint renders (index = position − 1): the source render's
   * slide it keeps (that slide's position THERE), or null for a slide painted now. A repaint of the
   * same deck keeps slide n as slide n; a deck with slides added keeps the others at their new places.
   */
  keptFrom: Array<number | null>
  imageUrls: string[]
  slides: Array<Record<string, unknown> & { position: number }>
  layoutMetrics: StoredLayoutMetric[]
  /** ENG-983 — each slide's real photo address (`semantic_image_assignments`), desk-placed or not. */
  photoUrls?: Array<{ position: number; imageUrl: string }>
  /**
   * ENG-976 / ENG-453 — the render whose stored deck anchor this deck's slides were painted against:
   * the source itself when it was anchored, or the render a repaint's anchor came from. None: unanchored.
   */
  anchorVariantId?: string
  /** ENG-2229 — the source was set by the deck layout: its sizes and each slide's saved layers. */
  deckLayout?: DeckLayoutRecord
  /** ENG-2233 PR B — the source's AI pictures were drawn to match a drawn style set: its redone slides are too. */
  styleSetDrawn?: true
  /** ENG-2231 — the source's inside pages were drawn (a set whose cover is a photo, its inside pages line art). */
  styleSetInsideDrawn?: true
}

/**
 * ENG-1877 (prod, 4 Nov: a Fix-slides repaint under a kept cover with no body text set slide 2's body in
 * the cover's condensed all-caps headline face) — when the kept cover shows no body, the kept slide
 * nearest the front that does and carries no real photo, as its source render stored it: the body face
 * the repaint copies. Undefined when the cover has a body, or no such kept slide exists. PURE.
 */
export function keptBodyTypeSlide(
  source: Pick<RepaintSource, 'keptFrom' | 'imageUrls' | 'slides' | 'photoUrls'>,
  slides: ReadonlyArray<{ body?: string | null }>,
): { url: string; position: number } | undefined {
  if (slides[0]?.body?.trim()) return undefined
  for (let index = 1; index < slides.length; index++) {
    const from = source.keptFrom[index]
    const url = from ? source.imageUrls[from - 1] : undefined
    // Review of #2276 — a shipped slide carrying a real photo would hand that photo to the painter sharp
    // (the deck anchor blurs its own for that reason, prod 9edd3170): only a slide with no real photo.
    if (!url || !from || !slides[index]?.body?.trim()) continue
    if (sourceSlidePhotoUrls(source, (position) => position === from).length > 0) continue
    return { url, position: index + 1 }
  }
  return undefined
}

/**
 * ENG-983 — the real-photo addresses on the source render's slides that `on` picks (by their
 * position in that render): desk-placed, kept by an earlier repaint, or placed off the desk.
 */
function sourceSlidePhotoUrls(
  source: Pick<RepaintSource, 'slides' | 'photoUrls'>,
  on: (sourcePosition: number) => boolean,
): string[] {
  const fromDesk = source.slides.flatMap((slide) => {
    if (!on(slide.position)) return []
    const desk = slide.photo_desk as { outcome?: unknown; image_url?: unknown; extra_photos?: unknown } | undefined
    // A slide an earlier repaint kept carries its photo's address itself (`kept_photo_url`).
    const kept = typeof slide.kept_photo_url === 'string' ? [slide.kept_photo_url] : []
    // ENG-1893 — and its further panel photos.
    const extras = desk?.outcome === 'placed' && Array.isArray(desk.extra_photos)
      ? desk.extra_photos.flatMap((extra) => (typeof (extra as { image_url?: unknown })?.image_url === 'string' ? [(extra as { image_url: string }).image_url] : []))
      : []
    return [...kept, ...(desk?.outcome === 'placed' && typeof desk.image_url === 'string' ? [desk.image_url] : []), ...extras]
  })
  // A real photo placed off the desk (a non-desk picture slide, a structured deck) has no desk record.
  const fromAssignments = (source.photoUrls ?? [])
    .filter((entry) => on(entry.position))
    .map((entry) => entry.imageUrl)
  return Array.from(new Set([...fromDesk, ...fromAssignments]))
}

/**
 * ENG-983 — the image addresses of the real photos a repaint keeps: each kept slide's placed photo
 * (`photo_desk.image_url`), so the repainted slides never place or repaint one of them again.
 */
export function keptSlidePhotoUrls(source: Pick<RepaintSource, 'positions' | 'slides' | 'photoUrls'> & { keptFrom?: Array<number | null> }): string[] {
  const keptFrom = source.keptFrom
  return sourceSlidePhotoUrls(source, keptFrom ? (position) => keptFrom.includes(position) : (position) => !source.positions.has(position))
}

/**
 * ENG-453 — the photos the slides being REDONE showed: a redo asked for a different picture never
 * places one of them again (nor a copy of one), whatever else the desk finds.
 */
export function redoneSlidePhotoUrls(source: Pick<RepaintSource, 'keptFrom' | 'imageUrls' | 'slides' | 'photoUrls'>, only?: readonly number[]): string[] {
  const kept = new Set(source.keptFrom.filter((position): position is number => position !== null))
  return sourceSlidePhotoUrls(source, (position) => position <= source.imageUrls.length && !kept.has(position) && (!only || only.includes(position)))
}

/**
 * ENG-917 — the source of a slide repaint: a completed AI render of THIS run in THIS workspace, with
 * every slide present (a kept slide must have its image), and positions that are its own.
 */
export async function loadRepaintSource(
  client: SupabaseClient,
  input: {
    runId: string
    workspaceId: string | null
    sourceVariantId: string
    positions: readonly number[]
    /** ENG-976 — the deck being rendered differs from the source's (slides added): see {@link RepaintSource.keptFrom}. */
    keptFrom?: ReadonlyArray<number | null>
  },
): Promise<{ ok: true; source: RepaintSource } | { ok: false; error: string }> {
  if (!input.workspaceId) return { ok: false, error: 'Workspace is required' }
  const { data, error } = await client.from('content_render_variants')
    .select('id,image_urls,render_metadata')
    .eq('id', input.sourceVariantId)
    .eq('run_id', input.runId)
    .eq('client_workspace_id', input.workspaceId)
    .eq('method', 'ai_reference')
    .in('status', ['pass', 'needs_review'])
    .maybeSingle()
  if (error) return { ok: false, error: `Could not read the carousel render: ${error.message}` }
  const row = data as { id: string; image_urls?: unknown; render_metadata?: unknown } | null
  if (!row) return { ok: false, error: `Variant ${input.sourceVariantId} is not a completed AI render of this carousel.` }
  const imageUrls = Array.isArray(row.image_urls) ? row.image_urls.map((url) => (typeof url === 'string' ? url : '')) : []
  if (imageUrls.length === 0 || imageUrls.some((url) => !url)) return { ok: false, error: 'That render is missing a slide, so its other slides cannot be kept as they are.' }
  const positions = new Set(input.positions)
  const deckSize = input.keptFrom?.length ?? imageUrls.length
  if (positions.size === 0 || [...positions].some((position) => !Number.isInteger(position) || position < 1 || position > deckSize)) {
    return { ok: false, error: `Slides must be between 1 and ${deckSize}.` }
  }
  const keptFrom = input.keptFrom
    ? [...input.keptFrom]
    : imageUrls.map((_, index) => (positions.has(index + 1) ? null : index + 1))
  // ENG-976 — every slide is painted now or kept from ONE source slide that exists; no source slide twice.
  const keptSources = keptFrom.filter((position): position is number => position !== null)
  if (
    keptFrom.some((position, index) => (position === null) !== positions.has(index + 1))
    || keptSources.some((position) => !Number.isInteger(position) || position < 1 || position > imageUrls.length)
    || new Set(keptSources).size !== keptSources.length
  ) {
    return { ok: false, error: 'The slides to keep and to paint do not line up with that render, so no slide was painted.' }
  }
  const metadata = (row.render_metadata && typeof row.render_metadata === 'object' ? row.render_metadata : {}) as Record<string, unknown>
  // A slide painted now is the current frame. A deck stored at another height would mix the two
  // shapes, and Instagram cuts every slide to the first one's shape. A row that saved no size is
  // read from its first slide. A 3:4 slide, or a slide that cannot be read, is refused.
  const differentShape = 'This carousel was made at a different shape, so one slide cannot be redone without mixing the two shapes. Nothing was painted. Make the carousel again to change it; the new one comes out 4:5.'
  let frameHeight = readVariantCanvas(metadata).height
  if (!variantCanvasIsStored(metadata)) {
    // No saved size and no readable first slide is not 4:5. Refuse before anything is painted.
    const probed = imageUrls[0] ? await probedCarouselFrameHeight(imageUrls[0]) : null
    if (!probed) return { ok: false, error: differentShape }
    frameHeight = probed
  }
  if (frameHeight !== HEIGHT) return { ok: false, error: differentShape }
  const slides = (Array.isArray(metadata.slides) ? metadata.slides : [])
    .filter((entry): entry is Record<string, unknown> & { position: number } => Boolean(entry) && typeof (entry as { position?: unknown }).position === 'number')
  const layoutMetrics = (Array.isArray(metadata.layout_metrics) ? metadata.layout_metrics : [])
    .flatMap((entry) => readStoredLayoutMetric(entry) ?? [])
  const semantic = metadata.semantic_image_assignments as { assignments?: unknown } | undefined
  const photoUrls = (Array.isArray(semantic?.assignments) ? semantic.assignments : [])
    .flatMap((entry) => {
      const row = entry as { position?: unknown; assetType?: unknown; imageUrl?: unknown } | null
      return row && typeof row.position === 'number' && row.assetType === 'real_photo' && typeof row.imageUrl === 'string' && row.imageUrl
        ? [{ position: row.position, imageUrl: row.imageUrl }]
        : []
    })
  const anchor = (metadata.deck_anchor && typeof metadata.deck_anchor === 'object' ? metadata.deck_anchor : {}) as { used?: unknown; kept_cover?: { variant_id?: unknown } }
  // A targeted edit copies its parent's record, anchor included, but has no anchor file of its own
  // (and its cover may be the slide it edited): it gives a repaint no anchor. ENG-2237 — an on-slide edit likewise.
  const anchorVariantId = anchor.used !== true || metadata.renderer === 'seedream_targeted_edit' || metadata.renderer === 'slide_layers'
    ? undefined
    : typeof anchor.kept_cover?.variant_id === 'string' ? anchor.kept_cover.variant_id : row.id
  const deckLayout = readDeckLayoutRecord(metadata)
  const styleSetPictures = metadata.style_set_pictures as { drawn?: unknown; inside_drawn?: unknown } | undefined
  const styleSetDrawn = styleSetPictures?.drawn === true
  const styleSetInsideDrawn = styleSetDrawn || styleSetPictures?.inside_drawn === true
  return { ok: true, source: { variantId: row.id, positions, keptFrom, imageUrls, slides, layoutMetrics, photoUrls, ...(anchorVariantId ? { anchorVariantId } : {}), ...(deckLayout ? { deckLayout } : {}), ...(styleSetDrawn ? { styleSetDrawn: true as const } : {}), ...(styleSetInsideDrawn ? { styleSetInsideDrawn: true as const } : {}) } }
}

/** ENG-2229 — a partial redo of a deck set with the earlier, fixed test layout. */
const DECK_OLD_LAYOUT_REDO_ERROR = 'This carousel was made with an earlier test layout. Make the whole carousel again instead of redoing some slides.'

/**
 * ENG-2060 — the style-set slide a slide's template is drawn from: its manifest's LAYOUT anchor, else its own STYLE
 * reference, only a brand style set's (one with an asset id); never the deck anchor; none for an end card. ENG-2229 —
 * shared by the painted path's template slides and the deck layout, so both draw a slide from the same template.
 */
function templateReferencePosition(manifest: CarouselReferenceManifest | undefined, slide: Pick<CarouselRenderSlide, 'endCard'>): number | undefined {
  if (!manifest || slide.endCard) return undefined
  const own = (role: 'layout' | 'style') => manifest.entries.find((entry) => entry.role === role && !isDeckReference(entry) && Boolean(entry.sourceAssetId))
  return (own('layout') ?? own('style'))?.position
}

export interface RenderAiReferenceCarouselResult {
  ok: boolean
  skipped?: boolean
  rendered: number
  total: number
  imageUrls: string[]
  variant?: CarouselRenderVariant
  error?: string
}

// ENG-1609 — every vendor call painting this carousel is recorded against its run (its workspace and
// agent task are added once the row is read).
export async function renderAiReferenceCarouselForRun(params: Parameters<typeof renderAiReferenceCarouselForRunInScope>[0]): ReturnType<typeof renderAiReferenceCarouselForRunInScope> {
  // ENG-2445 — a photo shown whole in a window it does not fill has its surroundings painted on, not a blur of itself.
  const extender = createPhotoExtender({ deadlineAt: params.deadlineAt })
  return withCostAttribution({ runId: params.runId, workspaceId: params.expectedWorkspaceId ?? null }, () => withPhotoExtender(extender, () => renderAiReferenceCarouselForRunInScope(params)))
    .finally(() => { if (extender.attempts.length > 0) console.info('[ai-reference-carousel] photo extensions', { runId: params.runId, attempts: extender.attempts }) })
}

async function renderAiReferenceCarouselForRunInScope(params: {
  runId: string
  serviceClient: SupabaseClient
  expectedWorkspaceId?: string | null
  imageModel?: CarouselAiImageModel
  typographyMode?: CarouselTypographyMode
  referenceMode?: CarouselAiReferenceMode
  /**
   * ENG-616 — when the caller's route deadline is (epoch ms), if it knows. The whole-slide plan
   * is sized on what is LEFT of the provider window at that stage — the context load above it
   * may run its own story-picture ladder for content references — capped at the 240 s the plan always
   * had. Absent, the plan is the nominal one, as before.
   */
  deadlineAt?: number
  /** ENG-889 — paint the cover first as slides 2..n's DECK ANCHOR. Absent: `CAROUSEL_DECK_ANCHOR_ENABLED`. */
  deckAnchor?: boolean
  /**
   * ENG-917 — the run has no operator in chat (automation, the morning editorial): on a "no
   * illustrations" deck, a slide no real photo passed for is painted as artwork, with a review note
   * naming it, instead of shipping text-only for a question nobody can answer.
   */
  unattended?: boolean
  /**
   * ENG-917 — repaint ONLY these slides of an existing render: every other slide keeps that render's
   * image and record, untouched, in a new variant. With `artwork`, the named slides are painted as
   * artwork in the set's look (the operator's choice in chat overrides "no illustrations" for them).
   */
  repaint?: {
    sourceVariantId: string
    positions: readonly number[]
    artwork: boolean
    /**
     * ENG-976 — slides ADDED to the deck: the copy to render (the piece's copy with the new slides in
     * it, not yet saved), and which source slide each slide of it keeps (null = painted now). Absent:
     * the piece's stored copy, slide n kept as slide n.
     */
    added?: { carouselCopy: Record<string, unknown>; keptFrom: ReadonlyArray<number | null> }
    /** ENG-453 — a redo asked for a different picture: the photos the redone slides showed are not placed again. */
    /** ENG-1849 — or only these redone slides' photos (a "Fix slides" round: the others keep theirs). */
    avoidRedonePhotos?: boolean | readonly number[]
    /**
     * ENG-453 — redone slides that were ARTWORK on a "no illustrations" deck (the operator chose it, or
     * no one was there to ask): they are painted as artwork again, never turned text-only by a redo.
     */
    artworkPositions?: readonly number[]
  }
  /** ENG-1547 — paint this queued style-switch row, in the switch's own choice (see `renderCarouselVariantsForRun`). */
  styleSwitch?: { variantId: string; styleChoice: unknown }
  /**
   * ENG-2229 — 'deck': no painter; every slide is its text-free picture with every word set by the compositor at
   * one deck-wide size (`carousel-deck-layout.ts`). A repaint keeps its source version's layout. Absent: 'painted'.
   */
  layout?: 'painted' | 'deck'
}): Promise<RenderAiReferenceCarouselResult> {
  const contextStartedAt = Date.now()
  const referenceMode = params.referenceMode ?? DEFAULT_CAROUSEL_AI_REFERENCE_MODE
  const noPhotoArtwork = params.repaint?.artwork
    ? { by: 'operator' as const, positions: params.repaint.positions }
    : params.repaint?.artworkPositions?.length
      ? { by: 'operator' as const, positions: params.repaint.artworkPositions }
      : params.unattended ? { by: 'unattended' as const } : undefined
  // ENG-917 — the render the repaint keeps its other slides from, checked before anything is spent.
  let repaintSource: RepaintSource | undefined
  if (params.repaint) {
    const loaded = await loadRepaintSource(params.serviceClient, {
      runId: params.runId,
      workspaceId: params.expectedWorkspaceId ?? null,
      sourceVariantId: params.repaint.sourceVariantId,
      positions: params.repaint.positions,
      ...(params.repaint.added ? { keptFrom: params.repaint.added.keptFrom } : {}),
    })
    if (!loaded.ok) return { ok: false, rendered: 0, total: 0, imageUrls: [], error: loaded.error }
    repaintSource = loaded.source
    // ENG-2229 — a deck from the earlier test layout is never partly redone in the new one: refused before anything is spent.
    if (repaintSource.deckLayout && repaintSource.deckLayout.version !== DECK_LAYOUT_VERSION) {
      return { ok: false, rendered: 0, total: 0, imageUrls: [], error: DECK_OLD_LAYOUT_REDO_ERROR }
    }
  }
  // ENG-983 — a repaint never places a photo a kept slide shows; ENG-453 — nor, when a redo asked for a
  // different picture, one the redone slide showed.
  const repaintTakenPhotos = repaintSource
    ? Array.from(new Set([
        ...keptSlidePhotoUrls(repaintSource),
        ...(params.repaint?.avoidRedonePhotos
          ? redoneSlidePhotoUrls(repaintSource, Array.isArray(params.repaint.avoidRedonePhotos) ? params.repaint.avoidRedonePhotos : undefined)
          : []),
      ]))
    : undefined
  // ENG-2229 — a repaint never mixes layouts: it keeps the one its source version was set in.
  const deckLayout = repaintSource ? Boolean(repaintSource.deckLayout) : params.layout === 'deck'
  const context = await loadHtmlCarouselContext(
    params.runId,
    params.serviceClient,
    params.expectedWorkspaceId,
    // Content-asset fallbacks here are only REFERENCES into the whole-slide manifest — generate
    // them single-rung on the story-picture model (ENG-848: GPT Image 2.5 Flare at 1K, was
    // Seedream Lite; see `CAROUSEL_STORY_PICTURE_SETTINGS`) instead of the auto ladder, whose
    // GPT-Image-2 first rung timed out on 5/5 attempts (~45s each, serial) in the 2026-08-14 probe.
    // ENG-722 — and they spend at most their share of the deadline, so the painter after them
    // still has a window: an 8-slide deck reached it with 41 s and shipped eight template slides.
    // ENG-808 — and the painter's style references are prepared while the photo search runs.
    {
      contentAssetModel: CAROUSEL_STORY_PICTURE_SETTINGS.model,
      ...(CAROUSEL_STORY_PICTURE_SETTINGS.resolution ? { contentAssetResolution: CAROUSEL_STORY_PICTURE_SETTINGS.resolution } : {}),
      deadlineAt: params.deadlineAt,
      // ENG-2229 — the deck layout paints nothing: its style references are never described.
      ...(deckLayout ? {} : { prewarmPainterReferences: { referenceMode } }),
      // ENG-892 — the client's current visual lessons, as CLIENT CORRECTIONS in the painter prompt.
      withClientCorrections: true,
      // ENG-891 — a slide that needs a real image is painted with a photo window (raw mode), its photo
      // chosen by the desk: every picture slide of a photo ask, and any slide whose reference shows one.
      photoDesk: referenceMode === 'raw',
      ...(noPhotoArtwork ? { noPhotoArtwork } : {}),
      ...(params.styleSwitch ? { styleChoice: params.styleSwitch.styleChoice } : {}),
      // ENG-917 (review round 1) — a repaint searches and pictures only the slides it paints.
      ...(params.repaint ? { repaintOnly: params.repaint.positions } : {}),
      // ENG-983 — and never places (or repaints) a photo one of the kept slides already shows.
      ...(repaintTakenPhotos ? { keptPhotoUrls: repaintTakenPhotos } : {}),
      // ENG-976 — slides added in chat: the deck with them in, rendered before it is saved.
      ...(params.repaint?.added ? { carouselCopyOverride: params.repaint.added.carouselCopy } : {}),
    },
  )
  // ENG-722 — what the context load cost, on the record beside the painter's window.
  const contextLoadMs = Date.now() - contextStartedAt
  if (!context) {
    return { ok: false, skipped: true, rendered: 0, total: 0, imageUrls: [], error: 'Not a carousel' }
  }

  const workspaceId = params.expectedWorkspaceId ?? await (async () => {
    const { data } = await params.serviceClient
      .from('runs')
      .select('client_workspace_id')
      .eq('id', params.runId)
      .single()
    return (data as { client_workspace_id?: string | null } | null)?.client_workspace_id ?? null
  })()
  if (!workspaceId) {
    return { ok: false, rendered: 0, total: context.input.slides.length, imageUrls: [], error: 'Workspace is required' }
  }
  // ENG-1141 — every paint of this deck is charged to its run and workspace.
  const paintAttribution = runCostAttribution(params.runId, { client_workspace_id: workspaceId })
  // ENG-2038 (review) — a Pexels photo goes on one rescued slide only.
  const rescuedStockPages = new Set<string>()
  // ENG-2038 — each repainted slide's own picture note ("Fix slides"), for a rescue picture's search.
  const slideNotes = new Map<number, string>()
  for (const [index, raw] of (Array.isArray(params.repaint?.added?.carouselCopy?.slides) ? params.repaint!.added!.carouselCopy.slides as unknown[] : []).entries()) {
    const request = readSlidePhotoRequest(raw)
    const position = typeof (raw as { position?: unknown } | null)?.position === 'number' ? (raw as { position: number }).position : index + 1
    if (request?.kind === 'search_again' && request.subject) slideNotes.set(position, request.subject)
  }

  /**
   * ENG-2231 — the picture note a painter or rescue may use for this slide: never one naming a person every model
   * refused (PR B), and only where the render checked it for real people (closing-slide gap, staging 22 Nov: an
   * unchecked note on slide 5 painted Mattar Al Tayer with no hold). An unchecked note is dropped, not drawn.
   */
  const usableSlideNote = (slide: CarouselRenderSlide): string | undefined => {
    if (slide.asset?.reasonCodes?.includes(AI_PERSON_LIKENESS_REFUSED_CODE)) return undefined
    const note = slideNotes.get(slide.position)
    if (note && !pictureNoteCleared(slide.asset)) {
      if (!warnedUncheckedNote.has(slide.position)) {
        warnedUncheckedNote.add(slide.position)
        console.warn(`[carousel-ai] slide ${slide.position}: its picture note was never checked for real people, so the painter does not use it`)
      }
      return undefined
    }
    return note
  }
  const warnedUncheckedNote = new Set<number>()

  const promptVersion = referenceMode === 'raw'
    ? CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION
    : CAROUSEL_AI_REFERENCE_PROMPT_VERSION
  // ENG-917 — a repaint paints only its named slides; the rest are the source render's, as they were.
  const repaintIndexes = repaintSource
    ? context.input.slides.flatMap((slide, index) => (repaintSource!.positions.has(slide.position) ? [index] : []))
    : undefined
  if (repaintSource && (repaintSource.keptFrom.length !== context.input.slides.length || repaintIndexes!.length !== repaintSource.positions.size)) {
    return { ok: false, rendered: 0, total: context.input.slides.length, imageUrls: [], error: 'The carousel changed since that render: its slides no longer line up, so no slide was repainted.' }
  }
  const variant = await createCarouselRenderVariant({
    client: params.serviceClient,
    ...(params.styleSwitch ? { id: params.styleSwitch.variantId } : {}),
    contentOutputId: context.input.contentOutputId,
    runId: params.runId,
    clientWorkspaceId: workspaceId,
    method: 'ai_reference',
    promptVersion,
  })
  // ENG-848 — "Painting 3 of 5" for the chat and the feed chip, one small merge-write per slide.
  const paintProgress = createPaintProgressReporter({
    client: params.serviceClient,
    variantId: variant.id,
    total: repaintIndexes?.length ?? context.input.slides.length,
  })
  // ENG-806 — the render's own clock: `content_render_variants.updated_at` keeps moving after the
  // render (selection, edits), so it cannot say how long the render took.
  const setupStartedAt = Date.now()
  let paintingStartedAt: number | null = null
  let paintingMs: number | null = null
  const timingsRecord = () => {
    const finishedAt = Date.now()
    return {
      started_at: new Date(contextStartedAt).toISOString(),
      finished_at: new Date(finishedAt).toISOString(),
      total_ms: finishedAt - contextStartedAt,
      context_load_ms: contextLoadMs,
      // Reference materialisation + manifests + planning: between the context load and the painters.
      setup_ms: (paintingStartedAt ?? finishedAt) - setupStartedAt,
      painting_ms: paintingMs,
      // ENG-808 — the references prepared while the photo search ran, against that search.
      ...referencePrewarmTimings(context),
    }
  }
  const urls = new Array<string>(context.input.slides.length).fill('')
  const slideMetadata = new Array<Record<string, unknown>>(context.input.slides.length)
  // ENG-917 — the kept slides: the source render's image and record, marked as kept.
  const keptLayoutMetrics: StoredLayoutMetric[] = []
  const keptDeckSlides: DeckLayoutSlideRecord[] = []
  if (repaintSource) {
    context.input.slides.forEach((slide, index) => {
      // ENG-976 — the source slide this one keeps: its own number there, which an added slide may have moved.
      const from = repaintSource!.keptFrom[index]
      if (from === null || from === undefined) return
      urls[index] = repaintSource!.imageUrls[from - 1]
      const record = repaintSource!.slides.find((entry) => entry.position === from)
      // ENG-983 — the kept slide's real photo travels with it, so a repaint of THIS variant knows it too.
      const keptPhoto = keptSlidePhotoUrls({ positions: new Set(), slides: record ? [record] : [], photoUrls: (repaintSource!.photoUrls ?? []).filter((entry) => entry.position === from) })[0]
      slideMetadata[index] = {
        ...(record ?? { status: 'needs_review', reason_codes: [] }),
        position: slide.position,
        kept_from_variant: repaintSource!.variantId,
        ...(from !== slide.position ? { kept_from_position: from } : {}),
        ...(keptPhoto ? { kept_photo_url: keptPhoto } : {}),
      }
      const metric = repaintSource!.layoutMetrics.find((entry) => entry.position === from)
      if (metric) keptLayoutMetrics.push({ ...metric, position: slide.position })
      const deckSlide = repaintSource!.deckLayout?.slides.find((entry) => entry.position === from)
      if (deckSlide) keptDeckSlides.push({ ...deckSlide, position: slide.position })
    })
  }
  const models = new Set<string>()
  // ENG-917 — a kept slide still names the model that painted it.
  for (const record of slideMetadata) if (typeof record?.model === 'string') models.add(record.model)
  // ENG-615 — clean text-free backgrounds for the slides that fell back to the template, so the
  // Canva export layers editable text on these instead of OCR-reconstructing one from a composite
  // that already has the text baked in. Read off `render_metadata.layout_metrics[position].backgroundUrl`.
  // ENG-1731 review — and how the template fitted the words, which the QA snapshot turns into
  // `copy_fit_fallback_used` / `operator_words_kept_over_box`, as it does for the html loop's slides.
  const fallbackLayoutMetrics: Array<StoredLayoutMetric & Pick<HtmlFallbackSlideResult, 'copyFitFallback' | 'copyShortening' | 'headlineClear'>> = [...keptLayoutMetrics]
  let manifests: CarouselReferenceManifest[] = []
  /** ENG-1904 — STYLE URLs of a saved set's painted samples: their photo colour is ours, not a treatment. */
  let paintedSampleStyleUrls = new Set<string>()
  const requestedModel = params.imageModel ?? (
    referenceMode === 'raw'
      ? DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL
      : DEFAULT_CAROUSEL_AI_IMAGE_MODEL
  )
  const typographyMode = params.typographyMode ?? DEFAULT_CAROUSEL_TYPOGRAPHY_MODE
  // ENG-616 — the budget carries one availability fallback when the wave's share of the provider
  // window has room for it, and names it; otherwise the primary alone on that share, as before.
  // Sized AFTER every setup stage below (content assets, reference materialisation, manifests),
  // on what the ladders actually have left under the caller's deadline. The HTML template stays
  // the terminal fallback either way, and a moderation refusal still stops the ladder.
  let providerWindowMs: number | undefined
  /** Made after every setup stage; absent on a setup failure, which records no plan. */
  let slidePlan: CarouselAiSlidePlan | undefined
  /** ENG-889 — the deck constants every raw prompt carried, and what became of the deck anchor. */
  let deckConstants: CarouselDeckConstants | undefined
  let deckAnchor: DeckAnchorRecord | undefined
  // ENG-891 — the photo windows: each slide's plan, the described STYLE references, and the
  // pre-keyed references (served to the painter through `painterPrewarm`).
  let photoPlans: PhotoSlidePlan[] | undefined
  let photoDeckRecord: Record<string, unknown> | undefined
  let photoReferences = new Map<string, DescribedStyleReference>()
  const firstWindows = new Map<number, Promise<PreparedPhotoWindow | null>>()
  const preparedWindows: PreparedPhotoWindow[] = []
  // ENG-2244 — this render's loaded references: every slide, second paint and repaint takes a
  // reference it already fetched and resized from here (the prewarm's own, else one of its own,
  // which the photo desk's prewarm shares).
  const referenceCache = context.referencePrewarm?.cache ?? createReferenceLoadCache()
  const painterPrewarm = context.photoDesk
    ? photoWindowPrewarm(context.referencePrewarm, () => preparedWindows, referenceCache)
    : context.referencePrewarm
  // ENG-2244 staging test switch: the slides' full reference sets start late (never on production).
  const slowReferencesForced = slowReferencesForcedForTests(workspaceId)
  let setupStage = 'materialize_content_references'
  let ocr: LazyCarouselOcrSession | null = null
  /** ENG-1822 — a stray-words repaint's own STYLE references, their words blurred by this render's OCR. */
  const referenceTextMask = createReferenceTextMask(() => ocr?.worker ?? null)
  /** ENG-1822 — each approved photo's prominent text, read once by this render's OCR, kept whole by the crop. */
  const photoTexts = new Map<Buffer, Promise<NormalizedBox[]>>()
  const photoTextsByCandidate = new Map<string, Promise<NormalizedBox[]>>()
  const photoTextOf = (photo: Buffer, asset?: { candidateId?: string; reasonCode?: string }): Promise<NormalizedBox[]> => {
    // ENG-2062 — the operator's own uploaded photo is cropped on its centre, as the Fix slides preview
    // shows it. A kept web photo (`web_search_relevant_image`) keeps the smart crop it was placed with.
    if (asset?.reasonCode === 'operator_upload_selected') return Promise.resolve([OPERATOR_PHOTO_CENTRE])
    const candidateId = asset?.candidateId
    // ENG-2208 review — by the candidate when there is one: the template downloads the same photo again (new
    // bytes, new Buffer) and reuses the painted path's read instead of paying for it twice.
    let pending = (candidateId ? photoTextsByCandidate.get(candidateId) : undefined) ?? photoTexts.get(photo)
    if (!pending) {
      // ENG-1822 (staging 136dde9a) — the matcher's read of the scene's lettering first: OCR cannot read a
      // 3D sign ("BURSA MALAYSIA" lost its "M"); OCR only where the matcher gave no box.
      const analysis = candidateId ? context.imageMatch?.analyses.find((entry) => entry.candidateId === candidateId) : undefined
      const seen = analysis?.textBox
      const text = seen ? Promise.resolve([seen]) : readPhotoText(photo, ocr?.worker ?? null)
      // ENG-1889 — a photo the matcher saw people in keeps their heads and shoulders in the crop too (one
      // cached face scan per placed photo; a scan that fails leaves the crop as it was).
      const people = analysis && (analysis.prominentPeople ?? (analysis.depictsIdentifiablePeople ? 1 : 0)) > 0
        ? Promise.resolve().then(() => detectReferenceFaces(photo, imageMimeOf(photo), paintAttribution)).then(personKeepBoxes).catch(() => [] as NormalizedBox[])
        : Promise.resolve([] as NormalizedBox[])
      pending = Promise.all([text, people]).then(([words, faces]) => [...words, ...faces])
      photoTexts.set(photo, pending)
      if (candidateId) photoTextsByCandidate.set(candidateId, pending)
    }
    return pending
  }
  // ENG-1501 — the deck's repeat check: each painted slide's shipped pixels, the slides painted with a
  // picture of their own (the only ones it repaints), and, for a repeat repaint, what not to show again.
  const shippedSlidePngs = new Map<number, Buffer>()
  /** Painted with a picture of their own (flagged by the check); of those, told their subject (repaintable). */
  const aiPictureSlides = new Set<number>()
  const ownPictureSlides = new Set<number>()
  /**
   * ENG-2326 / ENG-2241 — with two or more in the deck: the slides painted from the brand's own product photo, each in
   * its own view (its place among them, for a slide the plan gave none). They are planned, checked and redrawn as the
   * painted pictures above are. Empty on every other deck.
   */
  const productViews = new Map<number, number>()
  /** The views each was painted in so far, the last one last. */
  const productViewsPainted = new Map<number, string[]>()
  const repeatRepaints = new Map<number, Pick<CarouselPictureSubject, 'avoid' | 'offCopy' | 'otherPictures' | 'target' | 'siblingTargets'>>()
  /** ENG-1579 — the slides painted in the photographic register: the repeat check suggests things for them. */
  const photographicSlides = new Set<number>()
  /** ENG-2241 review — the words that name another company's product on a brand's deck (`planCarouselPictures`). */
  let pictureRivals: string[] = []
  let pictureWorks: string[] = []
  /** ENG-2241 review — the story's own people, confirmed and possible, as the deck's entity reading has them. */
  const storyPeople = (): { people: string[]; maybe: string[] } => {
    const kinds = context.subjectEntityClassification?.status === 'classified' ? context.subjectEntityClassification.kinds : {}
    const named = (kind: string) => Object.keys(kinds).filter((phrase) => kinds[phrase] === kind)
    const requirements = context.subjectRequirements ?? []
    return {
      people: [...new Set([...named('person'), ...requirements.flatMap((requirement) => [...(requirement.personEntities ?? []), ...(requirement.wordsPersonNames ?? [])])])],
      maybe: [...new Set([...named('unsure'), ...requirements.flatMap((requirement) => requirement.identityEntities ?? [])])],
    }
  }
  /** ENG-2241 review — what the planner is told of the deck's names, for the slides it plans. */
  const pictureNames = (positions: readonly number[]) => {
    const kinds = context.subjectEntityClassification?.status === 'classified' ? context.subjectEntityClassification.kinds : {}
    const companies = Object.keys(kinds).filter((phrase) => kinds[phrase] === 'organization')
    const figureBan = context.input.slides.flatMap((slide) => (positions.includes(slide.position) && isNamedPersonSlideAsset(slide.asset) ? [slide.position] : []))
    const people = storyPeople()
    return {
      ...(people.people.length + people.maybe.length > 0 ? { people } : {}),
      ...(figureBan.length > 0 ? { figureBan } : {}),
      ...(context.input.theme.brandName ? { brand: context.input.theme.brandName } : {}),
      ...(companies.length > 0 ? { companies } : {}),
    }
  }
  /** ENG-2241 review — a slide whose picture may show no people: photographic, or under a named person's figure ban. */
  const picturePeopleBanned = (index: number) => photographicSlides.has(index) || isNamedPersonSlideAsset(context.input.slides[index]?.asset)
  /** ENG-1579 — the slides on their second repeat repaint, which ship under their own file name. */
  const secondRepaints = new Set<number>()
  /**
   * ENG-1822 — slides painted whole by the model with no real photo composited in: a typeface repaint
   * redraws only these (a photo slide's composite is its own path, and the cover is the anchor).
   */
  const typeRepaintable = new Set<number>()
  /** ENG-1822 — per slide repainted for its lettering: what the check said about it. */
  const typeRepaints = new Map<number, { note?: string }>()
  /** ENG-2036 — per slide repainted because some of its words did not read on their ground: those words. */
  const legibilityRepaints = new Map<number, string[]>()
  // ENG-1822 — a repaint for lettering alone is a repaint too: its files never overwrite the first paint's.
  // ENG-2036 — nor does a legibility repaint overwrite the paint it may be undone back to (a kept repeat repaint's).
  /** ENG-2133 — per slide repainted because its headline came out too small: the capitals it must reach, and what it had. */
  const typeSizeRepaints = new Map<number, { targetCapPx: number; measuredCapPx: number }>()
  /** ENG-2133 — slides painted around a photo window or photo spots: the deck's size check never repaints them. */
  const windowSlides = new Set<number>()
  /**
   * ENG-2133 — per template slide: what it was composed from and drew, where it was uploaded. ENG-2207 — a
   * headline match that ships replaces `url`, `bgPath`, `first` and `ownComposeCodes` with its own.
   */
  const templateRescues = new Map<number, TemplateRescue>()
  /** ENG-2207 — the painted median the first template headline match read (none: too few measured). */
  let firstPassMedianCapPx: number | undefined
  /** ENG-2208 — the painted body median the first template body match read (none: too few measured). */
  let firstPassBodyMedianCapPx: number | undefined
  // ENG-2133 — a type-size repaint, run last, never overwrites the paint it may be undone back to either.
  const repeatSuffix = (index: number) => (typeSizeRepaints.has(index) ? '-typesize' : legibilityRepaints.has(index) ? '-legible' : secondRepaints.has(index) ? '-repeat2' : repeatRepaints.has(index) || typeRepaints.has(index) ? '-repeat' : '')
  let pictureRepeatsRecord: Record<string, unknown> | null = null
  /** ENG-2241 — what each AI picture shows, planned with the deck's others before painting; and its record. */
  let picturePlan: Promise<CarouselPicturePlan> | undefined
  let picturePlanRecord: Record<string, unknown> | null = null
  /** ENG-2233 PR B — what the style set's pictures read as, before painting. */
  let styleSetRecord: Record<string, unknown> | null = null
  /** ENG-2233 PR B — every picture in the deck's style set reads as a drawing: its AI pictures are drawn too. */
  let styleSetDrawn = false
  /** ENG-2446 — the likeness slides painted from a real photo of the person (their CONTENT is the photo). */
  const drawnFromPhotoSlides = new Set<number>()
  /** ENG-2231 — every picture on the set's INSIDE pages reads as a drawing: slides 2..n are drawn (the cover may not be). */
  let styleSetInsideDrawn = false
  /** ENG-2231 — the style references that read as drawings themselves. */
  const drawnStyleUrls = new Set<string>()
  /**
   * The drawn verdict for the slide at `index`, from its OWN style reference: drawn when the whole set is, when that
   * reference read as a drawing, or when the inside pages are drawn and it is not the cover's (photo) reference. A
   * slide reusing the cover's reference stays photographic, as the cover does.
   */
  /**
   * ENG-2431 (Andre, 27 Nov) — the slide's words, or its picture note, name a real venue or landmark: its AI picture is
   * drawn, never photo-style, and in a carousel of photos it waits for a person.
   */
  const namesLandmarkAt = (slide: CarouselRenderSlide): boolean =>
    landmarksNamedIn([slide.headline, slide.body, usableSlideNote(slide)].filter(Boolean).join('. '), context.subjectEntityClassification).length > 0
  const styleDrawnAt = (index: number): boolean => {
    if (styleSetDrawn) return true
    const own = manifests[index] ? ownStyleReferenceUrl(manifests[index]) : undefined
    if (own && drawnStyleUrls.has(own)) return true
    if (!styleSetInsideDrawn || index === 0) return false
    const cover = manifests[0] ? ownStyleReferenceUrl(manifests[0]) : undefined
    return !own || own !== cover
  }
  /**
   * ENG-2292 — the slide's story picture was made photo-style, failed its check and was swapped for an illustration
   * (ENG-1358), on a slide that would otherwise be photo-style: a drawing among photos.
   */
  const storyPictureDrawnAmongPhotos = (slide: { asset?: { assetType?: string; reasonCodes?: string[] } }, index: number): boolean => {
    const codes = slide.asset?.reasonCodes ?? []
    if (slide.asset?.assetType !== 'ai_fallback' || !codes.includes(PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE)) return false
    return noPhotoPictureRegister({
      photoPolicy: context.photoPolicy,
      noIllustrations: context.noIllustrations,
      reasonCodes: codes.filter((code) => code !== PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE),
      styleSetDrawn: styleDrawnAt(index),
    }) === 'photographic'
  }

  /** ENG-2233 PR B — the style set's references, probed as soon as the manifests exist (shared with the paint checks). */
  const styleSetProbes = new Map<string, Promise<CarouselSlideMediaProbe>>()
  /** ENG-2241 — the slides the plan was asked for: only these wait for it. */
  let picturePlanAsked = new Set<number>()
  /** ENG-2207 — the deck's template headline match, when the whole pass stood down. */
  let templateHeadlineMatchRecord: TemplateHeadlineMatch | null = null
  // A render that could not get as far as its slides: a FAILED variant that says which stage stopped it.
  const failSetup = async (error: unknown): Promise<RenderAiReferenceCarouselResult> => {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[ai-reference-carousel] setup failed', {
      runId: params.runId,
      variantId: variant.id,
      stage: setupStage,
      errorName: error instanceof Error ? error.name : 'UnknownError',
      message,
      stack: error instanceof Error ? error.stack : undefined,
    })
    const failed = await completeCarouselRenderVariant({
      client: params.serviceClient,
      variantId: variant.id,
      status: 'failed',
      imageUrls: [],
      qaSnapshot: {
        version: 1,
        status: 'failed',
        renderedCount: 0,
        expectedCount: context.input.slides.length,
        reasonCodes: ['ai_reference_setup_failed'],
        safeSummary: 'AI-reference rendering could not prepare its selected references.',
        error: message,
        stage: setupStage,
      },
      renderMetadata: {
        renderer: 'ai_reference',
        version: 1,
        prompt_version: promptVersion,
        generation_strategy: referenceMode === 'raw' ? 'raw_reference_first' : 'structured_reference',
        guidance_mode: referenceMode,
        expected_count: context.input.slides.length,
        error: message,
        error_stage: setupStage,
        // ENG-722 — a render that ran out of time before painting says which stage spent it.
        ...contentStageRecord(context.contentStage, contextLoadMs),
        provider_window_ms: providerWindowMs ?? null,
        timings: timingsRecord(),
      },
    })
    return {
      ok: false,
      rendered: 0,
      total: context.input.slides.length,
      imageUrls: [],
      variant: failed,
      error: message,
    }
  }

  // ENG-2229 — the deck layout (Andre, 21 Nov): every slide in its own style-set template, its words set by the
  // compositor at one headline and body size for the inside slides and the cover's own, readable on what is behind them.
  const renderDeckLayoutSlides = async (): Promise<DeckLayoutRecord> => {
    const source = repaintSource?.deckLayout
    if (source && source.version !== DECK_LAYOUT_VERSION) throw new Error(DECK_OLD_LAYOUT_REDO_ERROR)
    const brandMarkUrl = context.input.theme.brandMarkUrl
    const logo = brandMarkUrl
      ? await downloadImageAsBase64(brandMarkUrl).then((downloaded) => (downloaded ? Buffer.from(downloaded.base64, 'base64') : undefined)).catch(() => undefined)
      : undefined
    const meaning = context.copyMeaning ? { ...context.copyMeaning, painted: false } : undefined
    const styleProfile = context.input.styleProfile
    const canvas = { width: WIDTH, height: HEIGHT }
    const deckSlides = context.input.slides
    const indexes = repaintIndexes ?? deckSlides.map((_, index) => index)
    const positionAt = (index: number) => deckSlides[index].position
    const indexOf = (position: number) => deckSlides.findIndex((slide) => slide.position === position)

    // Each slide drawn from the style-set slide the style set assigns it, as the painted path's template slides are.
    const routing = await buildCarouselReferenceManifests({
      client: params.serviceClient,
      input: context.input,
      styleReferenceAssetIds: context.styleReferenceAssetIds,
      adHocStyleReferenceUrls: context.adHocStyleReferenceUrls,
      signedStyleReferenceUrls: context.signedStyleReferenceUrls,
      ...(context.signedStyleReferenceIds ? { signedStyleReferenceIds: context.signedStyleReferenceIds } : {}),
      mode: referenceMode,
    }).catch(() => [] as CarouselReferenceManifest[])
    const routed = deckSlides.map((slide, index): CarouselRenderSlide => {
      const position = templateReferencePosition(routing[index], slide)
      return position === undefined ? slide : { ...slide, routedReferencePosition: position }
    })
    const slotsOf = (slide: CarouselRenderSlide) => resolveCarouselCopySlots(styleProfile, slide, {
      hasBrandMark: Boolean(brandMarkUrl?.trim()),
      logoPlacement: context.input.theme.logoPlacement,
      canvas,
      ...(meaning ? { meaning } : {}),
    })

    const pictureBytes = async (url: string): Promise<Buffer | undefined> => {
      const data = /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(url.trim())
      if (data) return Buffer.from(data[1], 'base64')
      const downloaded = await downloadImageAsBase64(url).catch(() => null)
      return downloaded ? Buffer.from(downloaded.base64, 'base64') : undefined
    }
    type DeckPicture = { bytes?: Buffer; protect?: NormalizedBox[]; slide: CarouselRenderSlide; codes: string[]; rescued?: 'stock' | 'ai' }
    const pictureFor = async (index: number): Promise<DeckPicture> => {
      const slide = routed[index]
      // ENG-2330 — a closing product slide shows its product.
      if (slide.endCard && !brandProductOf(slide.asset)) return { slide, codes: [] }
      // ENG-2421 — a scene slide never pastes the saved photo: its picture is drawn from it, in its own scene, below.
      const scene = brandProductOf(slide.asset)?.scene === true
      const real = scene ? null : approvedPhotoBytes(slide)
      if (real) return { bytes: real, protect: await photoTextOf(real, slide.asset), slide, codes: [] }
      const own = slide.resolvedImageUrl && !scene ? await pictureBytes(slide.resolvedImageUrl) : undefined
      if (own) return { bytes: own, slide, codes: [] }
      // "No illustrations" with no real photo: text only, as asked (ENG-856); never a stand-in picture.
      if (paintsNoPictureByRequest(slide.asset.reasonCodes)) return { slide, codes: [] }
      // A slide whose template has no picture box keeps its plain page.
      if (!referenceSlideHasPictureBox(styleProfile, slide)) return { slide, codes: [] }
      // ENG-2231 PR B review — never the note naming a person every model refused.
      const note = usableSlideNote(slide)
      const band = storyPictureTextBand(resolveCarouselReferenceEntry(styleProfile, slide)?.layout, slide) ?? (() => {
        // No measured layout: the band the template's own text boxes take.
        const slots = slotsOf(slide)
        const boxes = [slots.headline, slots.body].filter((slot) => slot.presence !== 'forbidden').map((slot) => slot.box)
        if (boxes.length === 0) return undefined
        const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - 0.03)
        const bottom = Math.min(1, Math.max(...boxes.map((box) => box.y + box.height)) + 0.03)
        return { top: Math.round(top * 100), bottom: Math.round(bottom * 100) }
      })()
      const rescued = await rescueSlidePicture({
        slide,
        total: deckSlides.length,
        articleTitle: deckSlides[0]?.headline ?? slide.headline,
        queries: note ? [note] : [],
        ...(note ? { pictureWanted: note } : {}),
        ...(params.deadlineAt === undefined ? {} : { deadlineAt: params.deadlineAt }),
        attribution: paintAttribution,
        avoidStock: rescuedStockPages,
        ...(productNoteOf(context.brandProduct, slide.position, { rescue: true }) ? { brandProductNote: productNoteOf(context.brandProduct, slide.position, { rescue: true }) } : {}),
        ...(context.brandProduct?.drawFrom?.get(slide.position) ? { productPhoto: context.brandProduct.drawFrom.get(slide.position)! } : {}),
        // Where the template sets the words over the picture: the picture keeps that band calm.
        ...(band && band !== 'outside' ? { textBand: band } : {}),
        pictureRegister: noPhotoPictureRegister({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations, reasonCodes: slide.asset.reasonCodes, namesLandmark: namesLandmarkAt(slide) }),
        // ENG-2433 — a stock photo only when it fits where the story is set.
        stockFit: { story: storyOf(deckSlides), requirements: context.subjectRequirements ?? [], attribution: paintAttribution },
      }).catch((error) => {
        console.warn('[ai-reference-carousel] deck layout: no picture for slide', { position: slide.position, error: error instanceof Error ? error.message : String(error) })
        return null
      })
      const rescuedBytes = rescued ? await pictureBytes(rescued.resolvedImageUrl) : undefined
      if (rescued && rescuedBytes) {
        // ENG-2431 — drawn only because it names a landmark, among the deck's photo-style pictures: held for a person.
        const landmarkHeld = rescued.kind === 'ai' && landmarkDrawnAmongPhotos({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations, reasonCodes: slide.asset.reasonCodes, namesLandmark: namesLandmarkAt(slide), styleSetDrawn: styleDrawnAt(index) })
        return { bytes: rescuedBytes, slide: { ...slide, resolvedImageUrl: rescued.resolvedImageUrl, asset: rescued.asset }, codes: landmarkHeld ? [LANDMARK_DRAWN_AMONG_PHOTOS_CODE] : [], rescued: rescued.kind }
      }
      return { slide, codes: [DECK_NO_PICTURE_CODE] }
    }
    // Pictures first: whether a slide has one decides its layout (its picture box, or its plain page). A few at a time,
    // so a deck with no photos does not hit the providers' rate limits at once.
    const pictures = new Map<number, DeckPicture>()
    const measured = repaintIndexes ? new Set(indexes) : new Set(deckSlides.map((_, index) => index))
    const pictureIndexes = [...measured]
    let nextPicture = 0
    await Promise.all(Array.from({ length: Math.min(DECK_PICTURE_CONCURRENCY, pictureIndexes.length) }, async () => {
      while (nextPicture < pictureIndexes.length) {
        const index = pictureIndexes[nextPicture++]
        pictures.set(index, await pictureFor(index))
      }
    }))

    /** The words each slide is drawn with: the writer's, or the deck's one shortened headline. */
    const drawn = new Map<number, Pick<CarouselRenderSlide, 'headline' | 'highlightPhrase'>>()
    const slideAt = (index: number): CarouselRenderSlide => ({ ...(pictures.get(index)?.slide ?? routed[index]), ...(drawn.get(index) ?? {}) })
    const setHasCoverTemplate = (styleProfile.referenceSequence ?? []).some((entry) => entry.slideClass === 'cover')
    const groupOf = (index: number): DeckSizeGroup => {
      const slide = routed[index]
      const templateClass = resolveCarouselReferenceEntry(styleProfile, slide)?.slideClass
        ?? carouselSlideClassForArchetypeRole(slotsOf(slide).archetype.role)
      return deckSizeGroup(slide, templateClass, { setHasCoverTemplate })
    }
    const measure = (position: number, sizes: DeckTypeScale) => {
      const index = indexOf(position)
      return measureDeckTemplateSlide({ context, slide: slideAt(index), hasPicture: Boolean(pictures.get(index)?.bytes), headlinePx: sizes.headlinePx, bodyPx: sizes.bodyPx })
    }
    const coverCap = (index: number) => {
      const slots = slotsOf(routed[index])
      const own = slots.headline.typography?.sizePx ?? slots.archetype.headingSizePx
      return Math.min(DECK_TYPE_LIMITS.coverHeadlineMaxPx, Math.max(DECK_TYPE_LIMITS.headlineCapPx, own))
    }
    // A redo is drawn at its source's sizes, so its kept slides still match; a new deck takes the largest that fits.
    const sizeGroup = (group: 'cover' | 'inside'): DeckGroupScale => {
      const members = [...measured].filter((index) => groupOf(index) === group)
      const positions = members.map(positionAt)
      const fixed: DeckTypeScale | undefined = source
        ? group === 'cover'
          ? { headlinePx: source.cover_headline_px ?? source.headline_px, bodyPx: source.cover_body_px ?? source.body_px }
          : { headlinePx: source.headline_px, bodyPx: source.body_px }
        : undefined
      if (fixed) {
        return {
          scale: fixed,
          naturalHeadlinePx: fixed.headlinePx,
          headlineOverflow: positions.filter((position) => !measure(position, fixed).headline),
          bodyOverflow: positions.filter((position) => !measure(position, fixed).body),
        }
      }
      const caps = { headlinePx: group === 'cover' && members.length > 0 ? coverCap(members[0]) : DECK_TYPE_LIMITS.headlineCapPx, bodyPx: DECK_TYPE_LIMITS.bodyCapPx }
      return fitDeckGroupScale(positions, measure, caps)
    }
    let scales = { cover: sizeGroup('cover'), inside: sizeGroup('inside') }

    // A headline too long for its template box even at the minimum gets ONE shorter rewrite (Andre, 20 Nov); never the
    // operator's own words, and only with time left before the deadline.
    const storedCopy = context.carouselCopy?.slides as Array<{ copy_policy?: { operator_fields?: unknown } } | undefined> | undefined
    const operatorHeadline = (index: number) => (meaning?.exactCopy ? OPERATOR_WORDS_FIELDS : meaning?.operatorCopy
      ? readOperatorWordFields(storedCopy?.[positionAt(index) - 1]?.copy_policy?.operator_fields)
      : []).includes('headline')
    const rewriteTime = () => params.deadlineAt === undefined || Date.now() + 45_000 <= params.deadlineAt
    const shortenHeadline = async (index: number, group: DeckGroupScale): Promise<void> => {
      if (operatorHeadline(index) || !rewriteTime()) return
      const slide = slideAt(index)
      const slots = slotsOf(slide)
      // Asked for, and kept at, the room its template box has at the minimum (a redo: at its source's size).
      const target: DeckTypeScale = source ? group.scale : { headlinePx: DECK_TYPE_LIMITS.headlineFloorPx, bodyPx: DECK_TYPE_LIMITS.bodyFloorPx }
      const capacity = deckHeadlineCapacity(target.headlinePx, {
        uppercase: slots.archetype.headingUppercase === true,
        boxWidthPx: slots.headline.box.width * WIDTH,
        maxLines: slots.safeArea.slots.headline.budget.maxLines,
      })
      const rewritten = await rewriteCarouselCopyRemembering({ previousRefusal: null }, {
        slide,
        metric: { headlineLines: capacity.maxLines + 1, bodyLines: 0, fitScale: 1, headlineOverflow: true },
        profile: styleProfile,
        articleTitle: context.articleTitle,
        articleSummary: context.articleSummary,
        reasons: ['headline_overfilled'],
        siblingSlides: deckSlides.filter((other) => other.position !== slide.position)
          .map((other) => ({ position: other.position, kind: other.kind, headline: other.headline, body: other.body })),
        ...(meaning ? { meaning } : {}),
        brandVoiceBrief: context.brandVoiceBrief,
        layered: true,
        headlineCapacity: capacity,
      }).catch(() => null)
      if (!rewritten?.headline || rewritten.headline.trim().split(/\s+/).length >= slide.headline.trim().split(/\s+/).length) return
      // A shorter headline never loses a figure the slide stated: the longer headline is kept instead.
      if (rewritten.droppedFigures?.length) return
      const candidate = { headline: rewritten.headline, highlightPhrase: rewritten.highlightPhrase ?? undefined }
      drawn.set(index, candidate)
      if (!measure(positionAt(index), target).headline) drawn.delete(index)
    }
    const overflowing = [...measured].filter((index) => {
      const group = groupOf(index)
      return group !== 'end_card' && scales[group].headlineOverflow.includes(positionAt(index))
    })
    if (overflowing.length > 0) {
      await Promise.all(overflowing.map((index) => shortenHeadline(index, scales[groupOf(index) as 'cover' | 'inside'])))
      // Shortened headlines join the size search: a new deck sizes again.
      if (drawn.size > 0) scales = { cover: sizeGroup('cover'), inside: sizeGroup('inside') }
    }

    const savedSlides: DeckLayoutSlideRecord[] = [...keptDeckSlides]
    const fileBase = `CarouselVariants/${params.runId}/${variant.id}`
    const publicUrl = (path: string) => params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
    const upload = async (path: string, bytes: Buffer, contentType = 'image/png') => {
      const { error } = await uploadWithRetry(params.serviceClient, 'A47', path, bytes, { contentType, upsert: true })
      if (error) throw new Error(`deck layout upload failed (${path}): ${error.message}`)
      return publicUrl(path)
    }
    await Promise.all(indexes.map(async (index) => {
      const slideStartedAt = Date.now()
      const picture = pictures.get(index) ?? { slide: routed[index], codes: [] }
      const position = positionAt(index)
      const group = groupOf(index)
      const scale = group === 'end_card' ? undefined : scales[group]
      const headlineOver = Boolean(scale?.headlineOverflow.includes(position))
      const bodyOver = Boolean(scale?.bodyOverflow.includes(position))
      const slide = slideAt(index)
      const composeOne = async (withPicture: boolean) => {
        const bytes = withPicture ? picture.bytes : undefined
        if (!scale) {
          // An end card keeps its own fit in its template: its fixed lines are not story copy.
          const result = await composeHtmlFallbackSlide({
            context, slide: bytes ? slide : { ...slide, resolvedImageUrl: undefined }, logo, keepBody: true, strictLegibility: true,
            ...(bytes ? { picture: bytes } : {}),
            ...(params.deadlineAt === undefined ? {} : { deadlineAt: params.deadlineAt }),
          })
          return { result, fit: 'deck_size' as DeckTemplateFit }
        }
        return composeDeckTemplateSlide({
          context, slide, logo,
          ...(bytes ? { picture: bytes, ...(picture.protect?.length ? { pictureProtect: picture.protect } : {}) } : {}),
          headlinePx: scale.scale.headlinePx,
          bodyPx: scale.scale.bodyPx,
          floor: { headlinePx: DECK_TYPE_LIMITS.headlineFloorPx, bodyPx: DECK_TYPE_LIMITS.bodyFloorPx },
          ...(params.deadlineAt === undefined ? {} : { deadlineAt: params.deadlineAt }),
        })
      }
      // One slide that cannot be composed (a damaged picture) is drawn with no picture; one that still fails is left
      // out, so the version is incomplete, never the whole deck lost.
      let composed: Awaited<ReturnType<typeof composeOne>>
      let pictureDropped = false
      try {
        composed = await composeOne(true)
      } catch (error) {
        console.warn('[ai-reference-carousel] deck layout: slide could not be composed', { position, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
        try {
          if (!picture.bytes) throw error
          composed = await composeOne(false)
          pictureDropped = true
        } catch (retryError) {
          slideMetadata[index] = { position, status: 'failed', reason_codes: ['deck_slide_failed'], model: 'deck', error: retryError instanceof Error ? retryError.message.slice(0, 200) : String(retryError) }
          paintProgress.slideFinished()
          return
        }
      }
      const { result, fit: wordsFit } = composed
      // What the template's own fit did to the words, when it ran (an end card, an unmatched slide): on the record, the
      // review codes and the export's metric, as for the painted path's template slides.
      const composeParts = templateComposeRecord(result)
      // ENG-2231 review — the deck layout's likeness (photo-real or drawn) gets its label too, clear of the words and logo.
      const likenessShown = Boolean(picture.bytes) && !pictureDropped && !result.photoDropped && Boolean(picture.slide.resolvedImageUrl)
      const deckLabel = likenessShown
        ? await labelLikeness(result.composite, picture.slide, templateLabelAvoid(result), undefined, undefined, photoStyleLabelApplies(picture.slide))
        : { png: result.composite, reasonCodes: [] as string[], record: undefined }
      const url = await upload(`${fileBase}/slide-${index + 1}.png`, deckLabel.png)
      const backgroundUrl = await upload(`${fileBase}/slide-${index + 1}-bg.png`, result.background)
      // The picture as given (not cropped): a redraw lays it in the template again.
      const pictureUrl = picture.bytes && !pictureDropped
        ? await upload(`${fileBase}/slide-${index + 1}-picture.jpg`, await sharp(picture.bytes).rotate().jpeg({ quality: 90 }).toBuffer(), 'image/jpeg').catch(() => undefined)
        : undefined
      urls[index] = url
      models.add('deck')
      const referencePosition = slide.routedReferencePosition
      fallbackLayoutMetrics.push({
        position,
        backgroundUrl,
        ...(referencePosition === undefined ? {} : { referencePosition }),
        ...composeParts.metric,
      })
      const metrics = result.metrics
      savedSlides.push({
        position,
        ...(pictureUrl ? { picture_url: pictureUrl } : {}),
        manifest: deckSlideManifest({
          position, variantId: variant.id, backgroundUrl, ...(brandMarkUrl && logo ? { logoUrl: brandMarkUrl } : {}),
          composed: { textItems: result.textItems ?? [], metrics: metrics! },
          canvas: { width: WIDTH, height: HEIGHT, background: context.input.theme.background },
          slotTypes: (() => {
            const slots = slotsOf(slide)
            const typeOf = (slot: typeof slots.headline, resolved: typeof slots.safeArea.slots.headline) => ({
              ...(slot.typography ? { lineHeight: slot.typography.lineHeight, letterSpacingEm: slot.typography.letterSpacingEm } : {}),
              maxLines: resolved.budget.maxLines,
            })
            return { headline: typeOf(slots.headline, slots.safeArea.slots.headline), body: typeOf(slots.body, slots.safeArea.slots.body) }
          })(),
        }),
      })
      const shortened = drawn.get(index)
      const cut = Boolean(metrics?.headline?.truncated || metrics?.body?.truncated)
      // Only a slide drawn at its template's own fit can end up under the readable minimum: it is held for a person.
      const tooSmall = scale !== undefined && Boolean(
        (metrics?.headline && metrics.headline.fontSizePx < DECK_TYPE_LIMITS.headlineFloorPx - 0.5)
        || (metrics?.body && metrics.body.fontSizePx < DECK_TYPE_LIMITS.bodyFloorPx - 0.5),
      )
      slideMetadata[index] = {
        position,
        status: 'needs_review',
        reason_codes: Array.from(new Set([
          ...picture.codes,
          ...(pictureDropped || result.photoDropped ? [DECK_NO_PICTURE_CODE] : []),
          ...(shortened ? [DECK_HEADLINE_SHORTENED_CODE] : []),
          ...(headlineOver ? [DECK_HEADLINE_OVERFLOW_CODE] : []),
          ...(bodyOver ? [DECK_BODY_OVERFLOW_CODE] : []),
          ...(cut ? [DECK_WORDS_CUT_CODE] : []),
          ...(wordsFit === 'floor_size' || wordsFit === 'template_own' ? [DECK_SIZE_UNMATCHED_CODE] : []),
          ...(wordsFit === 'over_template' ? [DECK_TEXT_OVER_TEMPLATE_CODE] : []),
          ...(tooSmall ? [DECK_WORDS_TOO_SMALL_CODE] : []),
          ...composeParts.codes,
          ...(metrics && !deckWordsReadable(metrics.colorsUsed) ? [DECK_WORDS_LOW_CONTRAST_CODE] : []),
          ...(picture.rescued ? [picture.rescued === 'stock' ? 'rescue_stock_photo' : 'rescue_ai_picture'] : []),
          ...contentAssetReviewCodes(picture.slide, likenessShown),
          ...deckLabel.reasonCodes,
        ])),
        ...(deckLabel.record ?? {}),
        model: 'deck',
        requested_model: 'deck_layout',
        deck_group: group,
        deck_fit: wordsFit,
        ...(referencePosition === undefined ? {} : { reference_position: referencePosition }),
        headline_font_px: metrics?.headline?.fontSizePx ?? null,
        body_font_px: metrics?.body?.fontSizePx ?? null,
        deck_lines: { headline: metrics?.headline?.lines ?? 0, body: metrics?.body?.lines ?? 0 },
        ...composeParts.fields,
        // `carousel_copy` keeps the writer's words; the slide shows these (as a template slide's `drawn_copy`): the
        // template's own fit when it changed them, else the deck's shortened headline.
        ...(result.drawnCopy ? { drawn_copy: result.drawnCopy } : shortened ? { drawn_copy: { headline: shortened.headline, ...(shortened.highlightPhrase ? { highlightPhrase: shortened.highlightPhrase } : {}) } } : {}),
        // ENG-2439 review — a picture the template left off (a product photo with no room beside the words) is not shown.
        content_asset: result.photoDropped ? { ...contentAssetRecord(slide), rendered: false } : contentAssetRecord(slide),
        ...(picture.slide.asset?.assetType === 'ai_fallback' && picture.slide.asset.imageRegister === 'photographic' ? { picture_register: 'photographic' } : {}),
        ...(picture.rescued ? { rescue_picture: picture.rescued } : {}),
        ...(metrics ? { colors_used: metrics.colorsUsed, fonts_used: metrics.fontsUsed } : {}),
        timing_ms: { total: Date.now() - slideStartedAt },
      }
      paintProgress.slideFinished()
    }))
    const coverPositions = deckSlides.map((_, index) => index).filter((index) => groupOf(index) === 'cover')
    const hasInside = deckSlides.some((_, index) => groupOf(index) === 'inside')
    // No inside slides: the record's inside sizes are the cover's, so slides added later by a redo match it.
    const insideScale = hasInside || coverPositions.length === 0 ? scales.inside.scale : scales.cover.scale
    return {
      version: DECK_LAYOUT_VERSION,
      headline_px: insideScale.headlinePx,
      body_px: insideScale.bodyPx,
      ...(coverPositions.length > 0 ? { cover_headline_px: scales.cover.scale.headlinePx, cover_body_px: scales.cover.scale.bodyPx } : {}),
      slides: savedSlides.sort((a, b) => a.position - b.position),
    }
  }
  let deckRecord: DeckLayoutRecord | undefined
  if (deckLayout) {
    try {
      setupStage = 'deck_layout'
      paintingStartedAt = Date.now()
      deckRecord = await renderDeckLayoutSlides()
      paintingMs = Date.now() - paintingStartedAt
      await paintProgress.close()
    } catch (error) {
      await paintProgress.close()
      return failSetup(error)
    }
  } else try {
    // ENG-615 — the workspace brand mark for an HTML fallback, downloaded LAZILY: a render with no
    // refusal (the common case) pays no extra network round-trip. The promise is memoized so the
    // concurrent workers share ONE fetch on the first fallback. Absent is fine — satori renders
    // without a logo. ENG-891 — on a raw render with a mark it is started now, before the manifests
    // are awaited: a masthead slot is fitted to the mark's proportions (the stamp, the template and the
    // word check share that one fetch, review round 1, finding 8).
    let fallbackLogoPromise: Promise<Buffer | undefined> | null = null
    const loadFallbackLogo = (): Promise<Buffer | undefined> => {
      if (!fallbackLogoPromise) {
        const brandMarkUrl = context.input.theme.brandMarkUrl
        fallbackLogoPromise = brandMarkUrl
          ? downloadImageAsBase64(brandMarkUrl)
              .then((downloaded) => (downloaded ? Buffer.from(downloaded.base64, 'base64') : undefined))
              .catch(() => undefined)
          : Promise.resolve(undefined)
      }
      return fallbackLogoPromise
    }
    if (referenceMode === 'raw' && context.input.theme.brandMarkUrl) void loadFallbackLogo()

    const contentReferenceUrls = await materializeResolvedContentReferences({
      runId: params.runId,
      variantId: variant.id,
      slides: context.input.slides,
      client: params.serviceClient,
    })
    setupStage = 'build_reference_manifests'
    // ENG-1904 — read beside the manifests, in raw mode (where a photo window can take a treatment).
    const sampleAssetIdsPending = referenceMode === 'raw'
      ? paintedSampleAssetIds(params.serviceClient, context.styleReferenceAssetIds).catch(() => new Set<string>())
      : Promise.resolve(new Set<string>())
    manifests = await buildCarouselReferenceManifests({
      client: params.serviceClient,
      input: context.input,
      styleReferenceAssetIds: context.styleReferenceAssetIds,
      adHocStyleReferenceUrls: context.adHocStyleReferenceUrls,
      // ENG-808 — the URLs the warm-up prepared, so each slide finds its references ready.
      signedStyleReferenceUrls: context.signedStyleReferenceUrls,
      ...(context.signedStyleReferenceIds ? { signedStyleReferenceIds: context.signedStyleReferenceIds } : {}),
      contentReferenceUrls,
      mode: referenceMode,
    })
    const sampleAssetIds = await sampleAssetIdsPending
    paintedSampleStyleUrls = new Set(manifests.flatMap((manifest) => manifest.entries
      .filter((entry) => entry.role === 'style' && entry.sourceAssetId && sampleAssetIds.has(entry.sourceAssetId))
      .map((entry) => entry.url)))
    // Staging, 29 Sep — the painted logo follows each slide's own STYLE reference: where it shows a
    // publisher's mark, at about that size; on no slide whose reference shows none; a small corner
    // mark when the set shows none at all. A stamped logo (the brand's own placement) is untouched.
    if (referenceMode === 'raw') {
      manifests = withStyleLogoPlacement(manifests, context.input)
      // ENG-891 (staging run 51373c39) — a masthead slot is asked for at the brand mark's own
      // proportions: a tall or stacked mark at the slot's height, never the slot's width.
      if (manifests.some((manifest) => manifest.logo?.placement === 'style_mark')) {
        const logoAspect = await brandMarkAspect(await loadFallbackLogo())
        if (logoAspect) manifests = fitStyleMarksToLogo(manifests, logoAspect, { width: WIDTH, height: HEIGHT })
      }
      // ENG-1501 — the brand's own logo file is stamped in that box, never painted. Only a file that
      // loads: one that cannot be fetched leaves the painter its LOGO reference, as before.
      if (context.input.theme.brandMarkUrl && await loadFallbackLogo()) manifests = withBrandLogoStamped(manifests, context.input.theme)
    }
    // ENG-979 — the operator's attached logo is stamped where each slide shows a logo, never painted.
    manifests = withOperatorLogoStamped(manifests, context.input.theme)
    // ENG-979 follow-up — "the logo on every slide": a stamped corner logo where the style has no spot.
    manifests = withLogoOnEverySlide(manifests, context.input.theme)
    // ENG-891 — when the photo desk ran: each slide's photo mode (window / template / content reference /
    // artwork), the routed STYLE references described (key colour, cut-out sets), and every window
    // slide's pre-keyed reference started now — before the painters' window is sized, so this setup
    // is not taken out of their time.
    // The operator asked for real photos: every placed photo keeps its real pixels. ONE definition of
    // the ask, the loader's (`carouselPhotoAsk`: the policy, "no illustrations", or their own photos).
    const photoAsk = context.photoAsk ?? carouselPhotoAsk({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations })
    // ENG-2233 PR B — the style set's pictures are read while the photo windows are prepared (awaited before
    // painting), when a slide is sure to paint a picture of its own; a deck of real photos is read only if the
    // photo desk turns one of them into artwork.
    const styleSetReadable = referenceMode === 'raw' && !repaintSource && !context.noIllustrations && context.photoPolicy !== 'illustrations_only' && context.photoPolicy !== 'illustrations_with_people'
    const startStyleSetProbes = () => {
      if (!styleSetReadable || styleSetProbes.size > 0) return
      for (const url of new Set(manifests.map(ownStyleReferenceUrl).filter((url): url is string => Boolean(url)))) {
        styleSetProbes.set(url, probeCarouselSlideMediaAt(url, { timeoutMs: STYLE_MEDIA_PROBE_TIMEOUT_MS, attribution: paintAttribution }))
      }
    }
    if (context.input.slides.some((slide) => !slide.endCard && !paintsNoPictureByRequest(slide.asset?.reasonCodes)
      && slide.asset?.assetType !== 'real_photo' && slide.asset?.assetType !== 'ai_fallback')) startStyleSetProbes()
    if (referenceMode === 'structured') {
      // ENG-891 — no photo window in structured mode: a photo that must stay real goes to the
      // template, never to the painter as CONTENT to be repainted (review, 1 Oct).
      photoPlans = planStructuredPhotoSlides({ input: context.input, photoAsk })
      if (photoPlans.some((plan) => plan.mode === 'template')) {
        photoDeckRecord = {
          structured_mode: true,
          modes: photoPlans.map((plan, index) => ({ position: context.input.slides[index].position, mode: plan.mode, reason: plan.reason })),
        }
      }
    } else if (context.photoDesk || (repaintSource && referenceMode === 'raw')) {
      // ENG-917 — a repaint of artwork slides ran no photo desk (nothing to search), but its slides
      // are still planned: an artwork slide paints with the artwork rules.
      setupStage = 'photo_windows'
      const requirements = context.subjectRequirements.map((requirement) => ({ position: requirement.position, kind: requirement.kind }))
      photoPlans = planPhotoSlides({ input: context.input, manifests, analyses: context.imageMatch.analyses, requirements, photoAsk })
      photoReferences = await describePhotoSpotReferences({
        urls: photoPlans.flatMap((plan) => (plan.mode === 'window' && plan.styleUrl ? [plan.styleUrl] : [])),
        prewarm: context.referencePrewarm,
        timeoutMs: PHOTO_WINDOW_DESCRIBE_TIMEOUT_MS,
      })
      // Recorded only: ENG-986 — a cut-out set places its photos in windows like any other set.
      const cutoutDeck = [...photoReferences.values()].some((reference) => isCutoutTreatment(reference.treatment))
      photoDeckRecord = {
        cutout_set: cutoutDeck,
        set_has_photo_spot: carouselSetHasPhotoSpot(context.input.styleProfile),
        modes: photoPlans.map((plan, index) => ({ position: context.input.slides[index].position, mode: plan.mode, reason: plan.reason })),
      }
      photoPlans.forEach((plan, index) => {
        if (plan.mode !== 'window') return
        // ENG-917 — a kept slide is not painted: its window is not prepared.
        if (repaintIndexes && !repaintIndexes.includes(index)) return
        firstWindows.set(index, preparePhotoWindow({
          slidePosition: context.input.slides[index].position,
          manifest: manifests[index],
          plan,
          reference: plan.styleUrl ? photoReferences.get(plan.styleUrl) : undefined,
        }).then((prepared) => {
          if (prepared) preparedWindows.push(prepared)
          return prepared
        }).catch(() => null))
      })
    }
    setupStage = 'render_slides'
    providerWindowMs = carouselAiProviderWindowMs({ deadlineAt: params.deadlineAt })
    const plan = carouselAiSlidePlan(repaintIndexes?.length ?? context.input.slides.length, requestedModel, { windowMs: providerWindowMs })
    slidePlan = plan
    // Out of time before a single slide is painted: a FAILED variant that says so, not a deck of
    // template slides that reads as complete and gets selected.
    if (plan.budgetMs < MIN_LADDER_RUNG_MS) {
      setupStage = 'out_of_time_before_painting'
      throw new Error(`Out of time before painting: ${providerWindowMs ?? 0} ms of the provider window left for ${context.input.slides.length} slides`)
    }

    // ENG-712 — one OCR worker for the whole render, started now so its cold start overlaps the
    // first wave of image generation. Calls are serialised inside the session; a worker that dies
    // fails every later call instantly instead of hanging (the ENG-427 bounds), and a failed call
    // degrades that slide to `unmeasured` with the centre crop it always had.
    ocr = createLazyCarouselOcrSession()
    ocr.warmUp()
    const brandTokens = brandTokensFor(context.input.theme.brandName)
    const hasBrandMark = Boolean(context.input.theme.brandMarkUrl?.trim())

    /**
     * ENG-803 — the brand set where its logo goes, so the painter was told to leave that corner
     * clear and the exact logo file is stamped there now, on the final slide (after the
     * crop, so it cannot be trimmed). A logo that cannot be fetched leaves the slide unstamped and
     * says so on the record — never a painted stand-in.
     */
    const stampLogo = async (
      png: Buffer,
      manifest: CarouselReferenceManifest,
      textBoxes: NormalizedPaintedSlide['textBoxes'] = [],
      /**
       * ENG-979 review — the crop this slide really got. The painter cleared the style's mark box on its
       * canvas as if the crop were centred (`cropPx`); the crop chooser may keep a different window
       * (`offsetPx`), so the cleared rows land `cropPx - offsetPx` lower on the delivered slide.
       */
      crop?: { cropPx: number; offsetPx: number },
      /** ENG-2376 — the slide's copy, every word OCR read on it and the time it has left: what the logo is checked against. */
      copy?: { lines: readonly string[]; words: readonly PaintedWordBox[]; leftMs: number },
      /** ENG-2440 — where the brand's product is on the slide (`paintedProductRect`): the logo keeps off it too. */
      product?: { box: { left: number; top: number; width: number; height: number }; leftMs: number },
    ): Promise<{ png: Buffer; reasonCodes: string[]; logoStamp?: { box: StampedLogoBox['box']; moved_off_text: boolean; backing_plate?: LogoBackingPlate; words_check?: LogoWordsCheck } }> => {
      if (!manifest.logoStamped) return { png, reasonCodes: [] }
      try {
        const logo = await loadFallbackLogo()
        // ENG-847 — the painter was told to leave the brand's corner clear; when it painted words
        // there anyway (read by OCR above), the stamp moves to the nearest free spot instead of
        // covering them. ENG-979 follow-up (staging deck e58e233f) — EVERY word, the brand's name
        // included (`wordBoxes`): a stamped slide's painter paints no logo, so "TORCHLIGHT 10"
        // opening the headline is copy, and the stamp (now with its plate) sat on top of it.
        // ENG-1539 — a generated set's stamp stays inside the Instagram zone, clear of the counter.
        const instagram = resolveInstagramCarouselSafeZone({
          enforcement: context.input.styleProfile?.safeZoneEnforcement ?? 'advisory',
          canvas: { width: WIDTH, height: HEIGHT },
        })
        /** At its own place, or (ENG-2376) at `place`. */
        const overlayAt = async (place?: StampedLogoBox) => logo
          ? await brandLogoOverlay({
              logo,
              width: WIDTH,
              height: HEIGHT,
              logoPlacement: context.input.theme.logoPlacement,
              // ENG-979 — no brand placement: the box this slide's style shows its mark in, the one the
              // painter was told to leave clear (`stampedLogoRule`).
              ...(!context.input.theme.logoPlacement && manifest.logo && manifest.logo.placement !== 'none'
                ? { detectedBox: croppedLogoBox(manifest.logo.box, crop, HEIGHT) }
                : {}),
              avoid: textBoxes,
              ...(place ? { stamped: place } : {}),
              instagram,
              // ENG-979 follow-up — a logo that would not read on the painted pixels under it gets a plate.
              background: png,
            })
          : null
        const chosen = await overlayAt()
        if (!chosen) return { png, reasonCodes: ['workspace_logo_stamp_failed'] }
        // ENG-2376 — words of the copy under it: the logo moves to a place read and found without any, or stays and the
        // slide is held for a person.
        // ENG-2440 — and off the brand's product: the logo moves to a place clear of both, or stays and the slide is held.
        const leftMs = copy?.leftMs ?? product?.leftMs
        const placed = leftMs !== undefined
          ? await placeLogoOffWords({
              png,
              chosen,
              places: stampedLogoPlaces(chosen.stamped, instagram),
              overlayAt,
              copyLines: copy?.lines ?? [],
              words: copy?.words ?? [],
              ocr: ocr?.worker ?? null,
              budgetMs: Math.min(LOGO_WORDS_BUDGET_MS, leftMs - LOGO_WORDS_RESERVE_MS),
              product: product?.box ?? null,
            })
          : null
        const { stamped, backingPlate, mark: _mark, ...layer } = placed?.overlay ?? chosen
        return {
          png: await sharp(png).composite([layer]).png().toBuffer(),
          reasonCodes: [...(placed?.overWords ? [LOGO_OVER_WORDS_CODE] : []), ...(placed?.overProduct ? [LOGO_OVER_PRODUCT_CODE] : [])],
          logoStamp: {
            box: stamped.box,
            moved_off_text: stamped.movedOffText,
            ...(backingPlate ? { backing_plate: backingPlate } : {}),
            ...(placed ? { words_check: placed.record } : {}),
          },
        }
      } catch (error) {
        console.warn('[ai-reference-carousel] logo stamp failed', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
        return { png, reasonCodes: ['workspace_logo_stamp_failed'] }
      }
    }

    /**
     * ENG-2231 (Andre, 22 Nov) — a slide whose picture is a PHOTO-REAL likeness of a real person carries a small
     * "AI-generated image" label, stamped after the logo and clear of the words and the logo where a corner
     * allows. A drawn likeness carries none (it reads as made); the caption line names both. A label that could
     * not be drawn is on the record (`ai_image_label_failed`): the slide is held for a person either way.
     */
    /**
     * ENG-615 / ENG-712 — compose THIS slide with the brand template so the card completes with a
     * template-styled slide in the gap: when the image model refused or failed (615), and now when
     * it painted a word past the safe area (712). Uploads the composite (and its clean background
     * for the Canva export), writes the slide's metadata, and throws only if the template itself
     * could not be composed — the caller decides what an unrescued slide becomes.
     */
    const rescueWithTemplate = async (rescue: {
      index: number
      slide: CarouselRenderSlide
      manifest: CarouselReferenceManifest
      causeCode: 'image_model_refused' | 'ai_reference_render_failed' | 'text_outside_safe_area' | typeof PHOTO_WINDOW_CODES.inTemplate | typeof PAINTED_PHOTOREAL_TEXT_ONLY_CODE | typeof PHOTO_STYLE_UNREAD_TEXT_ONLY_CODE | typeof END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE
      fellBackFrom: Array<{ model: string; error: string }>
      /** ENG-891 — further codes for the row (the photo window's outcome). */
      reasonCodes?: string[]
      guidance: ReturnType<typeof buildCarouselAiGuidanceContract> | undefined
      typographyResolution: ReturnType<typeof resolveCarouselHeadingTypography> | undefined
      extra?: Record<string, unknown>
      /** ENG-2133 — the slide had painted; what failed came after (OCR, sharp, the upload). */
      afterPaint?: boolean
    }): Promise<void> => {
      const { index, manifest } = rescue
      // ENG-2060 — a story slide's template draws from the STYLE reference it was painted from (its type
      // sizes and picture box), not one re-picked by slide class: its LAYOUT anchor first, else its own
      // style reference. Only a brand style set's reference (one with an asset id: the profile's
      // positions are that set's); an operator's attached style keeps today's routing. End cards keep
      // their own look.
      const referencePosition = templateReferencePosition(manifest, rescue.slide)
      let slide: CarouselRenderSlide = referencePosition === undefined ? rescue.slide : { ...rescue.slide, routedReferencePosition: referencePosition }
      // ENG-2326 — a product photo only the painter could use (its layout has no picture box): the template page stays text.
      const productLeftOff = Boolean(brandProductOf(slide.asset)) && !referenceSlideHasPictureBox(context.input.styleProfile, slide)
      // ENG-2421 — nor does a scene slide paste the saved photo itself: the rescue below draws it in the slide's scene.
      if (productLeftOff || brandProductOf(slide.asset)?.scene) slide = { ...slide, resolvedImageUrl: undefined }
      // ENG-2038 (Andre, 11 Nov: "No slide should be empty or have no images") — a picture slide the
      // template would draw with no picture gets one first: a Pexels photo, else a photo-style AI picture.
      // Before this it shipped as words on a bare page (Maserati Island, A47 News, slides 2, 3 and 6).
      let rescued: Awaited<ReturnType<typeof rescueSlidePicture>> = null
      // ENG-2231 PR B — a note that asked for a person every model refused to paint is not handed to the rescue.
      const rescueNote = usableSlideNote(slide)
      if (!slide.resolvedImageUrl && !slide.endCard && rescue.causeCode !== END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE
        && referenceSlideHasPictureBox(context.input.styleProfile, slide)) {
        rescued = await rescueSlidePicture({
          slide,
          total: context.input.slides.length,
          articleTitle: context.input.slides[0]?.headline ?? slide.headline,
          queries: rescueNote ? [rescueNote] : [],
          ...(rescueNote ? { pictureWanted: rescueNote } : {}),
          ...(params.deadlineAt === undefined ? {} : { deadlineAt: params.deadlineAt }),
          attribution: paintAttribution,
          avoidStock: rescuedStockPages,
          ...(productNoteOf(context.brandProduct, slide.position, { rescue: true }) ? { brandProductNote: productNoteOf(context.brandProduct, slide.position, { rescue: true }) } : {}),
          ...(context.brandProduct?.drawFrom?.get(slide.position) ? { productPhoto: context.brandProduct.drawFrom.get(slide.position)! } : {}),
          // ENG-2433 — a stock photo only when it fits where the story is set.
          stockFit: { story: storyOf(context.input.slides), requirements: context.subjectRequirements ?? [], attribution: paintAttribution },
        }).catch((error) => {
          console.warn('[render-ai-reference-carousel] no rescue picture:', error instanceof Error ? error.message : error)
          return null
        })
        if (rescued) slide = { ...slide, resolvedImageUrl: rescued.resolvedImageUrl, asset: rescued.asset }
      }
      // Review, round 3 — a slide whose STYLE shows no mark ('none') gets none from the template
      // either: the pixels agree with its `workspace_logo_omitted_by_style`.
      const logo = manifest.logo?.placement === 'none' ? undefined : await loadFallbackLogo()
      const fallback = await composeHtmlFallbackSlide({
        context,
        slide,
        logo,
        deadlineAt: params.deadlineAt,
        // ENG-1910 — the painted deck opened this slide's body; its template keeps it under the headline.
        keepBody: referenceMode === 'raw',
        // ENG-2208 — its photo's lettering and people kept whole by the crop, as the painted slides' pastes keep them.
        photoProtect: (picture) => photoTextOf(picture, slide.asset),
      })
      const fileStem = `slide-${index + 1}${repeatSuffix(index)}`
      const path = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}.png`
      // ENG-2231 — a template slide carrying a likeness as its picture gets the label too.
      const rescueLabel = slide.resolvedImageUrl && !fallback.photoDropped
        ? await labelLikeness(fallback.composite, slide, templateLabelAvoid(fallback), undefined, undefined, photoStyleLabelApplies(slide))
        : { png: fallback.composite, reasonCodes: [] as string[], record: undefined }
      const { error: uploadError } = await uploadWithRetry(params.serviceClient, 'A47', path, rescueLabel.png, {
        contentType: 'image/png',
        upsert: true,
      })
      if (uploadError) throw new Error(`fallback upload failed: ${uploadError.message}`)
      urls[index] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
      shippedSlidePngs.set(index, rescueLabel.png)
      // The clean background beside the composite, so the editable export prefers it over the
      // flattened composite (which carries baked text).
      const bgPath = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}-bg.png`
      const { error: bgError } = await uploadWithRetry(params.serviceClient, 'A47', bgPath, fallback.background, {
        contentType: 'image/png',
        upsert: true,
      })
      const composeParts = templateComposeRecord(fallback)
      if (!bgError) {
        fallbackLayoutMetrics.push({
          position: slide.position,
          backgroundUrl: params.serviceClient.storage.from('A47').getPublicUrl(bgPath).data.publicUrl,
          // ENG-2064 — the export lays its text boxes from the same STYLE reference this slide was
          // drawn from, and lays no panel of its own over a background that already carries one.
          ...(referencePosition === undefined ? {} : { referencePosition }),
          ...composeParts.metric,
        })
      }
      models.add('html')
      // ENG-1819 — the style's picture box was a strip: the words took the page and the photo is not on
      // the slide, so the row never says it was placed (nor credits it).
      const placedCodes = [rescue.causeCode, ...(rescue.reasonCodes ?? [])]
      const otherCodes = [
        'html_fallback',
        ...(fallback.photoDropped
          ? [...placedCodes.filter((code) => code !== PHOTO_WINDOW_CODES.inTemplate), 'photo_space_too_small']
          : placedCodes),
        ...carouselBrandIsolationReasonCodes(manifest),
        ...contentAssetReviewCodes(slide, Boolean(slide.resolvedImageUrl) && !fallback.photoDropped),
        ...rescueLabel.reasonCodes,
        ...(rescued ? [rescued.kind === 'stock' ? 'rescue_stock_photo' : 'rescue_ai_picture'] : []),
        ...(Array.isArray(rescue.extra?.reason_codes) ? rescue.extra.reason_codes as string[] : []),
      ]
      // ENG-2133 — what composed this slide, so the deck can compose its headline again at its painted
      // siblings' size; and the codes only that compose added (the only ones a recompose may replace).
      const styleSetHeadlinePx = referenceTypeSizes(context.input.styleProfile, referencePosition ?? routedStylePosition(manifest))?.headline?.sizePx
      templateRescues.set(index, {
        slide, logo, url: urls[index], fileStem, bgPath, first: fallback, original: fallback,
        // ENG-2219 — a headline set smaller to clear what was under it: the match's limits are read against its size before.
        firstHeadlinePx: fallback.headlineClear?.outcome === 'smaller' ? fallback.headlineClear.fromPx : fallback.metrics?.headline?.fontSizePx,
        ownComposeCodes: composeParts.codes.filter((code) => !otherCodes.includes(code)),
        ...(referencePosition === undefined ? {} : { referencePosition }),
        ...(styleSetHeadlinePx ? { styleSetHeadlinePx } : {}),
      })
      slideMetadata[index] = {
        position: slide.position,
        status: 'needs_review',
        // ENG-1731 review — the template fitted the words (or kept the operator's over their box).
        reason_codes: Array.from(new Set([...otherCodes, ...composeParts.codes])),
        model: 'html',
        requested_model: requestedModel,
        // `fell_back_from` names the model that declined and why, so "why is this slide a
        // template render?" is answerable from the row.
        fell_back_from: rescue.fellBackFrom,
        // ENG-2133 — the same answer as one countable word.
        fallback_cause: htmlFallbackCause(rescue.causeCode, rescue.fellBackFrom, { afterPaint: rescue.afterPaint }),
        // ENG-2133 — the sizes the template set its words at, beside its painted siblings' measured ones.
        // ENG-1731 — and, when it fitted the words to its box (smaller, or cut at a word), how, and the
        // words the slide actually shows.
        ...composeParts.fields,
        // ENG-2231 — where the likeness label went.
        ...(rescueLabel.record ?? {}),
        reference_manifest: sanitizeCarouselReferenceManifest(manifest),
        content_asset: fallback.photoDropped || productLeftOff ? { ...contentAssetRecord(slide), rendered: false } : contentAssetRecord(slide),
        ...(rescue.guidance ? { guidance_contract: rescue.guidance } : {}),
        ...(rescue.typographyResolution ? { typography_resolution: rescue.typographyResolution } : {}),
        reference_mode: referenceMode,
        // ENG-1358 (review, 20 Oct) — the template draws the slide's story picture when it keeps one: a
        // photo-style one is labelled (review card, caption line) as on a painted slide.
        ...(slide.resolvedImageUrl && slide.asset?.assetType === 'ai_fallback' && slide.asset.imageRegister === 'photographic'
          ? { picture_register: 'photographic' }
          : {}),
        ...(rescued ? { rescue_picture: rescued.kind } : {}),
        ...(rescue.extra ?? {}),
      }
    }

    // ENG-889 — what every slide of the deck shares, stated the same on each raw prompt; and whether
    // the cover paints first to become slides 2..n's DECK ANCHOR.
    deckConstants = referenceMode === 'raw' ? buildCarouselDeckConstants(context.input) : undefined
    const anchorPlan = carouselDeckAnchorPlan({
      // ENG-917 — a repaint of named slides paints no cover to anchor on: the kept slides stand as they are.
      enabled: repaintSource ? false : params.deckAnchor,
      referenceMode,
      slideCount: context.input.slides.length,
      slideBudgetMs: plan.budgetMs,
      deadlineAt: params.deadlineAt,
    })
    deckAnchor = anchorPlan.use
      ? { enabled: true, used: false, wait_ms: anchorPlan.waitMs, spare_ms: anchorPlan.spareMs }
      : { enabled: false, used: false, reason: anchorPlan.reason }
    let anchorUrl: string | undefined
    /** ENG-1877 — a kept slide with body text, for a repaint whose kept cover has none. */
    let bodyType: { url: string; position: number } | undefined
    /** ENG-1908 — the slides whose paint was actually sent the BODY TYPE reference (by position). */
    const bodyTypeSent = new Set<number>()
    /** Which paint of the cover the anchor is; or why the cover is none. */
    let deckAnchorSource: DeckAnchorRecord['source']
    let coverAnchorMiss: string | undefined
    /** Called once the cover's anchor exists and is word-checked, or the cover ended without one: slides 2..n go. */
    let settleCoverAnchor: () => void = () => {}
    const coverAnchorSettled = new Promise<void>((resolve) => { settleCoverAnchor = resolve })
    /** The painted cover, unstamped, where slides 2..n's painter can fetch it. Undefined on failure. */
    const uploadDeckAnchor = async (png: Buffer): Promise<string | undefined> => {
      const anchorPath = `CarouselVariants/${params.runId}/${variant.id}/references/deck-anchor.png`
      let uploadTimer: ReturnType<typeof setTimeout> | undefined
      try {
        // Slides 2..n wait on this upload: a stalled one is no anchor, never a held deck.
        const { error } = await Promise.race([
          params.serviceClient.storage.from('A47').upload(anchorPath, png, { contentType: 'image/png', upsert: true }),
          new Promise<never>((_, reject) => { uploadTimer = setTimeout(() => reject(new Error('deck anchor upload timed out')), DECK_ANCHOR_UPLOAD_TIMEOUT_MS) }),
        ])
        if (error) throw new Error(error.message)
        const url = params.serviceClient.storage.from('A47').getPublicUrl(anchorPath).data.publicUrl
        // Prepared (fetched, face-masked, described) once, before slides 2..n ask for it.
        context.referencePrewarm?.warm([url], 'style', { describeStyle: true })
        return url
      } catch (error) {
        // No anchor is a deck painted as before, never a failed cover.
        console.warn('[ai-reference-carousel] deck anchor upload failed', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
        return undefined
      } finally {
        clearTimeout(uploadTimer)
      }
    }
    /** How many of slides 2..n were painted with the anchor in their references. */
    /** The slides painted under the deck anchor, each counted once however often it is repainted. */
    const anchoredSet = new Set<number>()
    /**
     * Staging, 29 Sep (item 16) — what the cover's picture shows (the style describer's subjects), read
     * once when the anchor goes up: before slides 2..n paint.
     */
    let coverSubjects: Promise<string[]> | undefined
    const rememberCoverAnchor = (png: Buffer) => {
      // The describer the painter's own references use (one vision call; the anchor's prewarm shares
      // its cache). With no key nothing is read, and slides paint with the cover's headline alone.
      coverSubjects = process.env.OPENROUTER_API_KEY?.trim()
        ? describeStyleReference(png, 'image/png', paintAttribution).then((described) => described.excludedSubjects ?? []).catch(() => [])
        : Promise.resolve([])
    }
    /** `promise`, or null once `ms` has passed (or when it rejects). */
    const within = async <T,>(promise: Promise<T>, ms: number): Promise<T | null> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([promise.catch(() => null), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms) })])
      } finally {
        clearTimeout(timer)
      }
    }
    // ENG-2326 / ENG-2241 — a product slide, as the picture plan is told of it.
    const closesOnProduct = (slide: CarouselRenderSlide) => Boolean(slide.endCard) || slide.styleArchetypeRole === 'close_cta'
    const productViewSlide = (slide: CarouselRenderSlide) => ({
      position: slide.position,
      product: brandProductOf(slide.asset)!.product,
      ...(brandProductOf(slide.asset)!.visibleParts ? { parts: brandProductOf(slide.asset)!.visibleParts } : {}),
      ...(closesOnProduct(slide) ? { closing: true } : {}),
      ...(brandProductOf(slide.asset)!.scene ? { scene: true } : {}),
      ...(brandProductOf(slide.asset)!.focus ? { focus: brandProductOf(slide.asset)!.focus } : {}),
    })
    /** A redo: the source render's record of a slide, and the product view it was painted in. */
    const sourceRecord = (index: number) => {
      // A slide added to the deck has no earlier paint of its own.
      const from = repaintSource?.keptFrom[index] ?? (params.repaint?.added ? undefined : context.input.slides[index]?.position)
      return repaintSource?.slides.find((entry) => entry.position === from)
    }
    /** What a kept slide shows of the brand's product: painted from its photo, or the photo itself. */
    const productShown = (index: number): string | undefined => {
      const asset = sourceRecord(index)?.content_asset as { rendered?: boolean; brand_product?: { shown?: string } } | undefined
      return asset?.rendered === false ? undefined : asset?.brand_product?.shown
    }
    const keepsProduct = (index: number): boolean => ['painted', 'drawn'].includes(productShown(index) ?? '')
    const keptProductView = (index: number): string | undefined => {
      const view = keepsProduct(index) ? sourceRecord(index)?.planned_picture : undefined
      return typeof view === 'string' ? currentProductView(view) : undefined
    }
    /** The views the kept slides of a redo were painted in. */
    const keptViews = () => (repaintIndexes ? context.input.slides.flatMap((_, index) => (repaintIndexes.includes(index) ? [] : keptProductView(index) ?? [])) : [])
    /** A slide redone alone keeps the view it had, unless a different picture was asked for or that one repeats. */
    const redoneProductView = (index: number): { view?: string; replaced?: true } => {
      const view = keptProductView(index)
      const asked = params.repaint?.avoidRedonePhotos
      const codes = sourceRecord(index)?.reason_codes
      const replaced = (Array.isArray(asked) ? asked.includes(context.input.slides[index].position) : Boolean(asked))
        || (Array.isArray(codes) && codes.some((code) => code === ARTWORK_REPEATS_COVER_SUBJECT_CODE || code === ARTWORK_REPEATS_OTHER_SLIDE_CODE))
      return { ...(view ? { view } : {}), ...(replaced ? { replaced: true } : {}) }
    }
    /** The view a product slide is painted in: a redraw's, the plan's, the one it had, or a plain one by its place. */
    const productViewOf = (index: number, plannedSubject: string | undefined): string => {
      const brief = repeatRepaints.get(index)
      const given = brief?.target ?? plannedSubject ?? (brief ? productViewsPainted.get(index)?.at(-1) : undefined)
      if (given) return given
      const redone = redoneProductView(index)
      return redone.view && !redone.replaced ? redone.view : fallbackProductView(productViews.get(index)!, [...keptViews(), redone.view])
    }
    /** Its view as the painter's last word, clear of the others': planned, kept by a redo, or seen by the repeat check. */
    const productViewNote = (index: number, view: string, plannedOthers: readonly string[]): string => {
      const brief = repeatRepaints.get(index)
      const redone = redoneProductView(index)
      return productViewClosingNote(view, [...plannedOthers, ...keptViews(), ...(brief?.siblingTargets ?? [])], [
        ...(brief?.otherPictures ?? []).map((other) => other.shows),
        ...(redone.replaced && redone.view && redone.view !== view ? [redone.view] : []),
      ])
    }
    // ENG-976 / ENG-453 — a repaint that keeps the cover paints its slides against the SAME deck anchor
    // the source deck's slides 2..n were painted with (ENG-889): its stored file — the cover unstamped,
    // its placed photo blurred (ENG-983) — never the shipped cover. Only when that deck was anchored, and
    // anchoring is on. Unreadable, it is still the anchor; only the cover's subjects go unread.
    const keptCoverUrl = repaintSource?.anchorVariantId && referenceMode === 'raw' && repaintSource.keptFrom[0] === 1
      && (params.deckAnchor ?? CAROUSEL_DECK_ANCHOR_ENABLED)
      ? params.serviceClient.storage.from('A47').getPublicUrl(`CarouselVariants/${params.runId}/${repaintSource.anchorVariantId}/references/deck-anchor.png`).data.publicUrl
      : undefined
    // Review round 2 — only an anchor file that is actually there is an anchor. ENG-588 — read from
    // `A47` with the service client: its public link dies when the bucket goes private.
    const keptAnchor = keptCoverUrl ? await downloadStoredImageAsBase64(keptCoverUrl) : null
    if (keptCoverUrl && keptAnchor) {
      anchorUrl = keptCoverUrl
      bodyType = keptBodyTypeSlide(repaintSource!, context.input.slides)
      if (bodyType) context.referencePrewarm?.warm([bodyType.url], 'style', { describeStyle: true })
      context.referencePrewarm?.warm([keptCoverUrl], 'style', { describeStyle: true })
      rememberCoverAnchor(Buffer.from(keptAnchor.base64, 'base64'))
      // ENG-1501 — the kept cover is compared with the repainted slides (it keeps its picture).
      shippedSlidePngs.set(0, Buffer.from(keptAnchor.base64, 'base64'))
    }

    /**
     * ENG-889 — the brand's own text, which the word check never counts against a slide: the name,
     * each word of it, its handle, and the workspace logo's wordmark — read ONCE per render from the
     * logo file by the render's own OCR (no model call), on a white and a black ground so light and
     * dark lettering both read. A logo that cannot be fetched or read adds nothing.
     */
    const brandJudgeAllowed = brandJudgeAllowedText(context.input.theme.brandName)
    let brandTokensPromise: Promise<Set<string>> | null = null
    const brandWordTokens = (): Promise<Set<string>> => {
      brandTokensPromise ??= (async () => {
        const logoWords: string[] = []
        try {
          const logo = await loadFallbackLogo()
          const worker = ocr?.worker
          if (logo && worker) {
            for (const background of ['#ffffff', '#000000']) {
              const flat = await sharp(logo)
                .flatten({ background })
                .resize(LOGO_WORDMARK_LONG_EDGE_PX, LOGO_WORDMARK_LONG_EDGE_PX, { fit: 'inside' })
                .png()
                .toBuffer()
              logoWords.push(...collectPaintedWords(await worker.recognize(flat, {}, { blocks: true })).map((word) => word.text))
            }
          }
        } catch (error) {
          console.warn('[ai-reference-carousel] logo wordmark could not be read', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
        }
        return brandTextTokens({ brandName: context.input.theme.brandName, logoWords })
      })()
      return brandTokensPromise
    }

    /**
     * ENG-889 — the picture checks on a painted slide, run with the media detector the layer
     * recovery uses (no new model). Only a slide painted with a REAL, sourced photograph is exempt; a
     * story picture we generated is ours, not a source.
     *  - `style_text_only_slide` — a slide with no story picture whose own STYLE reference shows a
     *    photograph or artwork (probed once per render, started now so the reads run while the slides
     *    paint), painted with none: text on a flat field, or icons and an infographic card.
     *  - `painted_person_without_source` — the paint is a photograph showing a person a reader could
     *    take for a real individual (the existing figure check), with no real photo behind it.
     *  - `painted_artwork_reads_as_photo` (staging, 29 Sep) — a slide whose picture must read as MADE
     *    (artwork where no photo passed the desk, photo ask or not) that would pass for a photograph: an editorial photo to the probe, or photoreal, with
     *    or without a person in it. It runs on every such slide whatever the STYLE probe said (review,
     *    round 1): the reference's answer decides only the text-only check.
     *  - `painted_photoreal_people_or_signs` (ENG-985) — the paint reads as a photograph (an editorial
     *    photo to the probe, or photoreal) and shows people, real-world signage or (follow-up) a
     *    building, skyline, landmark or real place.
     * Each read comes out of the slide's own budget. An unreadable probe flags nothing: "could not
     * check" is not "no picture" — the made-picture record says it went unread, and `unread` says so to
     * the repaint's choice (ENG-985: a repaint of a flagged paint must be READ clean to ship).
     */
    /**
     * ENG-916 — one more read of a window slide's STYLE reference, made by the slide itself (never the
     * shared preparation that already failed, as #1260's shared-drop retry), shared by every slide the
     * reference is routed to, then that slide's pre-keyed window. Never a loop.
     */
    const windowReferenceRetries = new Map<string, Promise<DescribedStyleReference | undefined>>()
    const retryPhotoWindow = async (index: number, photoPlan: PhotoSlidePlan, timeoutMs: number): Promise<{ prepared: PreparedPhotoWindow | null; reference: DescribedStyleReference | undefined }> => {
      const styleUrl = photoPlan.styleUrl
      if (!styleUrl) return { prepared: null, reference: undefined }
      let pending = windowReferenceRetries.get(styleUrl)
      if (!pending) {
        pending = describePhotoSpotReferences({ urls: [styleUrl], timeoutMs })
          .then((described) => described.get(styleUrl))
          .catch(() => undefined)
        windowReferenceRetries.set(styleUrl, pending)
      }
      const reference = await pending
      if (!reference?.image || reference.faceScanFailed) return { prepared: null, reference }
      photoReferences.set(styleUrl, reference)
      const prepared = await preparePhotoWindow({
        slidePosition: context.input.slides[index].position,
        manifest: manifests[index],
        plan: photoPlan,
        reference,
      }).catch(() => null)
      if (prepared) preparedWindows.push(prepared)
      return { prepared, reference }
    }
    const referenceMedia = new Map<string, Promise<CarouselSlideMediaProbe>>()
    const probeReference = (url: string): Promise<CarouselSlideMediaProbe> => {
      let pending = referenceMedia.get(url) ?? styleSetProbes.get(url)
      if (!pending) {
        pending = probeCarouselSlideMediaAt(url, { timeoutMs: STYLE_MEDIA_PROBE_TIMEOUT_MS, attribution: paintAttribution })
        referenceMedia.set(url, pending)
      }
      return pending
    }
    // ENG-981 — a layout text card on a "no illustrations" deck paints no picture either.
    const textOnlyByRequest = (slide: CarouselRenderSlide) => paintsNoPictureByRequest(slide.asset?.reasonCodes)
    const carriesRealPhoto = (slide: CarouselRenderSlide, manifest: CarouselReferenceManifest) =>
      slideCarriesStoryPicture(manifest) && slide.asset?.assetType === 'real_photo'
      // ENG-2326 — a brand's product is painted INTO a picture from its photo: that picture is made, and checked.
      && !brandProductOf(slide.asset)
    manifests.forEach((manifest, index) => {
      const url = ownStyleReferenceUrl(manifest)
      const slide = context.input.slides[index]
      if (url && !slideCarriesStoryPicture(manifest) && !textOnlyByRequest(slide)) void probeReference(url)
    })
    const checkPaintedPicture = async (check: {
      slide: CarouselRenderSlide
      manifest: CarouselReferenceManifest
      png: Buffer
      /** What the slide's own budget has left, read at each step. */
      leftMs: () => number
      /**
       * The slide's picture must read as made, never as a photograph: artwork. ENG-1358 — or it is a
       * photo-style AI picture (`photographic`): a photo-like read is expected, so it never earns
       * `painted_artwork_reads_as_photo`; people, signs and buildings and the figure check still do.
       */
      made?: 'artwork' | 'photographic'
      /**
       * ENG-985 (review, round 1) — the illustrated repaint's read: its STYLE reference only feeds the
       * text-only check, and reading it there for the first time could eat the repaint's last seconds.
       */
      skipReference?: true
      /**
       * ENG-2208 — the first paint's read: an unread probe (a vision timeout) is read once more when
       * that still leaves this much of the slide's budget. Repaints keep their own reads (ENG-1346/1358).
       */
      retryKeepMs?: number
    }): Promise<PaintedPictureCheck> => {
      if (carriesRealPhoto(check.slide, check.manifest) || textOnlyByRequest(check.slide)) return { reasonCodes: [], record: null }
      const generatedPicture = slideCarriesStoryPicture(check.manifest)
      const url = generatedPicture || check.skipReference ? undefined : ownStyleReferenceUrl(check.manifest)
      if (!generatedPicture && !url && !check.made) return { reasonCodes: [], record: null }
      const product = brandProductOf(check.slide.asset)
      const base: Record<string, unknown> = product ? { story_picture: 'brand_product' } : generatedPicture ? { story_picture: 'generated' } : {}
      const madeRecord = (readsAsPhoto: boolean | null, unread?: string) => (check.made
        ? { made_picture: { kind: check.made, reads_as_photo: readsAsPhoto, ...(unread ? { unread } : {}) } }
        : {})
      try {
        // The text-only check needs the STYLE reference to show a picture; the made-picture check does not.
        let referenceShowsPicture = false
        if (url) {
          base.reference = await probeReference(url)
          referenceShowsPicture = slideMediaIsPicture(base.reference as CarouselSlideMediaProbe)
          // ENG-985 (review, round 1) — a STYLE with no picture is still probed: a text card painted
          // with a photoreal traveller is the ticket's own case. Only the text-only check needs it.
        }
        const probeMs = Math.min(STYLE_MEDIA_PROBE_TIMEOUT_MS, check.leftMs())
        if (probeMs < STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS) {
          return { reasonCodes: [], record: { ...base, output: { status: 'unavailable', reason: 'no time left in the slide\'s budget' }, ...madeRecord(null, 'no_time_left') }, unread: true }
        }
        let output = await probeCarouselSlideMedia(check.png, { timeoutMs: probeMs, attribution: paintAttribution, ...(product ? { product: product.product } : {}) })
        // ENG-2208 — unread, the slide buys a repaint or goes to the template: one more read first,
        // when the failure was transient.
        if (output.status === 'unavailable' && check.retryKeepMs !== undefined) {
          const firstReason = output.reason
          const retryMs = Math.min(STYLE_MEDIA_PROBE_TIMEOUT_MS, check.leftMs() - check.retryKeepMs)
          if (!transientProbeFailure(firstReason)) {
            base.probe_retry = { skipped: 'not_transient', first: firstReason }
          } else if (retryMs < STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS) {
            base.probe_retry = { skipped: 'no_time_left', first: firstReason, left_ms: check.leftMs() }
          } else {
            output = await probeCarouselSlideMedia(check.png, { timeoutMs: retryMs, attribution: paintAttribution, ...(product ? { product: product.product } : {}) })
            base.probe_retry = { first: firstReason, read: output.status !== 'unavailable' }
          }
        }
        if (output.status === 'unavailable') return { reasonCodes: [], record: { ...base, output, ...madeRecord(null, 'probe_unavailable') }, unread: true }
        if (!generatedPicture && referenceShowsPicture && !slideMediaIsPicture(output)) {
          return { reasonCodes: [STYLE_TEXT_ONLY_SLIDE_CODE], record: { ...base, output, ...madeRecord(false) } }
        }
        // A picture that would pass for a photograph, person or not.
        const photoLike = output.status === 'found' && slideMediaIsPicture(output)
          && (output.mediaType === 'editorial_photo' || output.photoreal === true)
        // It must read as made (artwork), and does not. ENG-1358 — a photographic picture may.
        const readsAsPhoto = check.made === 'artwork' && photoLike
        // The record says how a photographic picture read, as an artwork one's does.
        const madeRead = check.made === 'photographic' ? photoLike : readsAsPhoto
        // ENG-1358 (review, 20 Oct) / ENG-2233 — a photographic picture may show no person and no invented writing
        // however it reads (photo-like or not); a read that does not answer both is no read at all, as on the
        // layered path. The story's own named place or a thing's own mark is allowed, with a review note.
        const photographicRead = check.made === 'photographic' && output.status === 'found' && slideMediaIsPicture(output)
        // ENG-2233 (Andre, 22 Nov) — a photographic picture may show the story's own named subject (a product,
        // vehicle, building or place, its own mark included); never people or invented writing. A read that does
        // not answer both is no read at all.
        const findings = photographicRead && output.status === 'found' ? photographicPictureFindings(output) : undefined
        if (findings === null) {
          return { reasonCodes: [], record: { ...base, output, ...madeRecord(null, 'subjects_not_read') }, unread: true }
        }
        // ENG-2231 (Andre, 22 Nov) — a likeness slide shows its real person on purpose: people never flag it, and no
        // figure check runs (it is held for a person anyway). Invented writing, signs and an artwork that reads
        // as a photo still do.
        const likeness = Boolean(personLikenessOf(check.slide.asset))
        // ENG-2326 — the lettering printed on the brand's own product is the product's, not invented writing; words
        // the product does not carry are the word check's.
        const flags = findings ? findings.flags.filter((flag) => !(likeness && flag === 'people') && !(product && flag === 'writing')) : []
        const pictureCodes = [
          ...(readsAsPhoto ? [PAINTED_ARTWORK_READS_AS_PHOTO_CODE] : []),
          // ENG-985 — a photo-like ARTWORK picture of people, real-world signs or buildings and landmarks is a
          // fake photo; a photographic one, of people or invented writing (ENG-2233).
          ...(findings
            ? (flags.length > 0 ? [PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE] : findings.named && !product ? [AI_PICTURE_NAMED_SUBJECT_CODE] : [])
            : photoLike && output.status === 'found' && ((output.people === true && !likeness) || output.signage === true || output.buildings === true) ? [PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE] : []),
        ]
        // The person check runs on any photographic read, as before ENG-985 (a small one included) —
        // unless the probe already named people or signs: the slide is repainted either way, so the
        // figure check's time is the repaint's (review, round 1). ENG-1358 — and on any picture of a
        // photographic slide. ENG-2231 — never on a likeness slide.
        if (likeness || output.status !== 'found' || (output.mediaType !== 'editorial_photo' && output.photoreal !== true && !photographicRead)
          || pictureCodes.includes(PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE)) {
          return { reasonCodes: pictureCodes, record: { ...base, output, ...madeRecord(madeRead) } }
        }
        // Below its own floor the figure check answers `unavailable` without calling out.
        const figure = await checkGeneratedFigure(check.png, { timeoutMs: check.leftMs() })
        return {
          reasonCodes: [...pictureCodes, ...(figure.status === 'figure' ? [PAINTED_PERSON_WITHOUT_SOURCE_CODE] : [])],
          record: { ...base, output, figure, ...madeRecord(madeRead) },
        }
      } catch (error) {
        // A review check never costs the slide: it ships unflagged, and the record says why.
        return { reasonCodes: [], record: { ...base, error: error instanceof Error ? error.message.slice(0, 200) : String(error), ...madeRecord(null, 'check_failed') }, unread: true }
      }
    }

    // ENG-860 — at most CAROUSEL_AI_PAINT_CONCURRENCY paints in flight, second paints included.
    const paintSlots = createPaintSlots(CAROUSEL_AI_PAINT_CONCURRENCY)
    // ENG-1911 — and never more than that many provider calls at once, whatever holds the slots.
    const providerCalls = createProviderCallGate(CAROUSEL_AI_PAINT_CONCURRENCY)
    /**
     * ENG-2244 (27 Nov) — the first pass's allowance for a slide's style examples
     * (`carouselReferencesAllowanceMs`), set while the queue runs; null on the repaint passes after it.
     */
    let referencesAllowanceFor: ((index: number) => number) | null = null
    const renderSlide = async (index: number): Promise<void> => {
      const slideStartedAt = Date.now()
      // ENG-1501 — a repeat repaint ships under its own file name, so the first paint survives until
      // the repaint is known to be better (`repaintRepeatedPictures`).
      const fileStem = `slide-${index + 1}${repeatSuffix(index)}`
      const timing: SlideTiming = {
        wait: slideStartedAt - (paintingStartedAt ?? slideStartedAt),
        references: null,
        references_wait: null,
        paint: null,
        normalize: null,
        checks: null,
        upload: null,
        rescue: null,
      }
      const slide = context.input.slides[index]
      // ENG-891 — this slide's photo mode. A window slide paints against its pre-keyed STYLE with no
      // CONTENT (so the photo cannot be redrawn); an artwork slide never carries the photo either.
      const photoPlan = photoPlans?.[index]
      let firstWindow = photoPlan?.mode === 'window' ? await firstWindows.get(index) ?? null : null
      const approvedPhoto = photoPlan?.mode === 'window' ? approvedPhotoBytes(slide) : null
      // ENG-916 — a window slide whose pre-keyed reference is not ready: which condition fired, on the
      // record, and ONE retry of the reference when that can cure it and the slide's budget allows.
      let windowPreparation: Record<string, unknown> | null = null
      let windowRetryMs = 0
      if (photoPlan?.mode === 'window' && (!firstWindow || !approvedPhoto)) {
        const reason = photoWindowUnpreparedReason({
          plan: photoPlan,
          reference: photoPlan.styleUrl ? photoReferences.get(photoPlan.styleUrl) : undefined,
          prepared: Boolean(firstWindow),
          photo: Boolean(approvedPhoto),
        })
        windowPreparation = { unprepared_reason: reason }
        if (isRetryablePhotoWindowReason(reason)) {
          const retryBudgetMs = Math.min(
            PHOTO_WINDOW_RETRY_TIMEOUT_MS,
            carouselAiSlideBudgetMs({ planBudgetMs: plan.budgetMs, deadlineAt: params.deadlineAt }) - MIN_LADDER_RUNG_MS - WORD_CHECK_MIN_TIMEOUT_MS,
          )
          if (retryBudgetMs < PHOTO_WINDOW_RETRY_MIN_MS) {
            windowPreparation = { ...windowPreparation, retry: 'skipped_no_time' }
          } else {
            const retryStartedAt = Date.now()
            const retried = await retryPhotoWindow(index, photoPlan, retryBudgetMs)
            windowRetryMs = Date.now() - retryStartedAt
            firstWindow = retried.prepared
            windowPreparation = retried.prepared
              ? { ...windowPreparation, retry: 'prepared', retry_ms: windowRetryMs }
              : {
                  ...windowPreparation,
                  retry: 'failed',
                  retry_ms: windowRetryMs,
                  retry_reason: photoWindowUnpreparedReason({ plan: photoPlan, reference: retried.reference, prepared: false, photo: Boolean(approvedPhoto) }),
                }
          }
        }
      }
      // ENG-1893 — a slide with several windows takes its further photos in windows 2..n (the main
      // photo repeats in any left over: the compositor's last photo repeats).
      const morePhotos: WindowPhoto[] = approvedPhoto && photoPlan?.mode === 'window' ? extraWindowPhotos(slide, photosForSpots(photoPlan.spots ?? [])) : []
      const windowPlan = firstWindow && approvedPhoto && photoPlan?.spots?.length ? { window: firstWindow, photo: approvedPhoto, spots: photoPlan.spots, more: morePhotos } : null
      // ENG-891 (staging run 51373c39) — the type sizes of the STYLE reference this window slide is painted
      // from: the prompt's TYPE SIZE line states them; the height repaint's line only refers to them.
      const windowTypeSizes = windowPlan ? referenceTypeSizes(context.input.styleProfile, photoPlan?.stylePosition) : undefined
      const withAnchor = (base: CarouselReferenceManifest) => (index > 0 && anchorUrl ? withDeckAnchor(base, anchorUrl) : base)
      // ENG-1877 — a slide with body text, painted under a kept cover with none, copies the body face from
      // a kept slide. Only when it is sent: the model gets the first `MAX_REFERENCES` references, and a
      // label for a reference it never sees would be worse than none (review of #2276).
      const withBodyType = (paint: CarouselReferenceManifest) => {
        if (!bodyType || !slide.body?.trim()) return paint
        const sent = withBodyTypeReference(paint, bodyType.url, MAX_REFERENCES)
        if (sent.entries.some((entry) => entry.bodyType)) bodyTypeSent.add(slide.position)
        return sent
      }
      // ENG-916 — a window slide whose pre-keyed reference could not be prepared is painted in the
      // set's look with its photo spot left plain, and the untouched photo is pasted over the spot
      // (`spotPlan`). ENG-986 — every window photo stays real (`planPhotoSlides`): none is redrawn.
      const windowUnprepared = photoPlan?.mode === 'window' && !windowPlan
      const spotPlan = windowUnprepared && approvedPhoto && photoPlan?.spots?.length
        ? { photo: approvedPhoto, spots: photoPlan.spots, more: morePhotos }
        : null
      // ENG-1822 (review) — the photo's text is read now, while the slide paints, never at composite time.
      if (windowPlan) void photoTextOf(windowPlan.photo, slide.asset)
      if (spotPlan) void photoTextOf(spotPlan.photo, slide.asset)
      if (windowPlan || spotPlan) for (const extra of morePhotos) void photoTextOf(extra.photo, extra)
      /** ENG-1893 — the further photos with their text, for the composite (cached reads). */
      const morePhotosWithText = () => Promise.all(morePhotos.map(async (extra) => ({ photo: extra.photo, photoText: await photoTextOf(extra.photo, extra) })))
      /** ENG-1893 — the further photos the shipped composite placed (credits and the "Why each photo" panel). */
      let placedExtraPhotos: WindowPhoto[] = []
      // ENG-1501 (staging, 21 Oct: the same woman at a desk on slides 1 and 2) — a GENERATED story picture
      // that repeated another slide's is dropped on its repeat repaint: the painter paints the slide's own
      // picture, told what not to show again. A real photo is never dropped (never repainted at all).
      // ENG-2241 review — with no painted cover it is the slide's one reference for how its thing looks: it stays,
      // and the redraw's last word says to take only that from it.
      const dropStoryPicture = repeatRepaints.has(index) && slide.asset?.assetType === 'ai_fallback' && index > 0 && Boolean(anchorUrl)
      // ENG-2446 — a likeness drawn from the person's real photo keeps that photo as its CONTENT, the desk's artwork
      // slide included (staging c5f4f01f: the likeness was a photo spot no photo passed).
      // Review of #2886 — a repeat repaint still drops its CONTENT (it then keeps its hold: nothing was drawn from the photo).
      const drawsFromPhoto = drawnFromPhotoSlides.has(index) && !windowPlan && !spotPlan && !repeatRepaints.has(index)
      const baseManifest = windowPlan
        ? windowPlan.window.manifest
        : drawsFromPhoto ? manifests[index]
        : photoPlan?.mode === 'artwork' || spotPlan || dropStoryPicture
          ? { ...manifests[index], entries: manifests[index].entries.filter((entry) => entry.role !== 'content') }
          : manifests[index]
      // ENG-889 — slides 2..n carry the painted cover as their DECK ANCHOR once there is one.
      const manifest = withAnchor(baseManifest)
      if (manifest !== baseManifest) anchoredSet.add(index)
      // ENG-1358 (Andre, 20 Oct) — a slide with no real photo on it (the desk's artwork slide, STYLE's
      // picture kept with no CONTENT, or a generated story picture) is painted PHOTOGRAPHIC: a photo-style
      // picture of the real thing the slide names (ENG-2233), with no people or invented writing. Never a window or photo-spot slide (a
      // real photo), a text-only one, or an end card (left as it was). "Illustrations only" and a
      // "no illustrations" deck keep today's artwork (`noPhotoPictureRegister`).
      // ENG-2330 — a closing product slide's product is painted as any product slide's.
      const pictureRegister: NoPhotoPictureRegister = slide.endCard && !brandProductOf(slide.asset)
        ? 'illustration'
        // ENG-2233 PR B — a story picture made before the paint keeps the register it was made in.
        // ENG-2446 — a likeness drawn from the person's real photo is painted in the set's drawn register: its story
        // picture is not under it.
        : noPhotoPictureRegister({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations, reasonCodes: slide.asset?.reasonCodes, styleSetDrawn: styleDrawnAt(index) && (slide.asset?.assetType !== 'ai_fallback' || drawnFromPhotoSlides.has(index)), namesLandmark: namesLandmarkAt(slide) })
      const photographic = pictureRegister === 'photographic' && !windowPlan && !spotPlan
        && !textOnlyByRequest(slide) && !carriesRealPhoto(slide, manifest)
      if (photographic) photographicSlides.add(index)
      // Staging, 29 Sep (item 16) — a slide painted with no story picture under the anchor (artwork,
      // or STYLE's picture kept) is told its OWN subject and the cover's by name, never to repeat it.
      // ENG-995 — an end card in its cover's look has no picture at all (`END_CARD_COVER_LOOK_CLOSING_NOTE`).
      // ENG-1501 — a slide painted with a picture of its own (no real photo, no story picture), anchored
      // or not: the deck's repeat check reads it.
      // Review of #2886 — a slide drawn from the person's photo carries its picture: it paints no planned subject of its own.
      const paintedOwnPicture = !windowPlan && !spotPlan && !drawsFromPhoto && !textOnlyByRequest(slide) && manifest.endCard !== 'cover'
        && (photoPlan?.mode === 'artwork' || ((!photoPlan || photoPlan.mode === 'standard') && !slideCarriesStoryPicture(manifest)))
      const ownPicture = manifest !== baseManifest && paintedOwnPicture
      // ENG-2231 (closing-slide gap review) — a slide that paints no picture at all (an end card in its cover's
      // look, a text-only slide) shows no likeness: no "AI-generated image" label, and no likeness hold.
      const likenessCanShow = manifest.endCard !== 'cover' && !textOnlyByRequest(slide)
      /** A generated (not real) story picture the painter is handed as CONTENT. */
      const aiStoryPicture = !windowPlan && !spotPlan && slide.asset?.assetType === 'ai_fallback' && slideCarriesStoryPicture(manifest)
      /** ENG-2241 review — an unanchored redraw's kept story picture: how its thing looks, and nothing else. */
      const contentLookOnly = aiStoryPicture && repeatRepaints.has(index)
      let pictureSubject: CarouselPictureSubject | undefined
      // ENG-2061 — a slide painting its own picture with no deck anchor yet (the cover, say) has no
      // subject rule to carry the operator's picture note: it is told the note as its last word.
      // ENG-2231 PR B review — a note naming a person every model refused is no longer the slide's picture.
      const slideNote = usableSlideNote(slide)
      const unanchoredNote = paintedOwnPicture && !ownPicture ? slideNote : undefined
      // ENG-2241 review — the wait comes out of spare time only: what is left before the deadline past this slide's own
      // paint budget (a plan that has landed is taken with no wait at all). A drawn slide, which waited for nothing
      // before it was planned, waits only when the whole wait is spare.
      const picturePlanWaitMs = (): number => {
        const spareMs = carouselAiSlideBudgetMs({ planBudgetMs: plan.budgetMs + PICTURE_PLAN_WAIT_MS, deadlineAt: params.deadlineAt }) - plan.budgetMs
        return photographic || spareMs >= PICTURE_PLAN_WAIT_MS ? Math.max(0, spareMs) : 0
      }
      // ENG-2241 — a first paint of its own picture, photographic or drawn, is told the subject planned for it and
      // the others' (a repeat repaint has its own brief; an operator's picture note wins over any plan).
      const planned = (paintedOwnPicture || productViews.has(index)) && !repeatRepaints.has(index) && picturePlan && picturePlanAsked.has(slide.position)
        ? await within(picturePlan, picturePlanWaitMs())
        : null
      const plannedSubject = planned?.bySlide.get(slide.position)
      const plannedOthers = plannedSubject ? [...planned!.bySlide].filter(([position]) => position !== slide.position).map(([, subject]) => subject) : []
      if (ownPicture) {
        const ownStyleUrl = ownStyleReferenceUrl(manifest)
        const [subjects, reference] = await Promise.all([
          coverSubjects ? within(coverSubjects, COVER_SUBJECT_WAIT_MS) : Promise.resolve(null),
          ownStyleUrl ? within(probeReference(ownStyleUrl), COVER_SUBJECT_WAIT_MS) : Promise.resolve(null),
        ])
        pictureSubject = {
          own: slidePictureSubject(slide),
          cover: { headline: context.input.slides[0]?.headline ?? '', subjects: subjects ?? [] },
          // Its own STYLE shows no picture (read, not unknown): it gets none.
          ...(reference && reference.status !== 'unavailable' ? { stylePicture: slideMediaIsPicture(reference) } : {}),
          ...(photographic ? { register: 'photographic' as const } : {}),
          ...(plannedSubject ? { planned: plannedSubject } : {}),
          ...(picturePeopleBanned(index) ? { noPeople: true as const } : {}),
          ...repeatRepaints.get(index),
          // ENG-2061 — the operator's picture note is what this slide's picture shows, when no photo did.
          ...(slideNote ? { target: slideNote } : {}),
        }
      }
      // ENG-1501 — the repeat check flags such a slide, or one carrying a generated story picture; one
      // painted under the anchor may be repainted.
      // ENG-1822 — a slide may be repainted for its lettering only under the anchor it is told to match.
      if (!windowPlan && !spotPlan && manifest !== baseManifest) typeRepaintable.add(index)
      if (windowPlan || spotPlan) windowSlides.add(index)
      if ((paintedOwnPicture && pictureSubject?.stylePicture !== false) || aiStoryPicture) {
        aiPictureSlides.add(index)
        // ENG-2241 (production: 30 slides in 17 days skipped `not_anchored`) — its picture may be redrawn, under the
        // anchor or with none. Review — never one showing a real person's likeness (ENG-2231): the redraw is told a
        // subject with no people, and would lose them while the slide still said it showed them.
        // Nor a sketch of a person the operator asked for: its picture is that person.
        if (!personLikenessOf(slide.asset) && !slide.asset?.reasonCodes?.includes(REQUESTED_PERSON_SKETCH_CODE)) ownPictureSlides.add(index)
      }
      // An artwork slide (no photo passed the desk) keeps ENG-889's figure ban for a CONFIRMED person.
      // ENG-1358 — in the photographic register, a photo-style picture of a thing instead.
      // ENG-2231 — or, on a slide showing a real person's likeness, that person (photo-real or drawn, by the register).
      const slideLikeness = personLikenessOf(slide.asset)
      // ENG-2326 — the brand's own product, painted from its saved photo (CONTENT). A window, spot or template slide
      // places the photo itself.
      const slideProduct = !windowPlan && !spotPlan && slideCarriesStoryPicture(manifest) ? brandProductOf(slide.asset) : undefined
      // ENG-2326 / ENG-2241 — its own view of it.
      const productView = slideProduct && productViews.has(index) ? productViewOf(index, plannedSubject) : undefined
      if (productView) productViewsPainted.set(index, [...productViewsPainted.get(index) ?? [], productView])
      const slidePhotoRules = slideProduct
        ? brandProductPromptRules(slideProduct, pictureRegister)
        // Review of #2886 — never the artwork rules ("no real photo of them was found") on a slide drawn from their photo.
        : photoPlan?.mode === 'artwork' && !drawsFromPhoto
        ? photoArtworkPromptRules({
            figureBan: isNamedPersonSlideAsset(slide.asset),
            ...(photographic ? { register: 'photographic' as const } : {}),
            ...(slideLikeness ? { likenessNames: slideLikeness.names } : {}),
          })
        : undefined
      let photoWindowRecord: Record<string, unknown> | null = photoPlan && photoPlan.mode !== 'standard'
        ? {
            mode: windowUnprepared ? (spotPlan ? 'spot_composite' : 'template') : photoPlan.mode,
            reason: windowUnprepared ? 'window_reference_unreadable' : photoPlan.reason,
            ...(photoPlan.keepReal ? { keep_real: true } : {}),
            // ENG-916 — which condition fired, and the one retry's outcome.
            ...(windowPreparation ?? {}),
          }
        : null
      // ENG-889 — the slide's whole plan budget (the anchor's wait came out of the deadline), never
      // past the deadline's headroom for a worker's later slide. The review steps after the paint —
      // the word check, its one repaint, the picture checks — come out of it too.
      // ENG-916 — a window reference's retry came out of this slide's plan budget.
      const slideBudgetMs = Math.min(
        carouselAiSlideBudgetMs({ planBudgetMs: plan.budgetMs, deadlineAt: params.deadlineAt }),
        plan.budgetMs - windowRetryMs,
      )
      const expectedLines = carouselPaintedCopyLines(slide)
      const typographyResolution = referenceMode === 'structured'
        ? resolveCarouselHeadingTypography({
            input: context.input,
            slide,
            mode: typographyMode,
          })
        : undefined
      const guidance = typographyResolution
        ? buildCarouselAiGuidanceContract({
            input: context.input,
            slide,
            typographyResolution,
          })
        : undefined
      // What the ladder returned, if it did — so a failure AFTER the painting (OCR, upload) is
      // recorded against the model that painted, with the rungs before it (ENG-616).
      let painted: GraphicImageResult | null = null
      /** ENG-2244 — where a ladder that threw spent its time (its references above all), for the record. */
      let failedLadder: GraphicLadderReport | undefined
      /** ENG-2244 — when the kept paint's checks began (the `checks` timing). */
      let checksStartedAt: number | null = null
      /** ENG-1910 — the first paint was refused and painted again with STYLE's words blurred. */
      let refusalRepainted = false
      /** ENG-1910 — that repaint was refused too, and the deck's own cover alone painted the slide. */
      let refusalRepaintedFromDeck = false
      /** ENG-2231 PR B — the likeness was refused by its model and painted by a second one. */
      let likenessFallback: LikenessModelFallback | undefined
      /** ENG-2231 PR B — the person was given up on (refused, and the second refused, failed or had no time): why. */
      let likenessGaveUp: string | undefined
      // ENG-860 — whether a second paint of this slide started and which one the slide kept.
      let paintHedge: PaintHedgeRecord | null = null
      // ENG-806 — written onto whatever record this slide ended with, on every path out.
      const recordTiming = () => {
        // Called once per slide, on every path out of it — the one place a slide is "finished".
        paintProgress.slideFinished()
        if (!slideMetadata[index]) return
        // ENG-2244 — the references' time on every slide: the kept paint's, else the failed ladder's
        // (how long they had been preparing when it gave up, when they never finished).
        const ladderTimings = painted?.timings ?? failedLadder?.timings
        timing.references = ladderTimings?.referencesMs ?? failedLadder?.referencesUnfinishedAfterMs ?? timing.references
        const referencesReduced = painted ? painted.referencesReduced : failedLadder?.referencesReduced
        slideMetadata[index] = {
          ...slideMetadata[index],
          timing_ms: { ...timing, total: Date.now() - slideStartedAt },
          ...(ladderTimings
            ? {
                ladder_timing: {
                  references_ms: ladderTimings.referencesMs,
                  rungs: ladderTimings.rungs,
                  ...(!painted && failedLadder?.referencesUnfinishedAfterMs != null ? { references_unfinished_after_ms: failedLadder.referencesUnfinishedAfterMs } : {}),
                },
              }
            : {}),
          ...(referencesReduced ? { references_reduced: referencesReduced } : {}),
          ...(paintHedge ? { paint_hedge: paintHedge } : {}),
          // ENG-891 — the photo desk's record and what became of the photo window, on every path out.
          ...(slide.asset.photoDesk ? { photo_desk: slide.asset.photoDesk } : {}),
          ...(photoWindowRecord ? { photo_window: photoWindowRecord } : {}),
        }
      }
      // ENG-2244 (27 Nov) — moved on to after the slide's wait for its style examples (below), so the
      // paint and its checks keep their whole budget.
      let paintStartedAt = Date.now()
      // ENG-860 — a slide painted WITH a story picture (a `content` reference in the manifest the
      // painter is handed) is the slow kind, so its second paint starts at once; any other slide
      // keeps the 40 s insurance copy.
      const storyPicture = slideCarriesStoryPicture(manifest)
      /** The references a paint is handed (ENG-2244: the first paint's are also what its examples' wait reads). */
      const paintManifestOf = (options: { window?: PreparedPhotoWindow; references?: CarouselReferenceManifest; illustrated?: true; photographic?: true }) => {
        const window = options.window ?? windowPlan?.window ?? null
        return options.references ?? withBodyType(window
          ? withAnchor(window.manifest)
          // ENG-2326 — a product slide is never repainted without the product it must show.
          : (options.illustrated || options.photographic) && !slideProduct ? withoutContentReference(manifest) : manifest)
      }
      /**
       * One paint of this slide on the production graphic tool. Raw whole-slide defaults to GPT
       * Image 2; operators can still choose another explicit provider or the shared fallback ladder.
       */
      const paintOnce = (options: {
        budgetMs: number
        fallbackModels: CarouselAiSlidePlan['fallbackModels']
        signal?: AbortSignal
        onProviderCall?: () => void
        usageTag?: string
        copyCorrections?: CarouselPaintedCopyCorrections
        /** ENG-889 — the repaint is pinned to the model that painted the kept paint: no ladder. */
        model?: GraphicModel
        /** ENG-891 — paint against this pre-keyed window (the repaint's other key). */
        window?: PreparedPhotoWindow
        /** ENG-891 — the repaint of a window that came out short: where it ran, on the painter's canvas. */
        windowShort?: PhotoWindowShortPaint
        /**
         * ENG-985 — the repaint of a paint that read as a photograph of people or signs: an illustration,
         * painted without the story picture we generated (the photograph it copied). Never a window slide.
         */
        illustrated?: true
        /**
         * ENG-1132 — the second illustrated repaint: one simple drawn object on the style's background,
         * no scene, after the first illustrated repaint still read as a photograph.
         */
        simplifiedIllustration?: true
        /**
         * ENG-1358 — a photographic slide's FIRST repaint after its paint showed people, signs or a
         * real-looking place: one photographed object, painted without the story picture. Never a window slide.
         */
        photographic?: true
        /**
         * ENG-1822 — the repaint of a paint that carried stray words: the slide's own STYLE/LAYOUT
         * references go with their words blurred (never the deck anchor, whose lettering is the deck's).
         */
        maskStyleText?: true
        /** ENG-1910 — paint from these references instead (the deck's own slides, no outside example). */
        references?: CarouselReferenceManifest
        /** ENG-2244 staging test switch: this paint's full reference set starts late (`slowReferencesForced`). */
        slowFullReferences?: true
      }) => {
        // ENG-2231 staging test switch: on staging only, a likeness slide's paints are refused, so the
        // "both models refuse" path can be tested for real. Never on production (see likenessRefusalForcedForTests).
        if (slideLikeness && likenessRefusalForcedForTests(workspaceId)) {
          return Promise.reject(new GraphicModerationError((options.model ?? requestedModel) as GraphicModel, 'Forced refusal (ENG-2231 staging test switch)'))
        }
        const window = options.window ?? windowPlan?.window ?? null
        const paintManifest = paintManifestOf(options)
        // ENG-1910 — once the slide's first paint was refused, every later paint of it blurs the words too.
        const textMaskIndexes = (options.maskStyleText || refusalRepainted) && !window
          ? paintManifest.entries.flatMap((entry, position) => (entry.role === 'layout' || (entry.role === 'style' && !isDeckReference(entry)) ? [position] : []))
          : []
        // ENG-1903 / ENG-1904 — the slide's own STYLE references go to a raw painter with their pictures
        // blurred and their publisher's mark filled (a pre-keyed window: the mark only). Done in the
        // same hook as the words, after the reference is described and measured as it is.
        const cleanings = new Map<number, StyleReferenceCleaning>()
        if (referenceMode === 'raw') {
          paintManifest.entries.forEach((entry, position) => {
            if (entry.role !== 'style' || isDeckReference(entry) || entry.position === undefined) return
            const layout = context.input.styleProfile?.referenceSequence.find((reference) => reference.position === entry.position)?.layout
            const cleaning = styleReferenceCleaning(layout, { window: entry.url.startsWith(PREKEYED_WINDOW_URL_PREFIX) })
            if (cleaning) cleanings.set(position, cleaning)
          })
        }
        const maskIndexes = Array.from(new Set([...textMaskIndexes, ...cleanings.keys()]))
        const maskReference = async (bytes: Buffer, mimeType: string, index: number) => {
          const cleaning = cleanings.get(index)
          // A cleaning that fails leaves the reference as it was, and the words blur still runs.
          const cleaned = cleaning ? await cleanStyleReferencePng(bytes, cleaning).catch((error: unknown) => {
            console.warn('[ai-reference-carousel] style reference not cleaned', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
            return null
          }) : null
          const shown = cleaned && cleaned.cleaned > 0 ? { bytes: cleaned.bytes, mimeType: cleaned.mimeType } : { bytes, mimeType }
          const count = cleaned?.cleaned ?? 0
          if (!textMaskIndexes.includes(index)) return { ...shown, masked: 0, cleaned: count }
          if (!count) return referenceTextMask(shown.bytes, shown.mimeType)
          // A words blur that fails keeps the cleaning: the painter never gets the raw example back.
          return referenceTextMask(shown.bytes, shown.mimeType)
            .then((out) => ({ ...out, cleaned: count }))
            .catch((error: unknown) => {
              console.warn('[ai-reference-carousel] words blur failed; the cleaned reference goes', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
              return { ...shown, masked: 0, cleaned: count }
            })
        }
        // ENG-891 — this paint's picture rules, on the model's own canvas: the PHOTO WINDOW block, the
        // photo spot's, or the slide's own (artwork). One source for the prompt AND for the closing
        // note said after the STYLE descriptions, so a rule that must not look photographic always has
        // the last word.
        const paintRules = (model: string): CarouselPhotoPromptRules | undefined => window && windowPlan
          ? photoWindowPromptRules({
              spots: windowPlan.spots,
              key: window.key,
              prekeyed: true,
              extraSpots: photoPlan?.extraSpots,
              slide: { width: WIDTH, height: HEIGHT },
              cropPx: cropPxFor(model),
              // ENG-891 — what the height repaint's line may refer to (the TYPE SIZE line, the headline over the photo).
              ...(windowTypeSizes ? { typeSizes: windowTypeSizes } : {}),
              ...(options.windowShort ? { short: options.windowShort } : {}),
            })
          : spotPlan ? photoSpotPromptRules({ spots: spotPlan.spots, slide: { width: WIDTH, height: HEIGHT }, cropPx: cropPxFor(model) })
          : slideProduct && !options.illustrated ? slidePhotoRules
          : options.photographic ? photographicRepaintPromptRules()
          // ENG-2326 — an illustrated repaint of a product slide draws the product, whichever round it is.
          : slideProduct ? brandProductIllustratedRules(slideProduct, photorealRepaintPromptRules({ simplified: options.simplifiedIllustration === true }))
          : options.illustrated ? photorealRepaintPromptRules({ figureBan: isNamedPersonSlideAsset(slide.asset), simplified: options.simplifiedIllustration === true }) : slidePhotoRules
        // Review, round 3 — a slide whose own STYLE shows no picture is never told its picture is
        // artwork: its last word is that it has none.
        const noPicture = pictureSubject?.stylePicture === false && !window
        // ENG-985 — the illustrated repaint has the last word in structured mode too.
        const lookNote = manifest.endCard === 'cover' && !window && referenceMode === 'raw'
          ? (slide.productClose ? PRODUCT_NAME_CARD_CLOSING_NOTE : END_CARD_COVER_LOOK_CLOSING_NOTE)
          : noPicture && referenceMode === 'raw'
          ? NO_PICTURE_CLOSING_NOTE
          : options.photographic && !slideProduct
            ? PHOTOGRAPHIC_REPAINT_CLOSING_NOTE
          : options.illustrated && !slideProduct
            ? (options.simplifiedIllustration ? SIMPLIFIED_REPAINT_CLOSING_NOTE : PHOTOREAL_REPAINT_CLOSING_NOTE)
            : referenceMode !== 'raw' && !(slideProduct && options.illustrated) ? undefined : paintRules(options.model ?? requestedModel)?.closingNote
        // ENG-1366 — an end card painted from the set's own Ending is told, last, that STYLE's other
        // text boxes stay empty: the STYLE description just before names them, and the painter
        // filled them with the follow line again or with STYLE's own words.
        const endingNote = slide.endCard && manifest.endCard === 'set_ending' && !window && referenceMode === 'raw'
          ? [lookNote, END_CARD_SET_ENDING_CLOSING_NOTE].filter(Boolean).join('\n\n')
          : lookNote
        // ENG-1579 — a repeat repaint is told, last, the subjects it must not draw.
        // ENG-2241 — with no deck anchor there is no subject rule (`pictureSubject`): its brief alone says it.
        const repeatBrief = repeatRepaints.get(index)
        const repeatNote = !repeatBrief || noPicture ? undefined
          : pictureSubject ? repeatRepaintClosingNote(pictureSubject)
          : paintedOwnPicture || aiStoryPicture ? repeatRepaintClosingNote(repeatBrief, { unanchored: manifest === baseManifest, keepsStoryPicture: aiStoryPicture })
          : undefined
        // ENG-1822 — the last word on a slide repainted because its lettering left the deck's typeface.
        const typeRepaint = typeRepaints.get(index)
        const typeNote = typeRepaint ? typefaceRepaintClosingNote(typeRepaint.note) : undefined
        // ENG-2036 — the last word on a slide repainted because some of its words did not read on their ground.
        const legibleWords = legibilityRepaints.get(index)
        // ENG-2133 — the last word on a slide repainted because its headline came out too small. Its
        // "wrap onto more lines" is never followed by a legibility repaint's "keep the layout as it is".
        const typeSize = typeSizeRepaints.get(index)
        const typeSizeNote = typeSize ? typeSizeRepaintClosingNote(typeSize.targetCapPx, typeSize.measuredCapPx) : undefined
        const legibleNote = legibleWords?.length && !typeSize ? legibilityRepaintClosingNote(legibleWords) : undefined
        const noteNote = unanchoredNote && !window ? pictureNoteClosingNote(unanchoredNote) : undefined
        const planNote = productView && !window ? productViewNote(index, productView, plannedOthers)
          : plannedSubject && !window && !noPicture ? plannedPictureClosingNote(plannedSubject, plannedOthers, { peopleAllowed: !picturePeopleBanned(index) && subjectShowsPeople(plannedSubject, storyPeople()) === 'no' }) : undefined
        // ENG-2233 PR B — a requested sketch of a real person, carried as CONTENT, stays a drawing.
        const sketchNote = !window && slide.asset?.reasonCodes?.includes(REQUESTED_PERSON_SKETCH_CODE) ? PERSON_SKETCH_KEEP_DRAWN_CLOSING_NOTE : undefined
        // ENG-2231 — a likeness carried as CONTENT keeps the person as it shows them (the desk's artwork slide
        // has its likeness note in its own picture rules). A slide painting its own picture outside the desk (the
        // closing slide, a layout with no picture box) is told the likeness as its last word too, so its picture
        // comes out photo-real or drawn as the deck's register decided, never in whatever look the note implied.
        const ownPictureLikeness = paintedOwnPicture && photoPlan?.mode !== 'artwork'
        const likenessNote = !window && slideLikeness && !sketchNote && drawsFromPhoto
          ? personLikenessClosingNote(slideLikeness.names, 'drawn', true)
          : !window && slideLikeness && !sketchNote && (aiStoryPicture || ownPictureLikeness)
            ? personLikenessClosingNote(slideLikeness.names, slideLikeness.depiction, aiStoryPicture)
            : undefined
        // ENG-2326 — a slide about the brand's own product that does not take its photo: no other company's product.
        // ENG-2330 — on a painted product deck, a slide not painted from the photo shows no product at all.
        const productDeckNote = !slideProduct && !window && !spotPlan && !noPicture && !slide.endCard
          ? productNoteOf(context.brandProduct, slide.position)
          : undefined
        // ENG-2424 review — a scene slide's last word turns the product to its words, whatever view a redraw names.
        const sceneTurnNote = slideProduct?.scene && !window ? PRODUCT_SCENE_TURN_CLOSING_NOTE : undefined
        // ENG-2330 — the closing product slide: the product, its name, and nothing else.
        const productCloseNote = slide.productClose && slideProduct ? productCloseClosingNote(slideProduct.product) : undefined
        const closingNote = [endingNote, repeatNote, noteNote, planNote, sketchNote, likenessNote, productDeckNote, productCloseNote, sceneTurnNote, typeNote, legibleNote, typeSizeNote].filter(Boolean).join('\n\n') || undefined
        // ENG-2133 — a word repaint of that repaint is never told to set the type smaller.
        const copyCorrections = options.copyCorrections && typeSize
          ? { ...options.copyCorrections, keepHeadlineCapPx: capHeightFloorPx(typeSize.targetCapPx) }
          : options.copyCorrections
        return providerCalls.run(() => generateGraphicImage({
        // ENG-616 — built PER RUNG, not once for the primary: the prompt states the canvas
        // (ENG-711 — GPT paints its own shape with rows trimmed; Nano and Seedream paint the slide's exactly),
        // so the availability fallback on the other vendor, and every rung of the `auto`
        // ladder, is told ITS margins rather than the model's that was tried first.
        prompt: (model) => {
          if (referenceMode !== 'raw') {
            return buildCarouselAiReferencePrompt({
              input: context.input,
              slide,
              manifest: paintManifest,
              guidance,
              providerCanvas: providerCanvasFor(model),
              ...(copyCorrections ? { copyCorrections } : {}),
            })
          }
          const rules = paintRules(model)
          return buildCarouselAiRawReferencePrompt({
            input: context.input,
            slide,
            manifest: paintManifest,
            providerCanvas: providerCanvasFor(model),
            // ENG-889 — the same constants block on every slide of the deck.
            ...(deckConstants ? { deckConstants } : {}),
            ...(copyCorrections ? { copyCorrections } : {}),
            ...(rules ? { photoRules: rules } : {}),
            ...(pictureSubject && !window ? { pictureSubject } : {}),
            // ENG-1358 — STYLE's picture kept with no CONTENT: photographic, as the slide's register says.
            ...(photographic ? { pictureRegister: 'photographic' as const } : {}),
            // ENG-2241 review — the kept story picture is the look of its thing, so CONTENT never "always wins" over the redraw.
            ...(contentLookOnly ? { contentIsLookOnly: true as const } : {}),
            // ENG-2231 — a drawn slide under a photographic cover takes no picture treatment from its DECK ANCHOR.
            ...(!styleSetDrawn && styleDrawnAt(index) ? { deckAnchorPictureNotTheLook: true as const } : {}),
          })
        },
        model: options.model ?? requestedModel,
        aspectRatio: CAROUSEL_ASPECT_RATIO,
        // ENG-853 — at least Seedream 5.0 Lite's 3.69 MP; scaled down to the slide below.
        seedreamSize: CAROUSEL_SEEDREAM_SIZE,
        referenceImageUrls: paintManifest.entries.map((entry) => entry.url),
        referenceLabels: paintManifest.entries.map((entry) => entry.role),
        // ENG-1903 — the cleaned note only when a reference really was cleaned, and before the slide's
        // own last word. A pre-keyed window is told nothing more (its PHOTO WINDOW block says what the
        // keyed area is).
        ...(maskIndexes.length > 0 ? {
          maskReferenceText: {
            indexes: maskIndexes,
            mask: maskReference,
            note: STYLE_TEXT_BLURRED_CLOSING_NOTE,
            ...(Array.from(cleanings.values()).some((cleaning) => !cleaning.window) ? { cleanedNote: STYLE_REFERENCE_CLEANED_CLOSING_NOTE } : {}),
          },
        } : {}),
        // Staging, 29 Sep — an artwork slide's rule, said again after the STYLE descriptions.
        ...(closingNote ? { closingNote } : {}),
        // ENG-527 — raw mode follows the reference faithfully, which is the point and also
        // the defect: it copied the reference's own landmarks and people onto unrelated
        // stories in 5 of 6 reproductions. Describing the style in words tells the model
        // which parts are the style, instead of leaving it to infer that from pixels
        // alone. Structured mode is anchored to a detected layout contract and does not.
        describeStyleReferences: referenceMode === 'raw',
        // ENG-863 — the story picture goes to the painter as a 1,536 px JPEG, both paints.
        contentReferenceMaxEdgePx: CAROUSEL_PAINTER_STORY_PICTURE_MAX_EDGE_PX,
        budgetMs: options.budgetMs,
        fallbackModels: options.fallbackModels,
        quality: 'medium',
        // The carousel is normalized to the slide size below. Asking GPT Image 2 for 2K only adds
        // provider latency and was the last avoidable source of 180-second foreground aborts.
        resolution: '1K',
        // ENG-808 — the style references began preparing while the photo search ran. ENG-891 — and
        // the pre-keyed window references are served from here by their own URLs.
        ...(painterPrewarm ? { referencePrewarm: painterPrewarm } : {}),
        // ENG-2244 — the references this render already loaded; and, when the full set misses its share
        // of the budget, the smaller set to paint from instead of the template.
        referenceCache,
        reducedReferences: { indexes: reducedReferenceIndexes(paintManifest.entries) },
        // The staging switch delays the full set past the whole paint budget, so only the retry can paint.
        ...(options.slowFullReferences ? { fullReferencesDelayMs: options.budgetMs } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onProviderCall ? { onProviderCall: options.onProviderCall } : {}),
        usageTag: options.usageTag ?? CAROUSEL_PAINT_USAGE_TAG,
        attribution: paintAttribution,
        }), options.signal)
      }
      // ENG-711 — the prompt was built for the provider's real canvas. ENG-712 — the model does
      // not follow those margins anyway, so the slide is measured: OCR on the full provider image,
      // the kept rows chosen from the word boxes, then the verdict.
      // The 5% floor with the slide's protected regions — NOT the reference's composition
      // inset (see `paintedTextSafeArea`; held to that, 10 of 10 slides went to the template).
      const textContract = paintedTextSafeArea(resolveCarouselSafeAreaContract({
        profile: context.input.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE,
        slide,
        canvas: { width: WIDTH, height: HEIGHT },
        // A slide whose style reference shows no mark has no brand-mark region (review, round 2).
        hasBrandMark: hasBrandMark && slideShowsBrandMark(context.input.theme, manifest),
        logoPlacement: context.input.theme.logoPlacement,
        copySample: `${slide.headline} ${slide.body ?? ''}`,
      }))
      // ENG-2133 — the capital height this slide's STYLE reference sets its headline at, for the deck's size check.
      const referenceHeadlinePx = referenceTypeSizes(context.input.styleProfile, routedStylePosition(manifest))?.headline?.sizePx
      // The same number the TYPE SIZE line states (`capHeightPx`).
      const targetHeadlineCapPx = referenceHeadlinePx ? capHeightPx(referenceHeadlinePx) : undefined
      // ENG-2133 — the headline is measured against the slide's other copy fields (its words only count once).
      const copyFields = carouselPaintedCopyFields(slide)
      const headlineCopy = {
        headline: copyFields.filter((field) => field.field === 'headline').map((field) => field.text).join(' '),
        other: copyFields.filter((field) => field.field !== 'headline').map((field) => field.text).join(' '),
      }
      // ENG-2208 — the body against the rest of the copy, so a template slide's body can match the painted ones'.
      const bodyCopy = {
        body: copyFields.filter((field) => field.field === 'body').map((field) => field.text).join(' '),
        rest: copyFields.filter((field) => field.field !== 'body').map((field) => field.text).join(' '),
      }
      const normalizeSlide = (bytes: Buffer) => normalizePaintedSlide({
        bytes,
        ocr: ocr?.worker ?? null,
        contract: textContract,
        brandTokens,
        ...(headlineCopy.headline ? { headlineCopy } : {}),
        ...(bodyCopy.body ? { bodyCopy } : {}),
        copyLines: expectedLines,
        // ENG-993 — the painted logo's box, as the prompt named it (`logoPlacementRule`): kept by the crop.
        // ENG-979 — and the box an attached logo is stamped in, which the painter left clear: the crop
        // keeps the cleared rows in frame, so the stamp lands on the calm area it was promised.
        ...(manifest.logo && manifest.logo.placement !== 'none'
          && (manifest.entries.some((entry) => entry.role === 'logo') || manifest.logoStamped)
          ? { logoBox: manifest.logo.box }
          : {}),
      })
      /**
       * ENG-889 — ENG-708's vision judge (`checkGraphicWords`, the Graphic's word check) reads the
       * painted words against the exact copy the painter was handed: a misspelled or garbled line, a
       * missing line or field, or words that are not the copy (a logo, a sign) are a mismatch.
       * "Unavailable" is never a pass: it is recorded for a human, as on the Graphic. The brand's own
       * text is never held against the slide ({@link settlePaintedWordCheck}), and the check spends
       * what the slide's own budget has left.
       */
      const slideLeftMs = () => slideBudgetMs - (Date.now() - paintStartedAt)
      /** ENG-889 — the cover will be no anchor: say why, and let slides 2..n go now, without one. */
      const coverIsNoAnchor = (reason: string) => {
        if (index !== 0 || !anchorPlan.use || anchorUrl) return
        coverAnchorMiss ??= reason
        settleCoverAnchor()
      }
      const checkWords = async (slidePaint: NormalizedPaintedSlide): Promise<SettledPaintedWordCheck> => {
        const judged: GraphicWordCheck = process.env.OPENROUTER_API_KEY?.trim()
          ? await checkGraphicWords(slidePaint.png, {
              expected: expectedLines,
              // ENG-2326 — and what is printed on the brand's own product.
              allowed: slideProduct?.labelWords?.length ? [...brandJudgeAllowed, ...slideProduct.labelWords] : brandJudgeAllowed,
              wordless: expectedLines.length === 0,
              timeoutMs: Math.min(WORD_CHECK_TIMEOUT_MS, slideLeftMs()),
              attribution: paintAttribution,
            })
          : { status: 'unavailable', reason: 'word check not configured' }
        const brandTokensForCheck = slideProduct?.labelWords?.length
          ? new Set([...await brandWordTokens(), ...brandTextTokens({ brandName: undefined, logoWords: slideProduct.labelWords })])
          : await brandWordTokens()
        // ENG-2330 — a line of the copy that is also printed on the product (its name) is not that line painted twice.
        const printedRepeats = slideProduct?.labelWords?.length && judged.status === 'mismatch' && judged.repeated
          ? { ...judged, repeated: judged.repeated.filter((line) => !isBrandText(line, brandTokensForCheck)) }
          : judged
        return settlePaintedWordCheck(printedRepeats, {
          // A placeholder word OCR read ("HEADLINE" on an empty pill), or ENG-996 a number the copy does
          // not have ("$1,250.00" on a painted phone), fails the paint whatever the judge said.
          ocrUnexpected: [
            ...placeholderWordsIn(slidePaint.paintedWords, expectedLines, brandTokensForCheck),
            ...paintedNumbersNotInCopy(slidePaint.paintedNumberWords, expectedLines, brandTokensForCheck),
          ],
          // ENG-995 — an end card says its line once; a second copy of it is not the copy. ENG-1366
          // (staging, 16 Oct: Torchlight 10 slide 6 set its headline twice and passed) — nor does any
          // slide, for a line of two or more words (a one-word line reused as a label is not a repeat).
          ocrRepeated: copyLinesPaintedTwice(slidePaint.paintedWords, expectedLines, brandTokensForCheck, { minWords: slide.endCard ? 1 : 2 }),
          brandTokens: brandTokensForCheck,
          copyLines: expectedLines,
        })
      }
      // ENG-889 — the word check's every verdict, and the one repaint it asked for.
      let wordCheckRecord: Record<string, unknown> | null = null
      // ENG-891 — one window check per normalized paint (the hedge's check and the chain share it).
      const windowChecks = new WeakMap<NormalizedPaintedSlide, Map<PhotoWindowKey, Promise<PhotoWindowCheck>>>()
      const checkWindowOf = (normalized: NormalizedPaintedSlide, window: PreparedPhotoWindow, model: string): Promise<PhotoWindowCheck> => {
        const byKey = windowChecks.get(normalized) ?? new Map<PhotoWindowKey, Promise<PhotoWindowCheck>>()
        windowChecks.set(normalized, byKey)
        let pending = byKey.get(window.key)
        if (!pending) {
          pending = checkPhotoWindow({
            png: normalized.png,
            spots: windowPlan?.spots ?? [],
            key: window.key,
            prekeyed: true,
            cropPx: cropPxFor(model),
            offsetPx: normalized.geometry.crop_offset_px,
          })
          byKey.set(window.key, pending)
        }
        return pending
      }
      /** ENG-891 — the finished window slide (photo composited), when the chain placed it. */
      let windowFinish: PhotoWindowFinish | null = null
      /** ENG-891 — the set's photo treatment for this window, worked out once for the slide. */
      let windowTreatment: ReturnType<typeof photoWindowTreatment> | null = null
      const windowTreatmentOf = (spot: CarouselPhotoSpot) => {
        // ENG-1904 — a saved set's painted sample was painted in the brand's colours: its tint is not
        // the example's treatment, so the story's own photo keeps its colours.
        windowTreatment ??= photoPlan?.styleUrl && paintedSampleStyleUrls.has(photoPlan.styleUrl)
          ? Promise.resolve({ treatment: null, applied: false, reason: 'painted_sample_not_a_treatment' })
          : photoWindowTreatment(photoPlan?.styleUrl ? photoReferences.get(photoPlan.styleUrl) : undefined, spot)
        return windowTreatment
      }
      /**
       * ENG-891 — the photo placed in a paint: in its window when the gate passes, else the hard
       * composite. Null when neither can place it. The cover's DECK ANCHOR is this, never the keyed
       * paint, so slides 2..n are never shown a key-coloured hole.
       */
      const windowFinishes = new WeakMap<NormalizedPaintedSlide, Promise<PhotoWindowFinish | null>>()
      const windowFinishOf = (slidePaint: NormalizedPaintedSlide, model: string): Promise<PhotoWindowFinish | null> => {
        let pending = windowFinishes.get(slidePaint)
        if (!pending) {
          pending = (async () => {
            if (!windowPlan) return null
            const check = await checkWindowOf(slidePaint, windowPlan.window, model)
            const treatment = await windowTreatmentOf(windowPlan.spots[0])
            if (check.gate.usable) return compositeApprovedPhoto({ png: slidePaint.png, check, photo: windowPlan.photo, photoText: await photoTextOf(windowPlan.photo, slide.asset), morePhotos: await morePhotosWithText(), spots: windowPlan.spots, treatment })
            const hard = await hardCompositeApprovedPhoto({ png: slidePaint.png, check, photo: windowPlan.photo, photoText: await photoTextOf(windowPlan.photo, slide.asset), morePhotos: await morePhotosWithText(), textBoxes: slidePaint.textBoxes, treatment, ocrUnavailable: slidePaint.geometry.status === 'unmeasured', spots: windowPlan.spots, ...(windowPlan.spots[0]?.shape ? { shape: windowPlan.spots[0].shape } : {}), ...(windowPlan.spots.length > 1 ? { shapes: windowPlan.spots.map((spot) => spot.shape) } : {}) })
            return 'refused' in hard ? null : hard
          })()
          windowFinishes.set(slidePaint, pending)
        }
        return pending
      }
      /** ENG-891 — is this paint's window usable (a slide with no window: always)? */
      const windowUsableOf = async (slidePaint: NormalizedPaintedSlide, model: string): Promise<boolean> =>
        windowPlan ? (await checkWindowOf(slidePaint, windowPlan.window, model)).gate.usable : true
      /** ENG-889 — whether the cover has uploaded its DECK ANCHOR (or tried to). */
      let coverAnchorTried = false
      try {
        // ENG-891 — a real photo with no window to go in: the template places it untouched, no paint.
        if (photoWindowRecord?.mode === 'template') throw new PhotoPlacedInTemplate(String(photoWindowRecord.reason))
        // ENG-2244 (27 Nov) — Andre's rule: wait longer for the style examples rather than paint without
        // them. Up to the slide's allowance (the deadline's spare, at most a minute; none on a repaint
        // pass), the slide waits for the render's shared preparation of its STYLE / LAYOUT examples
        // BEFORE its paint clock starts, so a slow description or face scan no longer eats the paint's
        // budget. Ready ones return at once: a normal slide waits nothing more than its ladder would.
        const referencesAllowanceMs = referencesAllowanceFor?.(index) ?? 0
        if (referencesAllowanceMs > 0) {
          const firstManifest = paintManifestOf({})
          const examples = await awaitPreparedReferences(
            painterPrewarm,
            firstManifest.entries.map((entry) => ({ url: entry.url, label: entry.role })),
            { describeStyle: referenceMode === 'raw', allowanceMs: referencesAllowanceMs, attribution: paintAttribution },
          )
          timing.references_wait = examples.waitedMs
          paintStartedAt = Date.now()
        }
        // ENG-860 — the slide is painted by its plan's ladder; if it is still painting after its
        // threshold (above), a second paint of the SAME slide (same prompt builder, references,
        // model and quality — the same rung only, never a fallback model) starts in a free painter
        // slot, inside what this slide's plan has left, and the first to pass the ENG-712
        // safe-area gate is kept. The other is aborted. See `carousel-paint-hedge.ts`.
        const hedged = await paintSlideWithHedge({
          // ENG-2231 PR B — never on a likeness slide: a refused hedge leg would abort its twin and fail the slide
          // before the likeness's second model (below) can run.
          enabled: CAROUSEL_PAINT_HEDGE_MODELS.has(requestedModel) && !slideLikeness,
          // ENG-2326 — a product photo is no story picture to wait on: the 40 s insurance copy, not one at once.
          trigger: storyPicture && !slideProduct ? 'story_picture' : 'standard',
          hedgeAfterMs: storyPicture && !slideProduct ? CAROUSEL_PAINT_HEDGE_STORY_PICTURE_AFTER_MS : CAROUSEL_PAINT_HEDGE_AFTER_MS,
          slots: paintSlots,
          remainingMs: () => slideBudgetMs - (Date.now() - paintStartedAt),
          minHedgeMs: MIN_LADDER_RUNG_MS,
          paint: async (attempt, control) => {
            const result = await paintOnce({
              // ENG-860 — the second paint gets what the slide's plan has left and no fallback
              // model: the same rung, never a switch of model.
              budgetMs: attempt === 'first' ? slideBudgetMs : Math.max(0, slideBudgetMs - (Date.now() - paintStartedAt)),
              fallbackModels: attempt === 'first' ? plan.fallbackModels : [],
              signal: control.signal,
              onProviderCall: control.onProviderCall,
              // The second paint's meter rows carry their own tag, so its cost is its own line.
              ...(attempt === 'hedge' ? { usageTag: CAROUSEL_PAINT_HEDGE_USAGE_TAG } : {}),
              ...(slowReferencesForced ? { slowFullReferences: true as const } : {}),
            })
            const paintMs = Date.now() - paintStartedAt
            // The first paint's result (and time) is what a failure after it is recorded against,
            // unless it arrives after the slide already kept the other one.
            if (attempt === 'first' && !control.signal.aborted) {
              painted = result
              timing.paint = paintMs
            }
            return { result, paintMs }
          },
          check: async ({ result, paintMs }) => {
            const normalizeStartedAt = Date.now()
            const normalized = await normalizeSlide(result.bytes)
            // ENG-891 — a window slide passes only with a usable window, so the other paint may win.
            const windowUsable = windowPlan
              ? (await checkWindowOf(normalized, windowPlan.window, result.model)).gate.usable
              : true
            return {
              result,
              normalized,
              paintMs,
              normalizeMs: Date.now() - normalizeStartedAt,
              // ENG-860 — a painted slide "passes" unless a word left the safe area (the case the
              // template rescues below) or, ENG-891, a window slide's window is unusable; only then
              // may the other paint still win.
              check: { status: normalized.verdict?.status === 'outside_safe_area' || !windowUsable ? 'mismatch' as const : 'match' as const },
            }
          },
        })
        paintHedge = hedged.record
        // ENG-1910 (staging, 5 Nov) — a raw slide refused by the provider's safety system is painted once
        // more, after the race (so no hedge paint with the sharp references can refuse it again), by the
        // model that refused, with its STYLE / LAYOUT references' words blurred as well as their pictures
        // (ENG-1903): an example's own headline ("… West Bank in response to attack") stayed sharp and the
        // slide shipped text-only. Never another vendor (ENG-615), never a pre-keyed window (its key must
        // stay sharp), never twice; the word check keeps its floor. A repaint that fails for any other
        // reason leaves the refusal as the slide's verdict.
        const refusal = !hedged.ok && isGraphicRefusal(hedged.error) && hedged.error.model ? hedged.error : null
        const repaintLeftMs = slideBudgetMs - (Date.now() - paintStartedAt) - WORD_CHECK_MIN_TIMEOUT_MS
        const repaintable = refusal && referenceMode === 'raw' && !windowPlan && repaintLeftMs >= MIN_LADDER_RUNG_MS
          && manifest.entries.some((entry) => (entry.role === 'style' || entry.role === 'layout') && !isDeckReference(entry))
        type KeptPaint = { result: GraphicImageResult; normalized: NormalizedPaintedSlide; paintMs: number; normalizeMs: number }
        /**
         * ENG-2231 PR B (Andre, 22 Nov) — a likeness slide its model refused, after the same-model repaints above,
         * is painted ONCE by one other model (Nano Banana Pro after Flare, else Flare; never Seedream): the one
         * exception to ENG-615. Only with a real rung and the word check's floor left; anything else keeps the refusal.
         */
        const paintLikenessOnSecondModel = async (refusalError: unknown): Promise<KeptPaint | null> => {
          // ENG-2231 PR B review — which model refused, read from the error; an outage is never a refusal.
          const refusal = likenessRefusal(refusalError)
          if (!refusal) return null
          const second = likenessSecondModel(refusal.refusedBy)
          const names = personLikenessNames(slideLikeness?.names ?? [])
          const leftMs = slideBudgetMs - (Date.now() - paintStartedAt) - WORD_CHECK_MIN_TIMEOUT_MS
          if (refusal.refusedModels.includes(second)) {
            likenessGaveUp = likenessRefusedWhy(names, refusal.refusedBy, second, 'refused')
            return null
          }
          if (!likenessSecondModelFits(leftMs)) {
            likenessGaveUp = likenessRefusedWhy(names, refusal.refusedBy, second, 'skipped')
            return null
          }
          const secondStartedAt = Date.now()
          try {
            const secondPaint = await paintOnce({ budgetMs: leftMs, model: second, fallbackModels: [], usageTag: LIKENESS_SECOND_MODEL_USAGE_TAG })
            const normalizeStartedAt = Date.now()
            const secondKept: KeptPaint = {
              result: { ...secondPaint, fellBackFrom: [...((refusalError as GraphicModerationError | null)?.fellBackFrom ?? []), ...secondPaint.fellBackFrom] },
              normalized: await normalizeSlide(secondPaint.bytes),
              paintMs: normalizeStartedAt - secondStartedAt,
              normalizeMs: 0,
            }
            secondKept.normalizeMs = Date.now() - normalizeStartedAt
            likenessFallback = { refused_by: refusal.refusedBy, made_by: secondPaint.model }
            return secondKept
          } catch (secondError) {
            console.warn(`[render-ai-reference-carousel] likeness second model ${second} failed on slide ${slide.position}:`, secondError instanceof Error ? secondError.message : secondError)
            likenessGaveUp = likenessRefusedWhy(names, refusal.refusedBy, second, likenessRefusal(secondError, second) ? 'refused' : 'failed')
            return null
          }
        }
        let kept: KeptPaint
        try {
        if (hedged.ok) {
          kept = hedged.kept
        } else if (refusal && repaintable) {
          refusalRepainted = true
          const repaintStartedAt = Date.now()
          let repainted: GraphicImageResult
          try {
            repainted = await paintOnce({ budgetMs: repaintLeftMs, model: refusal.model, fallbackModels: [], usageTag: CAROUSEL_REFUSAL_REPAINT_USAGE_TAG, maskStyleText: true })
          } catch (repaintError) {
            // ENG-1910 (prod, 6 Nov, run ea2a17bc slide 5) — the blurred repaint was refused as well, and the
            // slide shipped text-only. Once more, from this deck's own painted cover alone: the outside
            // example (another publisher's news post) is what the safety system objects to, and the cover
            // already carries the copied look. Same model, never a vendor switch (ENG-615), only with a deck
            // anchor and the time for it; anything else leaves the refusal as the verdict.
            const deckOnly = isGraphicRefusal(repaintError) ? deckOnlyReferences(manifest) : null
            const deckLeftMs = slideBudgetMs - (Date.now() - paintStartedAt) - WORD_CHECK_MIN_TIMEOUT_MS
            if (!deckOnly || deckLeftMs < MIN_LADDER_RUNG_MS) {
              refusalRepainted = false
              throw isGraphicRefusal(repaintError) ? repaintError : refusal
            }
            try {
              repainted = await paintOnce({ budgetMs: deckLeftMs, model: refusal.model, fallbackModels: [], usageTag: CAROUSEL_REFUSAL_DECK_REPAINT_USAGE_TAG, references: deckOnly })
              refusalRepaintedFromDeck = true
            } catch (deckError) {
              refusalRepainted = false
              throw isGraphicRefusal(deckError) ? deckError : refusal
            }
          }
          const normalizeStartedAt = Date.now()
          // The rungs that failed on availability before the refusing one are still how this slide was
          // painted (ENG-616); the refusal itself is in the reason code, not a fallback.
          kept = {
            result: { ...repainted, fellBackFrom: [...(refusal.fellBackFrom ?? []), ...repainted.fellBackFrom] },
            normalized: await normalizeSlide(repainted.bytes),
            paintMs: normalizeStartedAt - repaintStartedAt,
            normalizeMs: 0,
          }
          kept.normalizeMs = Date.now() - normalizeStartedAt
        } else {
          throw hedged.error
        }
        } catch (paintError) {
          const second = slideLikeness ? await paintLikenessOnSecondModel(paintError) : null
          if (!second) throw paintError
          kept = second
        }
        let { result, normalized } = kept
        painted = result
        timing.paint = kept.paintMs
        timing.normalize = kept.normalizeMs
        checksStartedAt = Date.now()
        let wordCheck: GraphicWordCheck | null = null
        /** ENG-891 — the paint the word check last read; the window chain may replace it. */
        let wordChecked: NormalizedPaintedSlide | null = null
        /** ENG-891 — a word check the window chain ran, added to the slide's word-check record. */
        const recordWordAttempt = (attempt: 'photo_window' | 'hard_composite' | 'full_bleed_composite', settled: SettledPaintedWordCheck) => {
          const earlier = Array.isArray(wordCheckRecord?.attempts) ? wordCheckRecord.attempts as Array<Record<string, unknown>> : []
          wordCheckRecord = {
            ...(wordCheckRecord ?? { expected_lines: expectedLines, wordless: expectedLines.length === 0 }),
            attempts: [...earlier, wordCheckAttemptRecord(attempt, settled)],
          }
        }
        /**
         * ENG-985 — the picture checks on one paint of this slide. Never on a window or photo-spot slide
         * (it carries a real photo); an illustrated repaint is read as the artwork it must be, without
         * the story picture it was painted without.
         */
        /**
         * `keepMs`: what the check leaves of the slide's budget for the steps after it (ENG-1346's second read).
         * `first`: the first paint's read, retried once on a transient failure (ENG-2208), leaving the ladder's reserve.
         * `repaint`: the repaint it reads, painted without the story picture — an illustrated one is read as
         * artwork, ENG-1358's photographed object as a photographic picture (as a photographic slide is).
         */
        const pictureCheckOf = (slidePaint: NormalizedPaintedSlide, repaint?: 'illustrated' | 'photographic', { keepMs = 0, first = false }: { keepMs?: number; first?: boolean } = {}): Promise<PaintedPictureCheck> => (windowPlan || spotPlan)
          ? Promise.resolve({ reasonCodes: [], record: null })
          : checkPaintedPicture({
              slide,
              manifest: repaint && !slideProduct ? withoutContentReference(manifest) : manifest,
              png: slidePaint.png,
              leftMs: keepMs ? () => slideLeftMs() - keepMs : slideLeftMs,
              ...(repaint === 'illustrated'
                ? { made: 'artwork' as const }
                : repaint === 'photographic' || photographic
                  ? { made: 'photographic' as const }
                  : photoWindowRecord?.mode === 'artwork' ? { made: 'artwork' as const } : {}),
              ...(repaint ? { skipReference: true as const } : {}),
              ...(first ? { retryKeepMs: PROBE_RETRY_KEEP_MS } : {}),
            })
        /** ENG-985 — the picture check of the paint that ships (the first, or its kept repaint). */
        let shippedPicture: PaintedPictureCheck | null = null
        /** ENG-985 — the paint that ships reads as a photograph of people or signs: the slide goes text-only. */
        let photorealTextOnly = false
        /**
         * ENG-1358 — the register of the picture that ships: a photographic slide's, until a repaint as
         * an illustration (the ENG-1132 flat icon) is kept in its place.
         */
        let shippedRegister: NoPhotoPictureRegister | undefined = photographic ? 'photographic' : undefined
        // ENG-2431 — the slide ships a photo-style AI picture (as `photoStylePicture` below, before its probe is read): labelled.
        const shipsPhotoStylePicture = (probe?: PaintedPictureCheck) => shippedRegister === 'photographic' && !windowFinish && !photorealTextOnly
          && pictureSubject?.stylePicture !== false && !(probe && probeReadNoPicture(probe.record))
        let pictureRepaintRecord: Record<string, unknown> | null = null
        if (normalized.verdict?.status !== 'outside_safe_area') {
          // ENG-985 — the picture check reads the first paint beside its word check (not after the
          // upload), so ONE repaint can carry both corrections. Never on a window or photo-spot slide:
          // those carry a real photo, which is never repainted (ENG-986).
          const [firstCheck, firstPicture] = await Promise.all([checkWords(normalized), pictureCheckOf(normalized, undefined, { first: true })])
          shippedPicture = firstPicture
          wordCheck = firstCheck.check
          const attempts: Array<Record<string, unknown>> = [wordCheckAttemptRecord('first', firstCheck)]
          let repaintRecord: Record<string, unknown> | null = null
          let repaintKept = false
          const firstPhotoreal = photorealRepaintCodes(firstPicture.reasonCodes)
          // ENG-1358 — a photographic paint the probe could not read is never shipped: it enters the
          // photographic ladder exactly as a flagged one does (the illustration register keeps ENG-1346).
          const firstUnreadPhotographic = photographic && firstPicture.unread === true
          // ENG-889 — words that are not the copy fail the paint: ONE repaint, told the CORRECT
          // lines to paint (never the garbled ones), pinned to the model that painted the kept paint
          // (no ladder, no fallback — with `auto` too), inside what the slide's budget has left less
          // its own word check's floor, from the slide's own references (a cover that failed its
          // check is never its own anchor). The paint with more of the copy present is the slide; a
          // repaint that fails or is refused leaves the first standing (never shopped to a model).
          // ENG-985 — a paint that reads as a photograph of people or signs buys the SAME one repaint,
          // as an illustration: a slide never gets two. Both failed: the one repaint carries both.
          // ENG-1822 — a line spilling out of its panel buys the same one repaint, told to keep it inside.
          // Never on a cover the deck waits for as its anchor (review): a spill is a note there.
          const firstSpill = index === 0 && anchorPlan.use ? [] : spilledCopyLines(wordCheck, expectedLines)
          if (wordCheck.status === 'mismatch' || firstPhotoreal.length > 0 || firstUnreadPhotographic || firstSpill.length > 0) {
            const first = wordCheck
            const corrections: CarouselPaintedCopyCorrections | null = first.status === 'mismatch'
              ? paintedCopyCorrections(first, expectedLines)
              : firstSpill.length > 0 ? { linesToPaint: [], removeExtraText: false, outsideShape: firstSpill } : null
            const correctWords = hasCopyCorrections(corrections)
            const illustrate = firstPhotoreal.length > 0 || firstUnreadPhotographic
            // ENG-1822 — stray words: the repaint's own STYLE references go with their words blurred.
            const strayText = first.status === 'mismatch' && first.unexpectedText.length > 0
            const repaintFor = [
              ...(correctWords ? [first.status === 'mismatch' ? 'words' : 'outside_shape'] : []),
              ...(illustrate ? [firstPhotoreal.length > 0 ? 'photoreal' : 'picture_unread'] : []),
            ]
            const leftMs = slideLeftMs()
            // The repaint is read before it can ship: its word check, and an illustrated one's picture check.
            const reserveMs = illustrate ? ILLUSTRATED_REPAINT_RESERVE_MS : FALLBACK_RUNG_RESERVE_MS + WORD_CHECK_MIN_TIMEOUT_MS
            if (repaintFor.length === 0) {
              repaintRecord = { status: 'skipped', reason: 'nothing_to_correct' }
            } else if (leftMs < reserveMs) {
              repaintRecord = { status: 'skipped', reason: 'no_time_left', left_ms: leftMs, reserve_ms: reserveMs, for: repaintFor }
            } else {
              // ENG-1132 — an illustrated repaint that STILL reads as a photograph buys one more, told to
              // drop the scene for one simple drawn object (7 Oct: the taxi slide painted a street with
              // signs twice and went text-only). Only for the picture, only with time for its checks.
              // 8 Oct (berita ks, d06dc6e9 slide 3): the first illustrated repaint read as made but
              // DROPPED a body line, so it was refused for its words and, being no photograph, bought
              // no second try: the slide went text-only. A repaint refused for its words buys the same
              // one more, told the lines it got wrong. Never a third: round 2 is the last either way.
              // ENG-1358 — on a photographic slide the ladder is: one photographed object (READ clean to
              // ship, never kept unread), then the ENG-1132 flat icon below, then text-only.
              const photographicLadder = illustrate && photographic
              type RepaintRound = {
                record: Record<string, unknown>
                /** The repaint is the slide's paint now. */
                kept: boolean
                stillPhotoreal: boolean
                /** The repaint read as made but broke the words (or pushed them out of the safe area). */
                wordsFailed: boolean
                /** The lines the repaint got wrong, for the one after it. */
                wordCorrections: CarouselPaintedCopyCorrections | null
              }
              const repaintOnce = async (round: 1 | 2, roundCorrections: CarouselPaintedCopyCorrections | null = correctWords ? corrections : null, unreadMayShip = true): Promise<RepaintRound> => {
                const repaintStartedAt = Date.now()
                const roundLeftMs = round === 1 ? leftMs : slideLeftMs()
                // ENG-1358 — a photographic slide's first round is the photographed object, not an illustration.
                const photographed = photographicLadder && round === 1
                try {
                  const repainted = withPaintProvenance(await paintOnce({
                    // What is left less the floors of the checks that read it. ENG-1583 — the photographed
                    // object also leaves the flat icon its whole reserve: it is never kept unread.
                    budgetMs: roundLeftMs - (reserveMs - FALLBACK_RUNG_RESERVE_MS) - (photographed ? reserveMs : 0),
                    model: result.model,
                    fallbackModels: [],
                    usageTag: photographed
                      ? CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG
                      : illustrate ? CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG : CAROUSEL_COPY_REPAINT_USAGE_TAG,
                    ...(roundCorrections ? { copyCorrections: roundCorrections } : {}),
                    ...(photographed ? { photographic: true as const } : illustrate ? { illustrated: true as const } : {}),
                    ...(round === 2 && illustrate ? { simplifiedIllustration: true as const } : {}),
                    ...(strayText ? { maskStyleText: true as const } : {}),
                  }), result)
                  const repaintNormalized = await normalizeSlide(repainted.bytes)
                  const [repaintCheck, firstRead] = repaintNormalized.verdict?.status === 'outside_safe_area'
                    ? [null, null]
                    : await Promise.all([
                        checkWords(repaintNormalized),
                        // An illustrated repaint must read as made, and is read without the picture it dropped.
                        // ENG-1358 — the photographed object is read as the photographic picture it is.
                        pictureCheckOf(repaintNormalized, photographed ? 'photographic' : illustrate ? 'illustrated' : undefined),
                      ])
                  let repaintPicture = firstRead
                  // ENG-1346 (15 Oct: berita ks slides 3–5, A47 social posts slide 7) — an illustrated
                  // repaint whose words passed was thrown away when its picture check went unread, and
                  // the slide went text-only. Its picture is read once more while there is time; still
                  // unread, it ships flagged for a person (`painted_picture_unchecked`), never text-only.
                  // Not after a repaint that itself still read as a photo (review): that slide goes text-only.
                  // ENG-1358 — never the photographed object: unread, the flat icon is tried in its place.
                  const wordsPassed = repaintCheck?.check.status === 'match'
                  let pictureReads = 1
                  // The second read leaves the slide one check's floor for what comes after it (review).
                  if (illustrate && !photographed && wordsPassed && repaintPicture?.unread && slideLeftMs() >= 2 * STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS) {
                    repaintPicture = await pictureCheckOf(repaintNormalized, 'illustrated', { keepMs: STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS })
                    pictureReads = 2
                  }
                  const keptUnread = illustrate && !photographed && unreadMayShip && wordsPassed && repaintPicture?.unread === true
                  // ENG-985 — a paint that reads as a fake photo never ships over one that does not; a
                  // repaint of a flagged paint must be READ clean (unread is not clean, unless its words
                  // passed: ENG-1346 above). Between two clean paints, ENG-889/891's choice: correct
                  // words first, then a usable window.
                  // ENG-1358 — on a photographic slide unread is never clean, a copy-only repaint's included.
                  const repaintClean = repaintCheck !== null && repaintPicture !== null
                    && photorealRepaintCodes(repaintPicture.reasonCodes).length === 0
                    && (!repaintPicture.unread || (!illustrate && !photographic) || keptUnread)
                  // An illustrated repaint that broke words the first paint had right is not kept either:
                  // the text-only template carries the exact copy (review, round 1).
                  repaintKept = repaintClean && (illustrate
                    ? !(first.status === 'match' && repaintCheck!.check.status === 'mismatch')
                    : preferPaint(
                        { words: repaintCheck!.check, windowUsable: await windowUsableOf(repaintNormalized, repainted.model) },
                        { words: first, windowUsable: await windowUsableOf(normalized, result.model) },
                      ))
                  const attemptName = round === 1 ? 'repaint' : illustrate ? 'repaint_simplified' : 'repaint_again'
                  attempts.push(repaintCheck
                    ? wordCheckAttemptRecord(attemptName, repaintCheck)
                    : { attempt: attemptName, verdict: 'text_outside_safe_area' })
                  const record: Record<string, unknown> = {
                    status: 'painted',
                    kept: repaintKept ? 'repaint' : 'first',
                    model: result.model,
                    ms: Date.now() - repaintStartedAt,
                    for: repaintFor,
                    ...(photographed ? { register: 'photographic' } : {}),
                    ...(illustrate
                      ? {
                          picture: repaintPicture
                            ? {
                                reason_codes: repaintPicture.reasonCodes,
                                ...(repaintPicture.unread ? { unread: true } : {}),
                                ...(pictureReads > 1 ? { reads: pictureReads } : {}),
                                ...(repaintKept && keptUnread ? { kept_unread: true } : {}),
                              }
                            : { not_read: 'text_outside_safe_area' },
                        }
                      : {}),
                  }
                  if (repaintKept && repaintCheck && repaintPicture) {
                    result = repainted
                    normalized = repaintNormalized
                    painted = repainted
                    wordCheck = repaintCheck.check
                    shippedPicture = keptUnread
                      ? { ...repaintPicture, reasonCodes: [...repaintPicture.reasonCodes, PAINTED_PICTURE_UNCHECKED_CODE] }
                      : repaintPicture
                    // ENG-1358 — what ships now: the photographed object, or an illustration.
                    if (illustrate) shippedRegister = photographed ? 'photographic' : 'illustration'
                  }
                  const stillPhotoreal = !repaintKept && repaintPicture !== null && photorealRepaintCodes(repaintPicture.reasonCodes).length > 0
                  const readAsMade = repaintPicture !== null && photorealRepaintCodes(repaintPicture.reasonCodes).length === 0 && !repaintPicture.unread
                  const brokeWords = repaintCheck === null
                    || (readAsMade && first.status === 'match' && repaintCheck.check.status === 'mismatch')
                  const repaintWords = repaintCheck?.check
                  return {
                    record,
                    kept: repaintKept,
                    stillPhotoreal,
                    wordsFailed: !repaintKept && !stillPhotoreal && brokeWords,
                    wordCorrections: repaintWords?.status === 'mismatch' ? paintedCopyCorrections(repaintWords, expectedLines) : null,
                  }
                } catch (repaintError) {
                  return {
                    record: {
                      status: 'failed',
                      model: result.model,
                      error: (repaintError instanceof Error ? repaintError.message : String(repaintError)).slice(0, 300),
                      ms: Date.now() - repaintStartedAt,
                      for: repaintFor,
                    },
                    kept: false,
                    stillPhotoreal: false,
                    wordsFailed: false,
                    wordCorrections: null,
                  }
                }
              }
              // ENG-1583 — with too little time for the photographed object AND the flat icon after it
              // (22 Oct, berita ks 62849f24: the object took the time, the icon was skipped, the slide went
              // text-only), the photographed object is skipped and the flat icon goes first.
              const firstRepaint: RepaintRound = photographicLadder && leftMs < 2 * reserveMs
                ? {
                    record: { status: 'skipped', reason: 'no_time_for_flat_icon_after', left_ms: leftMs, reserve_ms: reserveMs, for: repaintFor },
                    kept: false,
                    stillPhotoreal: false,
                    wordsFailed: false,
                    wordCorrections: null,
                  }
                : await repaintOnce(1)
              repaintRecord = firstRepaint.record
              // ENG-1358 — on a photographic slide ANY photographed object not kept (still flagged, unread,
              // words broken, or failed) is followed by the flat icon.
              if (illustrate && (firstRepaint.stillPhotoreal || firstRepaint.wordsFailed || (photographicLadder && !firstRepaint.kept))) {
                const secondLeftMs = slideLeftMs()
                const secondFor = firstRepaint.wordsFailed
                  ? 'words'
                  : firstRepaint.stillPhotoreal || !photographicLadder ? 'photoreal' : 'photographic_not_kept'
                // The words the first repaint got wrong are what the second is told to paint right.
                const secondCorrections = hasCopyCorrections(firstRepaint.wordCorrections)
                  ? firstRepaint.wordCorrections
                  : correctWords ? corrections : null
                const simplified: Record<string, unknown> = secondLeftMs < reserveMs
                  ? { status: 'skipped', reason: 'no_time_left', left_ms: secondLeftMs, reserve_ms: reserveMs, after: secondFor }
                  : { ...(await repaintOnce(2, secondCorrections, !firstRepaint.stillPhotoreal)).record, for: [secondFor], after: secondFor }
                repaintRecord = {
                  ...repaintRecord,
                  // The top-level `kept` names the paint that ships (review of PR 1489).
                  ...(simplified.kept === 'repaint' ? { kept: 'repaint_simplified' } : {}),
                  simplified,
                }
              } else if (!illustrate && strayText && !windowPlan && !spotPlan && !(index === 0 && anchorPlan.use)
                && firstRepaint.record.status === 'painted' && !firstRepaint.kept) {
                // ENG-1822 (staging 5c140015) — the stray words survived the one copy repaint: one more,
                // told the lines again, its STYLE words still blurred. Never a third.
                const againLeftMs = slideLeftMs()
                const told = hasCopyCorrections(firstRepaint.wordCorrections) ? firstRepaint.wordCorrections : corrections
                const againCorrections = told ? { ...told, removeExtraText: true } : null
                const again: Record<string, unknown> = againLeftMs < reserveMs
                  ? { status: 'skipped', reason: 'no_time_left', left_ms: againLeftMs, reserve_ms: reserveMs, after: 'words' }
                  : { ...(await repaintOnce(2, againCorrections)).record, after: 'words' }
                repaintRecord = { ...repaintRecord, ...(again.kept === 'repaint' ? { kept: 'repaint_again' } : {}), again }
              }
            }
          }
          // ENG-985 — the paint that ships still reads as a fake photo (no repaint, no time for one, or
          // the repaint did too): the slide is drawn text-only below, and is never the deck's anchor.
          // ENG-1358 — and a photographic paint that ships unread (no repaint read clean, or no time for
          // one) is drawn text-only too: no photo-style picture ships unchecked.
          photorealTextOnly = photorealRepaintCodes(shippedPicture?.reasonCodes ?? []).length > 0
            || (shippedRegister === 'photographic' && shippedPicture?.unread === true)
          // ENG-2233 PR B — a requested sketch of a real person never ships with its look unread: held as unchecked
          // (staging 22 Nov: slide 1's probe reply could not be read, and the painted Jensen Huang shipped unflagged).
          if (shippedPicture?.unread === true && slide.asset?.reasonCodes?.includes(REQUESTED_PERSON_SKETCH_CODE) && !shippedPicture.reasonCodes.includes(PAINTED_PICTURE_UNCHECKED_CODE)) {
            shippedPicture = { ...shippedPicture, reasonCodes: [...shippedPicture.reasonCodes, PAINTED_PICTURE_UNCHECKED_CODE] }
          }
          if (firstPhotoreal.length > 0 || firstUnreadPhotographic) {
            pictureRepaintRecord = { first: firstPhotoreal.length > 0 ? firstPhotoreal : ['picture_unread'], outcome: photorealTextOnly ? 'text_only' : 'repainted' }
          }
          // ENG-889 — the cover becomes slides 2..n's DECK ANCHOR only as a paint that PASSED its word
          // check (the first paint, or its repaint); anything else and the deck paints with its
          // constants alone. Slides 2..n go once this is decided.
          // ENG-891 — a window cover's anchor is its composite, the photo in its window, and only when
          // that is what ships (the window check passed on this paint); otherwise it waits for the
          // window chain below, which anchors with what it shipped.
          // A SHORT window does not hold the anchor back (review, round 1): slides 2..n take this paint
          // (every slide's TYPE SIZE line gives the scale), and a kept height repaint only replaces the
          // cover that ships.
          // ENG-916 — a photo-spot cover anchors with its paste too, never the plain panel.
          // ENG-984 — a full-bleed cover whose window came out short waits too: the chain puts the photo
          // under its copy, and slides 2..n must not be shown the short-window layout it replaces.
          const coverCheck = index === 0 && anchorPlan.use && windowPlan ? await checkWindowOf(normalized, windowPlan.window, result.model) : null
          const windowAnchorLater = index === 0 && anchorPlan.use && wordCheck.status === 'match' && (
            Boolean(spotPlan)
            || (coverCheck !== null && !coverCheck.gate.usable)
            || (coverCheck !== null && isFullBleedSpot(windowPlan!.spots[0].box) && photoWindowReach(coverCheck)?.short === true)
          )
          if (index === 0 && anchorPlan.use && !windowAnchorLater) {
            coverAnchorTried = true
            // ENG-985 — a cover going text-only is no anchor: its paint is not what ships. ENG-1346 —
            // nor one whose picture went unchecked: slides 2..n must not copy a picture nobody read.
            const pictureUnchecked = shippedPicture?.reasonCodes.includes(PAINTED_PICTURE_UNCHECKED_CODE) === true
            if (wordCheck.status === 'match' && !photorealTextOnly && !pictureUnchecked) {
              const anchorFinish = windowPlan ? await windowFinishOf(normalized, result.model) : null
              const anchorPng = windowPlan ? anchorFinish?.png : normalized.png
              // ENG-983 — slides 2..n are shown the cover with its photo blurred out; the sharp cover is
              // what ships and what the cover's subjects are read from.
              const shownPng = anchorFinish ? await anchorWithoutPlacedPhoto(anchorFinish).catch(() => undefined) : anchorPng
              anchorUrl = anchorPng && shownPng ? await uploadDeckAnchor(shownPng) : undefined
              if (anchorUrl && anchorPng) rememberCoverAnchor(anchorPng)
              if (anchorUrl) deckAnchorSource = { position: slide.position, paint: repaintKept ? 'repaint' : hedged.ok ? hedged.keptAttempt : 'first', word_check: 'match' }
            }
            // The anchor exists: slides 2..n go now, not after the cover's own checks and upload.
            if (anchorUrl) settleCoverAnchor()
            else coverIsNoAnchor(photorealTextOnly ? 'cover_photoreal_text_only' : pictureUnchecked ? 'cover_picture_unchecked' : wordCheck.status === 'match' ? 'anchor_upload_failed' : wordCheck.status === 'unavailable' ? 'cover_word_check_unavailable' : 'cover_failed_word_check')
          }
          wordCheckRecord = {
            expected_lines: expectedLines,
            wordless: expectedLines.length === 0,
            attempts,
            ...(repaintRecord ? { repaint: repaintRecord } : {}),
          }
          wordChecked = normalized
        }
        // ENG-891 — the photo window chain: the kept paint's window → one repaint with the other key
        // (pre-keyed) → the hard composite on the better paint → the photo as a CONTENT reference.
        // Out of time before the last paint, the slide goes to the template (the terminal rescue).
        // A paint whose words left the safe area goes to the template below: no window is placed on
        // it, and its record says so (review, 1 Oct: it read `outcome: 'window'` on a rescued slide).
        if ((windowPlan || spotPlan) && photoWindowRecord && normalized.verdict?.status === 'outside_safe_area') {
          photoWindowRecord = { ...photoWindowRecord, outcome: 'template', rescued_by: 'text_outside_safe_area' }
        } else if (spotPlan && photoWindowRecord) {
          // ENG-916 — no key window was painted: the untouched photo is pasted over the spot the painter
          // left plain, clear of the copy. Its words are read again; a paste that covers or changes the
          // copy, or finds no room beside it, sends the photo to the template (the terminal rescue).
          const spotFinish = await compositePhotoIntoSpot({
            png: normalized.png,
            spots: spotPlan.spots,
            photo: spotPlan.photo,
            photoText: await photoTextOf(spotPlan.photo, slide.asset),
            morePhotos: await morePhotosWithText(),
            textBoxes: normalized.textBoxes,
            treatment: await windowTreatmentOf(spotPlan.spots[0]),
            cropPx: cropPxFor(result.model),
            offsetPx: normalized.geometry.crop_offset_px,
            ocrUnavailable: normalized.geometry.status === 'unmeasured',
          })
          if ('refused' in spotFinish) {
            photoWindowRecord = { ...photoWindowRecord, outcome: 'template', spot_refused: spotFinish.refused }
            throw new PhotoPlacedInTemplate(`the photo spot paste was refused (${spotFinish.refused})`)
          }
          const pasted = await checkWords({ ...normalized, png: spotFinish.png })
          recordWordAttempt('hard_composite', pasted)
          if (pasted.check.status === 'mismatch' && (pasted.check.missing.length > 0 || pasted.check.misspelled.length > 0)) {
            photoWindowRecord = { ...photoWindowRecord, outcome: 'template', spot_refused: 'words_after_paste' }
            throw new PhotoPlacedInTemplate('the photo spot paste covered or changed the copy')
          }
          if (pasted.check.status !== 'mismatch') wordCheck = pastedWordCheck(pasted.check, wordCheck)
          wordChecked = normalized
          windowFinish = spotFinish
          // A further spot the copy left no room in stays plain: its photo is not on the slide.
          const leftPlain = new Set(Array.isArray(spotFinish.record.spots_left_plain) ? spotFinish.record.spots_left_plain as number[] : [])
          placedExtraPhotos = spotPlan.more.filter((_, index) => !leftPlain.has(index + 1))
          photoWindowRecord = { ...photoWindowRecord, outcome: 'spot_composite', ...spotFinish.record, ...windowPhotosRecord(spotPlan.spots, slide, spotPlan.more) }
        } else if (windowPlan && photoWindowRecord) {
          const chainStartedAt = Date.now()
          const treatment = await windowTreatmentOf(windowPlan.spots[0])
          // ENG-1893 — a stacked spot: every paste, the full-bleed one too, carries all its panels' photos.
          const stackedWindow = Boolean(windowPlan.spots[0]?.panels?.length)
          const attempts: Array<Record<string, unknown>> = []
          const firstCheck = await checkWindowOf(normalized, windowPlan.window, result.model)
          attempts.push(photoWindowAttemptRecord(firstCheck, 'first'))
          let outcome: 'window' | 'window_height_repainted' | 'window_repainted' | 'hard_composite' | 'full_bleed_composite' | 'window_moved'
          /** ENG-891 — the shipped window, when it stops well short of the spot it was asked for. */
          let windowShort: Record<string, unknown> | null = null
          // ENG-984 — a full-bleed spot (the photo is the whole slide, the copy on it): the painter keeps
          // its copy off a window that size. It either fails the window (the hard composite would cover
          // the copy) or paints a SHORT one, the photo cut to a band above a panel of copy, which is not
          // the style (staging, 2 Oct: 0..701 of 1009 px). The untouched photo goes UNDER the paint's copy
          // and logo instead, with a copy gradient where the words need one, and the words are read
          // again. No repaint is spent first (0 of 6 Design 12 window repaints passed); refused, the
          // chain goes on as before.
          const firstReach = photoWindowReach(firstCheck)
          /** Paints the composite already ran on: a refusal stands (a second word read could pass a covered line). */
          const underCopyTried = new WeakSet<NormalizedPaintedSlide>()
          /** The photo under `paint`'s copy over the whole spot, its words read again; null when refused. */
          const underCopyComposite = async (paint: NormalizedPaintedSlide, check: PhotoWindowCheck, model: string, of?: 'repaint') => {
            if (underCopyTried.has(paint)) return null
            underCopyTried.add(paint)
            // ENG-2208 — which paint each refusal was on, when it is not the first.
            const tag = of ? { paint: of } : {}
            /** ENG-2239 — words the close-up re-read recovered on this composite, kept on its one audit entry. */
            let rereadRecovered: string[] | null = null
            // ENG-1893 — one photo under the copy over the FIRST spot would leave the other windows' key on
            // the slide: a several-window slide keeps its (short) window composite instead.
            if (windowPlan.spots.length > 1) {
              attempts.push({ attempt: 'full_bleed_composite', refused: 'several_windows', ...tag })
              return null
            }
            // ENG-1949 (production a69e3372) — only the words OCR boxed are lifted over the photo: a
            // painted line OCR lost would be drawn over (the second subtitle line shipped cut in half,
            // and the pasted read cannot tell a covered line from a cut one, ENG-1499).
            // ENG-2060 — each appearance counted, and two unread copy words in a row are a line (one is
            // still OCR's noise): the headline's "West Terminal" passed as read because the body says it
            // too, and shipped half-covered.
            const unread = paint.geometry.status === 'unmeasured'
              ? []
              : copyWordsUnread(paint.paintedWords, expectedLines, await brandWordTokens(), { minRun: 2, countRepeats: true })
            if (unread.length > 0) {
              attempts.push({ attempt: 'full_bleed_composite', refused: 'copy_not_located', unread, ...tag })
              return null
            }
            const finish = await fullBleedCompositeApprovedPhoto({
              png: paint.png,
              check,
              photo: windowPlan.photo,
              photoText: await photoTextOf(windowPlan.photo, slide.asset),
              morePhotos: await morePhotosWithText(),
              spots: windowPlan.spots,
              textBoxes: paint.wordBoxes,
              markBoxes: [paintedMarkBoxOnSlide(manifest, { cropPx: cropPxFor(model), offsetPx: paint.geometry.crop_offset_px })].filter((box): box is PixelBox => box !== null),
              treatment,
              ocrUnavailable: paint.geometry.status === 'unmeasured',
            })
            if ('refused' in finish) {
              attempts.push({ attempt: 'full_bleed_composite', refused: finish.refused, ...(finish.detail ?? {}), ...tag })
              return null
            }
            // ENG-2060 (production 56924e02) — the composite read again by OCR: a copy word the paint read
            // and the composite no longer does was covered or lifted too faintly to read (it ghosts over the
            // photo). The vision word check, told the expected words, reads such a line as a match. An OCR
            // fault on this second read decides nothing: the vision word check below still judges the paste.
            const worker = ocr?.worker
            if (worker && paint.geometry.status !== 'unmeasured') {
              const brand = await brandWordTokens()
              const compositeWords = await worker.recognize(finish.png, {}, { blocks: true })
                .then((read) => collectPaintedWords(read))
                .catch(() => null)
              const lost = compositeWords
                ? copyWordsLostInPaste(paint.paintedWords, compositeWords.map((word) => word.text), expectedLines, brand)
                : null
              if (compositeWords && lost && lost.length > 0) {
                // ENG-2239 — the whole-slide read misses clear words over a photo or in a highlight box; the appearances
                // it lost are read again close up before the paste is refused. A faded (ghosted) word still fails.
                let rereadFailed = false
                // The close-ups spend OCR time: only while the slide still has room for its fallback rungs.
                const rereadRoom = slideLeftMs() >= FALLBACK_RUNG_RESERVE_MS + WORD_CHECK_MIN_TIMEOUT_MS
                const stillLost = !rereadRoom ? lost : await rereadLostCopyWords({ worker, painted: paint.png, composite: finish.png, compositeWords, ...(paint.paintedWordBoxes ? { paintedWordBoxes: paint.paintedWordBoxes } : {}), lost })
                  .catch((error) => {
                    rereadFailed = true
                    console.warn('[ai-reference-carousel] close-up re-read failed; the composite is refused as before', { runId: params.runId, error: error instanceof Error ? error.message : String(error) })
                    return lost
                  })
                if (stillLost.length > 0) {
                  attempts.push({ attempt: 'full_bleed_composite', refused: 'copy_lost_in_paste', lost, ...(stillLost.length < lost.length ? { still_lost: stillLost } : {}), ...(rereadFailed ? { reread_failed: true } : {}), ...(!rereadRoom ? { reread_skipped: 'no_time' } : {}), ...tag })
                  return null
                }
                // Recorded on this composite's one entry: its refusal below, or the note when it ships.
                rereadRecovered = lost
              }
            }
            const pasted = await checkWords({ ...paint, png: finish.png })
            recordWordAttempt('full_bleed_composite', pasted)
            if (pasted.check.status === 'mismatch' && (pasted.check.missing.length > 0 || pasted.check.misspelled.length > 0)) {
              attempts.push({ attempt: 'full_bleed_composite', refused: 'words_after_paste', ...pastedWordsDetail(pasted.check), ...(rereadRecovered ? { reread_recovered: rereadRecovered } : {}), ...tag })
              return null
            }
            if (pasted.check.status === 'unavailable') {
              attempts.push({ attempt: 'full_bleed_composite', refused: 'words_unread', ...(rereadRecovered ? { reread_recovered: rereadRecovered } : {}), ...tag })
              return null
            }
            if (rereadRecovered) attempts.push({ attempt: 'full_bleed_composite', reread_recovered: rereadRecovered, ...tag })
            return { finish, words: pasted }
          }
          /**
           * The photo under `normalized`'s copy ships. Its words are the paste's, unless the only
           * complaint was words the photo itself carries (a sign, a shirt): `paintWords` stand then.
           */
          const shipUnderCopy = (under: { finish: PhotoWindowFinish; words: SettledPaintedWordCheck }, paintWords: GraphicWordCheck | null, trigger: 'gate_failed' | 'short' | 'repaint_short' | 'repaint_gate_failed') => {
            if (under.words.check.status !== 'mismatch') wordCheck = pastedWordCheck(under.words.check, paintWords)
            else if (paintWords) wordCheck = paintWords
            wordChecked = normalized
            windowFinish = { ...under.finish, record: { ...under.finish.record, full_bleed_trigger: trigger } }
            return 'full_bleed_composite' as const
          }
          let fullBleed: { finish: PhotoWindowFinish; words: SettledPaintedWordCheck } | null = null
          if (isFullBleedSpot(windowPlan.spots[0].box) && (!firstCheck.gate.usable || firstReach?.short)) {
            fullBleed = await underCopyComposite(normalized, firstCheck, result.model)
          }
          if (fullBleed) {
            // What sent the slide here: a window that failed the gate, or one that passed but fell short.
            outcome = shipUnderCopy(fullBleed, wordCheck, firstCheck.gate.usable ? 'short' : 'gate_failed')
          } else if (firstCheck.gate.usable) {
            // ENG-891 (staging run 51373c39) — a usable window can still be SHORT: the painter set the
            // copy large and cut the photo band to fit it. One repaint, pinned to the painting model and
            // told where the window must reach at STYLE's type size; the better paint ships (words first,
            // then the taller window). Still short: a review note with both heights.
            let kept: { check: PhotoWindowCheck; reach: typeof firstReach } = { check: firstCheck, reach: firstReach }
            let heightRepaintKept = false
            if (firstReach?.short) {
              const heightLeftMs = slideLeftMs()
              if ((wordCheck ?? UNREAD_WORDS).status === 'unavailable') {
                // An unread paint can never be replaced (preferPaint), so a repaint would be money and
                // time for nothing (review, round 1): the window is recorded short instead.
                attempts.push({ attempt: 'height_repaint', skipped: 'words_unread' })
              } else if (heightLeftMs < FALLBACK_RUNG_RESERVE_MS + WORD_CHECK_MIN_TIMEOUT_MS) {
                attempts.push({ attempt: 'height_repaint', skipped: 'no_time_left', left_ms: heightLeftMs })
              } else {
                try {
                  const offset = normalized.geometry.crop_offset_px
                  const repainted = withPaintProvenance(await paintOnce({
                    budgetMs: heightLeftMs - WORD_CHECK_MIN_TIMEOUT_MS,
                    model: result.model,
                    fallbackModels: [],
                    usageTag: PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG,
                    window: windowPlan.window,
                    windowShort: { paintedY0: firstReach.measuredY0 + offset, paintedY1: firstReach.measuredY1 + offset, edge: firstReach.edge ?? 'bottom' },
                  }), result)
                  const repaintNormalized = await normalizeSlide(repainted.bytes)
                  const check = await checkWindowOf(repaintNormalized, windowPlan.window, repainted.model)
                  attempts.push(photoWindowAttemptRecord(check, 'height_repaint'))
                  // Its words are read before it can be kept: a taller window never rescues garbled words.
                  const words = repaintNormalized.verdict?.status === 'outside_safe_area' ? null : await checkWords(repaintNormalized)
                  if (words) recordWordAttempt('photo_window', words)
                  const reach = photoWindowReach(check)
                  if (words && check.gate.usable && preferPaint(
                    { words: words.check, windowUsable: true, ...(reach ? { windowFit: photoWindowFit(reach) } : {}) },
                    { words: wordCheck ?? UNREAD_WORDS, windowUsable: true, windowFit: photoWindowFit(firstReach) },
                  )) {
                    result = repainted
                    normalized = repaintNormalized
                    painted = result
                    wordCheck = words.check
                    wordChecked = normalized
                    kept = { check, reach }
                    heightRepaintKept = true
                  }
                } catch (repaintError) {
                  attempts.push({ attempt: 'height_repaint', error: (repaintError instanceof Error ? repaintError.message : String(repaintError)).slice(0, 300) })
                }
              }
            }
            // The same composite the cover's DECK ANCHOR was, when this is the cover's first paint.
            windowFinish = heightRepaintKept
              ? await compositeApprovedPhoto({ png: normalized.png, check: kept.check, photo: windowPlan.photo, photoText: await photoTextOf(windowPlan.photo, slide.asset), morePhotos: await morePhotosWithText(), spots: windowPlan.spots, treatment })
              : await windowFinishOf(normalized, result.model)
            outcome = heightRepaintKept ? 'window_height_repainted' : 'window'
            if (kept.reach?.short) {
              // ENG-1506 — still short: the painter fills the rest of the spot with a second, invented
              // picture under the copy (prod, 30 days: 85 of 120 height repaints stayed short). The real
              // photo goes under the copy over the whole spot instead, as a full-bleed spot's does.
              const under = await underCopyComposite(normalized, kept.check, result.model)
              if (under) {
                outcome = shipUnderCopy(under, wordCheck, 'short')
              } else {
                windowShort = { measured_px: kept.reach.measuredPx, target_px: kept.reach.targetPx, coverage: kept.reach.coverage, short_edge: kept.reach.edge }
              }
            }
          } else {
            let repaint: { result: GraphicImageResult; normalized: NormalizedPaintedSlide; check: PhotoWindowCheck; words: SettledPaintedWordCheck | null } | null = null
            /**
             * ENG-2239 — the paints a photo window gave up on, kept beside the row as evidence (never as the slide), so
             * a slide that went to the template can be looked at. As `text_outside_safe_area` keeps its paint. Never throws.
             */
            const windowEvidence = async (): Promise<Record<string, string>> => {
              const kept: Record<string, string> = {}
              for (const [name, png] of [['first', normalized.png], ['repaint', repaint?.normalized.png]] as const) {
                if (!png) continue
                const path = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}-window-${name}.png`
                try {
                  const { error } = await uploadWithRetry(params.serviceClient, 'A47', path, png, { contentType: 'image/png', upsert: true })
                  if (!error) kept[name] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
                } catch {
                  // Evidence only: a failed upload never changes the slide.
                }
              }
              return kept
            }
            const repaintLeftMs = slideLeftMs()
            // As ENG-889's copy repaint: the repaint leaves its own word check's floor (review, 1 Oct).
            if (repaintLeftMs < FALLBACK_RUNG_RESERVE_MS + WORD_CHECK_MIN_TIMEOUT_MS) {
              attempts.push({ attempt: 'repaint', skipped: 'no_time_left', left_ms: repaintLeftMs })
            } else {
              const other = await preparePhotoWindow({
                slidePosition: slide.position,
                manifest: manifests[index],
                plan: photoPlan!,
                reference: photoPlan?.styleUrl ? photoReferences.get(photoPlan.styleUrl) : undefined,
                key: otherPhotoWindowKey(windowPlan.window.key),
                first: windowPlan.window,
              }).catch(() => null)
              if (other) {
                preparedWindows.push(other)
                try {
                  // Pinned to the model that painted the kept paint, as the ENG-889 repaint is: no ladder.
                  const repainted = withPaintProvenance(await paintOnce({ budgetMs: repaintLeftMs - WORD_CHECK_MIN_TIMEOUT_MS, model: result.model, fallbackModels: [], usageTag: PHOTO_WINDOW_REPAINT_USAGE_TAG, window: other }), result)
                  const repaintNormalized = await normalizeSlide(repainted.bytes)
                  const check = await checkWindowOf(repaintNormalized, other, repainted.model)
                  attempts.push(photoWindowAttemptRecord(check, 'repaint'))
                  // Its words are read before it can be kept: a window never rescues garbled words.
                  const words = repaintNormalized.verdict?.status === 'outside_safe_area' ? null : await checkWords(repaintNormalized)
                  if (words) recordWordAttempt('photo_window', words)
                  repaint = { result: repainted, normalized: repaintNormalized, check, words }
                } catch (repaintError) {
                  attempts.push({ attempt: 'repaint', error: (repaintError instanceof Error ? repaintError.message : String(repaintError)).slice(0, 300) })
                }
              }
            }
            // ENG-891 — between the kept paint and the repaint: correct words first, then a usable
            // window (review, 1 Oct). The kept paint's window already failed.
            const current = { words: wordCheck ?? UNREAD_WORDS, windowUsable: false }
            const repaintPreferred = repaint !== null && repaint.words !== null
              && preferPaint({ words: repaint.words.check, windowUsable: repaint.check.gate.usable }, current)
            const repaintWindowKept = repaint !== null && repaintPreferred && repaint.check.gate.usable
            // ENG-2208 — a full-bleed spot's repaint fails its window as the first paint did, and the hard
            // composite then covers its copy: the photo goes under the repaint's copy instead, as it
            // went (refused) under the first paint's. No further paint.
            // Only a repaint whose words were READ right: an unread paint never replaces a read one.
            // Refused, the hard composite after it still has the time to read its own words.
            let repaintUnder: Awaited<ReturnType<typeof underCopyComposite>> = null
            let repaintUnderRefused = false
            if (repaint && !repaintWindowKept && repaint.words?.check.status === 'match' && isFullBleedSpot(windowPlan.spots[0].box)) {
              const underLeftMs = slideLeftMs()
              if (underLeftMs < 2 * WORD_CHECK_MIN_TIMEOUT_MS) {
                attempts.push({ attempt: 'full_bleed_composite', paint: 'repaint', skipped: 'no_time_left', left_ms: underLeftMs })
              } else {
                repaintUnder = await underCopyComposite(repaint.normalized, repaint.check, repaint.result.model, 'repaint')
                repaintUnderRefused = repaintUnder === null
              }
            }
            // Review — a repaint carries the photo only when its words were read and are the better ones: an unread
            // repaint would ship under the first paint's word verdict.
            // The paint with the better words carries the photo, in its moved window here or pasted in below: the first
            // paint's moved window never ships its worse words over a repaint with the right ones.
            const betterWorded = repaint && repaintPreferred
              ? repaint
              : { result, normalized, check: firstCheck, words: null }
            const movedWindow = photoWindowMovedUsable(betterWorded.check) ? betterWorded : null
            if (repaint && repaintWindowKept) {
              ;({ result, normalized } = repaint)
              painted = result
              wordCheck = repaint.words!.check
              wordChecked = normalized
              windowFinish = await compositeApprovedPhoto({ png: normalized.png, check: repaint.check, photo: windowPlan.photo, photoText: await photoTextOf(windowPlan.photo, slide.asset), morePhotos: await morePhotosWithText(), spots: windowPlan.spots, treatment })
              outcome = 'window_repainted'
              // Review, round 2 — this repaint's window can be short too: recorded, never repainted
              // again (one repaint per slide).
              const repaintReach = photoWindowReach(repaint.check)
              if (repaintReach?.short) {
                // ENG-1506 — as a short height repaint: the photo under the copy over the whole spot.
                const under = await underCopyComposite(normalized, repaint.check, result.model)
                if (under) {
                  // The first paint's window failed the gate: the reason codes keep that (not 'short').
                  outcome = shipUnderCopy(under, wordCheck, 'repaint_short')
                } else {
                  windowShort = { measured_px: repaintReach.measuredPx, target_px: repaintReach.targetPx, coverage: repaintReach.coverage, short_edge: repaintReach.edge }
                }
              }
            } else if (repaint && repaintUnder) {
              ;({ result, normalized } = repaint)
              painted = result
              outcome = shipUnderCopy(repaintUnder, repaint.words!.check, 'repaint_gate_failed')
              attempts.push({ attempt: 'full_bleed_composite', paint: 'repaint', shipped: true })
            } else if (movedWindow) {
              // ENG-2239 — the window failed only for its place: the photo goes into the clean window the
              // painter left (the paint with the better words first), with a review note that it moved.
              ;({ result, normalized } = movedWindow)
              painted = result
              if (movedWindow.words) wordCheck = movedWindow.words.check
              wordChecked = normalized
              windowFinish = await compositeApprovedPhoto({ png: normalized.png, check: movedWindow.check, photo: windowPlan.photo, photoText: await photoTextOf(windowPlan.photo, slide.asset), morePhotos: await morePhotosWithText(), spots: windowPlan.spots, treatment })
              outcome = 'window_moved'
              attempts.push({ attempt: 'moved_window', paint: movedWindow === repaint ? 'repaint' : 'first', shipped: true })
            } else {
              // No paint has both: the one with the better words carries the photo, pasted in.
              const base = betterWorded
              const hard = await hardCompositeApprovedPhoto({
                png: base.normalized.png,
                check: base.check,
                photo: windowPlan.photo,
                photoText: await photoTextOf(windowPlan.photo, slide.asset),
                morePhotos: await morePhotosWithText(),
                spots: windowPlan.spots,
                textBoxes: base.normalized.textBoxes,
                treatment,
                // No OCR, no word boxes: the paste could not be kept off the copy (review, 1 Oct).
                ocrUnavailable: base.normalized.geometry.status === 'unmeasured',
                ...(windowPlan.spots[0]?.shape ? { shape: windowPlan.spots[0].shape } : {}),
                ...(windowPlan.spots.length > 1 ? { shapes: windowPlan.spots.map((spot) => spot.shape) } : {}),
              })
              let pastedWords: SettledPaintedWordCheck | null = null
              if (!('refused' in hard)) {
                // The pasted slide's words are read again: a covered, missing or garbled line refuses
                // the paste, and the photo goes to the template (review, 1 Oct). Words the photo itself
                // carries (a sign, a banner) are not the copy's and do not refuse it.
                const pasted = await checkWords({ ...base.normalized, png: hard.png })
                pastedWords = pasted
                recordWordAttempt('hard_composite', pasted)
                if (pasted.check.status === 'mismatch' && (pasted.check.missing.length > 0 || pasted.check.misspelled.length > 0)) {
                  attempts.push({ attempt: 'hard_composite', refused: 'words_after_paste', ...pastedWordsDetail(pasted.check) })
                  photoWindowRecord = { ...photoWindowRecord, outcome: 'template', fallback_reason: 'gate_failed', attempts, key: windowPlan.window.key, painted_urls: await windowEvidence() }
                  throw new PhotoPlacedInTemplate('the hard composite covered or changed the copy')
                }
                // ENG-2208 — after the repaint's full-bleed paste was refused, an unread hard composite
                // never ships: the template, as before that paste was tried.
                if (repaintUnderRefused && pasted.check.status === 'unavailable') {
                  attempts.push({ attempt: 'hard_composite', refused: 'words_unread' })
                  photoWindowRecord = { ...photoWindowRecord, outcome: 'template', fallback_reason: 'gate_failed', attempts, key: windowPlan.window.key, painted_urls: await windowEvidence() }
                  throw new PhotoPlacedInTemplate('the hard composite\'s words could not be read')
                }
              }
              if (!('refused' in hard)) {
                ;({ result, normalized } = base)
                painted = result
                // The shipped words: the pasted slide's, just read, unless the only complaint was the
                // photo's own words — then the paint's own verdict stands.
                if (pastedWords && pastedWords.check.status !== 'mismatch') wordCheck = pastedWordCheck(pastedWords.check, base.words?.check ?? wordCheck)
                else if (base.words) wordCheck = base.words.check
                wordChecked = normalized
                windowFinish = hard
                outcome = 'hard_composite'
              } else {
                attempts.push({ attempt: 'hard_composite', refused: hard.refused })
                // ENG-986 — a real photo is never repainted: the template places it untouched.
                photoWindowRecord = { ...photoWindowRecord, outcome: 'template', fallback_reason: 'gate_failed', attempts, key: windowPlan.window.key, painted_urls: await windowEvidence() }
                throw new PhotoPlacedInTemplate(`photo window failed (${firstCheck.gate.reasons.join(', ')}); a real photo is never repainted`)
              }
            }
          }
          photoWindowRecord = {
            ...photoWindowRecord,
            outcome,
            key: windowPlan.window.key,
            key_source: windowPlan.window.keySource,
            key_distances: windowPlan.window.keyDistances,
            // What the routed reference's pixels changed of its spot (read once, before the desk).
            ...(windowPlan.spots[0]?.pixelReading ? { spot_reading: windowPlan.spots[0].pixelReading } : {}),
            prekeyed: true,
            attempts,
            chain_ms: Date.now() - chainStartedAt,
            ...(windowShort ? { window_short: windowShort } : {}),
            ...(windowFinish?.record ?? {}),
            ...(outcome === 'full_bleed_composite' && !stackedWindow ? {} : windowPhotosRecord(windowPlan.spots, slide, windowPlan.more)),
          }
          // ENG-1938 (staging 00f3ea94, 6 Nov: the window came out short and the painter drew a made-up
          // man and woman under it, copying the example's look) — a window slide was never probed: "it
          // carries its real photo". What the PAINTER drew outside our photos is read now, our photos
          // greyed out. A photo-like person there is a fake photo on a news slide: the paint is refused
          // and the template places the real photo. Unread (no time, no detector): ships, recorded.
          if (windowFinish && outcome !== 'full_bleed_composite') {
            const peopleLeftMs = Math.min(STYLE_MEDIA_PROBE_TIMEOUT_MS, slideLeftMs() - FALLBACK_RUNG_RESERVE_MS)
            if (peopleLeftMs < STYLE_MEDIA_PROBE_MIN_TIMEOUT_MS) {
              photoWindowRecord = { ...photoWindowRecord, painted_people: { unread: 'no_time_left' } }
            } else {
              const masked = await maskPlacedPhotos(windowFinish).catch(() => null)
              const probe = masked
                ? await probeCarouselSlideMedia(masked, { timeoutMs: peopleLeftMs, attribution: paintAttribution })
                : { status: 'unavailable' as const, reason: 'mask failed' }
              let read = paintedPeopleRead(probe)
              let figure: Awaited<ReturnType<typeof checkGeneratedFigure>> | undefined
              if (read === 'figure_check' && masked) {
                figure = await checkGeneratedFigure(masked, { timeoutMs: Math.min(STYLE_MEDIA_PROBE_TIMEOUT_MS, slideLeftMs() - FALLBACK_RUNG_RESERVE_MS) })
                read = figure.status === 'figure' ? true : figure.status === 'unavailable' ? null : false
              }
              const paintedPeople = { probe, ...(figure ? { figure } : {}), invented: read }
              photoWindowRecord = { ...photoWindowRecord, painted_people: paintedPeople }
              if (read === true) {
                photoWindowRecord = { ...photoWindowRecord, outcome: 'template', fallback_reason: PAINTED_PEOPLE_FALLBACK_REASON }
                throw new PhotoPlacedInTemplate('the painter drew a made-up person outside the photo window; the template places the real photo')
              }
            }
          }
          // ENG-1893 — every window outcome placed them all, but the full-bleed one (one photo under the
          // copy) unless the spot is a stack: then its paste carried every panel's photo.
          placedExtraPhotos = outcome === 'full_bleed_composite' && !stackedWindow ? [] : windowPlan.more
          // ENG-889 — the word check reads the paint that ships: a window repaint or the content
          // paint is read again (no further repaint; a mismatch is flagged for a human).
          if (normalized !== wordChecked && normalized.verdict?.status !== 'outside_safe_area') {
            const settled = await checkWords(normalized)
            wordCheck = settled.check
            recordWordAttempt('photo_window', settled)
            wordChecked = normalized
          }
        }
        models.add(result.model)
        const paintedGeometry = {
          // ENG-711 — the canvas the painting model was given and what the normalization cut.
          provider_aspect: providerCanvasFor(result.model)
            ? `${GPT_IMAGE_PROVIDER_ASPECT.width}:${GPT_IMAGE_PROVIDER_ASPECT.height}`
            : CAROUSEL_ASPECT_RATIO,
          crop_px: cropPxFor(result.model),
          text_geometry: normalized.geometry,
        }
        if (normalized.verdict?.status === 'outside_safe_area') {
          // ENG-889 — a cover going to the template is no anchor: slides 2..n do not wait for its rescue.
          coverIsNoAnchor('cover_outside_safe_area')
          // A word is past the safe area on the best crop there is. The painted slide is kept
          // beside the row as evidence (never as the slide), and the template draws this one —
          // the compositor audits its own placement, so its words cannot leave the safe area.
          const paintedPath = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}-painted.png`
          const { error: paintedUploadError } = await uploadWithRetry(params.serviceClient, 'A47', paintedPath, normalized.png, {
            contentType: 'image/png',
            upsert: true,
          })
          const offenders = normalized.verdict.offenders
            .filter((offender) => !offender.notCopy)
            .map((offender) => `"${offender.text}" ${offender.overshootPx}px past the ${offender.edge}`)
            .join(', ')
          const rescueStartedAt = Date.now()
          try {
            await rescueWithTemplate({
              index,
              slide,
              manifest,
              causeCode: 'text_outside_safe_area',
              // The rungs that failed before the one that painted stay in front (ENG-616).
              fellBackFrom: [...result.fellBackFrom, { model: result.model, error: `painted text left the safe area: ${offenders}` }],
              guidance,
              typographyResolution,
              extra: {
                ...paintedGeometry,
                reference_trace: result.referenceTrace,
                ...(paintedUploadError
                  ? {}
                  : { painted_url: params.serviceClient.storage.from('A47').getPublicUrl(paintedPath).data.publicUrl }),
              },
            })
            timing.rescue = Date.now() - rescueStartedAt
          } catch (rescueError) {
            timing.rescue = Date.now() - rescueStartedAt
            // The template could not be composed. A hole fails the whole piece; the painted slide
            // is a slide, cut word and all, and `text_outside_safe_area` holds a routine publish
            // for a human (publish-headless). Ship it flagged rather than fail the card.
            const path = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}.png`
            const logoFlagged = await stampLogo(normalized.png, manifest, normalized.wordBoxes, { cropPx: cropPxFor(result.model), offsetPx: normalized.geometry.crop_offset_px }, logoCopy(normalized, expectedLines, slideLeftMs()))
            // ENG-2231 — a likeness (photo-real or drawn) gets its label here too.
            const flaggedLabel = likenessCanShow
              ? await labelLikeness(logoFlagged.png, slide, wordBoxesPx(normalized.wordBoxes), logoFlagged.logoStamp?.box, shippedRegister === 'photographic', shipsPhotoStylePicture())
              : { png: logoFlagged.png, reasonCodes: [] as string[] }
            const stampedFlagged = { ...logoFlagged, png: flaggedLabel.png, reasonCodes: [...logoFlagged.reasonCodes, ...flaggedLabel.reasonCodes] }
            const { error: uploadError } = await uploadWithRetry(params.serviceClient, 'A47', path, stampedFlagged.png, {
              contentType: 'image/png',
              upsert: true,
            })
            if (uploadError) throw new Error(`upload failed: ${uploadError.message}`)
            urls[index] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
            shippedSlidePngs.set(index, stampedFlagged.png)
            slideMetadata[index] = {
              position: slide.position,
              status: 'needs_review',
              reason_codes: [
                'ai_generated_whole_slide',
                ...(result.fellBackFrom.length > 0 ? ['provider_fallback'] : []),
                'text_outside_safe_area',
                'html_fallback_failed',
                ...carouselBrandIsolationReasonCodes(manifest),
                ...stampedFlagged.reasonCodes,
                ...contentAssetReviewCodes(slide, likenessCanShow),
              ],
              model: result.model,
              requested_model: requestedModel,
              fell_back_from: result.fellBackFrom,
              fallback_error: rescueError instanceof Error ? rescueError.message : String(rescueError),
              reference_manifest: sanitizeCarouselReferenceManifest(manifest),
              reference_trace: result.referenceTrace,
              content_asset: contentAssetRecord(slide),
              ...(guidance ? { guidance_contract: guidance } : {}),
              ...(typographyResolution ? { typography_resolution: typographyResolution } : {}),
              reference_mode: referenceMode,
              ...paintedGeometry,
              ...(stampedFlagged.logoStamp ? { logo_stamp: stampedFlagged.logoStamp } : {}),
              // ENG-1358 — the photographic paint itself ships (flagged and held): it is labelled.
              ...(shippedRegister === 'photographic' ? { picture_register: 'photographic' } : {}),
            }
          }
          recordTiming()
          return
        }
        if (photorealTextOnly) {
          // ENG-985 — the paint that ships still reads as a photograph of people, signs or buildings:
          // the slide is drawn text-only with the template (no picture: the story picture we generated
          // is dropped too), and the template's own hold keeps it from an unattended publish. The
          // painted slide is kept beside the row as evidence, never as the slide.
          const paintedPath = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}-painted.png`
          const { error: paintedUploadError } = await uploadWithRetry(params.serviceClient, 'A47', paintedPath, normalized.png, {
            contentType: 'image/png',
            upsert: true,
          })
          const flagged = photorealRepaintCodes(shippedPicture?.reasonCodes ?? [])
          // ENG-1358 — a photographic paint that went unread names that, not a photo-like read it never had.
          const unreadOnly = flagged.length === 0
          const rescueStartedAt = Date.now()
          try {
            await rescueWithTemplate({
              index,
              // ENG-2326 — a product slide's template carries the real product photo itself.
              slide: slideProduct ? slide : { ...slide, resolvedImageUrl: undefined },
              manifest,
              causeCode: unreadOnly ? PHOTO_STYLE_UNREAD_TEXT_ONLY_CODE : PAINTED_PHOTOREAL_TEXT_ONLY_CODE,
              fellBackFrom: [...result.fellBackFrom, { model: result.model, error: unreadOnly ? 'the photo-style picture could not be checked' : `the painted picture read as a photograph (${flagged.join(', ')})` }],
              guidance,
              typographyResolution,
              extra: {
                ...paintedGeometry,
                reference_trace: result.referenceTrace,
                ...(wordCheckRecord ? { word_check: wordCheckRecord } : {}),
                ...(shippedPicture?.record ? { style_media: shippedPicture.record } : {}),
                ...(pictureRepaintRecord ? { picture_repaint: pictureRepaintRecord } : {}),
                ...(paintedUploadError
                  ? {}
                  : { painted_url: params.serviceClient.storage.from('A47').getPublicUrl(paintedPath).data.publicUrl }),
              },
            })
            timing.rescue = Date.now() - rescueStartedAt
            recordTiming()
            return
          } catch (rescueError) {
            // The template could not be composed: the paint ships, flagged and held, as before ENG-985.
            timing.rescue = Date.now() - rescueStartedAt
            console.warn('[ai-reference-carousel] text-only template failed for a photo-like slide', { runId: params.runId, position: slide.position, error: rescueError instanceof Error ? rescueError.message : String(rescueError) })
          }
        }
        if (slide.endCard && wordCheck?.status === 'mismatch') {
          // ENG-1377 (prod, 18 Oct: A47 social posts' approved card missed its 13:00 slot) — the end card
          // painted "Follow A47 for more" twice, and its one repaint added a line of its own. Its copy is
          // the brand's fixed sign-off, which the template sets exactly: a painted end card that still
          // fails its word check is drawn with the template so the piece posts. A story slide keeps its
          // flag (and the routine hold). The painted end card is kept beside the row as evidence.
          const paintedPath = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}-painted.png`
          const { error: paintedUploadError } = await uploadWithRetry(params.serviceClient, 'A47', paintedPath, normalized.png, {
            contentType: 'image/png',
            upsert: true,
          })
          const rescueStartedAt = Date.now()
          try {
            await rescueWithTemplate({
              index,
              slide,
              manifest,
              causeCode: END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE,
              fellBackFrom: [...result.fellBackFrom, { model: result.model, error: 'the painted end card still failed its word check' }],
              guidance,
              typographyResolution,
              extra: {
                ...paintedGeometry,
                reference_trace: result.referenceTrace,
                ...(wordCheckRecord ? { word_check: wordCheckRecord } : {}),
                ...(paintedUploadError
                  ? {}
                  : { painted_url: params.serviceClient.storage.from('A47').getPublicUrl(paintedPath).data.publicUrl }),
              },
            })
            timing.rescue = Date.now() - rescueStartedAt
            recordTiming()
            return
          } catch (rescueError) {
            // The template could not be composed: the paint ships, flagged and held, as before ENG-1377.
            timing.rescue = Date.now() - rescueStartedAt
            console.warn('[ai-reference-carousel] template end card failed after its word check', { runId: params.runId, position: slide.position, error: rescueError instanceof Error ? rescueError.message : String(rescueError) })
          }
        }
        // ENG-891 — a window slide ships the composite: the painted slide with the photo in it.
        const slidePng = windowFinish?.png ?? normalized.png
        // ENG-1379 — the paint read no words (prod 4d9c9ad9 slide 5: white serif type over the painter's
        // key fade, 0 words at the confidence floor), so its geometry and exact-copy check stayed
        // pending although the slide that ships reads cleanly. A composited slide is read once more.
        const textGeometry = windowFinish && normalized.geometry.status === 'no_text_detected'
          ? await remeasureShippedSlide({ png: slidePng, ocr: ocr?.worker ?? null, contract: textContract, brandTokens, copy: `${slide.headline} ${slide.body ?? ''}`, geometry: normalized.geometry }) ?? normalized.geometry
          : normalized.geometry
        // ENG-891 — a window cover whose first paint had no usable window anchors the deck once the
        // window chain has shipped it: with the composite (never the keyed paint), and, as ENG-889
        // holds every anchor, only when the paint that shipped passed its word check.
        if (index === 0 && anchorPlan.use && !coverAnchorTried && !anchorUrl) {
          coverAnchorTried = true
          if (wordCheck?.status === 'match') {
            // ENG-983 — the photo blurred out of what slides 2..n are shown (above).
            const shownPng = windowFinish ? await anchorWithoutPlacedPhoto(windowFinish).catch(() => undefined) : slidePng
            anchorUrl = shownPng ? await uploadDeckAnchor(shownPng) : undefined
            if (anchorUrl) rememberCoverAnchor(slidePng)
            if (anchorUrl) deckAnchorSource = { position: slide.position, paint: 'photo_window', word_check: 'match' }
          }
          if (anchorUrl) settleCoverAnchor()
          else coverIsNoAnchor(wordCheck?.status === 'match' ? 'anchor_upload_failed' : wordCheck?.status === 'unavailable' ? 'cover_word_check_unavailable' : 'cover_failed_word_check')
        }
        // ENG-889 — the picture checks (a text-only paint where STYLE shows a picture; a photo-like
        // person with no real photo behind it). Started now, read after the upload, so they cost the
        // slide no extra wait beyond what its budget has left.
        // ENG-891 — a window slide carries its real photo (in the window, or as its CONTENT): nothing
        // to probe. An artwork slide is probed as the artwork it is.
        // ENG-985 — read already beside the word check: the paint that ships, as it was read.
        const styleMediaCheck: Promise<PaintedPictureCheck> = windowFinish
          ? Promise.resolve({ reasonCodes: [] as string[], record: null })
          : shippedPicture ? Promise.resolve(shippedPicture) : checkPaintedPicture({
              slide,
              manifest,
              png: slidePng,
              leftMs: slideLeftMs,
              ...(photographic ? { made: 'photographic' as const } : photoWindowRecord?.mode === 'artwork' ? { made: 'artwork' as const } : {}),
            })
        // Deliberately outside Graphic/{runId}: that namespace has a storage trigger which projects
        // uploads into the legacy selected output. A comparison render must remain isolated.
        const path = `CarouselVariants/${params.runId}/${variant.id}/${fileStem}.png`
        // ENG-2440 — a painted product, where the picture check read it on the paint that ships (a window's photo is pasted, not
        // painted). Its read is the shipped one, already in hand; else the one just started, awaited a little sooner.
        const productBox = slideProduct && !windowFinish ? paintedProductRect((await styleMediaCheck).record, { width: WIDTH, height: HEIGHT }) : undefined
        // The copy the logo is checked against: with no whole-slide read, every place round it is read for the copy (review).
        const stampCopy = logoCopy(normalized, expectedLines, slideLeftMs()) ?? (productBox && expectedLines.length > 0 ? { lines: expectedLines, words: [], leftMs: slideLeftMs() } : undefined)
        const logoStamped = await stampLogo(slidePng, manifest, normalized.wordBoxes, { cropPx: cropPxFor(result.model), offsetPx: normalized.geometry.crop_offset_px }, stampCopy, productBox ? { box: productBox, leftMs: slideLeftMs() } : undefined)
        // ENG-2431 review — the paint check is read first, so the label goes only on a slide that shows a picture.
        const pictureProbe = await styleMediaCheck
        // ENG-2231 — every likeness gets its "AI-generated image" label, last.
        const likenessLabel = likenessCanShow
          ? await labelLikeness(logoStamped.png, slide, wordBoxesPx(normalized.wordBoxes), logoStamped.logoStamp?.box, shippedRegister === 'photographic', shipsPhotoStylePicture(pictureProbe))
          : { png: logoStamped.png, reasonCodes: [] as string[] }
        const stamped = { ...logoStamped, png: likenessLabel.png, reasonCodes: [...logoStamped.reasonCodes, ...likenessLabel.reasonCodes] }
        const uploadStartedAt = Date.now()
        timing.checks = uploadStartedAt - checksStartedAt
        const { error: uploadError } = await uploadWithRetry(params.serviceClient, 'A47', path, stamped.png, {
          contentType: 'image/png',
          upsert: true,
        })
        timing.upload = Date.now() - uploadStartedAt
        if (uploadError) throw new Error(`upload failed: ${uploadError.message}`)
        urls[index] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
        shippedSlidePngs.set(index, stamped.png)
        const styleMedia = await styleMediaCheck
        // ENG-1358 — the slide ships a photo-style AI picture: the register that shipped is photographic,
        // and the slide has a picture (its STYLE shows one, and the probe did not read the paint as none).
        // The review card's note and the caption's "Some images are AI-generated." read this record.
        const photoStylePicture = shippedRegister === 'photographic' && !windowFinish
          && pictureSubject?.stylePicture !== false && !probeReadNoPicture(styleMedia.record)
        slideMetadata[index] = {
          position: slide.position,
          status: 'needs_review',
          // ENG-2233 review — the named-subject note can come from the story picture and the paint check: listed once.
          reason_codes: Array.from(new Set([
            'ai_generated_whole_slide',
            // ENG-616 — painted by the availability fallback, not the requested model: never
            // silent. The QA surface reads reason codes, not `fell_back_from`.
            ...(result.fellBackFrom.length > 0 ? ['provider_fallback'] : []),
            ...(refusalRepainted ? [REFUSAL_REPAINTED_CODE] : []),
            ...(refusalRepaintedFromDeck ? [REFUSAL_REPAINTED_FROM_DECK_CODE] : []),
            ...paintedTextReasonCodes(textGeometry),
            // ENG-889 — what the word check said of the paint that shipped (after its one repaint).
            ...(wordCheck ? paintedWordCheckReasonCodes(wordCheck) : []),
            ...styleMedia.reasonCodes,
            // ENG-2292 — the slide was meant to be photo-style (its style set is not drawn) and the repaint ladder
            // shipped its drawn backup: held for a person, as Andre decided (23 Nov).
            // (`shippedRegister` is set inside the repaint closure, which narrowing does not follow.)
            ...(photographic && (shippedRegister as NoPhotoPictureRegister | undefined) === 'illustration' ? [DRAWN_IN_PHOTO_CAROUSEL_CODE] : []),
            // ...and a story picture swapped for an illustration before the paint (ENG-1358), on a slide that would
            // otherwise be photo-style.
            ...(storyPictureDrawnAmongPhotos(slide, index) && !windowFinish ? [DRAWN_IN_PHOTO_CAROUSEL_CODE] : []),
            // ENG-2431 — drawn only because it names a landmark, on a slide its style would show as a photo: held the same way.
            ...(!windowFinish && (paintedOwnPicture || slide.asset?.assetType === 'ai_fallback')
              && landmarkDrawnAmongPhotos({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations, reasonCodes: slide.asset?.reasonCodes, styleSetDrawn: styleDrawnAt(index), namesLandmark: namesLandmarkAt(slide) })
              ? [LANDMARK_DRAWN_AMONG_PHOTOS_CODE] : []),
            ...carouselBrandIsolationReasonCodes(manifest),
            ...stamped.reasonCodes,
            ...contentAssetReviewCodes(slide, likenessCanShow && !styleMedia.reasonCodes.includes(STYLE_TEXT_ONLY_SLIDE_CODE)),
            // ENG-891 — where the photo went: the window, a repaint, the hard composite, a CONTENT
            // reference, or the template.
            ...photoWindowReasonCodes(photoWindowRecord),
            // ENG-422: surfaced as a reason code, not left buried in the trace, so a reviewer can
            // see at a glance that a likeness was removed from this slide's references.
            ...(result.referenceTrace.some((entry) => (entry.facesMasked ?? 0) > 0)
              ? ['reference_faces_masked']
              : []),
            ...(result.referenceTrace.some((entry) => entry.faceScanFailed)
              ? ['reference_face_scan_failed']
              : []),
          ])),
          model: result.model,
          requested_model: requestedModel,
          fell_back_from: result.fellBackFrom,
          reference_manifest: sanitizeCarouselReferenceManifest(manifest),
          reference_trace: result.referenceTrace,
          content_asset: {
            ...contentAssetRecord(slide),
            ...extraPhotosRecord(placedExtraPhotos),
            // ENG-2326 — painted or drawn from the product photo, not the photo itself; or, when the photo never reached
            // the painter (it could not be stored for it), not on this slide at all.
            ...(slideProduct ? { brand_product: { ...(contentAssetRecord(slide).brand_product as Record<string, unknown>), shown: shippedRegister === 'photographic' ? 'painted' : 'drawn' } } : {}),
            ...(brandProductOf(slide.asset) && !slideProduct && !windowPlan && !spotPlan ? { rendered: false } : {}),
          },
          ...(guidance ? { guidance_contract: guidance } : {}),
          ...(typographyResolution ? { typography_resolution: typographyResolution } : {}),
          reference_mode: referenceMode,
          ...paintedGeometry,
          text_geometry: targetHeadlineCapPx ? { ...textGeometry, target_headline_cap_px: targetHeadlineCapPx } : textGeometry,
          ...(stamped.logoStamp ? { logo_stamp: stamped.logoStamp } : {}),
          // ENG-2231 — where the likeness label went.
          ...(likenessLabel.record ?? {}),
          // ENG-2231 PR B — the likeness its model refused, painted by a second model.
          ...(likenessFallback ? { likeness_model_fallback: likenessFallback } : {}),
          // ENG-889 — the word check (every verdict, and the repaint it asked for) and the picture check.
          ...(wordCheckRecord ? { word_check: wordCheckRecord } : {}),
          ...(styleMedia.record ? { style_media: styleMedia.record } : {}),
          ...(pictureRepaintRecord ? { picture_repaint: pictureRepaintRecord } : {}),
          ...(photoStylePicture ? { picture_register: 'photographic' } : {}),
          ...(unanchoredNote ? { picture_note: unanchoredNote } : {}),
          ...(productView ?? plannedSubject ? { planned_picture: productView ?? plannedSubject } : {}),
          ...(pictureSubject ? { picture_subject: { own: pictureSubject.own, cover_subjects: pictureSubject.cover.subjects, ...(pictureSubject.stylePicture !== undefined ? { style_picture: pictureSubject.stylePicture } : {}), ...(pictureSubject.avoid ? { avoid: pictureSubject.avoid } : {}), ...(pictureSubject.offCopy ? { off_copy: pictureSubject.offCopy } : {}), ...(pictureSubject.target ? { target: pictureSubject.target } : {}), ...(pictureSubject.siblingTargets?.length ? { sibling_targets: pictureSubject.siblingTargets } : {}) } } : {}),
        }
      } catch (error) {
        // ENG-615 — the image model refused this slide (safety) or failed to render it (timeout,
        // provider error). Do NOT lose the piece: compose THIS slide with the brand template so
        // the card completes with a template-styled slide in the gap. A refusal never gets its
        // prompt shopped to another vendor — that invariant lives in `generateGraphicImage`; this
        // is a different renderer, not a second model.
        const message = error instanceof Error ? error.message : String(error)
        const refused = isGraphicRefusal(error)
        // ENG-891 — a real photo with no window: the template places it, by design, not as a failure.
        const photoInTemplate = error instanceof PhotoPlacedInTemplate
        const causeCode = photoInTemplate ? PHOTO_WINDOW_CODES.inTemplate : refused ? 'image_model_refused' : 'ai_reference_render_failed'
        // ENG-889 — a refused or failed cover is no anchor: slides 2..n do not wait for its rescue.
        coverIsNoAnchor(photoInTemplate ? 'cover_photo_in_template' : refused ? 'cover_refused' : 'cover_not_painted')
        // The ladder itself failed (nothing painted): its time is still the paint step's.
        if (!painted) timing.paint = Date.now() - paintStartedAt
        // ENG-2244 — the failed ladder's own report (its references' time), and the checks it reached.
        if (!painted) failedLadder = graphicLadderReportOf(error)
        if (checksStartedAt !== null && timing.checks === null) timing.checks = Date.now() - checksStartedAt
        // Every rung failed on availability: the ladder lists them (accepted by name too, as above).
        const exhausted =
          error instanceof GraphicLadderExhaustedError
          || (error as { name?: string } | null)?.name === 'GraphicLadderExhaustedError'
            ? (error as GraphicLadderExhaustedError)
            : null
        // `.model` is the refusing provider on a refusal; the model that PAINTED when the failure
        // came after the painting (OCR, upload); else the requested model. A refusal on a
        // fallback rung keeps the primary's availability failure in front of it; a ladder that
        // failed on every rung lists each rung it reached; a painted slide keeps the rungs before
        // its painter (ENG-616). Recorded on the rescue AND on the gap it leaves if that fails.
        const fellBackFrom = photoInTemplate
          ? [...(painted?.fellBackFrom ?? [])]
          : refused
          ? [
              ...((error as GraphicModerationError).fellBackFrom ?? []),
              { model: (error as GraphicModerationError).model, error: message },
            ]
          : exhausted?.fellBackFrom?.length
            ? exhausted.fellBackFrom
            : painted
              ? [...painted.fellBackFrom, { model: painted.model, error: message }]
              : [{ model: requestedModel, error: message }]
        const rescueStartedAt = Date.now()
        // ENG-2231 PR B — every model refused to paint the person and no likeness picture is in hand: the template
        // slide shows no person (the figure ban stands) and says so in a note, never the likeness hold.
        const rescueSlide = likenessGaveUp && slideLikeness && !slide.resolvedImageUrl
          ? withoutRefusedLikeness(slide, likenessGaveUp)
          : slide
        try {
          await rescueWithTemplate({
            index,
            slide: rescueSlide,
            manifest,
            causeCode,
            fellBackFrom,
            guidance,
            typographyResolution,
            ...(photoInTemplate ? { reasonCodes: photoWindowReasonCodes(photoWindowRecord) } : {}),
            // ENG-2133 — what was thrown, and (a kept real photo) the window's own reason for the template.
            extra: { fallback_detail: message, ...(photoWindowRecord ? { photo_window: photoWindowRecord } : {}) },
            ...(painted ? { afterPaint: true } : {}),
          })
          timing.rescue = Date.now() - rescueStartedAt
        } catch (fallbackError) {
          timing.rescue = Date.now() - rescueStartedAt
          // The template rescue itself failed (a satori error, say). This slide is a genuine gap;
          // it counts against `rendered` and the piece fails honestly, naming both causes.
          slideMetadata[index] = {
            position: slide.position,
            status: 'failed',
            reason_codes: refused
              ? ['ai_reference_render_failed', 'image_model_refused']
              : ['ai_reference_render_failed'],
            error: message,
            fallback_error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
            requested_model: requestedModel,
            fell_back_from: fellBackFrom,
            reference_manifest: sanitizeCarouselReferenceManifest(manifest),
            ...(guidance ? { guidance_contract: guidance } : {}),
            ...(typographyResolution ? { typography_resolution: typographyResolution } : {}),
            reference_mode: referenceMode,
          }
        }
      }
      recordTiming()
    }
    /**
     * ENG-1501 (Amna, 20 Oct: "two slides get the same image") — every shipped slide's picture against
     * every other's, the cover's included, in ONE check after the slides are painted (they paint side by
     * side, so none can see the others'). In each group of slides showing the same subject the earliest
     * slide (or one carrying a real photo) keeps its picture; every other slide painted with a picture of
     * its own is repainted ONCE, told what those slides show, when the deadline leaves a slide's time.
     * C6 — a slide whose picture has nothing to do with its words takes the same one repaint, told so.
     * The repaint ships only when it painted (not the template) and is checked again; a repeat still
     * standing holds an unattended publish for a person (`publish-headless`). Unread is no verdict.
     */
    /**
     * ENG-1804 — the cover as it ships, looked at for words too close in colour to what is behind them.
     * ENG-2036 (A47 News `b5c7dbd3`, 11 Nov: slide 4's second headline line painted near-black over the
     * dark half of its photo) — every painted slide now, side by side. A slide other than the cover with
     * words MEASURED below their bar is repainted ONCE, told those words, when the deadline leaves a
     * slide's time; the repaint ships only when it painted (not the template), brings no new problem and
     * its own look clears it. Otherwise the first paint stays, flagged, and holds an unattended publish.
     * The cover is the deck's anchor: flagged, never repainted here. Unread is no verdict.
     * Review — a slide with a painted picture of its own is flagged, never repainted here: a repaint
     * redraws its picture, which the deck's repeat check (run before this) would never see again.
     */
    const checkSlideReadability = async (): Promise<void> => {
      // A repaint that keeps a slide keeps its record as it was: only slides painted now are looked at.
      const indexes = (repaintIndexes ?? context.input.slides.map((_, index) => index))
        .filter((index) => shippedSlidePngs.has(index) && urls[index] && slideMetadata[index] && slideMetadata[index].model !== 'html')
      if (indexes.length === 0) return
      const look = async (index: number): Promise<CoverReadability> => {
        const png = shippedSlidePngs.get(index)
        if (!png) return { status: 'unavailable', reason: 'no shipped slide to look at' }
        const timeoutMs = carouselAiSlideBudgetMs({ planBudgetMs: COVER_READABILITY_TIMEOUT_MS, deadlineAt: params.deadlineAt })
        return timeoutMs < COVER_READABILITY_MIN_MS
          ? { status: 'unavailable', reason: 'no time left before the deadline' }
          : coverWordsHardToRead(png, { timeoutMs, attribution: paintAttribution })
      }
      const hardWords = (readability: CoverReadability | undefined) => (readability?.status === 'checked' ? readability.hardToRead : [])
      const verdicts = new Map(await Promise.all(indexes.map(async (index) => [index, await look(index)] as const)))
      /** Per slide repainted for its words: what happened to the repaint. */
      const repaints = new Map<number, Record<string, unknown>>()
      const toRepaint = indexes.filter((index) => index > 0 && !aiPictureSlides.has(index) && hardWords(verdicts.get(index)).length > 0)
      for (const index of indexes) {
        if (index > 0 && aiPictureSlides.has(index) && hardWords(verdicts.get(index)).length > 0) repaints.set(index, { status: 'skipped', reason: 'painted_picture' })
      }
      const templateBefore = models.has('html')
      await Promise.all(toRepaint.map(async (index) => {
        const before = { url: urls[index], record: slideMetadata[index], png: shippedSlidePngs.get(index) }
        const words = hardWords(verdicts.get(index))
        let started = false
        await paintSlots.hold()
        try {
          // The repaint's time, and its own look's after it.
          const leftMs = carouselAiSlideBudgetMs({ planBudgetMs: slidePlan?.budgetMs ?? 0, deadlineAt: params.deadlineAt })
          if (leftMs < PICTURE_REPEAT_REPAINT_MIN_MS + COVER_READABILITY_MIN_MS) {
            repaints.set(index, { status: 'skipped', reason: 'no_time_left', left_ms: leftMs })
            return
          }
          started = true
          legibilityRepaints.set(index, words)
          // Review — what an earlier repeat or typeface repaint was told is not this repaint's brief: only
          // its words are. Put back afterwards, as it was.
          const repeatBrief = repeatRepaints.get(index)
          const typeBrief = typeRepaints.get(index)
          repeatRepaints.delete(index)
          typeRepaints.delete(index)
          try {
            await renderSlide(index)
          } finally {
            if (repeatBrief) repeatRepaints.set(index, repeatBrief)
            if (typeBrief) typeRepaints.set(index, typeBrief)
          }
        } catch (error) {
          console.warn('[ai-reference-carousel] legibility repaint failed', { runId: params.runId, position: context.input.slides[index].position, error: error instanceof Error ? error.message : String(error) })
        } finally {
          paintSlots.release()
        }
        if (!started) return
        const record = slideMetadata[index]
        const problems = (value: Record<string, unknown> | undefined) => new Set((Array.isArray(value?.reason_codes) ? value.reason_codes as string[] : []).filter((code) => REPEAT_REPAINT_PROBLEM_CODES.has(code)))
        const firstProblems = problems(before.record)
        const painted = Boolean(urls[index]) && urls[index] !== before.url && record?.status === 'needs_review' && record.model !== 'html'
          && [...problems(record)].every((code) => firstProblems.has(code))
        const again = painted ? await look(index) : null
        if (again?.status === 'checked' && again.hardToRead.length === 0) {
          // Review — the deck checks' findings on the first paint (a repeat, a picture off its words, another
          // typeface) stand on the repaint: it was told to keep its picture and type, and nothing reads it again.
          const carried = DECK_CHECK_CODES.filter((code) => Array.isArray(before.record?.reason_codes) && (before.record.reason_codes as string[]).includes(code))
          const carriedFields = Object.fromEntries(DECK_CHECK_FIELDS.filter((field) => before.record && field in before.record).map((field) => [field, before.record![field]]))
          const repaintCodes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
          slideMetadata[index] = { ...record, ...carriedFields, ...(carried.length > 0 ? { reason_codes: Array.from(new Set([...repaintCodes, ...carried])) } : {}) }
          verdicts.set(index, again)
          repaints.set(index, { status: 'kept', words })
          return
        }
        const reason = !painted
          ? (record?.model === 'html' ? 'template' : urls[index] !== before.url && record?.status === 'needs_review' ? 'new_problem' : 'not_painted')
          : again?.status === 'checked' ? 'still_hard_to_read' : 'unverified'
        // Back to the first paint: its files were never overwritten (`repeatSuffix`), and its layout record
        // is the one that ships.
        const repaintBackground = `/slide-${index + 1}-legible-bg.png`
        fallbackLayoutMetrics.splice(0, fallbackLayoutMetrics.length, ...fallbackLayoutMetrics.filter((metric) => metric.position !== context.input.slides[index].position || !metric.backgroundUrl.includes(repaintBackground)))
        urls[index] = before.url
        slideMetadata[index] = before.record
        if (before.png) shippedSlidePngs.set(index, before.png)
        repaints.set(index, { status: 'not_kept', reason, words, ...(again?.status === 'checked' ? { still: again.hardToRead } : {}) })
      }))
      // A template repaint that was not kept leaves no template slide behind: no `html_fallback` hold.
      if (!templateBefore && toRepaint.length > 0 && !toRepaint.some((index) => slideMetadata[index]?.model === 'html')) models.delete('html')
      for (const index of indexes) {
        const record = slideMetadata[index]
        const readability = verdicts.get(index)
        if (!record || !readability) continue
        const codes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
        const hard = hardWords(readability).length > 0
        const code = index === 0 ? COVER_WORDS_HARD_TO_READ_CODE : SLIDE_WORDS_HARD_TO_READ_CODE
        const repaint = repaints.get(index)
        const entry = readability.status === 'checked'
          ? {
              status: 'checked',
              hard_to_read: readability.hardToRead,
              ...(readability.unmeasured.length > 0 ? { unmeasured: readability.unmeasured } : {}),
              ...(readability.looked.some((line) => !readability.hardToRead.includes(line) && !readability.unmeasured.includes(line))
                ? { cleared: readability.looked.filter((line) => !readability.hardToRead.includes(line) && !readability.unmeasured.includes(line)) }
                : {}),
              ...(repaint ? { repaint } : {}),
            }
          : { ...readability, ...(repaint ? { repaint } : {}) }
        slideMetadata[index] = {
          ...record,
          ...(hard ? { reason_codes: Array.from(new Set([...codes, code])) } : {}),
          // The cover's record keeps its ENG-1804 name; every other slide's is `readability`.
          ...(index === 0 ? { cover_readability: entry } : { readability: entry }),
        }
      }
    }
    /** ENG-2133 — a slide inside the deck: never the cover or an end card (each set to its own scale). */
    const innerSlide = (index: number) => index > 0 && !context.input.slides[index].endCard
    /** ENG-2318 — the deck's cover. */
    const isCover = (index: number) => index === 0 && !context.input.slides[index].endCard
    /** ENG-2133 — the slides that ship painted (not the template). */
    const paintedSlideIndexes = () => context.input.slides.map((_, index) => index)
      .filter((index) => shippedSlidePngs.has(index) && urls[index] && slideMetadata[index] && slideMetadata[index].model !== 'html')
    /** ENG-2133 — the painted inner slides' measured headline capitals (`text_geometry.headline_cap_px`), by index. */
    const measuredHeadlineCaps = (indexes = paintedSlideIndexes()) => new Map(indexes.filter(innerSlide).flatMap((index) => {
      const cap = (slideMetadata[index].text_geometry as PaintedTextGeometry | undefined)?.headline_cap_px
      return cap ? [[index, cap] as const] : []
    }))
    /**
     * ENG-2207 (Andre, 21 Nov: "fall back to the style set's measured size when too few siblings are measured") —
     * the median capital height the STYLE SET's own reference slides set the deck's inner headlines at, as the
     * set's analysis measured them (`typography.sizePx`, on the 1080 px wide canvas the slides are drawn on; the
     * number `referenceTypeSizes` reads and the TYPE SIZE line states): a painted slide's from its STYLE target
     * (`text_geometry.target_headline_cap_px`), a template slide's from its reference (`styleSetHeadlinePx`). Stored,
     * no model call. Null when none sets a size. Only for a template slide whose own reference sets none.
     */
    const styleSetHeadlineCapPx = (templates: Array<readonly [number, TemplateRescue]>): number | null => {
      const fromPainted = paintedSlideIndexes().filter(innerSlide).flatMap((index) => {
        const cap = (slideMetadata[index].text_geometry as PaintedTextGeometry | undefined)?.target_headline_cap_px
        return cap ? [cap] : []
      })
      const fromTemplates = templates.filter(([index]) => innerSlide(index)).flatMap(([, rescue]) => rescue.styleSetHeadlinePx ? [capHeightPx(rescue.styleSetHeadlinePx)] : [])
      return medianOf([...fromPainted, ...fromTemplates])
    }
    /**
     * ENG-2207 (prod 94301260: the cover painted 58 px capitals against its STYLE target's 34, the template slides
     * drawn at their references' 28–36) — how much the painter enlarged its references' headlines in THIS deck: the
     * median of measured / STYLE-target capitals over every painted slide with both (the cover and end cards too: a
     * ratio, never a sibling size), held to 1–2.5×; 1 with none. With the slides it was read from (positions).
     */
    const paintToReferenceRatio = (indexes = paintedSlideIndexes()): { ratio: number; from: number[] } => {
      const pairs = indexes.flatMap((index) => {
        const geometry = slideMetadata[index].text_geometry as PaintedTextGeometry | undefined
        return geometry?.headline_cap_px && geometry.target_headline_cap_px
          ? [{ position: context.input.slides[index].position, ratio: geometry.headline_cap_px / geometry.target_headline_cap_px }]
          : []
      })
      const median = medianOf(pairs.map((pair) => pair.ratio))
      return {
        ratio: median === null ? 1 : Math.min(TEMPLATE_STYLE_SET_RATIO_MAX, Math.max(TEMPLATE_STYLE_SET_RATIO_MIN, median)),
        from: pairs.map((pair) => pair.position),
      }
    }
    /** ENG-2208 — the painted inner slides' measured body capitals (`text_geometry.body_cap_px`). */
    const measuredBodyCaps = () => paintedSlideIndexes().filter(innerSlide).flatMap((index) => {
      const cap = (slideMetadata[index].text_geometry as PaintedTextGeometry | undefined)?.body_cap_px
      return cap ? [cap] : []
    })
    /**
     * ENG-2133 (A47 News, prod: painted slides set much smaller than their siblings, the prompt giving only a
     * ceiling) — every painted slide's headline as OCR measured it, against what its STYLE reference sets and
     * against the rest of the deck (`paintedTypeTooSmall`). A slide other than the cover that measured too
     * small is repainted ONCE, told the capital height to reach, when the deadline leaves a slide's time; the
     * repaint ships only when it painted (not the template), brings no new problem, and measures clear.
     * Otherwise the first paint stays, flagged `painted_type_too_small` for review. Never the cover, an end
     * card, a template slide or a photo-window slide; a slide with a painted picture of its own is flagged,
     * never repainted here (a repaint redraws its picture, which the repeat check ran before). Unmeasured is
     * no verdict. The deck's median is read from inner slides only: a cover or an end card is set to its own
     * scale.
     */
    const checkSlideTypeSize = async (): Promise<void> => {
      const geometryOf = (index: number) => slideMetadata[index]?.text_geometry as PaintedTextGeometry | undefined
      const capOf = (index: number) => geometryOf(index)?.headline_cap_px
      const inner = innerSlide
      const painted = paintedSlideIndexes()
      const measured = measuredHeadlineCaps()
      const verdictFor = (index: number, capPx: number | undefined) => paintedTypeTooSmall({
        capPx,
        targetCapPx: geometryOf(index)?.target_headline_cap_px,
        siblingCapsPx: [...measured].filter(([other]) => other !== index).map(([, cap]) => cap),
      })
      // A repaint that keeps a slide keeps its record as it was: only slides painted now are checked.
      const flagged = (repaintIndexes ?? painted)
        .filter((index) => inner(index) && measured.has(index) && !windowSlides.has(index))
        .flatMap((index) => {
          const verdict = verdictFor(index, measured.get(index))
          return verdict?.small ? [[index, verdict] as const] : []
        })
      if (flagged.length === 0) return
      const outcomes = new Map<number, Record<string, unknown>>()
      for (const [index] of flagged) if (aiPictureSlides.has(index)) outcomes.set(index, { status: 'skipped', reason: 'painted_picture' })
      const toRepaint = flagged.filter(([index]) => !aiPictureSlides.has(index))
      const templateBefore = models.has('html')
      await Promise.all(toRepaint.map(async ([index, verdict]) => {
        const before = { url: urls[index], record: slideMetadata[index], png: shippedSlidePngs.get(index) }
        let started = false
        await paintSlots.hold()
        try {
          const leftMs = carouselAiSlideBudgetMs({ planBudgetMs: slidePlan?.budgetMs ?? 0, deadlineAt: params.deadlineAt })
          if (leftMs < PICTURE_REPEAT_REPAINT_MIN_MS + COVER_READABILITY_MIN_MS) {
            outcomes.set(index, { status: 'skipped', reason: 'no_time_left', left_ms: leftMs })
            return
          }
          started = true
          typeSizeRepaints.set(index, { targetCapPx: verdict.wantedCapPx, measuredCapPx: measured.get(index)! })
          // What an earlier repeat repaint was told is not this repaint's brief (put back afterwards). Its
          // typeface brief stays: the repaint keeps the deck's lettering.
          const repeatBrief = repeatRepaints.get(index)
          repeatRepaints.delete(index)
          try {
            await renderSlide(index)
          } finally {
            if (repeatBrief) repeatRepaints.set(index, repeatBrief)
          }
        } catch (error) {
          console.warn('[ai-reference-carousel] type size repaint failed', { runId: params.runId, position: context.input.slides[index].position, error: error instanceof Error ? error.message : String(error) })
        } finally {
          paintSlots.release()
        }
        if (!started) return
        const record = slideMetadata[index]
        const problems = (value: Record<string, unknown> | undefined) => new Set((Array.isArray(value?.reason_codes) ? value.reason_codes as string[] : []).filter((code) => REPEAT_REPAINT_PROBLEM_CODES.has(code)))
        const firstProblems = problems(before.record)
        const repaintCodes = Array.isArray(record?.reason_codes) ? record.reason_codes as string[] : []
        // Its words checked and passed: a repaint for size is never traded for wrong or unread words.
        const wordsPassed = !repaintCodes.includes(PAINTED_TEXT_MISMATCH_CODE) && !repaintCodes.includes(WORD_CHECK_UNAVAILABLE_CODE)
        const repainted = Boolean(urls[index]) && urls[index] !== before.url && record?.status === 'needs_review' && record.model !== 'html'
          && wordsPassed && [...problems(record)].every((code) => firstProblems.has(code))
          // ENG-2376 — the size is a note: never traded for the logo on words, which holds the post.
          && bringsLogoOverWords(before.record, record) === null
        const again = repainted ? verdictFor(index, capOf(index)) : null
        if (again && !again.small) {
          // The deck checks' and the readability check's findings on the first paint stand on the repaint
          // (conservative: re-reading it would take another model call each).
          const codesBefore = Array.isArray(before.record?.reason_codes) ? before.record.reason_codes as string[] : []
          const carried = [...DECK_CHECK_CODES, SLIDE_WORDS_HARD_TO_READ_CODE].filter((code) => codesBefore.includes(code))
          const carriedFields = Object.fromEntries([...DECK_CHECK_FIELDS, 'readability'].filter((field) => before.record && field in before.record).map((field) => [field, before.record![field]]))
          slideMetadata[index] = { ...record, ...carriedFields, ...(carried.length > 0 ? { reason_codes: Array.from(new Set([...repaintCodes, ...carried])) } : {}) }
          outcomes.set(index, { status: 'kept', headline_cap_px: capOf(index) })
          return
        }
        const reason = !repainted
          ? (record?.model === 'html' ? 'template' : urls[index] !== before.url && record?.status === 'needs_review' ? (wordsPassed ? 'new_problem' : 'word_check') : 'not_painted')
          : again ? 'still_too_small' : 'unmeasured'
        const after = repainted ? capOf(index) : undefined
        // Back to the first paint: its files were never overwritten (`repeatSuffix`), and its layout record ships.
        const repaintBackground = `/slide-${index + 1}-typesize-bg.png`
        fallbackLayoutMetrics.splice(0, fallbackLayoutMetrics.length, ...fallbackLayoutMetrics.filter((metric) => metric.position !== context.input.slides[index].position || !metric.backgroundUrl.includes(repaintBackground)))
        urls[index] = before.url
        slideMetadata[index] = before.record
        if (before.png) shippedSlidePngs.set(index, before.png)
        outcomes.set(index, { status: 'not_kept', reason, ...(after ? { headline_cap_px: after } : {}) })
      }))
      // A template repaint that was not kept leaves no template slide behind: no `html_fallback` hold.
      if (!templateBefore && toRepaint.length > 0 && !toRepaint.some(([index]) => slideMetadata[index]?.model === 'html')) models.delete('html')
      for (const [index, verdict] of flagged) {
        const record = slideMetadata[index]
        if (!record) continue
        const outcome = outcomes.get(index)
        const codes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
        slideMetadata[index] = {
          ...record,
          ...(outcome?.status === 'kept' ? {} : { reason_codes: Array.from(new Set([...codes, PAINTED_TYPE_TOO_SMALL_CODE])) }),
          type_size: {
            headline_cap_px: measured.get(index),
            wanted_cap_px: verdict.wantedCapPx,
            ...(verdict.deckMedianCapPx !== undefined ? { deck_median_cap_px: verdict.deckMedianCapPx } : {}),
            ...(outcome ? { repaint: outcome } : {}),
          },
        }
      }
    }
    /**
     * The size-only compose `matched` swapped in for the template slide at `index`, under `stem`: both its files
     * uploaded, its layout metric, its URL and its record's compose fields and codes. False (nothing changed)
     * when an upload failed.
     */
    const shipMatch = async (index: number, rescue: TemplateRescue, matched: HtmlFallbackSlideResult, stem: string, raised: Pick<TemplateRescue, 'headlineRaised' | 'bodyRaised' | 'headlineSource'>): Promise<boolean> => {
      const record = slideMetadata[index]
      const path = `CarouselVariants/${params.runId}/${variant.id}/${stem}.png`
      const bgPath = `CarouselVariants/${params.runId}/${variant.id}/${stem}-bg.png`
      // ENG-2231 — the re-composed slide keeps its likeness's label, clear of its words and logo.
      const matchedLabel = rescue.slide.resolvedImageUrl && !matched.photoDropped
        ? await labelLikeness(matched.composite, rescue.slide, templateLabelAvoid(matched), undefined, undefined, photoStyleLabelApplies(rescue.slide))
        : { png: matched.composite, reasonCodes: [] as string[] }
      const [{ error: uploadError }, { error: bgError }] = await Promise.all([
        uploadWithRetry(params.serviceClient, 'A47', path, matchedLabel.png, { contentType: 'image/png', upsert: true }),
        uploadWithRetry(params.serviceClient, 'A47', bgPath, matched.background, { contentType: 'image/png', upsert: true }),
      ])
      // Both files, or nothing changes.
      if (uploadError || bgError) return false
      const parts = templateComposeRecord(matched, { headlineMatched: Boolean(raised.headlineRaised), bodyMatched: Boolean(raised.bodyRaised) })
      const oldBgUrl = params.serviceClient.storage.from('A47').getPublicUrl(rescue.bgPath).data.publicUrl
      const metric = {
        position: rescue.slide.position,
        backgroundUrl: params.serviceClient.storage.from('A47').getPublicUrl(bgPath).data.publicUrl,
        ...(rescue.referencePosition === undefined ? {} : { referencePosition: rescue.referencePosition }),
        ...parts.metric,
      }
      const at = fallbackLayoutMetrics.findIndex((entry) => entry.position === rescue.slide.position && entry.backgroundUrl === oldBgUrl)
      if (at >= 0) fallbackLayoutMetrics[at] = metric
      else fallbackLayoutMetrics.push(metric)
      urls[index] = params.serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
      shippedSlidePngs.set(index, matchedLabel.png)
      // Only the codes the compose it replaces alone added are its to replace: never a rescue's or a check's.
      const codes = (Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []).filter((code) => !rescue.ownComposeCodes.includes(code))
      templateRescues.set(index, { ...rescue, ...raised, url: urls[index], bgPath, first: matched, ownComposeCodes: parts.codes.filter((code) => !codes.includes(code)) })
      // ENG-2219 — what was done about the replaced compose's headline goes with it (the matched one carries its own).
      const { headline_clear: _replaced, ...kept } = record
      slideMetadata[index] = { ...kept, ...parts.fields, ...(matchedLabel.record ?? {}), reason_codes: Array.from(new Set([...codes, ...parts.codes, ...matchedLabel.reasonCodes])) }
      return true
    }
    /**
     * ENG-2133 (staging, Torchlight 10 `2a2d75ea`: painted headlines measured 52–65 px capitals against STYLE
     * targets of 27–34 px — the painter sets them about twice its reference — and the template slide, set
     * at the reference's size, read visibly smaller beside them) — a painted deck's template slide whose
     * headline capitals are under 85% of the median of its painted inner siblings' (never the cover's or an
     * end card's; ENG-2207: one measured is enough) is composed again with ONLY its headline's size raised
     * toward that median's (`composeHtmlFallbackSlideAtHeadlineSize`): the same words, no rewrite (no model
     * call), no planned copy, no cut, the body at its first size (it may move, never smaller). ENG-2207 (Andre,
     * 19 Nov) — the size is capped at the archetype's own largest heading size (112 px), not at the STYLE
     * reference's; read off ONE sibling (one OCR reading could be wrong), also at twice the first compose's size.
     * ENG-2207 (prod 7fd8dab2, 22 Nov) — with NO painted inner sibling measured, each template headline is aimed at
     * its own style-set reference's size (else the deck's inner median of them) × how much the painter enlarged
     * its references in this deck (`paintToReferenceRatio`), never past 2.5× its first compose's size or 112 px;
     * neither source, `no_size_source`. Pass 2 matches to painted siblings measured by then, and sets a slide pass 1
     * raised to the style set past them back down (`lowered` / `reverted`): never larger than its painted siblings.
     * Only a slide the template drew on its picture branch (never the plain page). The new slide is written
     * under its own name (`-matched`, `-matched2`) and swapped in only when both its files uploaded and it is a
     * match, or a gain of 15% or more; otherwise the slide stays as it was. Never a painted slide or an end card.
     * ENG-2318 (prod 937bef38, 23 Nov: a fallback cover left at 48 px beside painted headlines of 76–134 px) — a
     * fallback cover's headline too, aimed at its OWN style-set reference's size × the deck's paint-to-reference ratio
     * (a cover is set to its own scale); with none, or no ratio to read while a sibling measured, at its siblings' median.
     * Never its body.
     * ENG-2207 — raw decks only (a structured deck records nothing). Pass 1 runs straight after the paint,
     * before the review passes (it makes no model call), never into the repeat-picture check's window while that
     * check can still run; pass 2 after them, when the siblings' repaints raised their median by 10% (or gave
     * one), within the route headroom. Every template slide records what it did (`headline_match`), and the deck
     * why pass 1 stood down (`template_headline_match`).
     */
    const matchTemplateHeadlinesToPaint = async (pass: 1 | 2): Promise<void> => {
      if (referenceMode !== 'raw') return
      // The template slides as they ship (no repaint took their place).
      const templates = [...templateRescues].filter(([index, rescue]) => slideMetadata[index]?.model === 'html' && urls[index] === rescue.url)
      if (templates.length === 0) return
      // ENG-2207 staging test switch: on staging only, the painted siblings' headlines count as unread here.
      const forced = styleSetHeadlineForcedForTests(workspaceId)
      const note = (index: number, entry: TemplateHeadlineMatch) => {
        const match = forced ? { ...entry, forced_for_test: true as const } : entry
        const earlier = slideMetadata[index].headline_match as TemplateHeadlineMatch | undefined
        slideMetadata[index] = { ...slideMetadata[index], headline_match: pass === 2 ? { ...match, second_pass: true, ...(earlier ? { first_pass: earlier } : {}) } : match }
      }
      const paintedCaps = forced ? [] : [...measuredHeadlineCaps().values()]
      const paintedMedian = paintedCaps.length >= TEMPLATE_MATCH_MIN_PAINTED ? medianOf(paintedCaps)! : null
      // ENG-2207 (prod 7fd8dab2 / 94301260, 22 Nov: slides 2–9 all template, every one `too_few_measured`) — with
      // no painted sibling measured, each slide's style-set reference size (the deck's inner median of them for a
      // slide whose reference sets none), scaled by the deck's paint-to-reference ratio. Painted siblings always win:
      // the style set's size is never read while one is measured.
      const styleSetMedian = paintedMedian === null ? styleSetHeadlineCapPx(templates) : null
      const styleSetScale = paintToReferenceRatio()
      // ENG-2318 / ENG-2207 (prod 613dc514 slide 7, ddedc251 slide 5: 64 of 106 px and 77 of 99 px) — a cover's headline may
      // grow over its photo's dark tint, and so may an inner slide's whose photo is drawn under one. Any other inner layout as it was.
      const overTintOf = (index: number, rescue: TemplateRescue): { overTint?: 'cover' | 'inner' } => isCover(index) ? { overTint: 'cover' }
        : underTintFallbackLayout(resolveCarouselReferenceEntry(context.input.styleProfile, rescue.slide)?.layout, []) ? { overTint: 'inner' } : {}
      // ENG-2318 — a cover's own STYLE reference's size (its own scale, never its siblings'): its target whenever the set
      // measured one, in pass 1 (as any style-set target). A cover with none takes the deck's source, as an inner slide.
      // Review — read off the slides painted now or, on a redo of the cover, the kept ones' records; when none gives a
      // ratio but some measured, their median (never ratio 1 beside headlines known to be larger).
      const coverSizePx = (index: number, rescue: TemplateRescue) => isCover(index) ? rescue.styleSetHeadlinePx : undefined
      const coverSiblings = context.input.slides.map((_, index) => index).filter((index) => urls[index] && slideMetadata[index] && slideMetadata[index].model !== 'html'
        && (shippedSlidePngs.has(index) || slideMetadata[index].kept_from_variant))
      const coverScale = paintToReferenceRatio(coverSiblings)
      const coverCaps = forced ? [] : [...measuredHeadlineCaps(coverSiblings).values()]
      const sourceOf = (index: number, rescue: TemplateRescue): TemplateHeadlineTargetSource | undefined => !isCover(index) ? targetSource
        : coverSizePx(index, rescue) && (coverScale.from.length > 0 || coverCaps.length === 0) ? 'style_set' : coverCaps.length > 0 ? 'painted_siblings' : targetSource
      const targetSource: TemplateHeadlineTargetSource | undefined = paintedMedian !== null ? 'painted_siblings' : styleSetMedian !== null ? 'style_set' : undefined
      // ENG-2208 review — the headline match and the body match each stand on their own siblings' measures.
      let headlineRuns = targetSource !== undefined
      if (targetSource === undefined) {
        if (pass === 1) {
          const unsourced = templates.filter(([index, rescue]) => !sourceOf(index, rescue))
          if (unsourced.length === templates.length) templateHeadlineMatchRecord = { status: 'skipped', reason: 'no_size_source' }
          for (const [index] of unsourced) note(index, { status: 'skipped', reason: 'no_size_source' })
        }
      } else if (pass === 2) {
        // Pass 2 only when the siblings' repaints raised the median (or gave one): the same median, the same match.
        // The style set's size does not change between passes: pass 1 already matched to it.
        if (targetSource === 'style_set' || (firstPassMedianCapPx !== undefined && paintedMedian! < TEMPLATE_MATCH_SECOND_PASS_RISE * firstPassMedianCapPx)) headlineRuns = false
        else templateHeadlineMatchRecord = null
      } else if (targetSource === 'painted_siblings') {
        firstPassMedianCapPx = paintedMedian!
      }
      const bodyCaps = measuredBodyCaps()
      const bodyMedian = bodyCaps.length >= TEMPLATE_MATCH_MIN_PAINTED ? medianOf(bodyCaps) : null
      // The body's pass 2 the headline's way: only when its siblings' median rose by 10% (or one was given).
      const bodyRuns = pass === 1 || (bodyMedian !== null && (firstPassBodyMedianCapPx === undefined || bodyMedian >= TEMPLATE_MATCH_SECOND_PASS_RISE * firstPassBodyMedianCapPx))
      if (pass === 1 && bodyMedian !== null) firstPassBodyMedianCapPx = bodyMedian
      if (!headlineRuns && !bodyRuns) return
      // Pass 1 never takes the repeat-picture check's window while that check can still run (it starts with
      // PICTURE_REPEAT_CHECK_MIN_MS above the route headroom); with no such window, only a small reserve.
      // Pass 2, the last pass, keeps the route headroom.
      const matchDeadlineAt = params.deadlineAt === undefined
        ? undefined
        : pass === 2
          ? params.deadlineAt - CAROUSEL_AI_ROUTE_HEADROOM_MS
          : params.deadlineAt - CAROUSEL_AI_ROUTE_HEADROOM_MS - Date.now() >= PICTURE_REPEAT_CHECK_MIN_MS + TEMPLATE_MATCH_MIN_MS
            ? params.deadlineAt - CAROUSEL_AI_ROUTE_HEADROOM_MS - PICTURE_REPEAT_CHECK_MIN_MS
            : params.deadlineAt - TEMPLATE_MATCH_RESERVE_MS
      /** Never new words: what a size-only compose drew, and its copy-fit record, are the first compose's. */
      const sameCopy = (matched: HtmlFallbackSlideResult, first: HtmlFallbackSlideResult) => {
        const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
        return same(matched.composedCopy, first.composedCopy) && same(matched.copyFitFallback, first.copyFitFallback) && same(matched.drawnCopy, first.drawnCopy)
      }
      /** The least size between `fromPx` and `wantedPx` that ships: at the match share of the wanted capitals, or a 15% gain. */
      const leastShippingPx = (fromPx: number, wantedPx: number) => {
        for (let px = fromPx + 1; px < wantedPx; px++) {
          if (capHeightPx(px) >= TEMPLATE_MATCH_SHARE * capHeightPx(wantedPx) || px >= TEMPLATE_MATCH_MIN_GAIN * fromPx) return px
        }
        return Math.round(wantedPx)
      }
      /**
       * ENG-2207 review — a headline pass 1 raised to the style set's scaled size, larger than its painted siblings'
       * size (measured by pass 2; never the single-sibling cap, only 112 px): composed again from its FIRST compose (its
       * words, and its layout as the collision check's baseline) at the largest size up to the painted one that fits
       * above the first size. A body match due this pass is tried in the same compose (at its wanted size, never under
       * what would ship alone); else a body an earlier match raised is kept at its size when it fits. With none, the
       * first compose itself ships again (`reverted`); anything else that ships is `lowered`. Left larger than its
       * siblings only when the swap cannot be made (no time, an upload or the compose failed), and the record says which.
       */
      const lowerToPaint = async (
        index: number,
        rescue: TemplateRescue,
        headline: { uncappedPx: number; median: number; lowerSizes: Partial<TemplateHeadlineMatch>; skip: (reason: TemplateHeadlineMatchReason, extra?: Partial<TemplateHeadlineMatch>) => void },
        body: { wantedPx: number; sizes: Partial<TemplateBodyMatch>; skip: (reason: TemplateHeadlineMatchReason, extra?: Partial<TemplateBodyMatch>) => void; standDown: TemplateHeadlineMatchReason | null } | null,
        bodyNote: (match: TemplateBodyMatch) => void,
      ): Promise<void> => {
        const original = rescue.original
        const raisedFromPx = rescue.first.metrics!.headline!.fontSizePx
        const firstSizePx = original.metrics?.headline?.fontSizePx ?? rescue.firstHeadlinePx ?? raisedFromPx
        const from = { lowered_from_px: raisedFromPx }
        const originalBodyPx = original.metrics?.body?.fontSizePx
        const shippedBodyPx = rescue.first.metrics?.body?.fontSizePx
        const raiseBody = Boolean(body && !body.standDown && shippedBodyPx && originalBodyPx && body.wantedPx > shippedBodyPx)
        const bodyKept = Boolean(rescue.bodyRaised && originalBodyPx && shippedBodyPx && shippedBodyPx > originalBodyPx)
        /** Both records, once the outcome is known (a body standing down says why; one due this pass, `reason`). */
        const fail = (reason: TemplateHeadlineMatchReason, extra: Partial<TemplateHeadlineMatch> = {}) => {
          headline.skip(reason, { ...headline.lowerSizes, ...from, ...extra })
          if (body?.standDown) body.skip(body.standDown)
          else if (body) body.skip(reason, extra as Partial<TemplateBodyMatch>)
        }
        const leftMs = matchDeadlineAt === undefined ? undefined : Math.max(0, matchDeadlineAt - Date.now())
        if (leftMs !== undefined && leftMs < TEMPLATE_MATCH_MIN_MS) return fail('no_time', { left_ms: leftMs })
        const timing = leftMs === undefined ? {} : { left_ms: leftMs }
        const lowerToPx = Math.max(headline.uncappedPx, firstSizePx)
        const composeAt = async (bodySizePx?: number, minBodyPx?: number) => {
          const composed = await composeHtmlFallbackSlideAtHeadlineSize({
            context, slide: rescue.slide, logo: rescue.logo, deadlineAt: matchDeadlineAt, headlineSizePx: lowerToPx,
            ...(original.picture ? { picture: original.picture } : {}),
            ...(original.pictureProtect ? { pictureProtect: original.pictureProtect } : {}),
            sizeOnly: {
              fromPx: firstSizePx,
              ...(originalBodyPx ? { bodyFontPx: originalBodyPx } : {}),
              ...(bodySizePx && originalBodyPx && bodySizePx > originalBodyPx ? { bodySizePx, ...(minBodyPx ? { minBodyPx } : {}) } : {}),
              copy: original.composedCopy!,
              carry: { copyFitFallback: original.copyFitFallback, drawnCopy: original.drawnCopy, copyShortening: original.copyShortening, headlineClear: original.headlineClear },
              firstMetrics: original.metrics ?? null,
              ...overTintOf(index, rescue),
            },
          })
          const laid = composed?.metrics?.headline
          return composed && laid && !laid.truncated && !composed.metrics?.body?.truncated && laid.fontSizePx <= lowerToPx && sameCopy(composed, original) ? composed : null
        }
        try {
          let lowered: HtmlFallbackSlideResult | null = null
          let bodyRaisedNow = false
          if (raiseBody) {
            const tried = await composeAt(body!.wantedPx, leastShippingPx(shippedBodyPx!, body!.wantedPx))
            const triedBodyPx = tried?.metrics?.body?.fontSizePx
            if (tried && triedBodyPx && triedBodyPx > shippedBodyPx!) {
              lowered = tried
              bodyRaisedNow = true
            } else if (tried && !bodyKept) {
              lowered = tried
            }
          }
          if (!lowered && (headline.uncappedPx > firstSizePx || bodyKept)) lowered = await composeAt(bodyKept ? shippedBodyPx : undefined)
          const ships = lowered ?? original
          const reverted = ships === original
          const toPx = ships.metrics?.headline?.fontSizePx ?? firstSizePx
          const bodyToPx = ships.metrics?.body?.fontSizePx
          const stillRaised = toPx > firstSizePx
          const bodyStillRaised = Boolean(bodyToPx && originalBodyPx && bodyToPx > originalBodyPx)
          const shipped = await shipMatch(index, rescue, ships, `${rescue.fileStem}-matched2`, {
            headlineRaised: stillRaised ? true : undefined,
            bodyRaised: bodyStillRaised ? true : undefined,
            headlineSource: stillRaised ? 'painted_siblings' : undefined,
          })
          if (!shipped) return fail('upload_failed', timing)
          if (!reverted) {
            slideMetadata[index] = { ...slideMetadata[index], headline_matched_to_paint: { from_px: firstSizePx, to_px: toPx, painted_median_cap_px: Math.round(headline.median) } }
          }
          note(index, { status: reverted ? 'reverted' : 'lowered', ...headline.lowerSizes, to_px: toPx, ...from, ...timing })
          if (bodyRaisedNow) {
            const status = capHeightPx(bodyToPx!) >= TEMPLATE_MATCH_SHARE * capHeightPx(body!.wantedPx) ? 'matched' as const : 'partial' as const
            bodyNote({ status, ...body!.sizes, to_px: bodyToPx, ...timing })
          } else if (body?.standDown) {
            body.skip(body.standDown)
          } else if (body) {
            body.skip('no_size_fit', { ...timing, ...(bodyToPx && shippedBodyPx && bodyToPx < shippedBodyPx ? { to_px: bodyToPx } : {}) })
          } else if (rescue.bodyRaised && !bodyStillRaised) {
            // A body an earlier match raised that came back down with the headline says so.
            bodyNote({ status: 'skipped', reason: 'held_by_other', ...(shippedBodyPx ? { from_px: shippedBodyPx } : {}), ...(bodyToPx ? { to_px: bodyToPx } : {}), ...timing })
          }
        } catch (error) {
          console.warn('[ai-reference-carousel] template headline lower failed', { runId: params.runId, position: rescue.slide.position, error: error instanceof Error ? error.message : String(error) })
          fail('error', timing)
        }
      }
      /**
       * ENG-2133 / ENG-2207 / ENG-2208 (Andre, 19 Nov: a template slide looks like its painted siblings) — a template
       * slide's headline and body set at their painted inner siblings' sizes in ONE size-only compose: each wanted when
       * its capitals are under 85% of its siblings' median (the headline capped at 112 px, the body at the archetype's
       * largest body, 42 px; at twice its first size when one sibling was measured). The compose searches both
       * together (headline first, never a size that would not ship on its own), the same words, no new crossing,
       * each given room for its lines. Each ships when it matched or gained 15%; neither, the slide stays as it was.
       */
      const matchTemplateType = async (index: number, rescue: TemplateRescue): Promise<void> => {
        const record = slideMetadata[index]
        const bodyNote = (match: TemplateBodyMatch) => {
          const earlier = slideMetadata[index].body_match as TemplateBodyMatch | undefined
          slideMetadata[index] = { ...slideMetadata[index], body_match: pass === 2 ? { ...match, second_pass: true, ...(earlier ? { first_pass: earlier } : {}) } : match }
        }
        // The headline's plan (when its match runs this pass): what it wants, or why it stands down.
        const fromPx = rescue.first.metrics?.headline?.fontSizePx
        const firstPx = rescue.firstHeadlinePx ?? fromPx
        const source = sourceOf(index, rescue)
        const siblingCaps = isCover(index) ? coverCaps : paintedCaps
        const scale = isCover(index) ? coverScale : styleSetScale
        const headline = (coverSizePx(index, rescue) ? pass === 1 : headlineRuns || (isCover(index) && pass === 1)) && source ? (() => {
          // The capitals aimed at: the painted siblings' median, or this slide's style-set size × the deck's ratio.
          const styleSetCap = source === 'style_set' ? (rescue.styleSetHeadlinePx ? capHeightPx(rescue.styleSetHeadlinePx) : styleSetMedian!) : undefined
          const median = styleSetCap !== undefined ? styleSetCap * scale.ratio : medianOf(siblingCaps)!
          const idealPx = fontSizeForCapHeightPx(median)
          // One OCR reading could be wrong: twice the first compose's size. The style set's scaled size: 2.5× it.
          const limitPx = !firstPx ? Number.POSITIVE_INFINITY
            : source === 'style_set' ? TEMPLATE_STYLE_SET_FIRST_SIZE_MAX * firstPx
              : siblingCaps.length === 1 ? 2 * firstPx : Number.POSITIVE_INFINITY
          const wantedPx = Math.min(idealPx, TEMPLATE_HEADLINE_MAX_PX, limitPx)
          const capApplied = wantedPx >= idealPx ? undefined
            : wantedPx === limitPx && limitPx < TEMPLATE_HEADLINE_MAX_PX ? (source === 'style_set' ? 'style_set_first_size' as const : 'single_sibling' as const)
              : TEMPLATE_HEADLINE_MAX_PX
          const sizes = {
            target_source: source, median_cap_px: Math.round(median),
            ...(styleSetCap !== undefined ? { style_set_cap_px: Math.round(styleSetCap), scale_ratio: Math.round(scale.ratio * 100) / 100, ratio_from_slides: scale.from } : {}),
            wanted_px: Math.round(wantedPx), ...(capApplied ? { cap_applied: capApplied } : {}),
          }
          const skip = (reason: TemplateHeadlineMatchReason, extra: Partial<TemplateHeadlineMatch> = {}) => note(index, { status: 'skipped', reason, ...sizes, ...extra })
          const standDown: TemplateHeadlineMatchReason | null = !fromPx ? null : capHeightPx(fromPx) >= TEMPLATE_MATCH_SHARE * median ? 'already_close' : wantedPx <= fromPx ? 'at_max_size' : null
          // ENG-2207 review — the siblings' own size, never the single-sibling cap (it guards a RAISE off one reading,
          // never how far a style-set raise comes back down): only the 112 px maximum.
          const uncappedPx = Math.min(idealPx, TEMPLATE_HEADLINE_MAX_PX)
          const lowerSizes = { target_source: source, median_cap_px: Math.round(median), wanted_px: Math.round(uncappedPx), ...(uncappedPx < idealPx ? { cap_applied: TEMPLATE_HEADLINE_MAX_PX } : {}) }
          return { wantedPx, uncappedPx, median, sizes, lowerSizes, skip, standDown }
        })() : null
        const fromBodyPx = rescue.first.metrics?.body?.fontSizePx
        const body = bodyRuns && fromBodyPx ? (() => {
          if (bodyMedian === null) return { wantedPx: 0, sizes: {}, skip: (reason: TemplateHeadlineMatchReason) => bodyNote({ status: 'skipped', reason }), standDown: 'too_few_measured' as TemplateHeadlineMatchReason | null }
          const wantedPx = Math.min(fontSizeForCapHeightPx(bodyMedian), TEMPLATE_BODY_MAX_PX, bodyCaps.length === 1 ? 2 * fromBodyPx : Number.POSITIVE_INFINITY)
          const sizes = { median_cap_px: Math.round(bodyMedian), wanted_px: Math.round(wantedPx), from_px: fromBodyPx }
          const skip = (reason: TemplateHeadlineMatchReason, extra: Partial<TemplateBodyMatch> = {}) => bodyNote({ status: 'skipped', reason, ...sizes, ...extra })
          // ENG-2318 — a cover's headline only: its body has no size of its own to match.
          const standDown: TemplateHeadlineMatchReason | null = !innerSlide(index) ? 'not_inner' : capHeightPx(fromBodyPx) >= TEMPLATE_MATCH_SHARE * bodyMedian ? 'already_close' : wantedPx <= fromBodyPx ? 'at_max_size' : null
          return { wantedPx, sizes, skip, standDown }
        })() : null
        const both = (reason: TemplateHeadlineMatchReason, headlineExtra: Partial<TemplateHeadlineMatch> = {}, bodyExtra: Partial<TemplateBodyMatch> = headlineExtra as Partial<TemplateBodyMatch>) => {
          if (headline && !headline.standDown) headline.skip(reason, headlineExtra)
          if (body && !body.standDown) body.skip(reason, bodyExtra)
        }
        // What stands the whole slide down, on both records.
        const slideReason: TemplateHeadlineMatchReason | null = !innerSlide(index) && !isCover(index) ? 'not_inner' : rescue.first.textOnlyPage ? 'not_picture_branch' : !fromPx || !rescue.first.composedCopy ? 'not_measured' : null
        if (slideReason) {
          headline?.skip(slideReason)
          if (body) body.skip(body.standDown === 'too_few_measured' ? 'too_few_measured' : slideReason)
          return
        }
        // ENG-2207 review — pass 1 raised this headline to the style set's size, past what its painted siblings now set.
        if (headline && source === 'painted_siblings' && rescue.headlineSource === 'style_set' && fromPx! > headline.uncappedPx) {
          return lowerToPaint(index, rescue, headline, body, bodyNote)
        }
        if (headline?.standDown) headline.skip(headline.standDown)
        if (body?.standDown) body.skip(body.standDown)
        const raiseHeadline = Boolean(headline && !headline.standDown)
        const raiseBody = Boolean(body && !body.standDown)
        if (!raiseHeadline && !raiseBody) return
        const leftMs = matchDeadlineAt === undefined ? undefined : Math.max(0, matchDeadlineAt - Date.now())
        if (leftMs !== undefined && leftMs < TEMPLATE_MATCH_MIN_MS) return both('no_time', { left_ms: leftMs })
        const timing = leftMs === undefined ? {} : { left_ms: leftMs }
        const headlineFrom = fromPx!
        const headlineWanted = raiseHeadline ? headline!.wantedPx : headlineFrom
        try {
          // The body's size is held by the compose itself (never smaller), or raised with the headline in one search.
          const matched = await composeHtmlFallbackSlideAtHeadlineSize({
            context, slide: rescue.slide, logo: rescue.logo, deadlineAt: matchDeadlineAt, headlineSizePx: headlineWanted,
            ...(rescue.first.picture ? { picture: rescue.first.picture } : {}),
            ...(rescue.first.pictureProtect ? { pictureProtect: rescue.first.pictureProtect } : {}),
            sizeOnly: {
              fromPx: headlineFrom,
              ...(fromBodyPx ? { bodyFontPx: fromBodyPx } : {}),
              ...(raiseBody ? {
                bodySizePx: body!.wantedPx,
                minBodyPx: leastShippingPx(fromBodyPx!, body!.wantedPx),
                ...(raiseHeadline ? { minHeadlinePx: leastShippingPx(headlineFrom, headlineWanted) } : {}),
              } : {}),
              copy: rescue.first.composedCopy!,
              carry: { copyFitFallback: rescue.first.copyFitFallback, drawnCopy: rescue.first.drawnCopy, copyShortening: rescue.first.copyShortening, headlineClear: rescue.first.headlineClear },
              firstMetrics: rescue.first.metrics ?? null,
              ...overTintOf(index, rescue),
            },
          })
          const toPx = matched?.metrics?.headline?.fontSizePx
          if (!matched || !toPx || matched.metrics?.headline?.truncated || (!raiseHeadline && toPx !== headlineFrom)) {
            return both(matchDeadlineAt !== undefined && Date.now() >= matchDeadlineAt ? 'no_time' : 'no_size_fit', timing)
          }
          if (!sameCopy(matched, rescue.first)) return both('copy_changed', timing)
          // ENG-2207 — matched once its capitals reach 85% of the wanted ones; short of that it ships only as a real
          // gain (15% or more), never +1 px.
          type Outcome = { status: 'matched' | 'partial' } | { reason: 'no_size_fit' | 'too_little_gain' }
          const outcome = (to: number | undefined, from: number, wanted: number): Outcome => !to || to <= from
            ? { reason: 'no_size_fit' as const }
            : capHeightPx(to) >= TEMPLATE_MATCH_SHARE * capHeightPx(wanted) ? { status: 'matched' as const }
              : to >= TEMPLATE_MATCH_MIN_GAIN * from ? { status: 'partial' as const } : { reason: 'too_little_gain' as const }
          const bodyToPx = matched.metrics?.body?.fontSizePx
          const headlineOutcome = raiseHeadline ? outcome(toPx, headlineFrom, headlineWanted) : null
          const bodyOutcome: Outcome | null = raiseBody ? (matched.metrics?.body?.truncated ? { reason: 'no_size_fit' } : outcome(bodyToPx, fromBodyPx!, body!.wantedPx)) : null
          const ships = (o: Outcome | null) => Boolean(o && 'status' in o)
          // A slot that changed without reaching its own bar holds the other back: never shipped for the other's sake.
          const heldBack = (raiseHeadline && !ships(headlineOutcome) && toPx !== headlineFrom) || (raiseBody && !ships(bodyOutcome) && bodyToPx !== fromBodyPx)
          if (heldBack || (!ships(headlineOutcome) && !ships(bodyOutcome))) {
            if (headlineOutcome && 'reason' in headlineOutcome) headline!.skip(headlineOutcome.reason, { ...timing, ...(toPx > headlineFrom ? { to_px: toPx } : {}) })
            else if (headlineOutcome) headline!.skip('held_by_other', { ...timing, to_px: toPx })
            if (bodyOutcome && 'reason' in bodyOutcome) body!.skip(bodyOutcome.reason, { ...timing, ...(bodyToPx && bodyToPx > fromBodyPx! ? { to_px: bodyToPx } : {}) })
            else if (bodyOutcome) body!.skip('held_by_other', { ...timing, to_px: bodyToPx })
            return
          }
          const headlineShips = ships(headlineOutcome)
          const bodyShips = ships(bodyOutcome)
          const shipped = await shipMatch(index, rescue, matched, `${rescue.fileStem}${pass === 2 ? '-matched2' : '-matched'}`, {
            ...(headlineShips || rescue.headlineRaised ? { headlineRaised: true as const } : {}),
            ...(bodyShips || rescue.bodyRaised ? { bodyRaised: true as const } : {}),
            ...(headlineShips ? { headlineSource: source } : {}),
          })
          if (!shipped) return both('upload_failed', timing)
          if (headlineShips) {
            const status = (headlineOutcome as { status: 'matched' | 'partial' }).status
            // The legacy record says the slide ships matched TO PAINT: written on a match to painted siblings, and an
            // earlier match's kept (at the size that ships) when a second pass only reaches `partial`.
            const legacy = record.headline_matched_to_paint as { from_px: number; to_px: number; painted_median_cap_px: number } | undefined
            const matchedRecord = status === 'matched' && source === 'painted_siblings'
              ? { from_px: firstPx ?? headlineFrom, to_px: toPx, painted_median_cap_px: Math.round(headline!.median) }
              : legacy ? { ...legacy, to_px: toPx } : undefined
            if (matchedRecord) slideMetadata[index] = { ...slideMetadata[index], headline_matched_to_paint: matchedRecord }
            note(index, { status, ...headline!.sizes, to_px: toPx, ...timing })
          } else if (headlineOutcome && 'reason' in headlineOutcome) {
            headline!.skip(headlineOutcome.reason, timing)
          }
          if (bodyShips) bodyNote({ status: (bodyOutcome as { status: 'matched' | 'partial' }).status, ...body!.sizes, to_px: bodyToPx, ...timing })
          else if (bodyOutcome && 'reason' in bodyOutcome) body!.skip(bodyOutcome.reason, timing)
        } catch (error) {
          console.warn('[ai-reference-carousel] template type match failed', { runId: params.runId, position: rescue.slide.position, pass, error: error instanceof Error ? error.message : String(error) })
          both('error', timing)
        }
      }
      await Promise.all(templates.map(([index, rescue]) => matchTemplateType(index, rescue)))
    }
    /**
     * ENG-2509 (production, Low Light `fe65de1b`, 27 Nov: a template cover's black headline straight on a busy photo, never
     * looked at — only painted slides were) — every template slide that ships with its photo drawn is looked at as it ships,
     * by the same look and measure as a painted slide (`coverWordsHardToRead`), after every recompose (the headline matches)
     * so what is read is what ships. Words MEASURED below their bar get ONE automatic fix: the slide composed again, the same
     * words at the same sizes (`composeHtmlFallbackSlideAtHeadlineSize`, no model call), each block over the photo on a
     * solid panel of the brand's background colour (`solidTextPanels`), then looked at again. Cleared, it ships clean; still
     * hard to read, unverified, or not fixed (no time, no fit, a structured deck, an upload failed), the slide carries
     * `cover_words_hard_to_read` / `slide_words_hard_to_read`: an unattended publish holds, and review and post_it say so.
     * The record is the painted slides' (`cover_readability` / `readability`) with what the fix did (`fix`).
     */
    const checkTemplateReadability = async (): Promise<void> => {
      const templates = [...templateRescues].filter(([index, rescue]) => slideMetadata[index]?.model === 'html' && urls[index] === rescue.url
        && shippedSlidePngs.has(index) && Boolean(rescue.first.picture) && !rescue.first.photoDropped && !rescue.first.textOnlyPage)
      if (templates.length === 0) return
      const look = async (index: number): Promise<CoverReadability> => {
        const png = shippedSlidePngs.get(index)
        if (!png) return { status: 'unavailable', reason: 'no shipped slide to look at' }
        const timeoutMs = carouselAiSlideBudgetMs({ planBudgetMs: COVER_READABILITY_TIMEOUT_MS, deadlineAt: params.deadlineAt })
        return timeoutMs < COVER_READABILITY_MIN_MS
          ? { status: 'unavailable', reason: 'no time left before the deadline' }
          : coverWordsHardToRead(png, { timeoutMs, attribution: paintAttribution })
      }
      const hardWords = (readability: CoverReadability) => (readability.status === 'checked' ? readability.hardToRead : [])
      await Promise.all(templates.map(async ([index, rescue]) => {
        const first = await look(index)
        let readability = first
        let fix: Record<string, unknown> | undefined
        const words = hardWords(first)
        if (words.length > 0) {
          const shipped = rescue.first
          const headlinePx = shipped.metrics?.headline?.fontSizePx
          const fixed = referenceMode === 'raw' && headlinePx && shipped.composedCopy
            ? await composeHtmlFallbackSlideAtHeadlineSize({
                context, slide: rescue.slide, logo: rescue.logo, deadlineAt: params.deadlineAt, headlineSizePx: headlinePx,
                ...(shipped.picture ? { picture: shipped.picture } : {}),
                ...(shipped.pictureProtect ? { pictureProtect: shipped.pictureProtect } : {}),
                solidTextPanels: true,
                sizeOnly: {
                  // Exactly the size it ships at: the search tries `headlineSizePx` and stops above `fromPx`.
                  fromPx: headlinePx - 1,
                  ...(shipped.metrics?.body?.fontSizePx ? { bodyFontPx: shipped.metrics.body.fontSizePx } : {}),
                  copy: shipped.composedCopy,
                  carry: { copyFitFallback: shipped.copyFitFallback, drawnCopy: shipped.drawnCopy, copyShortening: shipped.copyShortening, headlineClear: shipped.headlineClear },
                  firstMetrics: shipped.metrics ?? null,
                },
              }).catch((error: unknown) => {
                console.warn('[ai-reference-carousel] template legibility fix failed', { runId: params.runId, position: rescue.slide.position, error: error instanceof Error ? error.message : String(error) })
                return null
              })
            : null
          const sameWords = fixed && JSON.stringify(fixed.composedCopy ?? null) === JSON.stringify(shipped.composedCopy ?? null)
            && fixed.metrics?.headline?.fontSizePx === headlinePx && !fixed.metrics?.headline?.truncated && !fixed.metrics?.body?.truncated
          if (!fixed || !sameWords) {
            fix = { status: 'not_fixed', reason: referenceMode !== 'raw' ? 'structured_deck' : !fixed ? 'no_fit' : 'words_changed', words }
          } else if (!(await shipMatch(index, rescue, fixed, `${rescue.fileStem}-legible`, { headlineRaised: rescue.headlineRaised, bodyRaised: rescue.bodyRaised, headlineSource: rescue.headlineSource }))) {
            fix = { status: 'not_fixed', reason: 'upload_failed', words }
          } else {
            readability = await look(index)
            fix = {
              status: readability.status === 'checked' ? (readability.hardToRead.length === 0 ? 'cleared' : 'still_hard_to_read') : 'unverified',
              solid_panels: true,
              words,
              ...(readability.status === 'checked' && readability.hardToRead.length > 0 ? { still: readability.hardToRead } : {}),
            }
          }
        }
        const record = slideMetadata[index]
        if (!record) return
        const codes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
        // Flagged unless the fix was looked at again and cleared: the first look's words were measured hard to read.
        const hard = words.length > 0 && fix?.status !== 'cleared'
        const code = index === 0 ? COVER_WORDS_HARD_TO_READ_CODE : SLIDE_WORDS_HARD_TO_READ_CODE
        const entry = readability.status === 'checked'
          ? {
              status: 'checked',
              hard_to_read: readability.hardToRead,
              ...(readability.unmeasured.length > 0 ? { unmeasured: readability.unmeasured } : {}),
              template: true,
              ...(fix ? { fix } : {}),
            }
          : { ...readability, template: true, ...(fix ? { fix } : {}) }
        slideMetadata[index] = {
          ...record,
          ...(hard ? { reason_codes: Array.from(new Set([...codes, code])) } : {}),
          ...(index === 0 ? { cover_readability: entry } : { readability: entry }),
        }
      }))
    }
    const repaintRepeatedPictures = async (): Promise<void> => {
      // ENG-1822 — a deck of text-only or STYLE-picture slides still gets its lettering checked.
      if (aiPictureSlides.size === 0 && typeRepaintable.size === 0 && productViews.size === 0) return
      const positionOf = (index: number) => context.input.slides[index].position
      /** The slides whose repaint shipped in place of their first paint. */
      const kept = new Set<number>()
      /** ENG-2241 — repainted, but put back for a new review problem (a target full of words, say): worth one more try. */
      const notKept = new Set<number>()
      // Only a painted picture of a slide's own is ever flagged (ENG-2326: the brand's own product painted in a view of
      // its own is one): a real photo is never the repeat.
      const flaggable = (index: number) => index > 0 && (aiPictureSlides.has(index) || productViews.has(index))
      /** The slides showing the brand's own product, its photo itself included: between them, the VIEW must differ. */
      const sameProduct = productViews.size === 0 ? [] : context.input.slides.flatMap((slide, index) => (
        (repaintIndexes && !repaintIndexes.includes(index) ? productShown(index) : brandProductOf(slide.asset)) ? [slide.position] : []))
      /** ENG-2241 — every look so far: the pixels it saw, and the pairs it said repeat. */
      const looks: Array<{ pngs: Map<number, Buffer>; pairs: Set<string> }> = []
      const pairsOf = (positions: readonly number[]) => [...positions].sort((a, b) => a - b)
        .flatMap((a, at, sorted) => sorted.slice(at + 1).map((b): [number, number] => [a, b]))
      /**
       * ENG-2241 — a look after a redraw that flags two slides nobody touched, which the look before had cleared,
       * contradicts it on the very same pictures: a third look settles it (`settleDisputedPictureRepeats`). With no
       * time for one, or none to be had, the flag stands.
       */
      const settleDisputes = async (
        check: Extract<CarouselPictureRepeats, { status: 'checked' }>,
        shown: Array<{ position: number; png: Buffer }>,
        reserveMs: number,
      ): Promise<Extract<CarouselPictureRepeats, { status: 'checked' }>> => {
        const pngAt = new Map(shown.map((slide) => [slide.position, slide.png]))
        const aiPicture = (position: number) => flaggable(context.input.slides.findIndex((slide) => slide.position === position))
        const disputed = [...new Map(check.repeats.flatMap((group) => pairsOf(group.positions)).map((pair) => [pair.join(','), pair])).values()]
          .filter(([a, b]) => {
            if (!aiPicture(a) && !aiPicture(b)) return false
            // Review — every look at these same pixels: one that flagged them (and was not itself settled) is a second vote.
            const before = looks.filter((look) => look.pngs.get(a) === pngAt.get(a) && look.pngs.get(b) === pngAt.get(b))
            return before.length > 0 && !before.some((look) => look.pairs.has(`${a},${b}`))
          })
        if (disputed.length === 0) return check
        // Review — never out of the time the next round of redraws needs (`reserveMs`): too little left, the flag stands.
        const timeoutMs = carouselAiSlideBudgetMs({ planBudgetMs: PICTURE_REPEAT_TIEBREAK_TIMEOUT_MS + reserveMs, deadlineAt: params.deadlineAt }) - reserveMs
        if (timeoutMs < PICTURE_REPEAT_TIEBREAK_MIN_MS) return check
        const verdict = await settleDisputedPictureRepeats(shown, disputed, { timeoutMs, ...(sameProduct.length > 0 ? { sameProduct } : {}) })
        if (verdict.status !== 'checked') return check
        const upheld = new Set(verdict.same.map((pair) => pair.join(',')))
        const dismissed = disputed.filter((pair) => !upheld.has(pair.join(',')))
        return { ...check, repeats: repeatsWithoutPairs(check.repeats, dismissed), disputed: { dismissed, upheld: verdict.same } }
      }
      const checkShipped = async (reserveMs = 0): Promise<CarouselPictureRepeats> => {
        const timeoutMs = carouselAiSlideBudgetMs({ planBudgetMs: PICTURE_REPEAT_CHECK_TIMEOUT_MS, deadlineAt: params.deadlineAt })
        if (timeoutMs < PICTURE_REPEAT_CHECK_MIN_MS) return { status: 'unavailable', reason: 'no time left before the deadline' }
        const shown = [...shippedSlidePngs.entries()]
          .filter(([index]) => urls[index])
          .sort(([a], [b]) => a - b)
          .map(([index, png]) => ({ position: positionOf(index), png }))
        // ENG-1579 — a photographic slide's new subject is a thing (ENG-1358): the check suggests one.
        const thingsOnly = [...aiPictureSlides, ...productViews.keys()].some((index) => photographicSlides.has(index))
        const check = await findRepeatedCarouselPictures(shown, { timeoutMs, typeCheck: true, ...(thingsOnly ? { thingsOnly } : {}), ...(sameProduct.length > 0 ? { sameProduct } : {}) })
        if (check.status !== 'checked') return check
        const settled = await settleDisputes(check, shown, reserveMs)
        looks.push({ pngs: new Map(shown.map((slide) => [slide.position, slide.png])), pairs: new Set(settled.repeats.flatMap((group) => pairsOf(group.positions)).map(([a, b]) => `${a},${b}`)) })
        return settled
      }
      /** Per repeated slide, what the slides it repeats show; the keeper of each group is left out. */
      const repeatedSlides = (check: CarouselPictureRepeats) => {
        const repeated = new Map<number, Array<{ positions: number[]; subject?: string }>>()
        if (check.status !== 'checked') return repeated
        for (const group of check.repeats) {
          const indexes = group.positions
            .map((position) => context.input.slides.findIndex((slide) => slide.position === position))
            .filter((index) => index >= 0)
          // ENG-1579 (production 6ef34692: slide 8's repaint drew slide 7's papers, and slide 7 — never
          // repainted — was flagged) — a slide still showing its first paint keeps it over a repaint that
          // came to look like it: the repaint is the newcomer, and the one repainted again.
          const keeper = indexes.find((index) => !flaggable(index)) ?? indexes.find((index) => !kept.has(index)) ?? indexes[0]
          for (const index of indexes) {
            if (index === keeper || !flaggable(index)) continue
            const others = group.positions.filter((position) => position !== positionOf(index))
            repeated.set(index, [...(repeated.get(index) ?? []), { positions: others, ...(group.subject ? { subject: group.subject } : {}) }])
          }
        }
        return repeated
      }
      /** ENG-1501 (C6) — the slides whose picture has nothing to do with their words, by index. */
      const offCopySlides = (check: CarouselPictureRepeats) => new Map(check.status === 'checked'
        ? check.unrelated.flatMap((entry) => {
          const index = context.input.slides.findIndex((slide) => slide.position === entry.position)
          return index > 0 && aiPictureSlides.has(index) ? [[index, { ...(entry.picture ? { picture: entry.picture } : {}) }] as const] : []
        })
        : [])
      /** ENG-1822 — the slides whose lettering is another typeface family from the cover's, by index. */
      const typeMismatchSlides = (check: CarouselPictureRepeats) => new Map(check.status === 'checked'
        ? (check.typeMismatch ?? []).flatMap((entry) => {
          const index = context.input.slides.findIndex((slide) => slide.position === entry.position)
          return index > 0 && typeRepaintable.has(index) && urls[index] && slideMetadata[index]?.model !== 'html'
            ? [[index, { ...(entry.note ? { note: entry.note } : {}) }] as const]
            : []
        })
        : [])
      /** What a slide may be repainted for: its picture (its own painted one) or its lettering. */
      // ENG-2061 — nor, for its picture, a slide whose picture the operator named in a picture note.
      const pictureRedrawable = (index: number) => (ownPictureSlides.has(index) || productViews.has(index)) && !slideNotes.has(positionOf(index))
      const repaintable = (index: number, check: CarouselPictureRepeats) => index > 0
        && ((pictureRedrawable(index) && (repeatedSlides(check).has(index) || offCopySlides(check).has(index))) || typeMismatchSlides(check).has(index))
      const first = await checkShipped()
      const firstRepeats = repeatedSlides(first)
      const firstOffCopy = offCopySlides(first)
      const firstTypeMismatch = typeMismatchSlides(first)
      // The cover is the deck's anchor and is never repainted here; nor is a slide carrying a real photo.
      const toRepaint = Array.from(new Set([...firstRepeats.keys(), ...firstOffCopy.keys(), ...firstTypeMismatch.keys()]))
        .filter((index) => repaintable(index, first))
        .sort((a, b) => a - b)
      const repaintBudgetMs = carouselAiSlideBudgetMs({ planBudgetMs: slidePlan?.budgetMs ?? 0, deadlineAt: params.deadlineAt })
      const repainted: Array<Record<string, unknown>> = []
      // Found, but never redrawn: the operator named its picture, or it shows a person's likeness.
      for (const index of new Set([...firstRepeats.keys(), ...firstOffCopy.keys()])) {
        if (!toRepaint.includes(index)) repainted.push({ position: positionOf(index), status: 'skipped', reason: slideNotes.has(positionOf(index)) ? 'picture_note' : context.input.slides[index].asset?.reasonCodes?.includes(REQUESTED_PERSON_SKETCH_CODE) ? 'person_sketch' : 'person_likeness' })
      }
      let final = first
      /** ENG-1579 — the check after round 1, kept when a round 2 runs (its own check may not). */
      let afterRound1: CarouselPictureRepeats | null = null
      // The repaint's time, and the second check's after it.
      if (toRepaint.length > 0 && repaintBudgetMs < PICTURE_REPEAT_REPAINT_MIN_MS + PICTURE_REPEAT_CHECK_MIN_MS) {
        repainted.push(...toRepaint.map((index) => ({ position: positionOf(index), status: 'skipped', reason: 'no_time_left', left_ms: repaintBudgetMs })))
      } else if (toRepaint.length > 0) {
        const templateBefore = models.has('html')
        /**
         * ENG-2241 — every redraw is told ONE subject to draw. Production, 8–25 Nov: of the first redraws that had
         * one, 130 of 140 cleared the repeat; of those without, 16 of 50 (the check's suggestion was dropped
         * because it shared a word with another slide's picture, as nearly every one does on a product deck, and
         * the painter drew the same thing again). A slide left without a usable suggestion is planned with the
         * others', clear of what every other slide shows and of what it already tried.
         */
        const repaintTargets = async (positions: number[], check: Extract<CarouselPictureRepeats, { status: 'checked' }>): Promise<Map<number, string>> => {
          const slides = context.input.slides
          const at = (position: number) => slides.findIndex((slide) => slide.position === position)
          const noPeople = new Set(positions.filter((position) => picturePeopleBanned(at(position))))
          const figureBan = new Set(positions.filter((position) => isNamedPersonSlideAsset(slides[at(position)]?.asset)))
          // ENG-2326 — a product slide's new view is always planned: the check's suggestion names the product every time.
          const productAt = (position: number) => productViews.has(at(position))
          const targets = assignRepaintTargets({ positions: positions.filter((position) => !productAt(position)), noPeople, figureBan, people: storyPeople(), rivals: pictureRivals, works: pictureWorks, suggestions: check.instead ?? [], pictures: check.pictures })
          const missing = positions.filter((position) => !targets.has(position))
          if (missing.length === 0) return targets
          const products = missing.flatMap((position) => (productAt(position) ? [productViewSlide(slides[at(position)])] : []))
          // Never out of the time the redraw itself needs: too little spare, it is told only what not to draw.
          const redrawMs = PICTURE_REPEAT_REPAINT_MIN_MS + PICTURE_REPEAT_CHECK_MIN_MS
          const budgetMs = carouselAiSlideBudgetMs({ planBudgetMs: REPAINT_PLAN_TIMEOUT_MS + redrawMs, deadlineAt: params.deadlineAt }) - redrawMs
          if (budgetMs < REPAINT_PLAN_MIN_MS) return targets
          const closing = missing.filter((position) => slides[at(position)]?.endCard && !productAt(position))
          const planned = await planCarouselPictures({
            articleTitle: context.articleTitle ?? slides[0]?.headline ?? '',
            slides: slides.map((slide) => ({ position: slide.position, headline: slide.headline, ...(slide.body ? { body: slide.body } : {}) })),
            plan: missing,
            shown: [
              ...check.pictures.filter((picture) => !positions.includes(picture.position)),
              ...[...targets].map(([position, subject]) => ({ position, shows: subject })),
            ],
            tried: missing.flatMap((position) => [
              ...check.pictures.filter((picture) => picture.position === position).map((picture) => ({ position, showed: picture.shows })),
              ...(repeatRepaints.get(at(position))?.target ? [{ position, showed: repeatRepaints.get(at(position))!.target! }] : []),
            ]),
            ...(closing.length > 0 ? { closing } : {}),
            ...(products.length > 0 ? { products } : {}),
            ...pictureNames(missing),
            timeoutMs: budgetMs,
            attribution: paintAttribution,
          }).catch(() => null)
          for (const [position, subject] of planned?.bySlide ?? []) if (missing.includes(position)) targets.set(position, subject)
          return targets
        }
        /** The slides of a round the deck's redraw cap lets through: repeats (a hold) first, in slide order. */
        const capped = (indexes: number[], check: CarouselPictureRepeats, round: 1 | 2): number[] => {
          const paid = repainted.filter((entry) => entry.status !== 'skipped').length
          const repeats = repeatedSlides(check)
          const ordered = [...indexes].sort((a, b) => Number(repeats.has(b)) - Number(repeats.has(a)) || a - b)
          const over = new Set(ordered.slice(Math.max(0, MAX_PICTURE_REDRAWS - paid)))
          repainted.push(...[...over].map((index) => ({ position: positionOf(index), status: 'skipped', reason: 'redraw_cap', ...(round === 2 ? { round: 2 } : {}) })))
          return indexes.filter((index) => !over.has(index))
        }
        /** One round of repaints, told what `check` found; a repaint not kept leaves the slide as it was. */
        const repaintRound = async (indexes: number[], check: CarouselPictureRepeats, round: 1 | 2): Promise<void> => {
          // Review — a slide here for its lettering alone (a likeness, an operator's picture) keeps its picture.
          const roundRepeats = new Map([...repeatedSlides(check)].filter(([index]) => pictureRedrawable(index)))
          const roundOffCopy = new Map([...offCopySlides(check)].filter(([index]) => pictureRedrawable(index)))
          const before = new Map(indexes.map((index) => [index, { url: urls[index], record: slideMetadata[index], png: shippedSlidePngs.get(index) }]))
          const roundTag = round === 2 ? { round: 2 } : {}
          // ENG-1579 (production 6ef34692, 23 Oct: six repaints side by side, each told only what not to
          // draw, all drew documents) — each slide of the round gets its own target up front, unlike every
          // other slide's picture and every other target, and is told the others' targets.
          const targets = check.status === 'checked'
            ? await repaintTargets(indexes.filter((index) => roundRepeats.has(index) || roundOffCopy.has(index)).map(positionOf), check)
            : new Map<number, string>()
          const roundTypeMismatch = typeMismatchSlides(check)
          for (const index of indexes) {
            if (roundTypeMismatch.has(index)) typeRepaints.set(index, roundTypeMismatch.get(index)!)
            else typeRepaints.delete(index)
            // What every OTHER slide shows (as the check read it): a repaint lands on none of them.
            const otherPictures = check.status === 'checked' ? check.pictures.filter((picture) => picture.position !== positionOf(index)) : []
            // ENG-2326 — a product slide the planner gave no new view (no time, no answer) still gets one it has not had.
            const target = targets.get(positionOf(index)) ?? (productViews.has(index) && roundRepeats.has(index) ? fallbackProductView(productViews.get(index)!, productViewsPainted.get(index)) : undefined)
            const siblingTargets = [...targets].filter(([position]) => position !== positionOf(index)).map(([, subject]) => subject)
            // ENG-1822 — a slide repainted for its lettering alone keeps its picture: no new subject rule for
            // it. One an earlier round repainted for its picture is told what it shows now, not that round's
            // rules (its kept paint already followed them).
            if (!roundRepeats.has(index) && !roundOffCopy.has(index) && repeatRepaints.has(index)) {
              const shows = check.status === 'checked' ? check.pictures.find((picture) => picture.position === positionOf(index))?.shows : undefined
              repeatRepaints.set(index, shows ? { target: shows } : {})
            }
            if (roundRepeats.has(index) || roundOffCopy.has(index)) repeatRepaints.set(index, {
              ...(roundRepeats.has(index) ? { avoid: roundRepeats.get(index) } : {}),
              ...(roundOffCopy.has(index) ? { offCopy: roundOffCopy.get(index) } : {}),
              ...(otherPictures.length > 0 ? { otherPictures } : {}),
              ...(target ? { target } : {}),
              ...(siblingTargets.length > 0 ? { siblingTargets } : {}),
              ...(picturePeopleBanned(index) ? { noPeople: true as const } : {}),
            })
            if (round === 2) secondRepaints.add(index)
          }
          await Promise.all(indexes.map(async (index) => {
            const previous = before.get(index)!
            await paintSlots.hold()
            try {
              // A repaint that waited for a slot is started only with its time still there.
              const leftMs = carouselAiSlideBudgetMs({ planBudgetMs: slidePlan?.budgetMs ?? 0, deadlineAt: params.deadlineAt })
              if (leftMs < PICTURE_REPEAT_REPAINT_MIN_MS + PICTURE_REPEAT_CHECK_MIN_MS) {
                repainted.push({ position: positionOf(index), status: 'skipped', reason: 'no_time_left', left_ms: leftMs, ...roundTag })
                return
              }
              await renderSlide(index)
            } catch (error) {
              console.warn('[ai-reference-carousel] repeat repaint failed', { runId: params.runId, position: positionOf(index), round, error: error instanceof Error ? error.message : String(error) })
            } finally {
              paintSlots.release()
            }
            const record = slideMetadata[index]
            // Kept only when it painted (not the template) and brings no review problem the first paint did
            // not have: a repeat is never traded for cut words or a failed word check.
            const problems = (value: Record<string, unknown> | undefined) => new Set((Array.isArray(value?.reason_codes) ? value.reason_codes as string[] : []).filter((code) => REPEAT_REPAINT_PROBLEM_CODES.has(code)))
            const firstProblems = problems(previous.record)
            // ENG-2376 — another typeface, or a picture off its words, is a note: never traded for the logo on words, which holds
            // the post (a repeat holds it already). Not `new_problem`: it takes no second repaint.
            const logoHold = roundRepeats.has(index) ? null : bringsLogoOverWords(previous.record, record)
            const painted = Boolean(urls[index]) && urls[index] !== previous.url && record?.status === 'needs_review' && record.model !== 'html'
              && [...problems(record)].every((code) => firstProblems.has(code)) && !logoHold
            const ownBackground = (metric: { position: number; backgroundUrl: string }) => metric.position !== positionOf(index) || metric.backgroundUrl.includes(`/slide-${index + 1}${repeatSuffix(index)}-bg.png`) === painted
            fallbackLayoutMetrics.splice(0, fallbackLayoutMetrics.length, ...fallbackLayoutMetrics.filter(ownBackground))
            const target = repeatRepaints.get(index)?.target
            if (painted) {
              kept.add(index)
              repainted.push({ position: positionOf(index), status: 'kept', ...(target ? { target } : {}), ...roundTag })
              return
            }
            const reason = record?.model === 'html' ? 'template' : urls[index] !== previous.url && record?.status === 'needs_review' ? (logoHold ?? 'new_problem') : 'not_painted'
            urls[index] = previous.url
            slideMetadata[index] = previous.record
            if (previous.png) shippedSlidePngs.set(index, previous.png)
            if (reason === 'new_problem') notKept.add(index)
            repainted.push({ position: positionOf(index), status: 'not_kept', reason, ...(target ? { target } : {}), ...roundTag })
          }))
        }
        /**
         * ENG-1579 — a repaint is "kept" only as far as the check after its round says: one the check
         * still finds repeating a slide shipped, but is no fix, and says which slides it repeats and
         * whether it landed on a subject it was never told about (a NEW repeat it made). One the check
         * could not read is `unverified`: shipped, with no verdict either way.
         */
        const settleRound = (check: CarouselPictureRepeats, round: 1 | 2) => {
          const still = repeatedSlides(check)
          for (const entry of repainted) {
            if (entry.status !== 'kept' || (entry.round ?? 1) !== round) continue
            if (check.status !== 'checked') {
              entry.status = 'unverified'
              continue
            }
            const index = context.input.slides.findIndex((slide) => slide.position === entry.position)
            const repeats = still.get(index)
            if (!repeats) continue
            const positions = [...new Set(repeats.flatMap((repeat) => repeat.positions))].sort((a, b) => a - b)
            const toldAbout = new Set((repeatRepaints.get(index)?.avoid ?? []).flatMap((repeat) => repeat.positions))
            entry.status = 'still_repeats'
            entry.repeats = positions
            if (positions.some((position) => !toldAbout.has(position))) entry.new_repeat = true
          }
        }
        await repaintRound(capped(toRepaint, first, 1), first, 1)
        final = await checkShipped(PICTURE_REPEAT_REPAINT_MIN_MS + PICTURE_REPEAT_CHECK_MIN_MS)
        settleRound(final, 1)
        // ENG-1579 (production, 22 Oct: 2 of 3 repaints drew another slide's subject) — a kept repaint that
        // STILL repeats gets one more, told what the deck shows now (the other repaints included). Never a third.
        // ENG-1822 (Aurum 47 IPOs `a5845cc6`: the check after round 1 found slide 4 repeating the cover, a
        // slide never repainted, and it shipped flagged) — a slide flagged for the FIRST time after round 1
        // takes this round too, as its one repaint; and so does one whose lettering still left the deck's.
        const again = final.status === 'checked'
          ? [...new Set([...repeatedSlides(final).keys(), ...typeMismatchSlides(final).keys()])]
            .filter((index) => repaintable(index, final) && !secondRepaints.has(index) && (kept.has(index) || notKept.has(index) || !toRepaint.includes(index)))
            .sort((a, b) => a - b)
          : []
        const againCapped = capped(again, final, 2)
        if (againCapped.length > 0) {
          const againLeftMs = carouselAiSlideBudgetMs({ planBudgetMs: slidePlan?.budgetMs ?? 0, deadlineAt: params.deadlineAt })
          if (againLeftMs < PICTURE_REPEAT_REPAINT_MIN_MS + PICTURE_REPEAT_CHECK_MIN_MS) {
            repainted.push(...againCapped.map((index) => ({ position: positionOf(index), status: 'skipped', reason: 'no_time_left', left_ms: againLeftMs, round: 2 })))
          } else {
            afterRound1 = final
            await repaintRound(againCapped, final, 2)
            final = await checkShipped()
            settleRound(final, 2)
          }
        }
        // A template repaint that was not kept leaves no template slide behind: no `html_fallback` hold.
        if (!templateBefore && !toRepaint.some((index) => slideMetadata[index]?.model === 'html')) models.delete('html')
      }
      // Whatever still repeats is flagged on the slide (the cover's subject, or another slide's), and so
      // is a picture still off its words (a review note, not a hold: "fits loosely" is a judgement).
      const flag = (index: number, code: string, extra: Record<string, unknown>) => {
        const record = slideMetadata[index]
        if (!record) return
        const codes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
        slideMetadata[index] = { ...record, reason_codes: Array.from(new Set([...codes, code])), ...extra }
      }
      // A second check that could not run is no all-clear: what the first found stands on every slide
      // whose repaint did not ship.
      const unchanged = <T,>(found: Map<number, T>) => new Map([...found].filter(([index]) => !kept.has(index)))
      // ENG-1579 (review) — a round-2 check that could not run is no all-clear either: the round-1 check
      // stands (its repeats were confirmed; a round-2 repaint that shipped has no newer verdict).
      const verdict = final.status === 'checked' ? final : afterRound1?.status === 'checked' ? afterRound1 : null
      const finalRepeats = verdict ? repeatedSlides(verdict) : unchanged(firstRepeats)
      const finalOffCopy = verdict ? offCopySlides(verdict) : unchanged(firstOffCopy)
      for (const [index, repeats] of finalRepeats) {
        flag(index, repeats.some((repeat) => repeat.positions.includes(positionOf(0))) ? ARTWORK_REPEATS_COVER_SUBJECT_CODE : ARTWORK_REPEATS_OTHER_SLIDE_CODE, { picture_repeats: repeats })
      }
      for (const [index, offCopy] of finalOffCopy) flag(index, ARTWORK_OFF_COPY_CODE, { picture_off_copy: offCopy })
      const finalTypeMismatch = verdict ? typeMismatchSlides(verdict) : unchanged(firstTypeMismatch)
      for (const [index, mismatch] of finalTypeMismatch) flag(index, TYPEFACE_DIFFERS_FROM_COVER_CODE, { typeface_mismatch: mismatch })
      const checkRecord = (check: CarouselPictureRepeats) => check.status === 'checked'
        ? { status: 'checked', repeats: check.repeats, ...(check.unrelated.length > 0 ? { unrelated: check.unrelated } : {}), ...(check.pictures.length > 0 ? { pictures: check.pictures } : {}), ...(check.typeMismatch?.length ? { type_mismatch: check.typeMismatch } : {}), ...(check.disputed ? { disputed: check.disputed } : {}) }
        : check
      pictureRepeatsRecord = {
        first: checkRecord(first),
        ...(repainted.length > 0 ? { repainted: repainted.sort((a, b) => Number(a.position) - Number(b.position)) } : {}),
        ...(afterRound1 ? { after_round_1: checkRecord(afterRound1) } : {}),
        ...(final !== first ? { final: checkRecord(final) } : {}),
      }
    }
    // ENG-2233 PR B — before any slide paints: is every picture in the style set a drawing? Read from the set's own
    // references (started with the manifests), awaited only when some slide paints a picture of its own. Unread,
    // or read on fewer than half the references, the deck stays photographic, as before. A redo keeps its source
    // render's verdict, so kept and redone slides never differ.
    if (repaintSource) {
      styleSetDrawn = repaintSource.styleSetDrawn === true
      styleSetInsideDrawn = styleSetDrawn || repaintSource.styleSetInsideDrawn === true
      if (styleSetInsideDrawn) styleSetRecord = { drawn: styleSetDrawn, inside_drawn: true, from: 'source_render' }
    } else if (styleSetReadable) {
      const paintsOwnPicture = context.input.slides.some((slide, index) => !slide.endCard && !textOnlyByRequest(slide)
        && !(slide.asset?.assetType === 'real_photo' && photoPlans?.[index]?.mode !== 'artwork')
        && slide.asset?.assetType !== 'ai_fallback'
        && photoPlans?.[index]?.mode !== 'window' && photoPlans?.[index]?.mode !== 'template')
      if (paintsOwnPicture) startStyleSetProbes()
      if (paintsOwnPicture && styleSetProbes.size > 0) {
        const startedAt = Date.now()
        const read = new Map(await Promise.all([...styleSetProbes.entries()]
          .map(async ([url, probe]) => [url, await within(probe, STYLE_MEDIA_PROBE_TIMEOUT_MS)] as const)))
        const verdict = styleSetDrawnByPage({ probes: read, coverUrl: manifests[0] ? ownStyleReferenceUrl(manifests[0]) : undefined })
        styleSetDrawn = verdict.cover
        styleSetInsideDrawn = verdict.inside
        for (const url of verdict.drawnUrls) drawnStyleUrls.add(url)
        styleSetRecord = { drawn: styleSetDrawn, ...(styleSetInsideDrawn ? { inside_drawn: true } : {}), references: styleSetProbes.size, read: verdict.read, ms: Date.now() - startedAt }
      }
    }
    // ENG-2231 (staging 22 Nov, Design 13) — a likeness was decided photo-real before the set was read; on a slide
    // the set now paints drawn, it is drawn in the deck's style (prompt, record and label agree). A story picture
    // made before the paint keeps the look it was made in.
    if (styleSetDrawn || styleSetInsideDrawn) {
      context.input.slides.forEach((slide, index) => {
        const likeness = personLikenessOf(slide.asset)
        if (!likeness || likeness.depiction !== 'photo_real' || slide.asset.assetType === 'ai_fallback' || slide.endCard) return
        const register = noPhotoPictureRegister({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations, reasonCodes: slide.asset.reasonCodes, styleSetDrawn: styleDrawnAt(index) })
        if (register === 'illustration') slide.asset = { ...slide.asset, personLikeness: { ...likeness, depiction: 'drawn' } }
      })
    }
    // ENG-2446 (Andre, 27 Nov) — a likeness slide the set paints drawn, with a real photo of the person the render found:
    // the photo is its CONTENT (in place of its story picture), so the drawing looks like them. It keeps its hold until
    // the slide is known to have shipped as that drawing (`liftDrawnFromPhotoHolds`, after every slide is painted).
    for (const [index, slide] of context.input.slides.entries()) {
      const likeness = personLikenessOf(slide.asset)
      if (!likeness?.photo || slide.endCard || !manifests[index] || !styleDrawnAt(index)) continue
      if (noPhotoPictureRegister({ photoPolicy: context.photoPolicy, noIllustrations: context.noIllustrations, reasonCodes: slide.asset.reasonCodes, styleSetDrawn: true }) !== 'illustration') continue
      const signed = await params.serviceClient.storage.from('A47').createSignedUrl(likeness.photo.path, 3600).catch(() => null)
      const url = signed?.data?.signedUrl
      if (!url) continue
      manifests[index] = {
        ...manifests[index],
        entries: [...manifests[index].entries.filter((entry) => entry.role !== 'content'), { role: 'content', url, sourceUrl: likeness.photo.sourceUrl }],
      }
      slide.asset = { ...slide.asset, personLikeness: { ...likeness, depiction: 'drawn' } }
      drawnFromPhotoSlides.add(index)
    }
    // ENG-2326 / ENG-2241 — the slides painted from the brand's own product photo. A redo counts the kept ones too, so
    // a slide redone alone still has a view of its own.
    if (referenceMode === 'raw') {
      const paintsProduct = context.input.slides.flatMap((slide, index) => (
        // ENG-2421 — a scene slide's own topic is its setting: never a plain product view.
        (brandProductOf(slide.asset)?.use === 'reference' && !brandProductOf(slide.asset)?.scene && slideCarriesStoryPicture(manifests[index]) && !textOnlyByRequest(slide)
          && manifests[index].endCard !== 'cover' && !slideNotes.has(slide.position)
          && (!photoPlans?.[index] || photoPlans[index]?.mode === 'standard'))
        || (repaintIndexes && !repaintIndexes.includes(index) && keepsProduct(index))
          ? [index] : []))
      if (paintsProduct.length >= 2) {
        for (const [place, index] of paintsProduct.entries()) if (!repaintIndexes || repaintIndexes.includes(index)) productViews.set(index, place)
      }
    }
    // ENG-2241 — before any slide paints: the subject of each picture a slide paints of its own, planned
    // with the others' and clear of what the real photos show. A repaint of named slides plans nothing (the
    // kept slides' pictures are not known here); a deck with nothing to keep apart plans nothing either.
    if (!repaintSource && referenceMode === 'raw') {
      const slides = context.input.slides
      const showsRealPhoto = (index: number) => slides[index].asset?.assetType === 'real_photo'
        && photoPlans?.[index]?.mode !== 'artwork' && !textOnlyByRequest(slides[index])
      // Every slide painting a picture of its own, in its own register (a drawn one too). A closing slide with no
      // STYLE reference of its own has only the cover to follow, and painted the cover's picture again (production
      // c231cce6, a74899aa, 24bfed09); one painted from the set's own Ending keeps the Ending's picture.
      const plan = slides.flatMap((slide, index) => index > 0 && !textOnlyByRequest(slide)
        && !(slide.endCard && (manifests[index]?.endCard === 'cover' || ownStyleReferenceUrl(manifests[index])))
        && !showsRealPhoto(index) && slide.asset?.assetType !== 'ai_fallback'
        && photoPlans?.[index]?.mode !== 'window' && photoPlans?.[index]?.mode !== 'template'
        && !slideNotes.has(slide.position)
        // ENG-2231 — a likeness slide shows its person: never planned a "no people" subject.
        && !personLikenessOf(slide.asset)
        ? [slide.position] : [])
      const closing = slides.flatMap((slide) => (slide.endCard && plan.includes(slide.position) ? [slide.position] : []))
      const products = slides.flatMap((slide, index) => (productViews.has(index) ? [productViewSlide(slide)] : []))
      const asked = [...plan, ...products.map((slide) => slide.position)].sort((a, b) => a - b)
      // A story picture made before the paint (production 606d785f): its subject is read off its words.
      const made = slides.flatMap((slide) => (slide.asset?.assetType === 'ai_fallback' ? [slide.position] : []))
      // The matcher's rationale says what the photo shows; an operator's photo or a source-order fallback
      // carries stock words instead, and is left out.
      const describedByMatcher = (index: number) => !(slides[index].asset?.reasonCodes ?? []).some((code) => code === 'operator_supplied_photo' || code === 'source_order_fallback')
      const shown = slides.flatMap((slide, index) => {
        const shows = showsRealPhoto(index) && !productViews.has(index) && describedByMatcher(index) ? slide.asset?.rationale?.replace(/\s+/g, ' ').trim().slice(0, 160) : undefined
        return shows ? [{ position: slide.position, shows }] : []
      })
      if (asked.length >= 2 || (asked.length === 1 && shown.length + made.length > 0)) {
        picturePlanAsked = new Set(asked)
        picturePlan = planCarouselPictures({
          articleTitle: context.articleTitle ?? slides[0]?.headline ?? '',
          slides: slides.map((slide) => ({ position: slide.position, headline: slide.headline, ...(slide.body ? { body: slide.body } : {}) })),
          plan: asked,
          shown,
          ...(made.length > 0 ? { made } : {}),
          ...(closing.length > 0 ? { closing } : {}),
          ...(products.length > 0 ? { products } : {}),
          ...pictureNames(asked),
          // Under the slides' wait, so a plan that lands reaches every slide or none.
          timeoutMs: PICTURE_PLAN_WAIT_MS - 1_000,
          attribution: paintAttribution,
        })
        void picturePlan.then((result) => {
          pictureRivals = result.rivals ?? pictureRivals
          pictureWorks = result.works ?? pictureWorks
          picturePlanRecord = {
            status: result.status,
            asked,
            ...(products.length > 0 ? { products: products.map((slide) => slide.position) } : {}),
            ...(result.ms !== undefined ? { ms: result.ms } : {}),
            ...(result.bySlide.size > 0 ? { subjects: Object.fromEntries(result.bySlide) } : {}),
            ...(shown.length > 0 ? { shown } : {}),
            ...(result.clashed ? { clashed: result.clashed, replanned: result.replanned ?? 0 } : {}),
            ...(result.rivals?.length ? { rivals: result.rivals } : {}),
            ...(result.works?.length ? { works: result.works } : {}),
            ...(result.error ? { error: result.error } : {}),
          }
        })
      }
    }
    paintingStartedAt = Date.now()
    const allIndexes = repaintIndexes ?? context.input.slides.map((_, index) => index)
    // One queue for every worker. With the anchor the cover is not in it: its own worker paints it
    // first, then joins the queue, so the fan-out stays CAROUSEL_AI_PAINT_CONCURRENCY throughout.
    const queue = anchorPlan.use ? allIndexes.slice(1) : allIndexes
    let cursor = 0
    // ENG-2244 — each slide's allowance comes out of what the deadline spares after it and the waves still queued.
    // Review — never the anchoring cover's: slides 2..n wait for it on a clock sized for a cover that paints at once.
    referencesAllowanceFor = (index) => (anchorPlan.use && index === 0 ? 0 : carouselReferencesAllowanceMs({
      slideBudgetMs: plan.budgetMs,
      slidesQueuedAfter: queue.length - cursor,
      concurrency: CAROUSEL_AI_PAINT_CONCURRENCY,
      ...(params.deadlineAt === undefined ? {} : { deadlineAt: params.deadlineAt }),
    }))
    const paintWorker = async (cover?: number): Promise<void> => {
      // ENG-860 — each worker holds a painter slot while it has slides to paint; a second paint
      // of a slow slide may take only a slot no worker holds. ENG-889 — and a worker WAITS for its
      // slot while all are taken (the cover's second paint may hold one when slides 2..n start), so
      // paints in flight never pass CAROUSEL_AI_PAINT_CONCURRENCY, second paints included.
      await paintSlots.hold()
      try {
        if (cover !== undefined) {
          try {
            await renderSlide(cover)
          } finally {
            // A cover that ended without an anchor (refused, rescued, failed) releases the rest too.
            settleCoverAnchor()
          }
        }
        while (cursor < queue.length) await renderSlide(queue[cursor++])
      } finally {
        paintSlots.release()
      }
    }
    if (anchorPlan.use) {
      // ENG-889 — the cover first; slides 2..n start once it is decided: an anchor that passed its
      // word check (the first paint or its repaint), or no anchor at all (refused, off the safe area,
      // failed its words) — or when the wait runs out, in which case they paint without it while the
      // cover finishes beside them.
      const coverWorker = paintWorker(0)
      // Awaited below; handled now, so a cover that throws while the rest wait is never unhandled.
      coverWorker.catch(() => {})
      const coverWaitStartedAt = Date.now()
      let waitTimer: ReturnType<typeof setTimeout> | undefined
      const coverReady = await Promise.race([
        coverAnchorSettled.then(() => true),
        new Promise<false>((resolve) => { waitTimer = setTimeout(() => resolve(false), anchorPlan.waitMs) }),
      ])
      clearTimeout(waitTimer)
      const anchorRecord = { ...deckAnchor, cover_ready: coverReady, waited_ms: Date.now() - coverWaitStartedAt }
      await Promise.all([
        coverWorker,
        ...Array.from({ length: Math.min(CAROUSEL_AI_PAINT_CONCURRENCY - 1, queue.length) }, () => paintWorker()),
      ])
      // A cover that came in after the wait still anchors the slides that started later.
      deckAnchor = {
        ...anchorRecord,
        used: anchoredSet.size > 0,
        anchored_slides: anchoredSet.size,
        ...(anchoredSet.size > 0 ? {} : { reason: coverAnchorMiss ?? (coverReady ? 'cover_not_painted' : 'cover_not_ready') }),
        ...(deckAnchorSource ? { source: deckAnchorSource } : {}),
      }
    } else {
      await Promise.all(Array.from({ length: Math.min(CAROUSEL_AI_PAINT_CONCURRENCY, queue.length) }, () => paintWorker()))
      if (keptCoverUrl && anchorUrl) {
        deckAnchor = { enabled: true, used: anchoredSet.size > 0, anchored_slides: anchoredSet.size, kept_cover: { variant_id: repaintSource!.anchorVariantId! }, ...(bodyType ? { body_type: { position: bodyType.position, sent_to: [...bodyTypeSent].sort((a, b) => a - b) } } : {}) }
      }
    }
    // ENG-2244 — the repaint passes below have no allowance: their examples are prepared by now.
    referencesAllowanceFor = null
    // ENG-2133 — a template slide's headline set at its painted siblings' measured size, when it reads smaller.
    // ENG-2207 — first: it makes no model call, and run last it was starved of time. A later repaint of the
    // slide that is not kept puts the matched slide back; one that is kept replaces it, as it would the first.
    await matchTemplateHeadlinesToPaint(1).catch((error: unknown) => {
      console.warn('[ai-reference-carousel] template headline match failed', { runId: params.runId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    })
    // A review step never costs the render: a check that breaks leaves the slides as painted, and says so.
    await repaintRepeatedPictures().catch((error: unknown) => {
      const message = error instanceof Error ? error.message.slice(0, 200) : String(error)
      console.warn('[ai-reference-carousel] picture repeat check failed', { runId: params.runId, error: message })
      pictureRepeatsRecord = { ...(pictureRepeatsRecord ?? {}), error: message }
    })
    // ENG-1804 / ENG-2036 — every painted slide as it ships, looked at for words too close in colour to
    // what is behind them. A slide other than the cover is repainted once for them; words the pixels
    // still do not clear are flagged and hold an unattended publish. Template slides are looked at last (ENG-2509).
    await checkSlideReadability().catch((error: unknown) => {
      console.warn('[ai-reference-carousel] slide readability check failed', { runId: params.runId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    })
    // ENG-2133 — every painted slide's headline as measured, against its STYLE reference and the deck: a slide
    // set much smaller is repainted once for it; one still small is flagged for review.
    await checkSlideTypeSize().catch((error: unknown) => {
      console.warn('[ai-reference-carousel] slide type size check failed', { runId: params.runId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    })
    // ENG-2207 review — the repaints above can set painted siblings larger: a template slide left under 85% of
    // their median again gets a second match, by the same rules and headroom.
    await matchTemplateHeadlinesToPaint(2).catch((error: unknown) => {
      console.warn('[ai-reference-carousel] template headline second match failed', { runId: params.runId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    })
    // ENG-2509 — last, so what is looked at is what ships: every template slide over its photo, looked at for words hard to
    // read; one solid-panel fix for those, else flagged.
    await checkTemplateReadability().catch((error: unknown) => {
      console.warn('[ai-reference-carousel] template readability check failed', { runId: params.runId, error: error instanceof Error ? error.message.slice(0, 200) : String(error) })
    })
    paintingMs = Date.now() - paintingStartedAt
    await paintProgress.close()
  } catch (error) {
    await paintProgress.close()
    return failSetup(error)
  } finally {
    // Bounded (5 s) and never throws: a worker that never answered is abandoned, not awaited.
    await ocr?.terminate()
  }

  const rendered = urls.filter(Boolean).length
  // Every path that reaches here went through the slide loop, which is planned first; the setup
  // catch above returns. Stated, so the record never carries a null plan.
  if (!slidePlan && !deckRecord) throw new Error('ai_reference render reached completion without a slide plan')
  const plannedSlides = slidePlan
  const complete = rendered === context.input.slides.length
  // A slide's asset code, read off the slide this render painted, or off a kept slide's own record.
  const slidesCarrying = (code: string): number[] => context.input.slides
    .filter((slide, index) => (repaintSource && !repaintSource.positions.has(slide.position)
      ? Array.isArray(slideMetadata[index]?.reason_codes) && (slideMetadata[index].reason_codes as string[]).includes(code)
      : slide.asset?.reasonCodes?.includes(code) === true))
    .map((slide) => slide.position)
  // ENG-2061 — a slide whose picture note could not be followed says so on its review line.
  for (const [position, note] of slideNotes) {
    const index = context.input.slides.findIndex((slide) => slide.position === position)
    const record = slideMetadata[index]
    if (!record || photoNoteFollowed(record, note)) continue
    const codes = Array.isArray(record.reason_codes) ? record.reason_codes as string[] : []
    slideMetadata[index] = { ...record, reason_codes: Array.from(new Set([...codes, PHOTO_NOTE_NOT_FOLLOWED_CODE])) }
  }
  // ENG-2446 — a likeness drawn from the person's real photo that shipped as that drawing is not held (Andre, 27 Nov).
  liftDrawnFromPhotoHolds(slideMetadata, context.input.slides, drawnFromPhotoSlides)
  // ENG-712 — the summary says what the per-slide text gate found, so the publish gate and the QA
  // panel can read it without opening every slide: pending only while some slide is unmeasured,
  // inside only when every painted slide measured inside, outside when any word left the area.
  const slideReasonCodes = new Set(slideMetadata.flatMap((slideRecord) =>
    Array.isArray(slideRecord?.reason_codes) ? slideRecord.reason_codes as string[] : [],
  ))
  // ENG-1377 — every template slide is an end card the template drew on purpose after its word check.
  const templateSlides = slideMetadata.filter((slideRecord) => slideRecord?.model === 'html')
  const onlyEndCardTemplates = templateSlides.length > 0 && templateSlides.every((slideRecord) =>
    Array.isArray(slideRecord.reason_codes) && (slideRecord.reason_codes as string[]).includes(END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE))
  const final = await completeCarouselRenderVariant({
    client: params.serviceClient,
    variantId: variant.id,
    status: complete ? 'needs_review' : 'failed',
    // ENG-454 — POSITION-ALIGNED, so a failed slide leaves a gap rather than shifting the rest up.
    //
    // This was `urls.filter(Boolean)`, which compacted the array. Proven on prod variant 52c13615
    // (slides 1, 2 and 5 failed): `image_urls[0]` was slide-3.png and `[1]` was slide-4.png. Two
    // slides rendered fine and neither appeared where it belonged, because every consumer pairs by
    // index — `ContentDetailPanel` does `variant.imageUrls[index]`, and the regenerate-slide route
    // does `result.imageUrls[slideIndex]`. That is why a failed render "reads as a styling bug":
    // the pictures were not missing, they were in the wrong places.
    //
    // `select_content_render_variant` already documents this contract and depends on it — its
    // `invalid_url_count` guard looks for exactly these '' entries and could never fire while they
    // were being deleted before the row was written. One change repairs both.
    imageUrls: urls,
    model: models.size === 1 ? [...models][0] : models.size > 1 ? 'mixed' : null,
    qaSnapshot: {
      version: 1,
      status: complete ? 'needs_review' : 'failed',
      renderedCount: rendered,
      expectedCount: context.input.slides.length,
      reasonCodes: complete
        ? [
            // ENG-2229 — the deck layout's words are all the compositor's: nothing was painted.
            deckRecord ? 'compositor_words' : 'ai_generated_whole_slide',
            ...DECK_SUMMARY_CODES.filter((code) => slideReasonCodes.has(code)),
            ...(slideReasonCodes.has('exact_copy_ocr_pending') ? ['exact_copy_ocr_pending'] : []),
            ...(slideReasonCodes.has('text_outside_safe_area') ? ['text_outside_safe_area'] : []),
            ...(slideReasonCodes.has('text_inside_margin') ? ['text_inside_margin'] : []),
            ...(slideReasonCodes.has('text_inside_safe_area')
              && !slideReasonCodes.has('exact_copy_ocr_pending')
              && !slideReasonCodes.has('text_inside_margin')
              ? ['text_inside_safe_area']
              : []),
            // ENG-615 — surfaced at the SUMMARY level (not only per-slide) so the QA panel and the
            // publish gate can see the variant carries a template-rendered slide. Deliberately NOT a
            // hard-blocker: a fallback slide is a valid, shippable slide — the piece completing was
            // the point — it just looks like the template rather than the AI whole-slide.
            //
            // ⚠ Keyed on `models.has('html')`, NOT on `fallbackLayoutMetrics`. `models` gains 'html'
            // the moment a fallback composite uploads; the clean background is a SEPARATE, cosmetic
            // upload for the Canva export. Keying the safety signal on the background would let a
            // transient bg-upload failure drop 'html_fallback' from the summary and auto-publish an
            // unreviewed template slide — the exact thing the routine hold exists to stop.
            //
            // ENG-1377 — except when every template slide is an end card drawn that way ON PURPOSE (its
            // paint failed the word check): its fixed line is set exactly, so it names its own code and
            // holds nothing. A template slide with no record of why still says html_fallback.
            ...(models.has('html') && !onlyEndCardTemplates ? ['html_fallback'] : []),
            ...(slideReasonCodes.has(END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE) ? [END_CARD_TEMPLATE_AFTER_WORD_CHECK_CODE] : []),
            ...Array.from(new Set(manifests.flatMap(carouselBrandIsolationReasonCodes))),
            // ENG-720 — a refused or unchecked named-person picture is a review note on the piece.
            // ENG-720 / ENG-722 — a refused, unchecked or never-drawn content picture is a review
            // note on the piece: the one set the slide records are lifted from.
            ...[...CONTENT_ASSET_REVIEW_CODES].filter((code) => slideReasonCodes.has(code)),
            // ENG-889 — the painted slides' look and words, lifted so the chat and the panel see them.
            // ENG-2233 review — a code on both lists (the named-subject note) is lifted once.
            ...PAINTED_SLIDE_REVIEW_CODES.filter((code) => slideReasonCodes.has(code) && !CONTENT_ASSET_REVIEW_CODES.has(code)),
            // ENG-891 — a photo that could not go in its window, or never passed the desk.
            ...PHOTO_WINDOW_SUMMARY_CODES.filter((code) => slideReasonCodes.has(code) && !CONTENT_ASSET_REVIEW_CODES.has(code)),
            // ENG-1731 review — a template slide whose words were fitted to its box, lifted as the
            // html loop's snapshot raises them.
            ...[COPY_FIT_FALLBACK_USED_CODE, 'operator_words_kept_over_box', COPY_FIT_BELOW_THRESHOLD_CODE, HEADLINE_OVER_CONTENT_CODE, UNDRAWABLE_SCRIPT_CODE, SECONDARY_BODY_SHORTENED_CODE, 'cover_headline_cut'].filter((code) => slideReasonCodes.has(code)),
          ]
        : ['missing_rendered_slide', 'ai_reference_render_failed'],
      // ENG-856 — the text-only slides by name, so the chat can say which had no suitable photo.
      // ENG-889 — and the slides that lost their picture or their exact words, by name too.
      safeSummary: withTextOnlyNote(
        complete
          ? deckRecord
            ? 'Deck-layout slides rendered: every word set by the compositor at one size. Compare visually before selecting.'
            : 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.'
          : `AI-reference render produced ${rendered}/${context.input.slides.length} slides.`,
        [
          noRealPhotoTextOnlyNote(slidesCarrying(NO_REAL_PHOTO_TEXT_ONLY_CODE), Boolean(context.noIllustrationsLessonIds?.length)),
          // ENG-917 — the "no illustrations" slides painted as artwork anyway, by name and why.
          noRealPhotoArtworkNote(slidesCarrying(NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE), 'unattended'),
          noRealPhotoArtworkNote(slidesCarrying(NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE), 'operator'),
          paintedSlideReviewNote({
            styleTextOnly: slidePositionsWith(slideMetadata, STYLE_TEXT_ONLY_SLIDE_CODE),
            paintedTextMismatch: slidePositionsWith(slideMetadata, PAINTED_TEXT_MISMATCH_CODE),
            personWithoutSource: slidePositionsWith(slideMetadata, PAINTED_PERSON_WITHOUT_SOURCE_CODE),
            artworkReadsAsPhoto: slidePositionsWith(slideMetadata, PAINTED_ARTWORK_READS_AS_PHOTO_CODE),
            repeatsCoverSubject: slidePositionsWith(slideMetadata, ARTWORK_REPEATS_COVER_SUBJECT_CODE),
            repeatsOtherSlide: slidePositionsWith(slideMetadata, ARTWORK_REPEATS_OTHER_SLIDE_CODE),
            offCopy: slidePositionsWith(slideMetadata, ARTWORK_OFF_COPY_CODE),
            windowShort: slidePositionsWith(slideMetadata, PHOTO_WINDOW_CODES.short),
            photorealTextOnly: slidePositionsWith(slideMetadata, PAINTED_PHOTOREAL_TEXT_ONLY_CODE),
            photorealPeopleOrSigns: slidePositionsWith(slideMetadata, PAINTED_PHOTOREAL_PEOPLE_OR_SIGNS_CODE),
            pictureUnchecked: slidePositionsWith(slideMetadata, PAINTED_PICTURE_UNCHECKED_CODE),
            drawnInPhotoCarousel: [...new Set([...slidePositionsWith(slideMetadata, DRAWN_IN_PHOTO_CAROUSEL_CODE), ...slidePositionsWith(slideMetadata, LANDMARK_DRAWN_AMONG_PHOTOS_CODE)])].sort((a, b) => a - b),
          }),
        ].filter(Boolean).join(' ') || undefined,
      ),
      slides: slideMetadata,
    },
    renderMetadata: {
      renderer: 'ai_reference',
      version: 1,
      prompt_version: promptVersion,
      // ENG-1547 — the style choice this version was painted in (null: the kit's look).
      paintedStyleChoice: context.paintedStyleChoice ?? null,
      generation_strategy: referenceMode === 'raw' ? 'raw_reference_first' : 'structured_reference',
      guidance_mode: referenceMode,
      ...(referenceMode === 'structured' ? { typography_mode: typographyMode } : {}),
      width: WIDTH,
      height: HEIGHT,
      expected_count: context.input.slides.length,
      // ENG-761 — the operator's ask about the pictures, on the durable record.
      photo_policy: context.photoPolicy ?? null,
      // ENG-856 — and whether they said "no illustrations".
      no_illustrations: context.noIllustrations === true,
      // ENG-981 — or whether the client's photo-only lessons switched it on, and which.
      ...(context.noIllustrationsLessonIds?.length ? { no_illustrations_lessons: context.noIllustrationsLessonIds } : {}),
      // ENG-917 (review round 1) — the stored copy this render was painted from, so a later repaint of
      // some of its slides can refuse once the copy has been edited (its kept slides would be stale).
      copy_fingerprint: carouselCopyFingerprint(context.carouselCopy),
      // ENG-917 — the "no illustrations" slides painted as artwork anyway, and who allowed it.
      ...(context.noPhotoArtwork ? { no_photo_artwork: context.noPhotoArtwork } : {}),
      // ENG-917 — a repaint of named slides: which render the others were kept from.
      // ENG-976 — and, when slides were added, which of its slides each slide of this deck kept.
      ...(repaintSource ? {
        repaint_of: {
          variant_id: repaintSource.variantId,
          positions: [...repaintSource.positions].sort((a, b) => a - b),
          artwork: params.repaint?.artwork === true,
          ...(params.repaint?.added ? { kept_from: repaintSource.keptFrom } : {}),
          ...(params.repaint?.avoidRedonePhotos && (!Array.isArray(params.repaint.avoidRedonePhotos) || params.repaint.avoidRedonePhotos.length > 0) ? { different_picture: true } : {}),
          ...(Array.isArray(params.repaint?.avoidRedonePhotos) ? { different_picture_positions: [...params.repaint.avoidRedonePhotos] } : {}),
        },
      } : {}),
      style_reference_asset_ids: context.styleReferenceAssetIds,
      reference_policy: referenceMode === 'raw'
        ? 'raw_style_content_workspace_logo_brand_isolated'
        : 'layout_style_content_workspace_logo_max_4_brand_isolated',
      brand_isolation_policy: 'template_logo_slot_only_workspace_logo_artwork_v1',
      content_reference_policy: 'reuse_resolved_real_or_ai_asset',
      // ENG-615 — only the slides that fell back to the template. The Canva export reads
      // `layout_metrics[position].backgroundUrl` and prefers this clean plate over the flattened
      // composite, so a template slide is not double-texted on export.
      ...(fallbackLayoutMetrics.length > 0 ? { layout_metrics: fallbackLayoutMetrics } : {}),
      // ENG-409 — the subject/event contract and the per-position photo decision. The HTML renderer
      // writes these through `saveSlideUrls`, which this path does not call; without them an
      // ai_reference variant exports by array position, which is the bug the manifest exists to end.
      // ENG-889 — the deck's entity classification the requirements were read with.
      ...(context.subjectEntityClassification ? { entity_classification: context.subjectEntityClassification } : {}),
      subject_requirements: context.subjectRequirements.map((requirement) => ({
        position: requirement.position,
        kind: requirement.kind,
        protected_entities: requirement.protectedEntities,
        // ENG-889 — the confirmed people (the figure ban) and the might-be-people (the photo gate).
        person_entities: requirement.personEntities ?? [],
        identity_entities: requirement.identityEntities ?? [],
        requires_exact_event: requirement.requiresExactEvent,
        event_label: requirement.eventLabel,
        reason_codes: requirement.reasonCodes,
      })),
      semantic_image_assignments: serializeCarouselSemanticAssignments(context.semanticAssignments),
      image_matcher: {
        model: context.imageMatch.model,
        status: context.imageMatch.status,
        error: context.imageMatch.error,
        gate_results: context.imageMatch.gateResults,
        // ENG-848 — the web photos' own call, when the source photos' scores were reused.
        ...(context.imageMatch.webPhotoMatch ? { web_photo_match: context.imageMatch.webPhotoMatch } : {}),
      },
      // ENG-2229 — a deck-layout version painted nothing: its sizes and each slide's layers instead of a ladder.
      ...(deckRecord || !plannedSlides
        ? { layout: 'deck', deck_layout: deckRecord }
        : {
            generation_tool: 'generateGraphicImage',
            requested_model: requestedModel,
            provider_ladder: requestedModel !== 'auto'
              ? [requestedModel, ...plannedSlides.fallbackModels]
              : AUTO_GRAPHIC_LADDER,
            concurrency: CAROUSEL_AI_PAINT_CONCURRENCY,
            per_slide_budget_ms: plannedSlides.budgetMs,
          }),
      // ENG-1501 — the deck's repeat check: what it found, what was repainted, and what it found after.
      ...(pictureRepeatsRecord ? { picture_repeats: pictureRepeatsRecord } : {}),
      ...(picturePlanRecord ? { picture_plan: picturePlanRecord } : {}),
      ...(styleSetRecord ? { style_set_pictures: styleSetRecord } : {}),
      // ENG-2207 — why no template slide's headline was matched to the painted ones, when the pass stood down.
      ...(templateHeadlineMatchRecord ? { template_headline_match: templateHeadlineMatchRecord } : {}),
      // ENG-616 — `provider_ladder` above is the ladder each slide was given, in order: the
      // requested model and, when the window had room for one, its availability fallback;
      // `fell_back_from` on a slide says whether that rung was reached. `provider_window_ms` is the
      // window the plan was made on — what the caller's deadline left, capped at 240 s — or null
      // when the caller gave no deadline (the nominal plan, no fallback).
      provider_window_ms: providerWindowMs ?? null,
      // ENG-722 — the stage in front of the painter: what it was given, what it drew, what it
      // skipped, and what it cost — beside what the whole context load (brand, search, matcher,
      // photos AND pictures) cost. The next starved deck names its cause.
      ...contentStageRecord(context.contentStage, contextLoadMs),
      // ENG-806 — start, finish and where the time went; per slide it is `slides[].timing_ms`.
      timings: timingsRecord(),
      // ENG-889 — the constants every raw prompt carried, and whether slides 2..n had the anchor.
      ...(deckConstants ? { deck_constants: deckConstants } : {}),
      ...(deckAnchor ? { deck_anchor: deckAnchor } : {}),
      // ENG-891 — the photo desk (search, checks) and each slide's photo mode; per slide the photo's
      // record is `slides[].photo_desk` and the window's `slides[].photo_window`.
      ...(context.photoDesk ? { photo_desk: context.photoDesk } : {}),
      // ENG-2326 — a product brand's deck: which slides show its own product, from which photo and why, and the found
      // photos left off.
      ...(context.brandProduct ? { brand_product_pictures: context.brandProduct.record } : {}),
      ...(photoDeckRecord ? { photo_windows: photoDeckRecord } : {}),
      slides: slideMetadata,
    },
  })

  return {
    ok: complete,
    rendered,
    total: context.input.slides.length,
    // ENG-454 — POSITION-ALIGNED, so a failed slide leaves a gap rather than shifting the rest up.
    //
    // This was `urls.filter(Boolean)`, which compacted the array. Proven on prod variant 52c13615
    // (slides 1, 2 and 5 failed): `image_urls[0]` was slide-3.png and `[1]` was slide-4.png. Two
    // slides rendered fine and neither appeared where it belonged, because every consumer pairs by
    // index — `ContentDetailPanel` does `variant.imageUrls[index]`, and the regenerate-slide route
    // does `result.imageUrls[slideIndex]`. That is why a failed render "reads as a styling bug":
    // the pictures were not missing, they were in the wrong places.
    //
    // `select_content_render_variant` already documents this contract and depends on it — its
    // `invalid_url_count` guard looks for exactly these '' entries and could never fire while they
    // were being deleted before the row was written. One change repairs both.
    imageUrls: urls,
    variant: final,
    ...(!complete ? { error: `AI-reference render produced ${rendered}/${context.input.slides.length} slides` } : {}),
  }
}
