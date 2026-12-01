import { AI_IMAGE_LABEL_FAILED_CODE, AI_PERSON_LIKENESS_CODE, AI_PICTURE_NAMED_SUBJECT_CODE, PICTURE_NOTE_PERSON_UNCONFIRMED_CODE, NO_MADE_UP_ARTWORK, NO_PHOTO_NO_INVENTED_WRITING, NO_PHOTO_STORY_SUBJECT, PERSON_SKETCH_RULE, personLikenessNames, personLikenessRule, REQUESTED_PERSON_SKETCH_CODE } from '@/lib/content/no-photo-picture-subject'
import { MAX_VIDEO_STILLS, MAX_VIDEO_STILLS_FOR_PANELS, videoStillsForDeck, youtubeVideoSource, type VideoStill } from '@/lib/content/source-video-stills'
import { composedSlideLabelAvoid, likenessLabelApplies, photoStyleLabelApplies, stampAiImageLabel } from '@/lib/content/ai-image-label'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  composeSatoriCarouselSlide,
  layoutSatoriSlideGeometry,
  layoutSatoriSlideText,
  legibilityTreatmentsFor,
  measureSatoriSlideText,
  TEXT_BLOCK_GAP_PX,
  textBlocksOverlap,
  type PaintedTextBlock,
  resolveArchetypeRenderTheme,
  type ComposeSatoriSlideParams,
  type ComposeSatoriSlideResult,
  type SatoriSlideMetrics,
  CAROUSEL_BODY_TEXT_DEFAULTS,
} from '@/lib/content/carousel-satori-compositor'
import { measureLineWidth } from '@/lib/content/text-metrics'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'
import { applyPhotoTreatment, measurePhotoTreatment, takesReferenceTint, type CarouselPhotoTreatment } from '@/lib/content/carousel-photo-treatment'
import { loadWorkspaceLessons, realPhotosOnlyLessons, visualLessonsFor, type LessonsLoad } from '@/lib/learning/lessons'
import { carouselPhotoAsk, photoPolicyAfterLatestAsk, photoPolicyIsIllustrations, photoPolicyPlacesPhotos, readFormatIntent, type CarouselPhotoPolicy } from '@/lib/content/format-intent'
import { headlineOptionPair, outsidePhotosRuledOut, readOwnCopyArticle } from '@/lib/content/own-copy'
import { readOperatorBrief } from '@/lib/content/operator-brief'
import { withPhotoAskPictureBoxes } from '@/lib/content/carousel-photo-ask-layout'
import sharp from 'sharp'
import {
  createReferencePrewarm,
  generateGraphicImage,
  MAX_REFERENCES,
  type GraphicModel,
  type ReferencePrewarm,
} from '@/lib/ai/generate-graphic-image'
import {
  painterStyleReferenceUrls,
  referencePrewarmTimings,
  type CarouselPhotoSearchWindow,
  type CarouselSourcePhotosWindow,
} from '@/lib/content/carousel-reference-prewarm'
import { FIGURE_CHECK_MIN_TIMEOUT_MS, checkGeneratedFigure, type GeneratedFigureCheck } from '@/lib/content/generated-figure-check'
import { findRepeatedCarouselPictures, photographicPictureFindings, probeCarouselSlideMedia, type CarouselSlideMediaProbe } from '@/lib/content/extract-carousel-media-layer'
import { CAROUSEL_AI_MAX_CONCURRENCY, CAROUSEL_STORY_PICTURE_SETTINGS, carouselContentStagePlan, type CarouselAiReferenceMode, type CarouselContentStagePlan } from '@/lib/content/carousel-ai-models'
import { FALLBACK_RUNG_RESERVE_MS } from '@/lib/ai/graphic-ladder-limits'
import { AI_PERSON_LIKENESS_REFUSED_CODE, likenessRefusal, likenessRefusedWhy, likenessSecondModel, LIKENESS_SECOND_MODEL_USAGE_TAG, type LikenessModelFallback } from '@/lib/ai/likeness-second-model'
import { isSeedreamConfigured } from '@/lib/ai/seedream'
import { describeGraphicFailure, pictureFailureReasonCode, pictureFailureRecord } from '@/lib/ai/image-failure-class'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { identityForPieceStyle, isChatReferenceChoice, readRawStyleChoice } from '@/lib/brand/style-choice'
import type { BrandIdentity } from '@/lib/brand/brand-identity'
import {
  loadSelectedStyleReferenceUrls,
  loadSelectedStyleReferences,
  referenceSlideHasPictureBox,
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceLedStyleProfile,
} from '@/lib/content/carousel-style-profile'
import { paintedSampleAssetIds } from '@/lib/content/carousel-style-reference-clean'
import { sanitizeAdHocReferencePaths } from '@/lib/workspace/workspace-references'
import { loadWorkspaceFont, type WorkspaceResolvedFont } from '@/lib/brand/workspace-font'
import { onContentEdited } from '@/lib/compliance/gate'
import {
  headingFontRequestForCategory,
  loadApprovedCarouselFont,
} from '@/lib/content/carousel-font-registry'
import {
  carouselSlideKindForPosition,
  evaluateCarouselCopyFit,
  fitCarouselCopyWithFallback,
  shortenCarouselCopyToFit,
  type CarouselCopyFitFallbackResult,
  type CarouselFallbackCopy,
  type CarouselCopyShortening,
  fitCarouselSecondaryCopy,
  carouselCopyBlockingReasons,
  hasHardCarouselCopyFailure,
  normalizeCarouselCopyForSlots,
  resolveCarouselCopySlots,
  resolveCarouselTextMode,
  rewriteCarouselCopyRemembering,
  isCarouselMeaningReason,
  isCoverMeaningReason,
  acceptsCoverCaveatRepair,
  closingTakeawayRepairRefusal,
  coverCaveatCut,
  coverHeadlineIsCaveat,
  coverWordsFitButBoxDoesNot,
  evaluateCarouselCopyContract,
  finalStorySlidePosition,
  carouselWordCount,
  drawnCopyKeepsQuotation,
  holdsQuotation,
  type CarouselResolvedCopySlots,
  END_CARD_NARRATIVE_JOB,
  type CopyFitRefusalMemory,
  type CarouselCopyFitReason,
} from '@/lib/content/carousel-copy-fit'
import {
  carouselSourceNames,
  isCarouselEndCardSlide,
  readCarouselCopyMeaning,
  readOperatorWordFields,
  OPERATOR_WORDS_FIELDS,
  type CarouselCopyMeaningPolicy,
  type OperatorWordsField,
} from '@/lib/content/carousel-copy-meaning'
import { buildCarouselVoiceBlock } from '@/lib/lens/carousel-voice-block'
import {
  carouselSafeAreaReasonCodes,
  type CarouselSafeAreaAudit,
  type CarouselTextPlacement,
} from '@/lib/content/carousel-safe-area-audit'
import {
  CAROUSEL_PROTECTED_OVERLAP_TOLERANCE,
  carouselBoxInside,
  carouselBoxesOverlap,
  RENDERER_SHRINK_FLOOR,
  resolveCarouselSafeAreaContract,
  type CarouselProtectedRegion,
  type CarouselSafeAreaContract,
} from '@/lib/content/carousel-safe-areas'
import {
  buildCarouselQaSnapshot,
  NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE,
  NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE,
  NO_ILLUSTRATIONS_TEXT_CARD_CODE,
  NO_REAL_PHOTO_TEXT_ONLY_CODE,
  ILLUSTRATIONS_BY_REQUEST_CODE,
  PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE,
  noPhotoPictureRegister,
  landmarkDrawnAmongPhotos,
  LANDMARK_DRAWN_AMONG_PHOTOS_CODE,
  LANDMARK_DRAWN_CODE,
  type NoPhotoArtworkBy,
  type NoPhotoPictureRegister,
  summarizeCarouselQa,
  type CarouselQaSnapshot,
  type CarouselQaSummary,
} from '@/lib/content/carousel-qa-snapshot'
import {
  assignCarouselImages,
  extendCarouselImageMatch,
  assignmentsShown,
  settlePagePortraits,
  matchCarouselImages,
  MIN_IMAGE_MATCH_SCORE,
  type CarouselSlideImageScore,
  type CarouselImageAssignment,
  type CarouselImageCandidate,
  type CarouselImageMatchResult,
  type CarouselImageMatchSlide,
} from '@/lib/content/carousel-image-matcher'
import {
  CAROUSEL_ASPECT_RATIO,
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
  personLikenessOf,
  type CarouselRenderInput,
  type CarouselFontProvenance,
  type CarouselRenderSlide,
  type CarouselRenderTheme,
  type CarouselSlideKind,
  type PhotoStylePictureCheck,
} from '@/lib/content/carousel-render-contract'
import { applyManualColorOverrides, referenceBrandColours, resolveCarouselTheme } from '@/lib/content/carousel-theme'
import {
  resolveCarouselReferenceEntry,
  resolveCarouselStyleProfile,
  type CarouselArchetypeRole,
  type CarouselNormalizedBox,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import {
  discoverPerplexityVisualSources,
  type PerplexityVisualSearchResult,
} from '@/lib/content/perplexity-visual-search'
import {
  carouselSubjectCandidatePhrases,
  deriveCarouselSubjectRequirements,
  NAMED_PERSON_PAGE_PORTRAIT,
  NAMED_PERSON_PORTRAIT,
  OPERATOR_PHOTO_ID_PREFIX,
  PERSON_NAMED_BY_SHORT_NAME,
  PHOTO_FROM_ANOTHER_OCCASION,
  VERIFIED_SOURCE_IMAGE_ID_PREFIX,
  withPictureNotePeople,
  identityNames,
  pictureNotePhrases,
  redactProtectedPersonNames,
  requestedLikenessNames,
  unconfirmedNoteNames,
  wordsLikenessNames,
  SOURCE_VIDEO_FRAME_UNCONFIRMED,
  SOURCE_VIDEO_STILL_ID_PREFIX,
  isSourceVideoStillCandidate,
  type CarouselEntityKinds,
  type CarouselSubjectKind,
  type CarouselSubjectRequirement,
} from '@/lib/content/carousel-subject-requirement'
import { classifyCarouselEntities, type CarouselEntityClassification } from '@/lib/content/carousel-entity-classifier'
import { applyPictureBriefs, planCarouselPictureBriefs, type PictureBrief, type PictureBriefResult } from '@/lib/content/carousel-picture-brief'
import { landmarksNamedIn } from '@/lib/content/carousel-landmarks'
import {
  inspectCarouselSemanticAssignments,
  replayAssignedPhoto,
  serializeCarouselSemanticAssignments,
  type CarouselSemanticAssignmentRecord,
} from '@/lib/content/carousel-semantic-assignment'
import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'
import {
  assignWithPhotoDesk,
  offDeskPairsWithoutPersonRefusals,
  slidesWithTheirOwnPhoto,
  dealDeskThenOthers,
  mergeSameScene,
  PHOTO_DESK_SCENE_CHECK_TIMEOUT_MS,
  separateRepeatedScenes,
  candidatesOfTakenPhotos,
  checkPhotoForSlide,
  duplicatePhotoGroups,
  PHOTO_DESK_NO_PHOTO_ARTWORK,
  photoUrlKey,
  pickExtraPanelPhotos,
  pickRunnerUps,
  type ExtraPanelTrace,
  placedPhotoOutlet,
  placedPhotoRecord,
  type CandidatePhotoMeasurement,
  type PhotoDeskRecord,
  photoFitsWindow,
} from '@/lib/content/carousel-photo-desk'
import { FIX_MAX_PHOTOS, googlePhotoFates, runPhotoDeskSearch, type GooglePhotoTrace, type PhotoDeskSearchAgain, type PhotoDeskSearchResult } from '@/lib/content/carousel-photo-desk-search'
import { createPhotoExtender, PHOTO_FIX_REASON_CODES, pickFixablePhotos, withPhotosCleaned } from '@/lib/content/carousel-photo-fix'
import { findLikenessReferences, referencesFromPool, type LikenessPhoto } from '@/lib/content/carousel-likeness-reference'
import { slidePhotoRequestsFor } from '@/lib/content/carousel-slide-photo-request'
import { carouselSetHasPhotoSpot, isUsablePhotoSpace, photoWindowSizes } from '@/lib/content/carousel-photo-spots'
import { readRoutedPhotoSpots } from '@/lib/content/carousel-photo-window-render'
import { spotScrimsPx, type ReferenceScrim } from '@/lib/content/carousel-photo-full-bleed'
import { allowPhotoExtension, withPhotoExtender, type NormalizedBox, type PersonKeepBox } from '@/lib/content/carousel-photo-window'
import { primarySourcePhotoRow, resolveSourceImageUrls, type ResolvedSourceImage } from '@/lib/content/source-image'
import { fetchUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import { normalizeSources } from '@/lib/content/sources'
import { coverScopeAfterRender } from '@/lib/content/cover-scope'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import {
  BRAND_PRODUCT_CANDIDATE_ID,
  BRAND_PRODUCT_NOT_SHOWN_CODE,
  BRAND_PRODUCT_PHOTO_CODE,
  CLOSING_WITHOUT_PRODUCT_CODE,
  OTHER_PRODUCT_PHOTO_DROPPED_CODE,
  brandProductAsset,
  brandProductDeckNote,
  brandProductDrawNote,
  brandProductNoProductNote,
  brandProductOf,
  checkFoundPhotosForOtherProducts,
  loadBrandProductPhotos,
  planBrandProductSlides,
  productPhotoUse,
  publicBrandName,
  type BrandProductDeck,
  type BrandProductPhoto,
} from '@/lib/content/brand-product-pictures'
import { writeCarouselCopy } from '@/lib/content/write-carousel-copy'
import { addCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { loadCarouselPhotoViolence } from '@/lib/workspace/carousel-photo-violence'
import { resolveSocialPostMedia } from '@/lib/ingest/social-post-media'
import { runCostAttribution } from '@/lib/costs/attribution'
import type { CostAttribution } from '@/lib/ai/usage-meter'

interface StoredSlide {
  position?: number
  content?: Record<string, unknown>
  source_content?: Record<string, unknown>
  copy_policy?: Record<string, unknown>
}

interface StoredCarouselCopy extends Record<string, unknown> {
  slides?: StoredSlide[]
}

interface RunNews {
  title?: string | null
  search_keyword?: string | null
  summary?: string | null
  /** PR #1254 review, round 3 finding 10 — the closing guards check a takeaway against it. */
  deep_research_article?: string | null
  date?: string | null
  image_scrape_url?: string | null
  sources?: unknown
  /** ENG-994 — an own-copy article (`readOwnCopyArticle`) is the operator's post, not a dated story. */
  source_type?: string | null
  article_detail_json?: unknown
}

/**
 * ENG-1893 — a copied look's stacked photos are read as panels. Staging 4d11f9e9 (5 Nov): three
 * touching photo windows were painted as ONE key block, the window check found 1 of 3 and the slide
 * fell back to a template with an empty box, so the split was switched off (#2311). Now the stack is
 * ONE window to the painter and the check, and its photos are stacked into one picture for it
 * (`stackedPanelPicture`).
 */
export const STACKED_PANEL_SPLIT = true

/**
 * The date badge a slide carries, where its style reference shows one: the story's date. ENG-975 — an
 * exact-copy deck carries none. ENG-994 — nor does a deck written from the operator's own copy: its
 * story "date" is when its research ran (prod 2c305cb7: "October 1, 2026" painted on a founder post,
 * because the style set's layout had a date chip), a date the operator never wrote.
 */
export function carouselSlideDateLabel(params: {
  sourceDate: string | null | undefined
  dateBadge: Parameters<typeof formatCarouselReferenceDate>[1]
  exactCopy: boolean
  /** The deck is written from the operator's own copy (an own-copy article or a pasted draft). */
  ownCopy: boolean
}): string | undefined {
  if (params.exactCopy || params.ownCopy) return undefined
  return formatCarouselReferenceDate(params.sourceDate, params.dateBadge)
}

export function formatCarouselReferenceDate(
  value: string | null | undefined,
  spec: { locale: string; format: 'day_month_year' | 'month_day_year' | 'iso' } | undefined,
): string | undefined {
  if (!value || !spec) return undefined
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00.000Z`)
    : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  if (spec.format === 'iso') return date.toISOString().slice(0, 10)
  const dateOptions: Intl.DateTimeFormatOptions = spec.format === 'month_day_year'
    ? { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }
    : { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
  try {
    return new Intl.DateTimeFormat(spec.locale, dateOptions).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-GB', dateOptions).format(date)
  }
}

export interface HtmlCarouselContext {
  /** ENG-2326 — a product brand's deck with a saved product photo; absent on every other deck. */
  brandProduct?: BrandProductDeck
  input: CarouselRenderInput
  carouselCopy: StoredCarouselCopy
  articleTitle: string
  articleSummary: string
  /**
   * PR #1254 review, round 3 finding 10 — the article the closing guards check a takeaway against:
   * `deep_research_article || summary`, as the deck pass reads it (the summary alone misses facts the
   * takeaway may rightly rest on).
   */
  articleGrounding?: string
  /** ENG-481 round 2 — the brand's voice brief, handed to the copy-fit rewriter. */
  brandVoiceBrief: string | null
  /**
   * ENG-890 — the meaning floors and checks the deck pass held the copy to. The layered render's own
   * fit loop reads the same policy, or it would cut a 5-word cover back to the box's 2 words.
   */
  copyMeaning?: CarouselCopyMeaningPolicy
  researchSourceCount: number
  resolvedRealImageCount: number
  requestedImageCount: number
  imageMatch: CarouselImageMatchResult
  visualSearch: PerplexityVisualSearchResult
  styleReferenceAssetIds: string[]
  /**
   * ENG-1547 — the raw style choice this context was built in (the switch's own, or the run's
   * `style_choice`; null for the kit's look). Stamped on the version it paints, so selecting that
   * version later puts the same choice back on the run (`syncStyleChoiceWithSelection`).
   */
  paintedStyleChoice?: unknown
  /** Signed URLs of chat attachments. Non-empty means they REPLACE the configured style refs. */
  adHocStyleReferenceUrls: string[]
  /** Per-slide subject/event contract (ENG-409), available to search, matching, render and audit. */
  subjectRequirements: CarouselSubjectRequirement[]
  /** ENG-889 — the deck's entity classification the requirements were read with, or why there was none. */
  subjectEntityClassification?: CarouselEntityClassification
  /** ENG-757 — the operator's real-photos ask off the run's intent; absent = today's rules. */
  photoPolicy?: CarouselPhotoPolicy
  /** ENG-856 — the operator said "no illustrations": a slide no real photo covered is text-only. */
  noIllustrations?: true
  /**
   * ENG-981 — `noIllustrations` came from these active workspace lessons (real photos only), not from
   * the operator's ask. Absent when the operator asked, or no lesson did.
   */
  noIllustrationsLessonIds?: string[]
  /**
   * ENG-917 — on a "no illustrations" deck, the slides no real photo covered that were painted as
   * artwork anyway, and who allowed it (an unattended run, or the operator's choice in chat).
   */
  noPhotoArtwork?: { by: NoPhotoArtworkBy; positions: number[] }
  /** Durable per-position photo decision the exports replay instead of re-deriving. */
  semanticAssignments: CarouselSemanticAssignmentRecord[]
  /**
   * Positions whose source footer had to be shortened or dropped to fit its resolved slot
   * (ENG-416). Optional because the export path rebuilds a context without re-fitting copy; an
   * absent array means "not measured here", never "measured and clean".
   */
  sourceLineOverBudgetPositions?: number[]
  /**
   * ENG-722 — what the content-picture stage was given and did, for the render record. Absent on
   * a context that generated nothing (every slide had a real photo, or the export path).
   */
  contentStage?: CarouselContentStageRecord
  /**
   * ENG-808 — the render's references, prepared while the photo search ran. The story pictures
   * already took from it; the whole-slide painter takes from it too. Absent on the export path.
   */
  referencePrewarm?: ReferencePrewarm
  /** ENG-808 — when the photo search (source photos, matcher, web search, fetches) began and ended. */
  photoSearch?: CarouselPhotoSearchWindow
  /**
   * ENG-848 (A1) — when the cited sources' photos began and finished resolving. They start before
   * the brand loads, so the part of them that finished before `photoSearch` began was off the
   * critical path.
   */
  sourcePhotos?: CarouselSourcePhotosWindow
  /**
   * ENG-808 — the brand's style references, signed early for the painter's warm-up. The manifests
   * are built from these SAME URLs so the painter finds its warmed references. Absent when the
   * caller did not ask, the style came from an attachment, or the early signing returned nothing —
   * the manifests then sign them as before.
   */
  signedStyleReferenceUrls?: string[]
  /**
   * ENG-2238 — the asset id of each `signedStyleReferenceUrls` entry, same order: a picture that failed to sign drops
   * out of both, so a URL's picture is named here, never guessed from the selection.
   */
  signedStyleReferenceIds?: string[]
  /**
   * ENG-891 — the photo desk's search and checks, when it ran (the painted path, on a photo ask or a
   * set whose references show photographs). The per-slide record is on each slide's `asset.photoDesk`.
   */
  photoDesk?: PhotoDeskSummary
  /** ENG-891 — the operator asked for real photos (`carouselPhotoAsk`), read by the painter as is. */
  photoAsk?: boolean
}

/** ENG-891 — what the photo desk did for the whole deck, for `render_metadata.photo_desk`. */
export interface PhotoDeskSummary {
  /** `photo_ask`: every picture slide; `photo_spots`: a deck with no photo ask, its photo-spot slides. */
  scope: 'photo_ask' | 'photo_spots'
  /** The slides the desk chose photos for (a photo, or else artwork). */
  desk_slides: number[]
  windows: Record<string, { width: number; height: number; photoSpot: boolean }>
  candidates: number
  measured: number
  /** The picture slides the web and the free libraries were searched for: those the cited photos left uncovered. */
  searched_for: number[]
  /** ENG-977 fix-up — the operator ruled out outside material: nothing was searched, no cited photo used. */
  outside_ruled_out?: true
  web_searches: NonNullable<PerplexityVisualSearchResult['searches']>
  commons: { status: string; queries: string[]; photos: number; error?: string }
  /** ENG-982 — the Openverse search (absent on decks rendered before it). */
  openverse?: { status: string; queries: string[]; photos: number; error?: string }
  /** ENG-982 — each searched slide's library queries (`photoLibraryQueries`). */
  library_queries?: { status: string; by_slide: Record<string, string[]>; error?: string }
  /**
   * ENG-2444 — the Google Images search with the briefs' queries (absent on decks rendered before it): each slide's
   * share (`per_slide`, slide → photos it may take) and what became of every Google photo tried (`fates`).
   */
  google?: {
    status: string
    queries: string[]
    /** The Google photos the pool took. */
    photos: number
    /** Every Google photo the desk tried to download (absent on decks rendered before it). */
    tried?: number
    error?: string
    per_slide?: Record<string, number>
    fates?: ReturnType<typeof googlePhotoFates>
  }
  /**
   * ENG-2444 phase 2c — the social-post round for the bare person slides (absent when it did not run): each post read,
   * and what became of it (`fates`, as Google's).
   */
  social?: NonNullable<PhotoDeskSearchResult['social']> & { fates?: ReturnType<typeof googlePhotoFates> }
  /** ENG-2444 phase 2c — the brand allows game and film violence in carousel photos (absent: refused). */
  violence_allowed?: true
  /** ENG-2444 — each round's matcher trouble (a failed batch, unreadable rows), never hidden by a later round. */
  matcher_errors?: NonNullable<PhotoDeskSearchResult['matcherErrors']>
  /** ENG-2444 — each slide's picture brief, as the desk used it (absent on decks rendered before it). */
  picture_briefs?: {
    status: string
    error?: string
    /** Slides the operator asked about: their brief was not used. */
    set_aside?: number[]
    slides: Array<Pick<PictureBrief, 'position' | 'kind' | 'subject' | 'people' | 'occasion' | 'occasionRequired' | 'queries'>>
  }
  pairs_checked: number
  pairs_passed: number
  duplicate_groups: number
  subject_repeat_penalties: Array<{ position: number; subject: string }>
  /** ENG-1893 — each several-panel desk slide's ask for further photos (`pickExtraPanelPhotos`'s trace). */
  extra_panels?: Record<string, ExtraPanelTrace & { main_asset?: string; panels?: number }>
  /** ENG-921 — the operator asked in chat to search again for these slides (absent otherwise). */
  search_again?: { slides: number[]; subject?: string; excluded_pages: number }
}

export interface CarouselContentStageRecord extends CarouselContentStagePlan {
  /** Pictures the stage was asked to draw. */
  pictures: number
  /** Pictures skipped because the stage had no honest budget left for them. */
  skippedOutOfTime: number
  /** Wall time the stage spent drawing (and checking) pictures. */
  elapsedMs: number
  /** ENG-806 — each picture's own wall time, in the order the stage was given them. */
  pictureMs?: number[]
  /**
   * ENG-808 — of each picture's time, how long its references took to fetch, size and face-scan
   * (the ladder's `referencesMs`), same order as `pictureMs`. Null when the picture was never
   * generated or its ladder threw before reporting.
   */
  pictureReferencesMs?: Array<number | null>
}

export interface RenderHtmlCarouselResult {
  ok: boolean
  skipped?: boolean
  rendered: number
  total: number
  imageUrls: string[]
  decisions?: Array<{
    position: number
    assetType: CarouselRenderSlide['asset']['assetType']
    reasonCode: CarouselRenderSlide['asset']['reasonCode']
    sourceUrl?: string
    credit?: string
    reasonCodes?: string[]
  }>
  qa?: CarouselQaSummary
  qaSnapshot?: CarouselQaSnapshot
  /** Per-slide metrics incl. backgroundUrl/fontsUsed — the variant record must carry these for
   *  the Canva export (U4 reads variant.renderMetadata.layout_metrics). */
  layoutMetrics?: CarouselLayoutMetric[]
  /** ENG-981 — the photo-only lessons this render followed; the variant records them for its replays. */
  noIllustrationsLessonIds?: string[]
  error?: string
}

interface CarouselLayoutMetric {
  position: number
  headingFontLoaded: boolean
  bodyFontLoaded: boolean
  bodyBoldFontLoaded: boolean
  accentFontLoaded: boolean
  headlineSize: number
  supportingSize: number
  fitScale: number
  headlineAnchorOffset: number
  headlineLines: number
  bodyLines: number
  headlineOverflow: boolean
  bodyOverflow: boolean
  slotMetrics?: Record<string, {
    x: number
    y: number
    width: number
    height: number
    lines: number
    overflow: boolean
  }>
  copyFitStatus: 'pass' | 'rewrite_failed' | 'blocked'
  copyFitReasons: CarouselCopyFitReason[]
  copyRewriteAttempts: number
  /** ENG-760 — what the deterministic shortener cut so the slide could ship; the QA snapshot turns each into a review note. */
  copyShortening?: CarouselCopyShortening[]
  /** ENG-760 — the figures the shortening lost, verbatim, for the reviewer. */
  droppedFigures?: string[]
  /** ENG-866 — the slot(s) the copy-fit fallback fitted and how; QA flags it `copy_fit_fallback_used`. */
  copyFitFallback?: CarouselCopyFitFallbackResult['fallback']
  /**
   * ENG-890 review round 2, finding 12 — the words were right and the box too small, so the type was
   * set smaller BY DESIGN (the cover's meaning floor, or the operator's own words). Information, not
   * a fallback: the QA snapshot does not flag it for review.
   */
  setSmallerByDesign?: 'cover' | 'operator_words'
  /**
   * ENG-890 review round 3, findings 7 and 8 — review notes the copy passes left for a human: meaning
   * reasons still standing ("caveat_slide", …) and the operator's unsupported claim. The slide is
   * never blocked for them; the QA snapshot shows each one for review.
   */
  copyReviewNotes?: string[]
  /** ENG-762 (6) — the tint measured on this slide's reference image and applied to its photo. */
  photoTreatment?: CarouselPhotoTreatment
  /** ENG-416 evidence: resolved margins, slot bounds, copy budgets and the geometry verdict. */
  safeArea?: CarouselSafeAreaAudit | null
  safeAreaStatus?: CarouselSafeAreaAudit['status']
  safeAreaReasonCodes?: string[]
  /** Clean text-free background persisted per slide — the Canva export's media layer (plan U4). */
  backgroundUrl?: string
  fontsUsed?: { headline: string | null; body: string | null }
  uploadedFont?: 'used' | 'unusable' | 'absent'
  /** ENG-2204 — the brand's chosen catalogue fonts on this slide (absent when none was chosen). */
  catalogFonts?: { heading: 'used' | 'unusable' | 'absent'; body: 'used' | 'unusable' | 'absent' }
  colorsUsed?: {
    headlineBase: string | null
    headlineEmphasis: string | null
    bodyBase: string | null
  }
  /** ENG-759 — the slots that needed a legibility panel behind them ('headline' | 'body'). */
  legibilityPanels?: string[]
  /**
   * ENG-847 — where the workspace logo was stamped (normalized) and whether it was moved off the
   * text; the Canva export puts the logo layer here so the download matches the posted slide.
   */
  logoStamp?: {
    box: { x: number; y: number; width: number; height: number }
    alignX: 'left' | 'center' | 'right'
    alignY: 'top' | 'center' | 'bottom'
    movedOffText: boolean
    /** ENG-979 follow-up — the logo got a backing plate (it would not read on the slide under it). */
    backingPlate?: { color: string; low_ink_share: number }
  }
  /** ENG-857 — how far (px) the second text block moved to clear the headline's ink. */
  secondaryBodyShiftPx?: number
  /** ENG-857 — two text blocks still overlap after every move the canvas allowed; QA reviews it. */
  textOverlap?: boolean
  /** ENG-2413 — the second text block was too long for its box at its smallest and ends on "…". */
  secondaryBodyShortened?: boolean
  /** ENG-2337 — a word is in a right-to-left script or letter the template cannot draw; QA holds it. */
  undrawableScript?: boolean
  /** ENG-2219 — the headline ran past its box onto something else: what was done (`left` goes to review). */
  headlineClear?: HeadlineClear
}

function workspaceProvenance(font: WorkspaceResolvedFont): CarouselFontProvenance {
  return {
    family: font.family, file: font.file, weight: font.weight, style: font.style,
    source: font.source, selectionSource: font.selectionSource, confidence: font.confidence,
    exact: font.exact, fallbackReason: font.fallbackReason,
    variable: font.variable,
    ...(font.chosen ? { chosen: true } : {}),
  }
}

function bundledProvenance(font: Awaited<ReturnType<typeof loadApprovedCarouselFont>>): CarouselFontProvenance {
  return {
    family: font.family, file: font.file, weight: font.weight, style: 'normal', source: 'bundled',
    selectionSource: 'bundled_fallback', confidence: null, exact: font.matched,
    ...(font.matched ? {} : { fallbackReason: 'approved_bundle_family_substitute' }),
    variable: font.variable,
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * ENG-685 / ENG-686 — the words on a slide are the words the copy pass stored. Nothing here
 * invents text.
 *
 * Until 2026-09-16 two `||` fallbacks did. A missing eyebrow became a label keyed on the slide
 * number ("What happened" / "The receipt" / "Why it matters" / "The takeaway") — and because the
 * writer is never asked for an eyebrow it was never present: 0 of 579 stored slides had one, so
 * the "fallback" was painted on every multi-slide carousel of every workspace, in English on a
 * Malay one. A blank headline became `Update N` — and the only blank headlines that reach this
 * function are blank ON PURPOSE, because the layout forbids a headline
 * (`copy_policy.headline.presence === 'forbidden'`); a required-but-empty headline is a hard
 * copy-gate failure (`headline_required`) and never gets here. Three brand end cards shipped
 * reading "UPDATE 5".
 *
 * A fallback cannot tell "blank on purpose" from "missing", so there is none. The cover keeps the
 * article title: it is the one slide whose headline has always been the story's own, and no
 * stored cover has ever arrived blank.
 */
export function storedSlideCopy(
  content: Record<string, unknown>,
  options: { isCover: boolean; articleTitle?: string | null },
): { eyebrow: string | undefined; headline: string; body: string } {
  const headline = text(content.headline) || (options.isCover ? text(options.articleTitle) : '')
  const body = text(content.body) || text(content.caption) || text(content.description)
  // ENG-2508 — the last step before any slide is drawn: a `"A" / "B"` headline (two options, or an operator's headline and
  // body pasted on one line) is drawn as headline A with B over the body, never as one line with its quotes and slash.
  const pair = headlineOptionPair(headline)
  return {
    eyebrow: text(content.eyebrow) || undefined,
    headline: pair ? pair.headline : headline,
    body: pair ? [...pair.rest, body].filter(Boolean).join('\n') : body,
  }
}

function hasClosingIntent(slide: Pick<CarouselRenderSlide, 'headline' | 'body'>): boolean {
  const copy = `${slide.headline} ${slide.body ?? ''}`.toLocaleLowerCase()
  return /\b(follow|subscribe|save|share|swipe|comment|learn more|read more|visit|sign up|join us)\b/.test(copy)
}

/** ENG-2330 — a closing product slide that carries the product is laid out as a picture slide, never as a closer. */
function asPictureSlide<T extends { styleArchetypeRole?: CarouselRenderSlide['styleArchetypeRole'] }>(slide: T): T {
  return { ...slide, styleArchetypeRole: 'photo_explainer' }
}

export function selectCarouselSlideArchetype(
  profile: CarouselStyleProfile,
  slide: Pick<
    CarouselRenderSlide,
    'position' | 'kind' | 'headline' | 'body' | 'resolvedImageUrl' | 'styleArchetypeRole'
  >,
  totalSlides?: number,
  /** ENG-1972 — the archetype the deck pass wrote this slide's words for (`copy_policy.archetype_id`). */
  deckArchetypeId?: string,
): {
  id: string
  role: CarouselArchetypeRole
  reason: string
} {
  const available = profile.slideArchetypes
  const pick = (role: CarouselArchetypeRole) => available.find((candidate) => candidate.role === role)
  let role: CarouselArchetypeRole
  let reason: string
  const reference = totalSlides === profile.referenceCount
    ? profile.referenceSequence.find((entry) => entry.position === slide.position)
    : undefined
  const referenceArchetype = reference
    ? available.find((candidate) => candidate.id === reference.archetypeId)
    : undefined

  // ENG-1972 (production 884fe8dc, 8 Nov, slide 5) — the deck pass wrote "One last match" for a text
  // layout (its slide 5 maps to no reference slide: the set has no closer), but this position match
  // handed the slide the reference's photo-only layout, which has no headline or body box, and the
  // slot rules then blanked both: the slide shipped with no words. A slide with words keeps the
  // deck pass's layout when the matched reference slide has nowhere to put them.
  const deckArchetype = deckArchetypeId ? available.find((candidate) => candidate.id === deckArchetypeId) : undefined
  const hasWords = Boolean(slide.headline?.trim() || slide.body?.trim())
  const forbidsText = (slots: { headline?: { presence: string }; body?: { presence: string } }) =>
    slots.headline?.presence === 'forbidden' && slots.body?.presence === 'forbidden'
  const referenceHasNoText = Boolean(referenceArchetype && forbidsText({
    headline: reference?.layout?.headlineSlot ?? referenceArchetype.slots.headline,
    body: reference?.layout?.bodySlot ?? referenceArchetype.slots.body,
  }))
  if (
    deckArchetype && hasWords && referenceHasNoText && !forbidsText(deckArchetype.slots)
    && slide.styleArchetypeRole !== 'close_cta' && deckArchetype.id !== referenceArchetype?.id
  ) {
    return { id: deckArchetype.id, role: deckArchetype.role, reason: 'deck_pass_text_layout' }
  }

  // ENG-609 — a slide the copy pass persisted as the brand end card IS the closer, before any
  // position match or word-guessing: `hasClosingIntent` below reads follow/save/share words, which
  // a question like "Staying longer than you planned?" does not contain, and a position match on a
  // two-slide card would hand slide 2 a content archetype.
  if (slide.styleArchetypeRole === 'close_cta' && pick('close_cta')) {
    role = 'close_cta'
    reason = 'brand_end_card'
  } else if (referenceArchetype && (referenceArchetype.mediaMode !== 'none' || !slide.resolvedImageUrl)) {
    role = referenceArchetype.role
    reason = 'reference_position_match'
  } else if (slide.kind === 'cover') {
    role = 'cover'
    reason = 'first_slide'
  } else if (hasClosingIntent(slide) && !slide.resolvedImageUrl && pick('close_cta')) {
    role = 'close_cta'
    reason = 'explicit_closing_intent'
  } else if ((slide.kind === 'receipt' || slide.kind === 'decode') && pick('screenshot_card')) {
    role = 'screenshot_card'
    reason = `${slide.kind}_content`
  } else if (slide.resolvedImageUrl && pick('photo_explainer')) {
    role = 'photo_explainer'
    reason = 'verified_or_generated_media_available'
  } else {
    role = 'text_editorial'
    reason = slide.resolvedImageUrl ? 'no_matching_media_archetype' : 'no_resolved_media'
  }

  const chosen =
    pick(role) ??
    pick(slide.kind === 'cover' ? 'cover' : 'text_editorial') ??
    available[0]
  return {
    id: chosen.id,
    role: chosen.role,
    reason: chosen.role === role ? reason : `fallback_from_${role}`,
  }
}

/**
 * The carousel's source footer: PUBLISHER names, never article headlines.
 *
 * ENG-416. This resolved `name → title → publisher → url`, but production `news.sources` rows carry
 * `source_name` — sampled 17 live rows: 0 had `name`, 0 had `publisher`, 17 had `title`. The chain
 * therefore fell through to `title` on EVERY run and emitted three concatenated headlines, ~190
 * characters, into a footer slot sized for ~45. `source_name` was not in the chain at all.
 *
 * Measured cost (2026-08-30, slide 1 of a live carousel): rendered text reached y=1347 on a 1350px
 * canvas — 2px clearance where 68px is required. The AI whole-slide prompt carried the safe margin
 * explicitly and was simultaneously handed copy that could not fit inside it; it kept the copy.
 *
 * `title` is deliberately NOT a fallback: an article headline is never a source's name, so falling
 * back to it cannot produce a correct answer, only a long wrong one. The host is the right
 * degradation — it still identifies the publisher. The whole line is bounded because this slot's
 * geometry is fixed and a footer that outgrows it is the defect above.
 */
const CAROUSEL_SOURCE_LINE_MAX_CHARS = 120

export function carouselSourceLine(sources: unknown): string {
  if (!Array.isArray(sources)) return ''
  const host = (value: string): string => {
    try {
      return new URL(value).hostname.replace(/^www\./, '')
    } catch {
      return value
    }
  }
  const line = sources
    .map((source) => {
      if (typeof source === 'string') return host(source)
      if (!source || typeof source !== 'object') return ''
      const row = source as Record<string, unknown>
      const named = text(row.source_name) || text(row.publisher) || text(row.name)
      if (named) return named
      const url = text(row.final_url) || text(row.url)
      return url ? host(url) : ''
    })
    .filter(Boolean)
    .slice(0, 3)
    .join(' \u00b7 ')
  return line.length > CAROUSEL_SOURCE_LINE_MAX_CHARS
    ? `${line.slice(0, CAROUSEL_SOURCE_LINE_MAX_CHARS - 1).trimEnd()}\u2026`
    : line
}

async function loadBrandMark(
  workspaceId: string | null,
  serviceClient: SupabaseClient,
): Promise<{ signedUrl: string; storagePath: string } | undefined> {
  if (!workspaceId) return undefined
  try {
    const { data } = await serviceClient
      .from('brand_kit_assets')
      .select('storage_path')
      .eq('client_workspace_id', workspaceId)
      .eq('kind', 'logo')
      .or('is_usable.is.null,is_usable.eq.true')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const storagePath = (data as { storage_path?: string | null } | null)?.storage_path
    if (!storagePath) return undefined
    const { data: signed } = await serviceClient.storage
      .from(BRAND_KIT_BUCKET)
      .createSignedUrl(storagePath, 3600)
    return signed?.signedUrl ? { signedUrl: signed.signedUrl, storagePath } : undefined
  } catch {
    return undefined
  }
}

/**
 * ENG-979 — the logo for this render: the one the operator attached for this piece when the intent
 * names one, else the brand kit's. The operator's ref is re-checked against THIS workspace (the run
 * metadata is client-writable) and signed for the hour the render needs it.
 *
 * An attached logo that can no longer be signed (chat uploads are kept about 24 hours, so a slide
 * redone days later) leaves the slide with NO logo rather than the brand kit's: the operator chose a
 * different mark for this piece, and a redone slide showing another brand's logo beside the deck's
 * would be wrong in a way nobody asked for. The slide's record then says `workspace_logo_missing`.
 */
export async function loadCarouselLogo(
  operatorLogo: string | undefined,
  workspaceId: string | null,
  serviceClient: SupabaseClient,
): Promise<{ signedUrl: string; storagePath?: string; operatorLogo?: true } | undefined> {
  if (!operatorLogo) return loadBrandMark(workspaceId, serviceClient)
  if (!workspaceId) return undefined
  const [ref] = sanitizeAdHocReferencePaths([operatorLogo], workspaceId)
  if (!ref) return undefined
  try {
    const { data } = await serviceClient.storage.from(ref.bucket).createSignedUrl(ref.path, 3600)
    if (!data?.signedUrl) return undefined
    return {
      signedUrl: data.signedUrl,
      // The export's durable identity is a brand-kit path; a chat upload has none (it expires).
      ...(ref.bucket === BRAND_KIT_BUCKET ? { storagePath: ref.path } : {}),
      operatorLogo: true,
    }
  } catch {
    return undefined
  }
}

/**
 * ENG-757 B — sign the operator's own-storage photos for the render. A path that fails to sign is
 * dropped, not thrown: the deck still renders and the slide's reason code says no photo took it.
 */
async function signOperatorPhotos(
  refs: Array<{ bucket: string; path: string }>,
  serviceClient: SupabaseClient,
): Promise<ResolvedSourceImage[]> {
  const rows = await Promise.all(refs.map(async (ref): Promise<ResolvedSourceImage | null> => {
    try {
      const { data } = await serviceClient.storage.from(ref.bucket).createSignedUrl(ref.path, 3600)
      if (!data?.signedUrl) return null
      return {
        imageUrl: data.signedUrl,
        sourceUrl: `${ref.bucket}/${ref.path}`,
        sourceName: 'Operator-supplied photo',
      }
    } catch {
      return null
    }
  }))
  return rows.filter((row): row is ResolvedSourceImage => row !== null)
}

/**
 * ENG-857 — where this slide's text will sit over its story picture, as whole percentages of the
 * picture's height; `'outside'` when every text box lies outside the picture box; undefined when
 * the slide has no measured layout (the prompt then keeps its generic lower-panel line).
 *
 * The picture prompt used to reserve "a lower text panel" whatever the layout said. Torchlight 10's
 * cover sets its title at 52–64% of a full-bleed picture, so the drawing ended in a blank strip
 * right there and the headline ran along the drawing's bottom edge (staging 1f5dfe52, 92e98e46).
 */
export function storyPictureTextBand(
  layout: CarouselReferenceLayout | undefined,
  copy: { headline?: string; body?: string; secondaryBody?: string },
): { top: number; bottom: number } | 'outside' | undefined {
  const media = layout?.mediaBox
  if (!layout || !media) return undefined
  const present = (slot: CarouselTextSlotContract | undefined, text: string | undefined) =>
    slot && slot.presence !== 'forbidden' && (text ?? '').trim() ? slot.box : undefined
  const boxes = [
    present(layout.headlineSlot, copy.headline),
    present(layout.bodySlot, copy.body),
    present(layout.secondaryBodySlot, copy.secondaryBody),
  ].filter((box): box is CarouselNormalizedBox => Boolean(box))
    .filter((box) => box.x < media.x + media.width && media.x < box.x + box.width
      && box.y < media.y + media.height && media.y < box.y + box.height)
  if (boxes.length === 0) return 'outside'
  const toPicture = (y: number) => Math.min(1, Math.max(0, (y - media.y) / media.height))
  // A little air either side: type sits a touch outside its measured box (ascenders, a panel).
  const top = Math.max(0, Math.min(...boxes.map((box) => toPicture(box.y))) - 0.03)
  const bottom = Math.min(1, Math.max(...boxes.map((box) => toPicture(box.y + box.height))) + 0.03)
  return { top: Math.round(top * 100), bottom: Math.round(bottom * 100) }
}

/** ENG-2061 — the picture note's line in both AI picture prompts (illustration and photographic). */
const PICTURE_WANTED_LINE = 'Picture to show (an editor asked for this; it comes before the slide\'s words):'

export function buildAiImagePrompt(params: {
  position: number
  total: number
  articleTitle: string
  headline: string
  body: string
  brandContext: string
  /** ENG-2061 — what the operator asked this slide's picture to show (a "Fix slides" picture note). */
  pictureWanted?: string
  /** ENG-857 — where the slide's text sits over this picture (`storyPictureTextBand`). */
  textBand?: { top: number; bottom: number } | 'outside'
  /**
   * Named people this slide's copy is about. Reaching this function at all means NO verified
   * photograph of them survived the subject gate — so the model is told to depict nobody, and
   * those names are stripped from the copy before it reaches the prompt. (ENG-409)
   */
  protectedPersonNames?: string[]
  /**
   * ENG-720 — the slide IS about a named person, whether or not a name survived `personLikeNames`
   * (an honorific-only entity such as "Tan Sri" classifies as `named_person` and yields no name).
   * Defaults to "a name was given".
   */
  namedPersonSlide?: boolean
  /**
   * ENG-889 — how many STYLE references (the set's own pictures) ride along with the prompt. With
   * any, the picture follows THEIR register and palette; with none, the brand palette alone.
   * Absent reads as some: the caller that knows there are none says so.
   */
  styleReferenceCount?: number
  /** ENG-889 — the one retry after a refused figure: objects and setting only, no people at all. */
  objectsAndSettingOnly?: boolean
  /**
   * ENG-1358 — what the picture is made AS (`noPhotoPictureRegister`): `photographic`, a photo-style
   * picture of the real thing the slide names (ENG-2233), no people or invented writing; absent or `illustration`, ENG-476's artwork.
   */
  register?: NoPhotoPictureRegister
  /**
   * ENG-2233 PR B — the operator asked for the real people to be drawn: this slide's named person may be shown
   * as a hand-drawn sketch (`PERSON_SKETCH_RULE`), named to the model. Illustrations only.
   */
  personSketch?: boolean
  /**
   * ENG-2231 (Andre, 22 Nov) — the slide's words or the editor's note name these real people and no real photo
   * of them was found: the picture shows them (`personLikenessRule`), photo-real in the photographic register,
   * drawn in the deck's style in the illustration one. Their names reach the model; nothing is redacted.
   */
  personLikeness?: string[]
  /** ENG-2326 — a product brand's deck: no other company's product in the picture (`brandProductDeckNote`). */
  brandProductNote?: string
}): string {
  const likenessNames = (params.personLikeness ?? []).filter(Boolean)
  const personSketch = (params.personSketch === true || likenessNames.length > 0) && params.register !== 'photographic'
  const photoRealLikeness = likenessNames.length > 0 && params.register === 'photographic'
  const names = personSketch || photoRealLikeness ? [] : (params.protectedPersonNames ?? []).filter(Boolean)
  const namedPersonSlide = personSketch || photoRealLikeness ? false : params.namedPersonSlide ?? names.length > 0
  const redact = (value: string): string => redactProtectedPersonNames(value, names)
  const hasStyleReferences = (params.styleReferenceCount ?? 1) > 0
  if (params.register === 'photographic') return buildPhotographicImagePrompt({ ...params, redact, namedPersonSlide, hasStyleReferences, likenessNames })
  // ENG-720 — on a named-person slide the ban is on FIGURES, not faces. "No discernible faces"
  // was satisfied, measured, by a faceless silhouette of a man in a suit at a podium, which on a
  // politics story beside the client's own pictures of politicians reads as the named person.
  // ENG-889 round 3 — the objects-only retry on a slide with no confirmed person says "no people at
  // all" (its RETRY line) and nothing about faces or individuals beside it.
  const noPeople = namedPersonSlide || params.objectsAndSettingOnly === true
  const identityPolicy = namedPersonSlide
    ? [
        'This story concerns real, named individuals and no verified photograph of them is available.',
        'Do NOT depict, approximate, reconstruct, or imply the likeness of any real person.',
        'Do NOT depict any human figure at all: no person, silhouette, outline, shadow-shape, crowd,',
        'bust, hand, arm or partial body. A faceless figure is still a figure and is not allowed.',
        'Compose ONLY from the setting, objects, documents, architecture, or an abstract editorial',
        'treatment. Empty chairs, podiums and microphones are fine; nobody stands at them.',
      ]
    : likenessNames.length > 0 && !params.objectsAndSettingOnly
      ? [personLikenessRule(likenessNames, 'drawn')]
    : personSketch && !params.objectsAndSettingOnly
      ? [PERSON_SKETCH_RULE, 'Anyone else in the picture is anonymous and incidental.']
      : params.objectsAndSettingOnly
        ? []
        : ['Do not depict any identifiable real individual.']
  return [
    // ENG-476. A GENERATED image is an illustration, never a photograph.
    //
    // This function only runs when the matcher found no real photograph for the slide, so every
    // image it produces fills a gap in the evidence. Asking for a "photograph" filled that gap with
    // synthetic photorealism: generic AI stock at best, and on prod run b832690f a fabricated scene
    // of a real event showing a green SALOON CAR beneath copy naming a green Ford Ranger.
    //
    // Measured on that slide with one variable changed: the photograph register drew a saloon car
    // twice, the illustration register drew the pickup with the cable coils the story describes. The
    // honest register was also the accurate one — asking for a photograph pushes the model toward a
    // plausible-looking photo and it falls back on generic subjects, while asking for a drawing lets
    // it be literal about a stated fact.
    //
    // The lead REPLACES the old photograph line rather than sitting alongside it. Previously the
    // only non-photographic language lived inside `identityPolicy` below and spoke about PEOPLE, not
    // medium, so the two contradicted and the model arbitrated — which is why one slide came back
    // photorealistic and another as flat silhouettes from this same call.
    //
    // ENG-889 — the medium is ARTWORK in the set's own register, not always flat vector. Forcing
    // "flat vector-style shapes" gave photo-led sets icons and infographic cards (8 A47 rejections
    // on 26–27 Sep named "illustrated/icon-based visuals instead of photography"). The honesty rule
    // above is unchanged: never a picture that passes for a real photograph of a real event.
    `Create a text-free piece of editorial ARTWORK for slide ${params.position} of ${params.total} in a social carousel: an ILLUSTRATION, not a photograph.`,
    // ENG-2233 PR B — real things as drawings: the named product, vehicle, building or place, drawn as it really looks.
    'Show a scene from this slide: the real product, vehicle, building or place its copy names, drawn as it really looks, or the setting, objects or activity it describes, composed',
    'with depth, light and atmosphere. Not a flat icon, pictogram, chart, diagram or infographic card.',
    hasStyleReferences
      ? 'Match the attached STYLE references\' visual register and palette: their medium, texture, colour, framing and mood (for example painterly, collage, textured print, graphic poster or clean illustration). Use icons, charts or infographic cards only if the STYLE references themselves are built from them. When the STYLE references are photographs, interpret the scene as clearly illustrated artwork in their colours and framing.'
      : 'Use the brand palette below in a considered editorial illustration style: painterly, collage, textured print or graphic poster.',
    'Never make it look like a real photograph of a real event: no photorealistic rendering, no lens',
    'effects, no documentary lighting. A reader must recognise it as artwork at a glance.',
    'Do not draw words, letters, numbers, invented logos, watermarks, captions, UI, typography or screenshots; only the drawn subject\'s own real logo or name, where it really is on it.',
    personSketch && !params.objectsAndSettingOnly ? 'No made-up cover, sleeve or poster of an album, book, film, game or magazine, nor a real, named mural.' : NO_MADE_UP_ARTWORK,
    params.objectsAndSettingOnly
      ? 'RETRY — OBJECTS AND SETTING ONLY: the previous picture drew a person. Draw no people at all: no person, figure, silhouette, icon or avatar of a person, crowd, hand or body part. Show only the setting, objects, documents, architecture or place.'
      : '',
    // On a named-person slide no face may exist, so the line must not presuppose one: a prompt
    // that says "keep faces out of the text area" beside "no figure at all" invites the model to
    // arbitrate, and the ENG-476 note below records what arbitration draws.
    // ENG-857 — when the layout says where the text goes, the picture is told THAT band, and to
    // carry the scene to its edges everywhere else, so no blank strip ends the drawing mid-headline.
    params.textBand === 'outside'
      ? 'The slide\'s text sits outside this picture, so fill the whole frame edge to edge: no blank strip, border, frame or empty margin.'
      : params.textBand
        ? `The slide's text will be set over this picture from about ${params.textBand.top}% to ${params.textBand.bottom}% of its height, measured from the top. Keep that band calm and uncluttered, with ${noPeople ? 'the main subject' : 'faces and the main subject'} out of it. Everywhere else, carry the scene right to the picture's edges: no blank strip, border, frame or empty margin.`
        : noPeople
          ? 'Leave useful negative space for a lower HTML/CSS text panel. Keep the main subject out of that lower text area.'
          : 'Leave useful negative space for a lower HTML/CSS text panel. Keep faces and the main subject out of that lower text area.',
    ...identityPolicy,
    `Article: ${redact(params.articleTitle)}`,
    `Slide headline: ${redact(params.headline)}`,
    params.body ? `Slide meaning: ${redact(params.body)}` : '',
    params.pictureWanted ? `${PICTURE_WANTED_LINE} ${redact(params.pictureWanted)}` : '',
    params.brandProductNote ?? '',
    params.brandContext,
  ].filter(Boolean).join('\n')
}

/**
 * ENG-1358 (Andre, 20 Oct) — the story picture of a slide no real photo covered, in the PHOTOGRAPHIC
 * register: a realistic photo look in the STYLE references' light and colour, never a news photo of
 * anything real. It replaces ENG-476's honesty rule with a stricter subject rule rather than a medium
 * rule: no people at all (so the text band never mentions faces), no writing, no places — objects,
 * materials, nature details and close-ups only. The protected names are redacted as on artwork.
 * ENG-2233 (Andre, 22 Nov) — the subject is now the real thing the slide names; still no people or invented
 * writing (`no-photo-picture-subject.ts`).
 */
function buildPhotographicImagePrompt(params: Parameters<typeof buildAiImagePrompt>[0] & {
  redact: (value: string) => string
  namedPersonSlide: boolean
  hasStyleReferences: boolean
  /** ENG-2231 — the real people the picture shows, photo-real (no real photo of them was found). */
  likenessNames: string[]
}): string {
  const { redact } = params
  // ENG-2231 — a likeness: the person the slide or the editor named, photo-real, in place of the no-people rule.
  const likeness = params.likenessNames.length > 0 && !params.objectsAndSettingOnly
  return [
    likeness
      ? `Create a PHOTOGRAPHIC-STYLE image with no invented text for slide ${params.position} of ${params.total} in a social carousel: an AI-made picture with a realistic photographic look, of ${personLikenessNames(params.likenessNames)}.`
      : `Create a PHOTOGRAPHIC-STYLE image with no invented text for slide ${params.position} of ${params.total} in a social carousel: an AI-made picture with a realistic photographic look, of ${NO_PHOTO_STORY_SUBJECT.replace('the VISIBLE COPY', 'this slide')}.`,
    'Compose it with depth, natural light and a gentle focus fall-off: not a flat icon, pictogram, chart, diagram or infographic card.',
    params.hasStyleReferences
      ? 'Match the attached STYLE references\' light, colour, framing and mood, in a realistic photographic finish.'
      : 'Use the brand palette below for its light and colour, in a realistic photographic finish.',
    likeness
      ? personLikenessRule(params.likenessNames, 'photo_real')
      : 'NO PEOPLE AT ALL: no person, face, hand, body part, silhouette, figure, crowd or reflection of one, not even anonymous, at a distance or seen from behind.',
    `${NO_PHOTO_NO_INVENTED_WRITING} No watermarks, UI or screenshots.${likeness ? '' : ` ${NO_MADE_UP_ARTWORK}`}`,
    params.objectsAndSettingOnly
      ? 'RETRY — NOBODY IN IT: the previous picture drew a person. Picture the same subject again with no people at all; if it cannot be shown without people, a close-up of one part of it on a plain background.'
      : '',
    params.namedPersonSlide
      ? 'This story concerns real, named individuals and no verified photograph of them is available. Do NOT depict, approximate, reconstruct, or imply the likeness of any real person.'
      : '',
    params.textBand === 'outside'
      ? 'The slide\'s text sits outside this picture, so fill the whole frame edge to edge: no blank strip, border, frame or empty margin.'
      : params.textBand
        ? `The slide's text will be set over this picture from about ${params.textBand.top}% to ${params.textBand.bottom}% of its height, measured from the top. Keep that band calm and uncluttered, with the main subject out of it. Everywhere else, carry the picture right to its edges: no blank strip, border, frame or empty margin.`
        : 'Leave useful negative space for a lower HTML/CSS text panel. Keep the main subject out of that lower text area.',
    `Article: ${redact(params.articleTitle)}`,
    `Slide headline: ${redact(params.headline)}`,
    params.body ? `Slide meaning: ${redact(params.body)}` : '',
    params.pictureWanted ? `${PICTURE_WANTED_LINE} ${redact(params.pictureWanted)}` : '',
    params.brandProductNote ?? '',
    params.brandContext,
  ].filter(Boolean).join('\n')
}

/**
 * ENG-757 — when the matcher is unavailable and the operator asked for real photos: one verified
 * source photo per story slide, in source order, each used once, skipping named-person slides (an
 * unconfirmed photo of a person is exactly what the gate exists to refuse). The scores are the
 * honest zeros of an unmeasured match; `resolveRealAsset(…, true)` names the fallback on the slide.
 */
export function sourceOrderAssignments(params: {
  slides: CarouselImageMatchSlide[]
  candidates: CarouselImageCandidate[]
  requirements: CarouselSubjectRequirement[]
  /**
   * ENG-891 — may this slide take this photo (the photo desk's checks)? A photo a slide refuses stays
   * for the next slide, and the slide tries the next photo in source order (review, 1 Oct).
   */
  accepts?: (slide: CarouselImageMatchSlide, candidate: CarouselImageCandidate) => boolean
  /** ENG-983 — candidates that are the same photo (`duplicatePhotoGroups`): a group is used once. */
  sameAs?: Map<string, string>
}): CarouselImageAssignment[] {
  const requirementByPosition = new Map(params.requirements.map((requirement) => [requirement.position, requirement]))
  const assignments: CarouselImageAssignment[] = []
  const groupOf = (candidate: CarouselImageCandidate) => params.sameAs?.get(candidate.id) ?? candidate.id
  const used = new Set<string>()
  for (const slide of params.slides) {
    if (requirementByPosition.get(slide.position)?.kind === 'named_person') continue
    const candidate = params.candidates.find((entry) => !used.has(groupOf(entry)) && (params.accepts?.(slide, entry) ?? true))
    if (!candidate) continue
    used.add(groupOf(candidate))
    assignments.push({
      slidePosition: slide.position,
      candidateId: candidate.id,
      candidate,
      semanticRelevance: 0,
      entityMatch: 0,
      sameEvent: false,
      totalScore: 0,
      rationale: 'Vision matching was unavailable; the operator asked for real photos, so verified source order was kept.',
      reasonCodes: ['source_order_fallback'],
    })
  }
  return assignments
}

/**
 * ENG-866 — the writer's own copy for a slide (`source_content`, stored by the pipeline before any
 * fitting), as the copy-fit fallback reads it. Empty when nothing usable was stored.
 */
function writerCopy(sourceContent: Record<string, unknown> | undefined): CarouselFallbackCopy[] {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const headline = text(sourceContent?.headline)
  const body = text(sourceContent?.body)
  if (!headline && !body) return []
  const highlightPhrase = text(sourceContent?.highlight_phrase)
  return [{ headline, body, ...(highlightPhrase ? { highlightPhrase } : {}) }]
}

/** ENG-760 — the fit failures the deterministic shortener can answer; a missing required slot is not one. */
const SHORTENABLE_COPY_REASONS = new Set<CarouselCopyFitReason>([
  'headline_overfilled', 'body_overfilled', 'body_incomplete', 'layout_scaled',
])

/** The id prefix of a photo the web photo search found (not a cited source). */
export const WEB_PHOTO_ID_PREFIX = 'visual-search-image-'
/** The slide-level review note for a web-found photo placed on a slide (ENG-757 C). */
export const WEB_PHOTO_PLACED = 'web_photo_placed'
/**
 * ENG-761 — the operator asked for illustrations only, so this slide's picture was generated with no
 * photo tried. The reviewer sees WHY there is no photo; it replaces the "no photo matched" note.
 */
export const ILLUSTRATIONS_BY_REQUEST = ILLUSTRATIONS_BY_REQUEST_CODE
/**
 * ENG-856 — the mirror of {@link ILLUSTRATIONS_BY_REQUEST}: the operator said "no illustrations" and
 * no real photo passed the checks for this slide, so it is text-only by their rule — no picture of
 * any kind was generated. The chat names these slides (`noRealPhotoTextOnlyNote`).
 */
export const NO_REAL_PHOTO_TEXT_ONLY = NO_REAL_PHOTO_TEXT_ONLY_CODE
/**
 * ENG-889 — the story picture drew a figure a reader could take for a person the story names, and
 * its ONE redraw with objects and setting only came back and passed the same check. Set only then.
 */
export const GENERATED_FIGURE_REDRAWN = 'generated_figure_redrawn'
/**
 * ENG-889 — the redraw after a refused figure was started and produced nothing usable: the
 * generation threw, or its check could not run. The rationale carries the real reason.
 */
export const GENERATED_FIGURE_REDRAW_FAILED = 'generated_figure_redraw_failed'
/**
 * ENG-889 round 3 — the kept story picture has a figure that reads as no one in particular (an icon,
 * a crowd, a distant worker) on a slide without the figure ban. Kept, and named for the reviewer.
 */
export const GENERATED_INCIDENTAL_FIGURE_KEPT = 'generated_incidental_figure_kept'

/**
 * ENG-856 — the text-only asset for a picture slide no real photo covered, under "no
 * illustrations". It keeps WHY no photo fitted (`reasonCode`, the same cause an illustration would
 * have carried) and says the slide is text-only by the operator's rule. Nothing is generated.
 */
export function noRealPhotoTextOnlyAsset(params: {
  fallbackReason: CarouselRenderSlide['asset']['reasonCode']
  candidateCount: number
  subjectKind?: CarouselSubjectKind
  /** ENG-889 — the slide names a confirmed person: the painter's figure ban rides on the asset. */
  personConfirmed?: boolean
}): Pick<CarouselRenderSlide, 'asset'> {
  return {
    asset: {
      assetType: 'typographic_fallback',
      candidateCount: params.candidateCount,
      reasonCode: params.fallbackReason,
      reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY],
      rationale: 'The operator asked for no illustrations and no real photo passed the checks for this slide, so it is text-only; no picture was generated.',
      ...(params.subjectKind ? { subjectKind: params.subjectKind } : {}),
      ...(params.personConfirmed ? { figureBan: 'slide' as const } : {}),
    },
  }
}

/** The review note for a web photo admitted past a gate refusal the operator's default allows. */
export const UNVERIFIED_WEB_PHOTO_ADMITTED = 'unverified_web_photo_admitted'

export function isWebPhotoCandidate(candidate: Pick<CarouselImageCandidate, 'id'>): boolean {
  return candidate.id.startsWith(WEB_PHOTO_ID_PREFIX)
}

/**
 * The credit line for a web-found photo: the publisher host, never the page title. ENG-845 — it is
 * recorded on the slide's asset (`credit`) and printed in the post CAPTION at publish, never drawn
 * on the slide (`src/lib/content/photo-credits.ts`).
 */
export function webPhotoCreditLine(candidate: Pick<CarouselImageCandidate, 'outlet' | 'sourceUrl'>): string {
  const host = candidate.outlet ?? (() => { try { return new URL(candidate.sourceUrl).hostname } catch { return '' } })()
  return `Photo: ${host.replace(/^www\./, '') || 'web'}`
}

/**
 * The credit a placed photo records. A web-found photo and a cited article's photo are credited by
 * outlet (ENG-2401: a cited photo by its publisher or site, never `sourceName`, which falls back to
 * the article's headline). The operator's own photo (or a kept one) and a still from the deck's own
 * video keep their `sourceName` ("Still from …").
 */
function placedPhotoCreditLine(candidate: CarouselImageCandidate): string | undefined {
  return isOperatorPhotoCandidate(candidate) || candidate.id.startsWith(SOURCE_VIDEO_STILL_ID_PREFIX)
    ? candidate.sourceName
    : webPhotoCreditLine(candidate)
}

/** The id prefix of a photo the operator handed the deck (`slide_photos`): one constant, in the subject gate's module. */
export { OPERATOR_PHOTO_ID_PREFIX }
/** The slide-level review note for a photo the operator supplied and vouched for. */
export const OPERATOR_SUPPLIED_PHOTO = 'operator_supplied_photo'

export function isOperatorPhotoCandidate(candidate: Pick<CarouselImageCandidate, 'id'>): boolean {
  return candidate.id.startsWith(OPERATOR_PHOTO_ID_PREFIX)
}

/**
 * ENG-757 B — where the operator's own photos go.
 *
 * They are the operator's explicit choice, so they beat every automatic candidate and the subject
 * gate does not get a veto: the operator vouched for who and what is in them, and the slide is marked
 * for review instead. The MATCHER still decides which slide each photo suits (its score is the only
 * evidence of that), each photo is used once, and a photo the matcher could not score at all — the
 * matcher down — goes onto the story slides in the order the operator gave them, because "use these"
 * with no other signal means "in this order".
 */
export function operatorPhotoAssignments(params: {
  match: Pick<CarouselImageMatchResult, 'status' | 'scores'>
  slides: CarouselImageMatchSlide[]
  candidates: CarouselImageCandidate[]
  /**
   * ENG-921 — photos the operator put on ONE named slide in chat ("use this photo on slide 2"):
   * candidate id → slide. They go there whatever the matcher scored, before anything else.
   */
  pinned?: ReadonlyMap<string, number>
}): CarouselImageAssignment[] {
  const operatorCandidates = params.candidates.filter(isOperatorPhotoCandidate)
  if (operatorCandidates.length === 0) return []
  const candidateById = new Map(operatorCandidates.map((candidate) => [candidate.id, candidate]))
  const slidePositions = new Set(params.slides.map((slide) => slide.position))
  const assignments: CarouselImageAssignment[] = []
  const takenSlides = new Set<number>()
  const usedCandidates = new Set<string>()
  for (const [candidateId, position] of params.pinned ?? []) {
    const candidate = candidateById.get(candidateId)
    if (!candidate || !slidePositions.has(position) || takenSlides.has(position)) continue
    const score = params.match.status === 'matched'
      ? params.match.scores.find((entry) => entry.candidateId === candidateId && entry.slidePosition === position)
      : undefined
    takenSlides.add(position)
    usedCandidates.add(candidateId)
    assignments.push({
      slidePosition: position,
      candidateId,
      candidate,
      semanticRelevance: score?.semanticRelevance ?? 0,
      entityMatch: score?.entityMatch ?? 0,
      sameEvent: score?.sameEvent ?? false,
      totalScore: score?.totalScore ?? 0,
      rationale: `The operator asked for this photo on slide ${position}.`,
      reasonCodes: [OPERATOR_SUPPLIED_PHOTO, ...(score?.reasonCodes ?? [])],
    })
  }
  if (params.match.status === 'matched') {
    const scored = params.match.scores
      .filter((score) => candidateById.has(score.candidateId) && slidePositions.has(score.slidePosition))
      .sort((a, b) => b.totalScore - a.totalScore)
    for (const score of scored) {
      if (takenSlides.has(score.slidePosition) || usedCandidates.has(score.candidateId)) continue
      // ENG-2061 — an unpinned photo that does not show a slide's picture note is not placed there.
      if (score.notPhotoWanted) continue
      takenSlides.add(score.slidePosition)
      usedCandidates.add(score.candidateId)
      assignments.push({
        ...score,
        candidate: candidateById.get(score.candidateId)!,
        reasonCodes: [OPERATOR_SUPPLIED_PHOTO, ...score.reasonCodes],
      })
    }
  }
  // Unscored photos (matcher down, or a photo the matcher never returned a row for) in the order
  // the operator gave them, onto the story slides still open, in order.
  const openSlides = params.slides.filter((slide) => !takenSlides.has(slide.position) && !slide.photoWanted)
  let next = 0
  for (const candidate of operatorCandidates) {
    if (usedCandidates.has(candidate.id)) continue
    const slide = openSlides[next++]
    if (!slide) break
    assignments.push({
      slidePosition: slide.position,
      candidateId: candidate.id,
      candidate,
      semanticRelevance: 0,
      entityMatch: 0,
      sameEvent: false,
      totalScore: 0,
      rationale: params.match.status === 'matched'
        ? 'The operator supplied this photo; the matcher returned no score for it, so it was placed in the order given.'
        : 'Vision matching was unavailable; the operator supplied this photo, so it was placed in the order given.',
      reasonCodes: [OPERATOR_SUPPLIED_PHOTO, 'source_order_fallback'],
    })
  }
  return assignments.sort((a, b) => a.slidePosition - b.slidePosition)
}

/** Below this a candidate is not a match by any reading, operator ask or not. */
export const PHOTO_POLICY_MIN_SCORE = 0.5
/** ENG-2446 — the likeness reference round is not started with less than this of the render left. */
export const LIKENESS_REFERENCE_MIN_LEFT_MS = 300_000
/** ENG-2446 review — the likeness reference round's own limit: past it, the slides keep today's likeness. */
export const LIKENESS_REFERENCE_MAX_MS = 75_000

/** `work`, or `fallback` once `ms` have passed (or `work` fails). */
function withinMs<T>(ms: number, fallback: T, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms) })])
    .finally(() => clearTimeout(timer))
}
const EVENT_RELAXABLE: ReadonlySet<string> = new Set(['exact_event_not_confirmed'])
const WITH_PEOPLE_RELAXABLE: ReadonlySet<string> = new Set(['exact_event_not_confirmed', 'depicts_unverified_person'])
const NONE_RELAXABLE: ReadonlySet<string> = new Set()
/** The slide-level review note for a photo the operator's policy admitted past a gate refusal. */
export const OPERATOR_ACCEPTED_UNVERIFIED_PHOTO = 'operator_accepted_unverified_photo'

/**
 * ENG-757 — the gate refusals an operator's real-photos ask may overrule, and the one it never may.
 *
 * Staging f61c81f2 (the first `real_photos` deck): the matcher ran and scored a verified source photo
 * 0.94 for one slide and 0.82 for another, and the gate refused every candidate — `exact_event_not
 * _confirmed` on the event slide, `depicts_unverified_person` on the generic ones — so the deck the
 * operator asked to be photographic came out illustrated. Under `real_photos` an event that is not
 * confirmed is the operator's call; under `real_photos_with_people` so is an unverified person on a
 * generic slide. `depicts_different_person_than_named` and `identity_evidence_unavailable` on a
 * named-person slide are never overruled: showing the wrong person is the harm ENG-720 exists for.
 * Every admitted photo carries `operator_accepted_unverified_photo` so the reviewer sees it.
 */
export function relaxGateForPhotoPolicy(params: {
  match: Pick<CarouselImageMatchResult, 'scores' | 'gateResults'>
  slides: CarouselImageMatchSlide[]
  candidates: CarouselImageCandidate[]
  requirements: CarouselSubjectRequirement[]
  /** The operator's ask. Absent = a cited source's photo needs a gate pass. */
  policy?: CarouselPhotoPolicy
  /**
   * ENG-757 C (Andre, 20 Sept) — a WEB-found photo is admitted past an unconfirmed event or an
   * unverified person on a generic slide whatever the operator asked, stamped
   * `unverified_web_photo_admitted`. Default true; false keeps the web rows under the policy alone.
   */
  webDefault?: boolean
  /** ENG-891 — the photo desk's near-duplicate groups (dHash): a photo and its copies are used once. */
  sameAs?: Map<string, string>
}): CarouselImageAssignment[] {
  const candidateById = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
  // ENG-2402 — one deal: `assignCarouselImages` gives portraits only the slides and photos every other pair left.
  return assignCarouselImages(params.slides, params.candidates, eligibleScoresForPhotoPolicy(params), PHOTO_POLICY_MIN_SCORE, params.sameAs)
    .map((assignment) => ({ ...assignment, candidate: candidateById.get(assignment.candidateId) ?? assignment.candidate }))
}

/**
 * ENG-2444 review — the photos a deck places, by candidate (→ slide), for the Google fates: an assignment counts only
 * where its slide's photo resolved (`resolved`: the slides with a real asset). PURE.
 */
export function placedPhotosForFates(
  assignments: ReadonlyArray<Pick<CarouselImageAssignment, 'candidateId' | 'slidePosition'>>,
  resolved: { has: (position: number) => boolean },
): Map<string, number> {
  return new Map(assignments.filter((assignment) => resolved.has(assignment.slidePosition)).map((assignment) => [assignment.candidateId, assignment.slidePosition]))
}

/**
 * ENG-2245 — the pairs the matcher scored that {@link eligibleScoresForPhotoPolicy} left out, and why: the gate's
 * refusal codes, or `match_score_below_bar` with the score. A slide no photo passes says what was found and dropped.
 */
export function screenedOutPairs(params: {
  match: Pick<CarouselImageMatchResult, 'scores' | 'gateResults'>
  eligible: readonly CarouselSlideImageScore[]
}): Array<{ slidePosition: number; candidateId: string; why: string[] }> {
  const admitted = new Set(params.eligible.map((score) => `${score.slidePosition}:${score.candidateId}`))
  const gateByPair = new Map(params.match.gateResults.map((gate) => [`${gate.slidePosition}:${gate.candidateId}`, gate]))
  return params.match.scores.flatMap((score) => {
    const key = `${score.slidePosition}:${score.candidateId}`
    if (admitted.has(key)) return []
    const gate = gateByPair.get(key)
    const why = gate && !gate.passed
      ? gate.reasonCodes
      : [`match_score_below_bar:${Math.round(score.totalScore * 100) / 100}`]
    return [{ slidePosition: score.slidePosition, candidateId: score.candidateId, why }]
  })
}

/**
 * The scored pairs {@link relaxGateForPhotoPolicy} lets into the assignment: gate passes over the
 * matcher's bar, and the refusals the policy (or the web default) may overrule, stamped. ENG-891 —
 * the photo desk checks these before it assigns.
 */
export function eligibleScoresForPhotoPolicy(params: Parameters<typeof relaxGateForPhotoPolicy>[0]): CarouselSlideImageScore[] {
  const relaxableFor = (policy: CarouselPhotoPolicy | undefined): ReadonlySet<string> =>
    policy === 'real_photos_with_people'
      ? WITH_PEOPLE_RELAXABLE
      : policy === 'real_photos' ? EVENT_RELAXABLE : NONE_RELAXABLE
  const candidateById = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
  const ruleFor = (candidateId: string): { relaxable: ReadonlySet<string>; code: string } => {
    const candidate = candidateById.get(candidateId)
    if ((params.webDefault ?? true) && candidate && isWebPhotoCandidate(candidate)) {
      return { relaxable: WITH_PEOPLE_RELAXABLE, code: UNVERIFIED_WEB_PHOTO_ADMITTED }
    }
    return { relaxable: relaxableFor(params.policy), code: OPERATOR_ACCEPTED_UNVERIFIED_PHOTO }
  }
  const requirementByPosition = new Map(params.requirements.map((requirement) => [requirement.position, requirement]))
  const gateByPair = new Map(params.match.gateResults.map((gate) => [`${gate.slidePosition}:${gate.candidateId}`, gate]))
  const eligible: CarouselSlideImageScore[] = []
  for (const score of params.match.scores) {
    const gate = gateByPair.get(`${score.slidePosition}:${score.candidateId}`)
    if (!gate || gate.passed) {
      if (score.totalScore >= MIN_IMAGE_MATCH_SCORE) eligible.push(score)
      continue
    }
    if (requirementByPosition.get(score.slidePosition)?.kind === 'named_person') continue
    const rule = ruleFor(score.candidateId)
    if (rule.relaxable.size === 0) continue
    if (score.totalScore < PHOTO_POLICY_MIN_SCORE) continue
    if (!gate.reasonCodes.every((code) => rule.relaxable.has(code))) continue
    eligible.push({
      ...score,
      reasonCodes: Array.from(new Set([...score.reasonCodes, rule.code])),
    })
  }
  return eligible
}

/**
 * ENG-2231 (closing-slide gap) — a slide's asset once its editor's picture note has been checked for real people.
 * `person` is what the check found for a slide outside the picture flow (the closing slide, a layout with no
 * picture box): the likeness and its hold, or the figure ban and its hold. Without it (the desk, a repaint's
 * artwork, a real photo or a story picture already applied theirs) the asset only records that the note was checked.
 */
export function checkedPictureNoteAsset(
  asset: CarouselRenderSlide['asset'],
  person?: { reasonCodes: string[]; rationale?: string; figureBan?: 'slide'; personLikeness?: CarouselRenderSlide['asset']['personLikeness'] },
): CarouselRenderSlide['asset'] {
  return {
    ...asset,
    ...(person && person.reasonCodes.length > 0 ? { reasonCodes: Array.from(new Set([...(asset.reasonCodes ?? []), ...person.reasonCodes])) } : {}),
    ...(person?.rationale ? { rationale: person.rationale } : {}),
    // A likeness keeps the ban beside it (no unchecked stock photo); `isNamedPersonSlideAsset` stands it down.
    ...(person?.figureBan || person?.personLikeness ? { figureBan: 'slide' as const } : {}),
    ...(person?.personLikeness ? { personLikeness: person.personLikeness } : {}),
    pictureNoteChecked: true,
  }
}

export function unresolvedCarouselPhotoReason(params: {
  matcherStatus: 'matched' | 'vision_unavailable'
  candidateCount: number
  assigned: boolean
  gateResults: Array<{ passed: boolean; reasonCodes: string[] }>
  requirementKind?: CarouselSubjectKind
}): CarouselRenderSlide['asset']['reasonCode'] {
  if (params.matcherStatus === 'vision_unavailable') return 'vision_matcher_unavailable'
  if (params.assigned) return 'real_image_fetch_failed'
  const allGatedOut = params.gateResults.length > 0 && params.gateResults.every((gate) => !gate.passed)
  if (allGatedOut) {
    const codes = params.gateResults.flatMap((gate) => gate.reasonCodes)
    // ENG-2403 — a photo of another occasion is no photo of this event either.
    if (codes.includes('exact_event_not_confirmed') || codes.includes(PHOTO_FROM_ANOTHER_OCCASION)) return 'exact_event_photo_unavailable'
    if (params.requirementKind === 'named_person') return 'exact_person_photo_unavailable'
    return 'no_semantic_image_match'
  }
  return params.candidateCount > 0 ? 'no_semantic_image_match' : 'no_eligible_real_image'
}

/**
 * Order and label the references handed to an image model.
 *
 * The two kinds are not interchangeable and must never be flattened into one anonymous list: a
 * brand reference says how the slide should LOOK, a content reference says what is factually IN it.
 * Content leads the array because providers truncate at their own limits, and the reference that
 * gets dropped must not be the factual one. (ENG-409)
 */
/**
 * The attachment URLs `loadClientImageBranding` already signed, when there are any.
 *
 * Reads `adHocReferenceCount`, which is the count of SIGNED attachments — not the count that was
 * requested. The distinction is load-bearing: if signing fails, the attachments stand down and
 * brand images fill the slots again, and slicing by the requested count would hand the carousel a
 * BRAND photo as its style anchor.
 *
 * This previously read `brand.adHocCount`, a field `BrandIdentity` never had. Typed optional, it
 * compiled, returned `[]` on every render, and left the entire reference-led carousel path dead
 * while its tests passed — the attachment reached the branding layer and got no further. The field
 * is now required on `BrandIdentity` so the compiler catches that shape of mistake.
 */
function adHocStyleReferenceUrls(brand: BrandIdentity): string[] {
  const count = brand.adHocReferenceCount
  if (count <= 0) return []
  return brand.referenceImageUrls.slice(0, count)
}

export function buildAiReferencePayload(params: {
  contentReferenceUrls?: string[]
  brandReferenceUrls: string[]
}): { referenceImageUrls: string[]; referenceLabels: string[] } {
  const content = (params.contentReferenceUrls ?? []).filter(Boolean)
  const brand = params.brandReferenceUrls.filter((url) => Boolean(url) && !content.includes(url))
  return {
    referenceImageUrls: [...content, ...brand],
    referenceLabels: [...content.map(() => 'content'), ...brand.map(() => 'style')],
  }
}

/**
 * Researched photographs good enough to ground a GENERATED background.
 *
 * These passed a slide's subject gate but lost the one-to-one assignment to another slide, so the
 * slide is being generated instead. Person-free candidates ONLY: handing a real face to an image
 * model is asking it to reproduce a likeness, which is precisely what this work forbids. A photo of
 * the building, the street, or the document carries no such claim and grounds the render in
 * something real. (ENG-409)
 *
 * ENG-983 — the picture model reproduces its CONTENT reference closely (staging 8fb2ccfe: the
 * cover's Museum of the Future photo, handed to slides 2 and 3, came back as the same photograph on
 * both). So a photo already placed on a slide is never a reference, nor is a copy of it, and one
 * photo grounds one slide at most.
 */
export function selectContentReferenceUrls(params: {
  match: Pick<CarouselImageMatchResult, 'analyses' | 'scores' | 'gateResults'>
  candidates: CarouselImageCandidate[]
  /** ENG-757 — the operator asked for the real people: a gate-passed photo of them may ground the slide. */
  allowPeople?: boolean
  /** ENG-889 — the deck's entity classification; a name read off the photo is judged by it too. */
  entityKinds?: CarouselEntityKinds
  /** ENG-983 — candidates that are a photo already on a slide (and its copies): never a reference. */
  exclude?: ReadonlySet<string>
  /** ENG-983 — candidates that are the same photo (`duplicatePhotoGroups`): a group grounds one slide. */
  sameAs?: Map<string, string>
  /** ENG-983 — the slides that paint a story picture: a slide with a photo of its own uses up no reference. */
  slides?: ReadonlySet<number>
}): Map<number, string[]> {
  const candidateById = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
  const personFree = new Set(
    params.match.analyses
      .filter((analysis) =>
        params.allowPeople === true
        || (!analysis.depictsIdentifiablePeople && identityNames(analysis.entities, params.entityKinds).length === 0),
      )
      .map((analysis) => analysis.candidateId),
  )
  const gatePassed = new Set(
    params.match.gateResults
      .filter((gate) => gate.passed)
      .map((gate) => `${gate.slidePosition}:${gate.candidateId}`),
  )
  const byPosition = new Map<number, string[]>()
  const usedGroups = new Set<string>()
  for (const score of [...params.match.scores].sort((a, b) => b.totalScore - a.totalScore)) {
    if (byPosition.has(score.slidePosition)) continue
    if (params.slides && !params.slides.has(score.slidePosition)) continue
    if (!gatePassed.has(`${score.slidePosition}:${score.candidateId}`)) continue
    if (!personFree.has(score.candidateId)) continue
    if (params.exclude?.has(score.candidateId)) continue
    // ENG-2061 — a frame that does not show the slide's picture note never steers its AI picture.
    if (score.notPhotoWanted) continue
    const group = params.sameAs?.get(score.candidateId) ?? score.candidateId
    if (usedGroups.has(group)) continue
    const imageUrl = candidateById.get(score.candidateId)?.imageUrl
    // https only: a reference is fetched server-side, and this is the one place a publisher URL
    // reaches the image provider's inliner.
    if (!imageUrl || !imageUrl.startsWith('https://')) continue
    byPosition.set(score.slidePosition, [imageUrl])
    usedGroups.add(group)
  }
  return byPosition
}

/**
 * The measured foreground window for one layered-path background (GPT Image 2, text-free). With
 * Seedream named as its fallback the ladder reserves the 20 s start floor out of it — the room
 * this budget leaves above GPT's 180 s ceiling is none — so GPT keeps its 130 s and Seedream is
 * reached only when GPT failed fast. Buying the fallback a real window here means moving a route
 * ceiling (these routes are 300 s and no deadline reaches this path), which is not ENG-616.
 * On a named-person slide the ladder is handed this LESS the figure check's 10 s floor (ENG-722),
 * the same rule as under a share, so GPT has 120 s there.
 */
const CONTENT_ASSET_LADDER_BUDGET_MS = 150_000
/** ENG-1820 (4/4) — what the video stills leave of a 300 s render for the pictures and the painter. */
const VIDEO_STILLS_RESERVE_MS = 160_000
/** ENG-2444 — one page-portrait comparison's time (a small two-photo vision call). */
const PAGE_PORTRAIT_COMPARE_MS = 20_000
/** ENG-2444 — what a comparison leaves the paint stage: with less, none starts and the portrait is refused. */
const PAGE_PORTRAIT_COMPARE_RESERVE_MS = 150_000
/**
 * ENG-722 — the least a content picture is worth starting with: one real attempt, the same 45 s the
 * ladder reserves for a named fallback rung. Seedream Lite with a masked reference measured 25.7 s;
 * the ladder's own 20 s floor would let a 25 s share START and abort inside the rung, spending the
 * stage's window on a failure that reads as the provider's. Below this the picture is skipped and
 * the record says how short its share was. "One real attempt" is the same meaning the ladder's
 * fallback reserve carries, so it is that constant and not a second 45 s.
 */
const CONTENT_PICTURE_MIN_BUDGET_MS = FALLBACK_RUNG_RESERVE_MS

/** ENG-825 — `ai_call_usage.tag` on every provider call a content (story) picture makes. */
export const CONTENT_PICTURE_USAGE_TAG = 'carousel.content-picture'

/**
 * ENG-1358 (Andre, 20 Oct) — every photo-style story picture is read before it ships by the ENG-985
 * probe the painted path uses (`probeCarouselSlideMedia`, `carousel.style-media-probe` on its usage
 * row): people, signs or written text, buildings or places. One read, at most this long, never below
 * its floor; the floor is reserved out of the picture's budget like the figure check's.
 */
const PHOTO_STYLE_CHECK_TIMEOUT_MS = 15_000
const PHOTO_STYLE_CHECK_MIN_TIMEOUT_MS = 5_000
/** ENG-1358 — the photo-style picture failed its check (or went unread) and was drawn as an illustration instead. */
export const PHOTO_STYLE_PICTURE_ILLUSTRATED = PHOTO_STYLE_PICTURE_ILLUSTRATED_CODE
/** ENG-1358 — it failed its check and no illustration could be drawn in its place: the slide has no picture. */
export const PHOTO_STYLE_PICTURE_REFUSED = 'photo_style_picture_refused'

/**
 * ENG-1358 — the probe's verdict on one photo-style picture. Anything it did not answer (no time, an
 * unreadable reply, a picture it did not say people, signs and buildings about) is `unread`: never shipped.
 */
async function checkPhotoStylePicture(png: Buffer, leftMs: number, attribution?: CostAttribution): Promise<PhotoStylePictureCheck> {
  if (leftMs < PHOTO_STYLE_CHECK_MIN_TIMEOUT_MS) return { status: 'unread', reason: 'no time left in the picture\'s share' }
  const probe = await probeCarouselSlideMedia(png, { timeoutMs: Math.min(PHOTO_STYLE_CHECK_TIMEOUT_MS, leftMs), ...(attribution ? { attribution } : {}) })
  if (probe.status === 'unavailable') return { status: 'unread', reason: probe.reason }
  // A whole generated picture the probe found no picture in was not read for people, signs or
  // places either: unread (review, 20 Oct), never clear.
  if (probe.status === 'none') return { status: 'unread', reason: 'the check found no picture to read' }
  // ENG-2233 — people and invented writing refuse it; the story's own named place or a thing's own mark does not.
  const findings = photographicPictureFindings(probe)
  if (findings === null) return { status: 'unread', reason: 'the check did not say whether it shows people or writing' }
  if (findings.flags.length) return { status: 'flagged', flags: findings.flags }
  return { status: 'clear', ...(findings.named ? { named: true as const } : {}) }
}

/** Exported for its tests (ENG-720); the pipeline reaches it through `loadHtmlCarouselContext`. */
export async function resolveAiAsset(params: {
  position: number
  total: number
  articleTitle: string
  headline: string
  body: string
  brandContext: string
  /** ENG-2061 — the operator's picture note for this slide: the picture shows it. */
  pictureWanted?: string
  referenceImageUrls: string[]
  /**
   * Researched photographs approved for this slide, carried as CONTENT references. Kept in a
   * separate field from the brand references so the two roles cannot blur: brand imagery says how
   * the slide should look, a content reference says what is factually in it. (ENG-409)
   */
  contentReferenceUrls?: string[]
  protectedPersonNames?: string[]
  /** ENG-720 — the slide's subject requirement kind; `named_person` turns the figure ban and check on. */
  subjectKind?: CarouselSubjectKind
  /** ENG-757 — the operator asked for the real people; the figure ban and check stand down. */
  allowRealPeople?: boolean
  /**
   * ENG-2233 PR B — the operator asked for the real people to be DRAWN (`illustrations_with_people`): on a slide
   * naming a confirmed person the figure ban and check stand down for a hand-drawn sketch of them, and the slide
   * carries `requested_person_sketch` for review. Illustrations only.
   */
  personSketch?: boolean
  /**
   * ENG-2231 (Andre, 22 Nov) — the real people this slide's picture shows, no real photo of them having passed:
   * named by an editor's picture note, or by the slide's words (classifier-confirmed). Photo-real in the
   * photographic register, drawn as the sketch path draws in the illustration one; the figure ban, the figure
   * check and the photo-style people check stand down, and the picture carries `ai_person_likeness` (a hold).
   */
  personLikeness?: string[]
  /**
   * ENG-889 — the slide names a CONFIRMED person (the requirement's `personEntities`): this, not
   * the photo gate's wider "named person", decides the figure ban. Absent, the kind or a given
   * name decides it, as before.
   */
  personConfirmed?: boolean
  /**
   * ENG-889 — some slide of the DECK names someone who may be a person (a requirement's
   * `identityEntities`). Then every story picture of the deck gets the figure check, which refuses
   * only a figure that reads as one specific individual, and a refused one is redrawn with objects
   * and setting only. The hard figure BAN stays with {@link personConfirmed} slides.
   */
  deckNamesPeople?: boolean
  /** ENG-857 — where the slide's text sits over this picture; the prompt keeps that band calm. */
  textBand?: { top: number; bottom: number } | 'outside'
  fallbackReason: CarouselRenderSlide['asset']['reasonCode']
  /** Size of the researched photo pool when this slide fell through to generation. */
  candidateCount: number
  model?: GraphicModel
  fallbackModels?: GraphicModel[]
  /** ENG-848 — the GPT rungs' resolution tier. Absent, the ladder's default (2K). */
  resolution?: '512' | '1K' | '2K' | '4K'
  /**
   * ENG-722 — this picture's share of the render's time (`carouselContentStagePlan`), and when the
   * stage as a whole must be done. Absent, the nominal ladder budget: a caller with no deadline.
   */
  /** ENG-2326 — a product brand's deck: the picture shows no other company's product. */
  brandProductNote?: string
  budgetMs?: number
  stageDeadlineAt?: number
  /** ENG-808 — told how long the ladder's references took, when it painted. Timing only. */
  onReferencesMs?: (ms: number | null) => void
  /** ENG-808 — the render's references, already being prepared; handed to the ladder unchanged. */
  referencePrewarm?: ReferencePrewarm
  /** ENG-1141 — the run and workspace this picture's cost is charged to. */
  attribution?: CostAttribution
  /**
   * ENG-1358 — what the picture is made AS (`noPhotoPictureRegister`, decided by the loader for the
   * deck). Absent: an illustration, as before.
   */
  pictureRegister?: NoPhotoPictureRegister
}): Promise<Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset'>> {
  // ENG-720 — the condition, decided once: the requirement kind says so, or a name was given.
  const names = (params.protectedPersonNames ?? []).filter(Boolean)
  // ENG-757 — `allowRealPeople` lifts the figure ban and the figure check on a named-person slide;
  // the subject gate that decides which PHOTOS pass is untouched.
  //
  // ENG-889 — the ban is scoped to the slide that names the person. The ENG-723 piece-wide ban
  // (`figureBan: 'piece'`, still read on stored assets) put every picture of 98% of prod decks under
  // it, because "WhatsApp Share" and "Abu Dhabi" classified as people; a figure on a slide that names
  // nobody cannot be read as the named person.
  const namesPerson = params.personConfirmed ?? (params.subjectKind === 'named_person' || names.length > 0)
  const register: NoPhotoPictureRegister = params.pictureRegister ?? 'illustration'
  // ENG-2231 — a likeness of the real person the slide or the editor named: photo-real, or drawn (the sketch path).
  const likenessNames = (params.personLikeness ?? []).filter(Boolean)
  const photoRealLikeness = likenessNames.length > 0 && register === 'photographic'
  const drawnLikeness = likenessNames.length > 0 && register === 'illustration'
  // ENG-2233 PR B — a requested sketch of the person, only in an illustrated picture of a slide naming them.
  const personSketch = (params.personSketch === true && register === 'illustration' && namesPerson) || drawnLikeness
  const namedPersonSlide = params.allowRealPeople === true || personSketch || photoRealLikeness ? false : namesPerson
  // ENG-889 — the figure CHECK reaches every story picture of a deck that names people (a figure
  // anywhere in it could be read as them); the figure BAN stays with the confirmed-person slide.
  const checkFigures = params.allowRealPeople !== true && !personSketch && !photoRealLikeness && (namedPersonSlide || params.deckNamesPeople === true)
  const refusedWho = namedPersonSlide ? 'the named person' : 'a person this story names'
  const subjectKind = params.subjectKind ?? (names.length ? 'named_person' : undefined)
  const figureBanField = namedPersonSlide ? { figureBan: 'slide' as const } : {}
  // ENG-2231 review — a likeness that does not ship (refused, failed, out of time, or redrawn with no person) leaves
  // the slide under the figure ban its words or the editor's note put it under.
  const unshippedBanField = likenessNames.length > 0 && params.allowRealPeople !== true ? { figureBan: 'slide' as const } : figureBanField
  const { referenceImageUrls, referenceLabels } = buildAiReferencePayload({
    contentReferenceUrls: params.contentReferenceUrls,
    brandReferenceUrls: params.referenceImageUrls,
  })
  // The rationales' word for the picture: an illustration, or (ENG-1358) a photo-style picture.
  const madePicture = register === 'photographic' ? 'photo-style picture' : 'illustration'
  const promptFor = (objectsAndSettingOnly: boolean, pictureRegister: NoPhotoPictureRegister = register) => buildAiImagePrompt({
    ...params,
    protectedPersonNames: names,
    namedPersonSlide,
    styleReferenceCount: params.referenceImageUrls.filter(Boolean).length,
    objectsAndSettingOnly,
    register: pictureRegister,
    ...(personSketch ? { personSketch: true } : {}),
    ...(likenessNames.length > 0 ? { personLikeness: likenessNames } : {}),
  })
  let prompt = promptFor(false)
  const startedAt = Date.now()
  if (process.env.OPENROUTER_API_KEY || isSeedreamConfigured()) {
    // ENG-722 — what this picture may spend: its share, and never past the stage's own deadline (a
    // second wave starts late). Below one real attempt — plus the figure check's floor on a
    // named-person slide, whose picture must not ship unchecked — nothing honest can be drawn, so
    // nothing is started: the slide goes text-only and its record says how short the share was.
    // Inside the configured branch on purpose: an environment with no image provider never had a
    // time problem, and must not report one.
    const budgetMs = Math.min(
      params.budgetMs ?? CONTENT_ASSET_LADDER_BUDGET_MS,
      params.stageDeadlineAt === undefined ? Number.POSITIVE_INFINITY : params.stageDeadlineAt - startedAt,
    )
    // The check's floor is RESERVED out of the ladder's budget, not only counted in the threshold:
    // a generation handed the whole share can run to its end and leave the check less than it
    // needs, and the picture would ship unchecked for exactly the ten seconds the floor promised.
    // ENG-1358 — and a photo-style picture's own check, so it is never shipped unread for want of time.
    // ENG-2231 — a photo-real likeness is not read for people (it shows one on purpose): no reserve for it.
    const figureCheckReserveMs = (checkFigures ? FIGURE_CHECK_MIN_TIMEOUT_MS : 0)
      + ((register === 'photographic' && !photoRealLikeness) || personSketch ? PHOTO_STYLE_CHECK_MIN_TIMEOUT_MS : 0)
    const minBudgetMs = CONTENT_PICTURE_MIN_BUDGET_MS + figureCheckReserveMs
    if (budgetMs < minBudgetMs) {
      const secondsLeft = Math.max(0, Math.floor(budgetMs / 1000))
      console.warn(`[html-carousel] content picture skipped on slide ${params.position}: ${secondsLeft} s share of the stage, ${minBudgetMs / 1000} s needed`)
      return {
        asset: {
          assetType: 'typographic_fallback',
          candidateCount: params.candidateCount,
          reasonCode: params.fallbackReason,
          reasonCodes: ['content_picture_out_of_time'],
          // The picture's SHARE, not the render's remaining time: a large deck under a roomy route
          // is short here too, and the sentence must not send the operator to a re-render of the
          // same deck expecting a different answer.
          rationale: `This picture's share of the render's time was ${secondsLeft} s, below the ${minBudgetMs / 1000} s a generation${checkFigures ? ' and its figure check' : ''} needs, so none was started.`,
          generationPrompt: prompt,
          ...(subjectKind ? { subjectKind } : {}),
          ...unshippedBanField,
        },
      }
    }
    // ENG-825 — set once the provider has answered, so a failure after it (the resize) is recorded
    // against the model that produced the bytes rather than read as the provider's.
    let producedBy: GraphicModel | undefined
    /** One generation of the picture, resized to the slide; spends at most `attemptBudgetMs`. */
    const draw = async (attemptPrompt: string, attemptBudgetMs: number, onlyModel?: GraphicModel) => {
      const generated = await generateGraphicImage({
        prompt: attemptPrompt,
        aspectRatio: CAROUSEL_ASPECT_RATIO,
        seedreamSize: '2K',
        referenceImageUrls: referenceImageUrls.length ? referenceImageUrls : undefined,
        referenceLabels: referenceImageUrls.length ? referenceLabels : undefined,
        budgetMs: attemptBudgetMs,
        // ENG-2231 PR B — the likeness's second model: that model alone, no ladder behind it.
        ...(onlyModel
          ? { model: onlyModel, fallbackModels: [] }
          : {
              ...(params.model ? { model: params.model } : {}),
              ...(params.fallbackModels?.length ? { fallbackModels: params.fallbackModels } : {}),
            }),
        ...(params.resolution ? { resolution: params.resolution } : {}),
        usageTag: onlyModel ? LIKENESS_SECOND_MODEL_USAGE_TAG : CONTENT_PICTURE_USAGE_TAG,
        ...(params.referencePrewarm ? { referencePrewarm: params.referencePrewarm } : {}),
        ...(params.attribution ? { attribution: params.attribution } : {}),
      })
      producedBy = generated.model
      const png = await sharp(generated.bytes)
        .resize(CAROUSEL_RENDER_WIDTH, CAROUSEL_RENDER_HEIGHT, { fit: 'cover', position: 'attention' })
        .png()
        .toBuffer()
      return { generated, png }
    }
    // ENG-720 — a named-person slide's picture is checked for a figure before it becomes CONTENT.
    // The prompt forbids one; the model has drawn one anyway (a silhouette at a podium on a court
    // story, 7 of 9 on the 2026-09-18 measurement), and the slide render is told CONTENT wins. The
    // check spends what is left of THIS slide's budget, so a named-person deck does not eat the
    // painting window the route computes after this stage — and never less than its floor, which
    // the ladder's budget set aside above: a generation that returns at its deadline, plus the
    // resize, must not leave the check nine seconds and the picture unchecked.
    const checkFigure = async (png: Buffer): Promise<GeneratedFigureCheck> => {
      const check = await checkGeneratedFigure(png, {
        timeoutMs: Math.max(FIGURE_CHECK_MIN_TIMEOUT_MS, budgetMs - (Date.now() - startedAt)),
      })
      // ENG-889 round 3 — on the slide that names the person (its figure ban) ANY figure is refused;
      // "reads as one individual" relaxes the check only on the deck's other slides.
      return namedPersonSlide && check.status === 'clear' && check.incidentalFigure
        ? { status: 'figure', what: check.incidentalFigure, confidence: check.confidence }
        : check
    }
    // ENG-2231 PR B (Andre, 22 Nov) — a likeness its model refused is tried once on one other model (the one exception
    // to ENG-615's "never shop a refusal"), when the share still holds a real attempt. Refused again, failed, or out
    // of time: the slide gives up on the person and gets a picture with no person (`ai_person_likeness_refused`).
    let likenessFallback: LikenessModelFallback | undefined
    const drawFirst = async (): Promise<Awaited<ReturnType<typeof draw>> | { gaveUp: string }> => {
      try {
        return await draw(prompt, budgetMs - figureCheckReserveMs)
      } catch (error) {
        if (likenessNames.length === 0) throw error
        // ENG-2231 PR B review — which model refused, read from the error (never guessed from the request); an
        // outage or a timeout is not a refusal and is never sent to a second model.
        const refusal = likenessRefusal(error, params.fallbackModels?.length ? undefined : params.model)
        if (!refusal) throw error
        const second = likenessSecondModel(refusal.refusedBy)
        const names = personLikenessNames(likenessNames)
        const leftMs = budgetMs - (Date.now() - startedAt) - figureCheckReserveMs
        if (refusal.refusedModels.includes(second)) return { gaveUp: likenessRefusedWhy(names, refusal.refusedBy, second, 'refused') }
        if (leftMs < CONTENT_PICTURE_MIN_BUDGET_MS) return { gaveUp: likenessRefusedWhy(names, refusal.refusedBy, second, 'skipped') }
        console.warn(`[html-carousel] likeness refused by ${refusal.refusedBy} on slide ${params.position}, trying ${second}`)
        try {
          const secondDrawn = await draw(prompt, leftMs, second)
          likenessFallback = { refused_by: refusal.refusedBy, made_by: secondDrawn.generated.model }
          return secondDrawn
        } catch (secondError) {
          console.warn(`[html-carousel] likeness second model ${second} failed on slide ${params.position}:`, secondError)
          return { gaveUp: likenessRefusedWhy(names, refusal.refusedBy, second, likenessRefusal(secondError, second) ? 'refused' : 'failed') }
        }
      }
    }
    try {
      const first = await drawFirst()
      if ('gaveUp' in first) return await likenessRefusedPicture(params, likenessNames, names, first.gaveUp, budgetMs - (Date.now() - startedAt))
      let drawn = first
      params.onReferencesMs?.(drawn.generated.timings?.referencesMs ?? null)
      let figureCheck = checkFigures ? await checkFigure(drawn.png) : undefined
      // ENG-889 — a refused picture is redrawn ONCE with objects and setting only, when the share
      // still holds a real attempt and its check, instead of sending the slide to text-only on the
      // first figure. The redraw replaces the picture only when its own check PASSES; one refused
      // again, one that threw, or one whose check could not run leaves the first refusal standing,
      // and the record says which.
      let firstRefusal: string | undefined
      let redraw: { outcome: 'passed' | 'refused' | 'failed'; reason?: string } | undefined
      if (figureCheck?.status === 'figure') {
        // ENG-1358 — a photo-style redraw keeps its own check's floor in reserve too.
        const leftMs = budgetMs - (Date.now() - startedAt) - (register === 'photographic' ? PHOTO_STYLE_CHECK_MIN_TIMEOUT_MS : 0)
        if (leftMs >= CONTENT_PICTURE_MIN_BUDGET_MS + FIGURE_CHECK_MIN_TIMEOUT_MS) {
          firstRefusal = figureCheck.what
          console.warn(`[html-carousel] figure refused on slide ${params.position}, redrawing as objects and setting: ${figureCheck.what}`)
          const retryPrompt = promptFor(true)
          try {
            const redrawn = await draw(retryPrompt, leftMs - FIGURE_CHECK_MIN_TIMEOUT_MS)
            const redrawCheck = await checkFigure(redrawn.png)
            if (redrawCheck.status === 'clear') {
              redraw = { outcome: 'passed' }
              figureCheck = redrawCheck
              drawn = redrawn
              prompt = retryPrompt
            } else if (redrawCheck.status === 'figure') {
              redraw = { outcome: 'refused', reason: redrawCheck.what }
              figureCheck = redrawCheck
            } else {
              redraw = { outcome: 'failed', reason: `its figure check could not run (${redrawCheck.reason})` }
            }
          } catch (error) {
            console.warn(`[html-carousel] objects-and-setting redraw failed on slide ${params.position}:`, error)
            redraw = { outcome: 'failed', reason: (error instanceof Error ? error.message : String(error)).slice(0, 200) }
          }
        }
      }
      // ENG-2233 PR B (Andre, 22 Nov: the sketch "must look clearly drawn") — a requested sketch of the named person
      // ships only when the probe reads it as drawn artwork, not photoreal. Photo-like or unread, it is redrawn ONCE
      // with objects and setting only (no person); with no time for that, or a failed redraw, the slide has no picture.
      let sketchRead: string | undefined
      if (personSketch) {
        const leftMs = budgetMs - (Date.now() - startedAt)
        const read: CarouselSlideMediaProbe = leftMs >= PHOTO_STYLE_CHECK_MIN_TIMEOUT_MS
          ? await probeCarouselSlideMedia(drawn.png, { timeoutMs: Math.min(PHOTO_STYLE_CHECK_TIMEOUT_MS, leftMs), ...(params.attribution ? { attribution: params.attribution } : {}) })
          : { status: 'unavailable' as const, reason: 'no time left to read the sketch' }
        const clearlyDrawn = read.status === 'none' || (read.status === 'found' && read.mediaType === 'generated_illustration' && read.photoreal === false)
        if (!clearlyDrawn) {
          sketchRead = read.status === 'unavailable' ? `a likeness whose look could not be read (${read.reason})` : 'a likeness that could pass for a photograph'
          console.warn(`[html-carousel] person sketch not clearly drawn on slide ${params.position}, redrawing objects-only: ${sketchRead}`)
          const redrawMs = budgetMs - (Date.now() - startedAt)
          let failure = `no time left for a redraw (${Math.max(0, Math.floor(redrawMs / 1000))} s)`
          let redrawn: Awaited<ReturnType<typeof draw>> | undefined
          if (redrawMs >= CONTENT_PICTURE_MIN_BUDGET_MS) {
            try {
              redrawn = await draw(promptFor(true), redrawMs)
            } catch (error) {
              failure = `the redraw failed (${(error instanceof Error ? error.message : String(error)).slice(0, 200)})`
            }
          }
          if (!redrawn) {
            return {
              asset: {
                assetType: 'typographic_fallback',
                candidateCount: params.candidateCount,
                reasonCode: params.fallbackReason,
                reasonCodes: ['generated_figure_refused'],
                rationale: `The sketch of the named person was ${sketchRead}, and ${failure}, so no picture is used on this slide.`,
                ...unshippedBanField,
                ...(subjectKind ? { subjectKind } : {}),
                generationModel: drawn.generated.model,
                generationPrompt: prompt,
              },
            }
          }
          drawn = redrawn
          prompt = promptFor(true)
          firstRefusal = sketchRead
          redraw = { outcome: 'passed' }
          // ENG-2231 review — a likeness redrawn with no person is under the slide's figure ban again: checked for
          // ANY figure, as a named-person slide's picture is.
          if (drawnLikeness && params.allowRealPeople !== true) {
            const check = await checkFigure(redrawn.png)
            figureCheck = check.status === 'clear' && check.incidentalFigure
              ? { status: 'figure', what: check.incidentalFigure, confidence: check.confidence }
              : check
            if (figureCheck.status === 'figure') redraw = { outcome: 'refused', reason: figureCheck.what }
          }
        }
      }
      // ENG-1358 (Andre, 20 Oct) — a photo-style picture ships only when the probe READ it clean: no
      // people, no invented writing (ENG-2233: the slide's named place or a thing's own mark is allowed). Flagged, or unread for any reason, it
      // is drawn ONCE as an illustration (ENG-476's prompt) in its place, checked for a figure as any
      // illustration is; with no time for that, the slide has no picture. Never shipped unread.
      let photoStyleCheck: PhotoStylePictureCheck | undefined
      let illustratedInstead = false
      // ENG-2231 — a photo-real likeness shows a person on purpose: never read for people, never drawn instead.
      if (register === 'photographic' && !photoRealLikeness && figureCheck?.status !== 'figure') {
        photoStyleCheck = await checkPhotoStylePicture(drawn.png, budgetMs - (Date.now() - startedAt), params.attribution)
        if (photoStyleCheck.status !== 'clear') {
          console.warn(`[html-carousel] photo-style picture ${photoStyleCheck.status} on slide ${params.position}, drawing an illustration: ${photoStyleCheck.flags?.join(', ') ?? photoStyleCheck.reason}`)
          const leftMs = budgetMs - (Date.now() - startedAt)
          const illustrationCheckMs = checkFigures ? FIGURE_CHECK_MIN_TIMEOUT_MS : 0
          let failure = `no time left for an illustration (${Math.max(0, Math.floor(leftMs / 1000))} s)`
          if (leftMs >= CONTENT_PICTURE_MIN_BUDGET_MS + illustrationCheckMs) {
            const illustrationPrompt = promptFor(false, 'illustration')
            try {
              const illustration = await draw(illustrationPrompt, leftMs - illustrationCheckMs)
              const illustrationFigure = checkFigures ? await checkFigure(illustration.png) : undefined
              drawn = illustration
              prompt = illustrationPrompt
              figureCheck = illustrationFigure
              redraw = undefined
              firstRefusal = undefined
              illustratedInstead = true
            } catch (error) {
              failure = `the illustration failed (${(error instanceof Error ? error.message : String(error)).slice(0, 200)})`
            }
          }
          if (!illustratedInstead) {
            const what = photoStyleCheck.status === 'flagged' ? `showed ${photoStyleCheck.flags!.join(', ')}` : `could not be checked (${photoStyleCheck.reason})`
            return {
              asset: {
                assetType: 'typographic_fallback',
                candidateCount: params.candidateCount,
                reasonCode: params.fallbackReason,
                reasonCodes: [PHOTO_STYLE_PICTURE_REFUSED],
                rationale: `The generated photo-style picture ${what}, and ${failure}, so no picture is used on this slide.`,
                photoStyleCheck,
                ...(subjectKind ? { subjectKind } : {}),
                ...unshippedBanField,
                generationModel: drawn.generated.model,
                generationPrompt: prompt,
              },
            }
          }
        }
      }
      const shippedRegister: NoPhotoPictureRegister = illustratedInstead ? 'illustration' : register
      const madeShipped = shippedRegister === 'photographic' ? 'photo-style picture' : 'illustration'
      // ENG-2231 — what the shipped picture is: the likeness, unless a drawn one was redrawn with no person.
      const likenessShipped = photoRealLikeness || (drawnLikeness && sketchRead === undefined)
      const likenessField = likenessShipped
        ? { personLikeness: { names: likenessNames, depiction: photoRealLikeness ? 'photo_real' as const : 'drawn' as const } }
        : {}
      const { generated, png } = drawn
      // Sent a factual reference and the provider carried none of it: the generated image is not
      // grounded in the researched photo, and the audit record has to say so.
      const contentReferences = generated.referenceTrace.filter((entry) => entry.label === 'content')
      const contentReferenceDropped = contentReferences.length > 0
        && contentReferences.every((entry) => entry.status === 'dropped')
      const provenance = {
        generationModel: generated.model,
        generationPrompt: prompt,
        referenceTrace: generated.referenceTrace,
        fellBackFrom: generated.fellBackFrom,
      }
      // The codes both outcomes share. A check that could not run lets the picture through —
      // "unknown" is not "figure" — but as a REASON CODE, not only a nested field: the QA snapshot
      // reads codes, and a named-person picture nobody checked must put the slide in review the way
      // a matcher outage does.
      const reasonCodes = [
        ...(contentReferenceDropped ? ['content_reference_unsupported'] : []),
        ...(figureCheck?.status === 'unavailable' ? ['generated_figure_check_unavailable'] : []),
        ...(figureCheck?.status === 'figure' ? ['generated_figure_refused'] : []),
        ...(redraw?.outcome === 'passed' ? [GENERATED_FIGURE_REDRAWN] : []),
        ...(redraw?.outcome === 'failed' ? [GENERATED_FIGURE_REDRAW_FAILED] : []),
        ...(figureCheck?.status === 'clear' && figureCheck.incidentalFigure ? [GENERATED_INCIDENTAL_FIGURE_KEPT] : []),
        // The illustration in its place refused for a figure too: the slide has no picture (review, 20 Oct).
        ...(illustratedInstead ? [figureCheck?.status === 'figure' ? PHOTO_STYLE_PICTURE_REFUSED : PHOTO_STYLE_PICTURE_ILLUSTRATED] : []),
        // ENG-2233 — a review note: the photo-style picture shows a named place or a thing's own mark, AI-made.
        ...(!illustratedInstead && photoStyleCheck?.status === 'clear' && photoStyleCheck.named ? [AI_PICTURE_NAMED_SUBJECT_CODE] : []),
        // ENG-2231 — the picture is the real person's likeness (a drawn one only if it was not redrawn without them): a hold.
        ...(likenessShipped ? [AI_PERSON_LIKENESS_CODE] : []),
      ]
      if (figureCheck?.status === 'figure') {
        // The first prod run must be readable from the log line, not only from the row.
        console.warn(`[html-carousel] figure refused on slide ${params.position}: ${figureCheck.what}`)
        const first = firstRefusal ?? figureCheck.what
        return {
          asset: {
            assetType: 'typographic_fallback',
            candidateCount: params.candidateCount,
            reasonCode: params.fallbackReason,
            reasonCodes,
            rationale: redraw?.outcome === 'refused'
              ? `The generated ${madeShipped} showed a figure a reader could take for ${refusedWho} (${first}), and the redraw with objects and setting only did too (${redraw.reason}), so no picture is used on this slide.`
              : redraw?.outcome === 'failed'
                ? `The generated ${madeShipped} showed a figure a reader could take for ${refusedWho} (${first}); the redraw with objects and setting only failed (${redraw.reason}), so no picture is used on this slide.`
                : `The generated ${madeShipped} showed a figure a reader could take for ${refusedWho} (${first}), so it is not used as the slide's picture.`,
            figureCheck,
            ...(photoStyleCheck ? { photoStyleCheck } : {}),
            ...(subjectKind ? { subjectKind } : {}),
            ...unshippedBanField,
            ...provenance,
          },
        }
      }
      return {
        resolvedImageUrl: `data:image/png;base64,${png.toString('base64')}`,
        asset: {
          assetType: 'ai_fallback',
          // Every image this function produces is now a drawing, not a photograph. Recorded rather
          // than inferred, so "how often did we fill an evidence gap, and with what?" is answerable
          // from the row instead of from reading the prompt. ENG-1358 — or a photo-style picture of a
          // thing, which the review card and the caption name as AI-generated.
          imageRegister: shippedRegister,
          candidateCount: params.candidateCount,
          reasonCode: params.fallbackReason,
          ...(reasonCodes.length ? { reasonCodes } : {}),
          ...(redraw?.outcome === 'passed' ? { rationale: `The first ${madePicture} showed a figure a reader could take for ${refusedWho} (${firstRefusal}); it was redrawn with objects and setting only.` } : {}),
          ...(illustratedInstead && photoStyleCheck ? { rationale: `The photo-style picture ${photoStyleCheck.status === 'flagged' ? `showed ${photoStyleCheck.flags!.join(', ')}` : `could not be checked (${photoStyleCheck.reason})`}, so it was drawn as an illustration instead.` } : {}),
          ...(likenessShipped ? { rationale: `No real photo of ${personLikenessNames(likenessNames)} passed, so the ${photoRealLikeness ? 'AI made a photo-real likeness' : 'picture is a drawn likeness'} of them. It is held for a person to check before it posts.` } : {}),
          ...(figureCheck ? { figureCheck } : {}),
          ...(photoStyleCheck ? { photoStyleCheck } : {}),
          ...(subjectKind ? { subjectKind } : {}),
          ...(likenessShipped ? {} : unshippedBanField),
          ...likenessField,
          ...(likenessShipped && likenessFallback ? { likenessModelFallback: likenessFallback } : {}),
          ...provenance,
        },
      }
    } catch (error) {
      // ENG-825 — the failure's class on the record (and as a reason code), so a week of these
      // says whether the fix is the prompt (moderation), a fallback (outage) or a retry (network).
      // Recording only: what happens to the slide is unchanged.
      const pictureFailure = describeGraphicFailure(error, { requestedModel: params.model ?? 'auto', producedBy })
      console.warn(`[html-carousel] AI fallback failed for slide ${params.position} (${pictureFailure.errorClass}):`, error)
      return {
        asset: {
          assetType: 'typographic_fallback',
          candidateCount: params.candidateCount,
          reasonCode: 'ai_generation_failed',
          reasonCodes: [pictureFailureReasonCode(pictureFailure.errorClass)],
          pictureFailure,
          generationPrompt: prompt,
          ...(subjectKind ? { subjectKind } : {}),
          ...unshippedBanField,
        },
      }
    }
  }

  return {
    asset: {
      assetType: 'typographic_fallback',
      candidateCount: params.candidateCount,
      reasonCode: params.fallbackReason,
      generationPrompt: prompt,
      ...(subjectKind ? { subjectKind } : {}),
      ...unshippedBanField,
    },
  }
}

/**
 * ENG-2231 PR B (Andre, 22 Nov) — the person's likeness was refused by both image models (or the second had no
 * time): the slide gets a picture with NO person instead, under the figure ban its words or the editor's note put it
 * under, and a review note (`ai_person_likeness_refused`) — never the likeness hold, since no likeness ships.
 */
async function likenessRefusedPicture(
  params: Parameters<typeof resolveAiAsset>[0],
  likenessNames: string[],
  names: string[],
  why: string,
  leftMs: number,
): Promise<Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset'>> {
  const noPerson = await resolveAiAsset({
    ...params,
    personLikeness: undefined,
    // ENG-2231 PR B review — nor a requested sketch of them (an "illustrations with people" deck): no person at all.
    personSketch: false,
    // The note asked for the person; the picture now leaves people out.
    pictureWanted: undefined,
    personConfirmed: true,
    protectedPersonNames: Array.from(new Set([...names, ...likenessNames])),
    budgetMs: Math.max(0, leftMs),
  })
  // The figure ban is recorded only where it applied (never on a deck that asked for the real people).
  const ban = params.allowRealPeople === true ? {} : { figureBan: 'slide' as const }
  return {
    ...noPerson,
    asset: {
      ...noPerson.asset,
      ...ban,
      reasonCodes: Array.from(new Set([...(noPerson.asset.reasonCodes ?? []).filter((code) => code !== AI_PERSON_LIKENESS_CODE && code !== REQUESTED_PERSON_SKETCH_CODE), AI_PERSON_LIKENESS_REFUSED_CODE])),
      rationale: noPerson.asset.rationale ? `${why} ${noPerson.asset.rationale}` : why,
    },
  }
}

/** Exported for tests (ENG-2459). */
export async function resolveRealAsset(
  assignment: CarouselImageAssignment,
  matcherModel: string,
  matcherUnavailable = false,
  /** ENG-891 — the photo desk already downloaded the photo (not fetched again) and recorded why. */
  desk?: { bytes?: Buffer; record?: PhotoDeskRecord },
): Promise<Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset'> | null> {
  if (isOperatorPhotoCandidate(assignment.candidate)) return resolveOperatorAsset(assignment, matcherModel, desk)
  const raw = desk?.bytes ?? await fetchUsableSourcePhoto(assignment.candidate.imageUrl)
  if (!raw) return null
  // Auto-orient first: a phone photo's EXIF Orientation would otherwise place it sideways.
  const png = await sharp(raw).rotate().png().toBuffer()
  // ENG-757 C — a web-found photo is named as such on the record, credited by host, and flagged.
  const web = isWebPhotoCandidate(assignment.candidate)
  // ENG-2445 — a found or cited source photo may have its surroundings painted on where it is shown whole; never a
  // still of the deck's own video or the brand's product photo (the operator's own never reach here).
  if (!isSourceVideoStillCandidate(assignment.candidate) && assignment.candidate.id !== BRAND_PRODUCT_CANDIDATE_ID) allowPhotoExtension(png)
  return {
    resolvedImageUrl: `data:image/png;base64,${png.toString('base64')}`,
    asset: {
      assetType: 'real_photo',
      reasonCode: matcherUnavailable
        ? 'vision_matcher_unavailable'
        : web ? 'web_search_relevant_image' : 'verified_source_relevant_image',
      sourceUrl: assignment.candidate.sourceUrl,
      credit: placedPhotoCreditLine(assignment.candidate),
      candidateId: assignment.candidate.id,
      matchScore: matcherUnavailable ? undefined : assignment.totalScore,
      reasonCodes: [
        ...(web ? [WEB_PHOTO_PLACED] : []),
        // ENG-2445 — mended by the fix round (cleaned or enlarged): on the record, never as a label (Andre, 27 Nov).
        ...(assignment.candidate.photoFix ? [PHOTO_FIX_REASON_CODES[assignment.candidate.photoFix.recipe]] : []),
        ...(matcherUnavailable ? ['source_order_fallback'] : assignment.reasonCodes),
      ],
      rationale: matcherUnavailable
        ? 'Vision matching was unavailable; preserved verified research-source order.'
        : assignment.rationale,
      matcherModel,
      ...(desk?.record ? { photoDesk: desk.record } : {}),
    },
  }
}

/**
 * ENG-757 B — the operator's own photo, placed as they gave it. It skips the source-photo sniff
 * (`fetchUsableSourcePhoto` refuses flat or small files as masthead logos — an operator's compressed
 * phone photo is neither, and their choice is not ours to second-guess) and carries the review note.
 */
async function resolveOperatorAsset(
  assignment: CarouselImageAssignment,
  matcherModel: string,
  desk?: { bytes?: Buffer; record?: PhotoDeskRecord },
): Promise<Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset'> | null> {
  let raw = desk?.bytes
  if (!raw) {
    const downloaded = await downloadImageAsBase64(assignment.candidate.imageUrl).catch(() => null)
    if (!downloaded || downloaded.mime.includes('svg')) return null
    raw = Buffer.from(downloaded.base64, 'base64')
  }
  let png: Buffer
  try {
    // Auto-orient first: a phone photo's EXIF Orientation would otherwise place it sideways.
    png = await sharp(raw).rotate().png().toBuffer()
  } catch {
    return null
  }
  // ENG-1500 — a kept web photo is still the web photo it was: its credit goes in the caption.
  const kept = assignment.candidate.kept === true
  // ENG-2459 — a runner-up the reviewer swapped in is a found photo like a first choice: it may be extended past its
  // edges too (no label, as ENG-2445). The operator's own upload never is.
  if (kept && assignment.candidate.keptSwap === true) allowPhotoExtension(png)
  return {
    resolvedImageUrl: `data:image/png;base64,${png.toString('base64')}`,
    asset: {
      assetType: 'real_photo',
      reasonCode: kept ? 'web_search_relevant_image' : 'operator_upload_selected',
      sourceUrl: assignment.candidate.sourceUrl,
      credit: assignment.candidate.sourceName,
      candidateId: assignment.candidate.id,
      matchScore: assignment.totalScore > 0 ? assignment.totalScore : undefined,
      reasonCodes: kept ? Array.from(new Set([...(assignment.reasonCodes ?? []), 'web_photo_placed', 'kept_for_new_words', ...(assignment.candidate.keptPortrait ? [NAMED_PERSON_PORTRAIT] : []), ...(assignment.candidate.keptPagePortrait ? [NAMED_PERSON_PAGE_PORTRAIT] : []), ...(assignment.candidate.keptShortName ? [PERSON_NAMED_BY_SHORT_NAME] : [])])) : assignment.reasonCodes,
      rationale: assignment.rationale,
      matcherModel,
      ...(desk?.record ? { photoDesk: desk.record } : {}),
    },
  }
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < values.length) {
      const index = cursor++
      results[index] = await mapper(values[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker))
  return results
}

/** ENG-981 — the photo-only lessons a stored render recorded (`render_metadata.no_illustrations_lessons`). */
function recordedNoIllustrationsLessons(renderMetadata: unknown): string[] {
  const recorded = renderMetadata && typeof renderMetadata === 'object' && !Array.isArray(renderMetadata)
    ? (renderMetadata as Record<string, unknown>).no_illustrations_lessons
    : undefined
  return Array.isArray(recorded) ? recorded.filter((id): id is string => typeof id === 'string').slice(0, 50) : []
}

export async function loadHtmlCarouselContext(
  runId: string,
  serviceClient: SupabaseClient,
  expectedWorkspaceId?: string | null,
  options: {
    assetResolution?: 'full' | 'stored_only'
    /**
     * Render metadata to replay the ENG-409 semantic assignment from. The HTML renderer writes the
     * manifest onto `carousel_copy.render_metadata`; the ai_reference renderer writes it onto the
     * VARIANT instead, and an export holding an ai_reference variant must be handed that one or it
     * silently falls back to pairing photos by array position.
     */
    semanticAssignmentSource?: unknown
    /**
     * ENG-1591 — the height of the finished slides this context describes, when they already exist (an
     * export of a deck painted 4:5 before the 3:4 switch is 1350). Absent, the carousel canvas.
     */
    canvasHeight?: number
    /**
     * Explicit model for AI content-asset fallbacks. The ai_reference renderer passes
     * `CAROUSEL_STORY_PICTURE_SETTINGS.model` (ENG-848: GPT Image 2.5 Flare, was Seedream): these
     * images are only CONTENT REFERENCES fed into the whole-slide painter's manifest. The auto
     * ladder is not used there: its GPT-Image-2 first rung burned ~45s per slide timing out
     * (measured live 2026-08-14, 5/5 attempts, ~⅓ of total render time). Omitted → the shared
     * auto ladder, unchanged for callers that name no model.
     */
    contentAssetModel?: GraphicModel
    /** Ordered provider fallbacks that keep producing only the text-free content layer. */
    contentAssetFallbackModels?: GraphicModel[]
    /** ENG-848 — the GPT rungs' resolution tier for content assets. Absent, the ladder's 2K. */
    contentAssetResolution?: '512' | '1K' | '2K' | '4K'
    /**
     * ENG-722 — the render's deadline (epoch ms), when the caller knows it. The content-picture
     * stage then spends at most its share of what is left (`carouselContentStagePlan`) so the
     * whole-slide painter after it still has a window. Absent, the nominal budgets, as before.
     */
    deadlineAt?: number
    /**
     * ENG-1547 — paint in this style choice instead of the run's stored `style_choice`: a style
     * switch is painted before it is on screen, and the run keeps naming the set that is.
     */
    styleChoice?: unknown
    /**
     * ENG-808 — the whole-slide painter follows this context: warm ITS style references too (in
     * its reference mode, which decides whether they are described), and hand back the signed URLs
     * the manifests must use. The template renderer omits it; its story pictures warm regardless.
     */
    prewarmPainterReferences?: { referenceMode: CarouselAiReferenceMode }
    /**
     * ENG-892 — the caller paints with a prompt, so it reads the client's current visual lessons
     * (CLIENT CORRECTIONS). Only the whole-slide painter sets it: exports, the layered template and
     * Canva paint no prompt and read no lessons.
     */
    withClientCorrections?: boolean
    /**
     * ENG-891 — the caller paints photo windows: the PHOTO DESK (`carousel-photo-desk.ts`) chooses
     * the photos for every slide that needs a real image — every picture slide on a photo ask ("real
     * photos", "no illustrations", the operator's slide photos), and on any other deck each slide
     * whose style reference shows a photograph — and a desk slide no photo passed for is left to the
     * painter as artwork: never text-only, never a generated story picture. The template renderer
     * omits it.
     */
    photoDesk?: boolean
    /**
     * ENG-917 (Andre, 30 Sep) — on a "no illustrations" deck, a slide no real photo passed for may be
     * painted as artwork after all: every such slide on an UNATTENDED run (automation, the morning
     * editorial — nobody in chat to ask), or the slides the operator CHOSE artwork for in chat (those
     * are artwork whatever the photo search finds this time). Absent: text-only, as ENG-856 asked.
     */
    noPhotoArtwork?: { by: 'unattended' } | { by: 'operator'; positions: readonly number[] }
    /**
     * ENG-917 (review round 1) — a repaint of these slides only: every other slide is kept from an
     * earlier render, so it is never searched for, matched or pictured again, and a slide the
     * operator chose artwork for needs no photo search either. Absent: the whole deck, as always.
     */
    repaintOnly?: readonly number[]
    /**
     * ENG-983 — the image addresses of the real photos a repaint KEEPS on its other slides: none of
     * them (or a copy of one) is placed on, or grounds the picture of, a slide this repaint paints.
     */
    keptPhotoUrls?: readonly string[]
    /**
     * ENG-976 — render THIS copy instead of the stored one: the piece's copy with slides added in
     * chat, which is saved only once its render succeeds. Absent: the stored copy, as always.
     */
    carouselCopyOverride?: Record<string, unknown>
  } = {},
): Promise<HtmlCarouselContext | null> {
  const [{ data: contentOutput }, { data: run }] = await Promise.all([
    serviceClient
      .from('content_outputs')
      .select('id, carousel_copy')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single(),
    serviceClient
      .from('runs')
      .select(`
        client_workspace_id,
        metadata,
        news!runs_news_id_fkey ( title, search_keyword, summary, deep_research_article, date, image_scrape_url, sources, source_type, article_detail_json )
      `)
      .eq('id', runId)
      .single(),
  ])

  const workspaceId = (run as { client_workspace_id?: string | null } | null)?.client_workspace_id ?? null
  if (expectedWorkspaceId != null && workspaceId !== expectedWorkspaceId) return null
  // ENG-1609 — inside this piece's own render scope, its vendor calls now also name its workspace
  // and agent task. Outside it (an export, a replay) this changes nothing.
  addCostAttribution(runId, runCostAttribution(runId, run as { client_workspace_id?: string | null; metadata?: unknown } | null))
  // ENG-2444 phase 2c — the brand's "Allow game and film violence in carousel photos" (Agent Config). Missing, or a
  // read that fails: off, so the photo desk refuses a violent frame.
  const photoViolencePromise: Promise<boolean> = options.assetResolution !== 'stored_only'
    ? loadCarouselPhotoViolence(serviceClient, workspaceId)
    : Promise.resolve(false)
  // ENG-892 — the workspace's CURRENT lessons, read beside everything else below: a lesson learned by
  // rejecting this very piece reaches its re-render and regenerated slides. Read only by a caller that
  // picks new pictures (ENG-981: the photo-only lessons decide that) or paints with a prompt (the
  // visual lessons are its CLIENT CORRECTIONS); exports and Canva replay a stored render and read none.
  const lessonsPromise: Promise<LessonsLoad | null> = workspaceId
    && (options.withClientCorrections || options.assetResolution !== 'stored_only')
    ? loadWorkspaceLessons(serviceClient, workspaceId).then((loaded) => {
        // Unread lessons give the painter no corrections and switch no photo-only rule on: logged once.
        if (!loaded.ok) console.error('[render-html-carousel] lessons could not be read:', { workspaceId, error: loaded.error })
        return loaded
      })
    : Promise.resolve(null)
  const visualLessonsPromise: Promise<string[]> = options.withClientCorrections
    ? lessonsPromise.then((loaded) => (loaded?.ok ? visualLessonsFor(loaded.lessons).texts : []))
    : Promise.resolve([])

  const carouselCopy = (options.carouselCopyOverride ?? contentOutput?.carousel_copy ?? {}) as StoredCarouselCopy
  const storedSlides = carouselCopy.slides ?? []
  if (!contentOutput?.id || !storedSlides.length) return null
  // ENG-1972 — the layout the deck pass wrote each slide's words for (`copy_policy.archetype_id`).
  const deckArchetypeIdAt = (position: number): string | undefined => {
    const id = (storedSlides[position - 1] as { copy_policy?: { archetype_id?: unknown } } | undefined)?.copy_policy?.archetype_id
    return typeof id === 'string' && id ? id : undefined
  }

  const newsValue = (run as { news?: RunNews | RunNews[] | null } | null)?.news
  const news = (Array.isArray(newsValue) ? newsValue[0] : newsValue) ?? {}
  // ENG-848 (A1) — the source photos need only the article (its cited sources) and the slide count,
  // both known now. Resolving them (a page fetch and a photo download per source, concurrent,
  // ~12 s + 12 s worst case) used to wait for the brand, the style profile, the fonts and the
  // brand mark; it now runs beside them. Same call, same inputs, awaited at the point it always
  // was — a rejection surfaces there, as before; the `.catch` only keeps an early return from
  // leaving it unobserved.
  const sourcePhotosStartedAt = Date.now()
  let sourcePhotosEndedAt: number | undefined
  // ENG-848 (A1) — and a page the pipeline already resolved while it wrote the angles is read back.
  const earlySourceImages = resolveSourceImageUrls(normalizeSources(news.sources), storedSlides.length, {
    reusePrefetched: options.assetResolution !== 'stored_only',
  })
    .finally(() => { sourcePhotosEndedAt = Date.now() })
  earlySourceImages.catch(() => {})

  // The operator's chat attachment has to reach the SAME two levers here that it reaches on the
  // graphic paths — `paletteDirective` and `referenceImageUrls`, both consumed below when the AI
  // slide prompt is built. Omitting it made the reference-led rule silently inert for carousels:
  // the code ran, `adHocReferences` was always undefined, so every branch took the no-attachment
  // path and the piece came out in the client's usual palette no matter what was attached.
  // Same shape as `graphics-queue.ts` and `render-native-graphic.ts`; the guard re-validates the
  // client-writable `runs.metadata` against THIS workspace.
  const adHocReferences = workspaceId
    ? sanitizeAdHocReferencePaths(
        (run as { metadata?: { ad_hoc_references?: unknown } } | null)?.metadata?.ad_hoc_references,
        workspaceId,
      )
    : []
  const identity = await loadBrandIdentity(workspaceId, serviceClient, {
    withImageBranding: true,
    ...(adHocReferences.length > 0 ? { adHocReferences } : {}),
  })
  const styleMetadata = options.styleChoice !== undefined
    ? { style_choice: options.styleChoice }
    : (run as { metadata?: unknown } | null)?.metadata
  const paintedStyleChoice = readRawStyleChoice(styleMetadata)
  const brand = await identityForPieceStyle(
    serviceClient,
    workspaceId,
    styleMetadata,
    identity,
    // A switch that cannot be painted in its set fails rather than shipping the kit's look.
    { strict: options.styleChoice !== undefined },
  )
  const styleReferenceAssetIds: string[] = Array.isArray(brand.visualIdentity?.style_reference_asset_ids)
    ? brand.visualIdentity.style_reference_asset_ids.filter((id): id is string => typeof id === 'string')
    : []
  // ENG-808 — the references are known now, and nothing about preparing them depends on the photos,
  // so the preparation starts here and runs WHILE the photo search does (prod, 26 Sep: ~29 s of
  // search, then 3–22 s of story-picture references, then the painter's own). The consumers take
  // the running work; one that finds a failed preparation prepares its own, as before. A warmed
  // reference nobody ends up using is accepted (Andre, 26 Sep: cost does not matter here).
  //
  // Story pictures: the brand references `resolveAiAsset` hands the ladder, labelled style, not
  // described — the first four, the most a ladder ever prepares. Only where a story picture could be
  // drawn at all, the same provider gate `resolveAiAsset` applies.
  const referencePrewarm = options.assetResolution === 'stored_only' ? undefined : createReferencePrewarm()
  if (referencePrewarm && (process.env.OPENROUTER_API_KEY || isSeedreamConfigured())) {
    referencePrewarm.warm(brand.referenceImageUrls.slice(0, MAX_REFERENCES), 'style', { describeStyle: false })
  }
  // The painter's style references: an attachment's URLs as they are, else the brand's selected set
  // signed NOW (the manifests reuse these exact URLs). A failed signing is swallowed here — the
  // manifests then sign as they always did, at the same point as before.
  const painterAdHocStyleUrls = adHocStyleReferenceUrls(brand)
  // ENG-2238 — the brand's set is signed with its ids, so every later reader names each URL's own picture.
  const earlyPainterStyleRefs: Promise<Array<{ id?: string; url: string }> | undefined> | undefined = referencePrewarm && options.prewarmPainterReferences
    ? (painterAdHocStyleUrls.length > 0
        ? Promise.resolve(painterAdHocStyleUrls.map((url) => ({ url })))
        : loadSelectedStyleReferences(styleReferenceAssetIds, serviceClient)
      ).catch(() => undefined)
    : undefined
  const earlyPainterStyleUrls: Promise<string[] | undefined> | undefined = earlyPainterStyleRefs
    ?.then((refs) => refs?.map((ref) => ref.url))
  // ENG-757 — read through `readFormatIntent`, which clamps the client-writable metadata and keeps
  // the field carousel-only; the graphic path reads its shape the same way.
  const formatIntent = readFormatIntent((run as { metadata?: unknown } | null)?.metadata)
  // ENG-981 — a workspace lesson demanding real photos only puts the deck on the photo-only rule, as
  // the operator's own "no illustrations" does: unless the operator asked for illustrations this time
  // (a chat request supersedes the client's defaults), the photos are tried on every picture slide and
  // a slide none passed for takes no painted picture. Lessons that cannot be read switch nothing on.
  // A caller replaying a stored render (exports, Canva) reads no lessons: it takes the lessons that
  // render recorded, so the replay lays the slides out exactly as they were painted.
  const replayedRender = options.assetResolution === 'stored_only' ? options.semanticAssignmentSource : undefined
  const lessonPhotoOnlyIds = photoPolicyIsIllustrations(formatIntent?.photoPolicy)
    ? []
    : options.assetResolution === 'stored_only'
      ? recordedNoIllustrationsLessons(replayedRender)
      : await lessonsPromise.then((loaded) => (loaded?.ok ? realPhotosOnlyLessons(loaded.lessons).map((lesson) => lesson.id) : []))
  let photoPolicy: CarouselPhotoPolicy | undefined = lessonPhotoOnlyIds.length > 0 && !photoPolicyPlacesPhotos(formatIntent?.photoPolicy)
    ? 'real_photos'
    : formatIntent?.photoPolicy
  const allowRealPeople = photoPolicy === 'real_photos_with_people'
  // ENG-856 — "no illustrations" (`readFormatIntent` keeps it only beside a photo-placing policy):
  // photos are tried exactly as before, and a picture slide none covered is text-only, not drawn.
  const noIllustrations = formatIntent?.noIllustrations === true || lessonPhotoOnlyIds.length > 0
  // ENG-981 — the lessons that switched it on, when the operator did not: on the record, and in what the
  // chat is told (the operator never said "no illustrations" this time).
  const noIllustrationsLessonIds = formatIntent?.noIllustrations === true ? [] : lessonPhotoOnlyIds
  // ENG-917 — which of its uncovered slides may be painted as artwork instead (see the option).
  const noPhotoArtwork = noIllustrations ? options.noPhotoArtwork : undefined
  const chosenArtwork = new Set(noPhotoArtwork?.by === 'operator' ? noPhotoArtwork.positions : [])
  // ENG-2038 (Andre, 11 Nov: "No slide should be empty or have no images", everywhere) — a picture slide
  // no real photo passed for is never text-only any more: under "no illustrations" too, it takes a
  // photo-style AI picture (objects and setting, never a person the story names), as an unattended run
  // already did (ENG-917). The operator's ENG-917 choice is kept on the record but no longer needed.
  const textOnlyFor = (_position: number): boolean => false
  // ENG-890 review, finding 15 — the meaning policy the deck pass RESOLVED and stored, read back:
  // a layered re-render must not undo the slots the deck pass opened, nor check the cover against
  // different topic texts (its language included: the pipeline resolved it with
  // `resolveRunLanguage`). Review round 3, findings 9 and 14 — a deck made before ENG-890 has none,
  // and gets NONE here: its re-render runs no meaning floor, check or rewrite, exactly as before.
  // PR #1254 review, round 2 finding 11 — whether the deck closes on a call to action is read from the
  // saved role of its last slide as it is now, before the stored flag and before this render's profile.
  const storedMeaning = readCarouselCopyMeaning(
    carouselCopy.copy_meaning,
    storedSlides.length,
    (storedSlides.at(-1) as { copy_policy?: { archetype_role?: unknown } } | undefined)?.copy_policy?.archetype_role,
  )
  // ENG-890 follow-up — the names OUR sources go by, as the deck pass stored them; a deck stored
  // before them reads them from the article's sources, the array the deck pass read them from.
  const copyMeaning: CarouselCopyMeaningPolicy | undefined = storedMeaning
    ? {
        ...storedMeaning,
        sourceNames: storedMeaning.sourceNames
          ?? carouselSourceNames(normalizeSources(news.sources), { storyTexts: [...(storedMeaning.topicTexts ?? []), news.title] }),
        ...(formatIntent?.operatorCopy ? { operatorCopy: formatIntent.operatorCopy } : {}),
      }
    : undefined
  // ENG-890 (RC8) — the compact voice block the writer read, else the lens brief as before.
  const carouselVoiceBrief = buildCarouselVoiceBlock(brand.lensPayload) ?? brand.lensVoiceBrief ?? null
  // ENG-757 B — the operator's own photos for the slides: re-checked against THIS workspace (the
  // metadata is client-writable) and signed for the hour the render needs them.
  const operatorPhotoRows = workspaceId
    ? await signOperatorPhotos(
        sanitizeAdHocReferencePaths(formatIntent?.operatorPhotos, workspaceId),
        serviceClient,
      )
    : []
  // ENG-921 — what the operator asked in chat for the photo of each slide this repaint paints: their
  // own photo for that slide (re-checked against THIS workspace and signed like the others), or a
  // wider search. Read only off the repaint's own copy (`slidePhotoRequestsFor`).
  const photoRequests = slidePhotoRequestsFor({
    slides: storedSlides,
    fromOverride: Boolean(options.carouselCopyOverride),
    repaintOnly: options.repaintOnly ? new Set(options.repaintOnly) : undefined,
  })
  // ENG-1849 (review) — a "Fix slides" round can keep one slide's own photo (`keep_photo`) while it
  // repaints others: that keeps a photo, it asks for none, so it neither flips the deck's photo policy
  // nor makes the other repainted slides a photo ask; only its own slide goes to the desk. A repaint of
  // the kept slide alone (chat's one-slide rewrite) is unchanged.
  const keptPhotoOnly = photoRequests.size > 0
    && [...photoRequests.values()].every((request) => request.kind === 'keep_photo')
    && (options.repaintOnly ?? []).some((position) => !photoRequests.has(position))
  const askingPhotoRequests = keptPhotoOnly ? 0 : photoRequests.size
  // ENG-2326 — the deck's OWN ask for real photos, before a chat photo request on some of its slides is added.
  const deckPhotoAsk = carouselPhotoAsk({ photoPolicy, noIllustrations, operatorPhotoCount: operatorPhotoRows.length })
  // ENG-1162 — a later search-again / own-photo ask outranks a stored illustrations-only intent.
  photoPolicy = photoPolicyAfterLatestAsk(photoPolicy, askingPhotoRequests)
  // ENG-761 — "illustrations only": no photo is tried (cited, web-found or the operator's), the
  // matcher and the web photo search are skipped, every story slide takes a generated picture.
  const illustrationsOnly = photoPolicyIsIllustrations(photoPolicy)
  // ENG-1820 (4/4) — a deck made from a pasted YouTube video gets stills from that video, taken at the
  // moments its exact quotes were said. Started as soon as an illustrations-only ask is ruled out (so
  // such a deck never pays for one), hard-stopped so the painter keeps its window; an export only
  // reads what an earlier render stored.
  const videoStillsStartedAt = Date.now()
  const startVideoStills = (count: number, maxSections?: number, quoteMoments?: number) => (expectedWorkspaceId && !illustrationsOnly
    ? videoStillsForDeck({
        sources: normalizeSources(news.sources),
        count,
        ...(maxSections ? { maxSections } : {}),
        // ENG-1936 — a several-panel deck's further moments come from the video's camera shots.
        ...(quoteMoments !== undefined ? { quoteMoments, shotMap: true } : {}),
        runId,
        workspaceId: expectedWorkspaceId,
        serviceClient,
        deadline: Math.min(options.deadlineAt ?? videoStillsStartedAt + 300_000, videoStillsStartedAt + 300_000) - VIDEO_STILLS_RESERVE_MS,
        storedOnly: options.assetResolution === 'stored_only',
      }).catch(() => [] as VideoStill[])
    : Promise.resolve([] as VideoStill[]))
  // ENG-1893 (Andre, 5 Nov: "cut more moments") — a look copied from chat may stack several photos per
  // slide: its stills wait for the spot reading below and take one moment per panel. Every other deck
  // starts now, one per slide, as before.
  const stillsPerPanel = STACKED_PANEL_SPLIT && isChatReferenceChoice(styleMetadata) && youtubeVideoSource(normalizeSources(news.sources)) !== null
  // ENG-1936 step 4 — every deck from a YouTube video (a morning one included), not only a stacked look:
  // half its stills at its quotes, the other half from camera shots the quotes do not show, so the
  // slides are not four frames of one talking head. The same sections are paid; the map is ~0.6¢.
  const oneStillPerSlide = () => startVideoStills(storedSlides.length, undefined, Math.ceil(Math.min(MAX_VIDEO_STILLS, storedSlides.length) / 2))
  let videoStills: Promise<VideoStill[]> | null = stillsPerPanel ? null : oneStillPerSlide()
  const pinnedPhotoRows = workspaceId
    ? (await Promise.all([...photoRequests].map(async ([position, request]) => {
        // ENG-1500 — the slide's own earlier photo, for its new words: placed again as it was.
        if (request.kind === 'keep_photo') {
          return [{ position, row: { imageUrl: request.imageUrl, sourceUrl: request.sourceUrl, sourceName: request.credit ?? 'Photo', kept: true as const, ...(request.portrait ? { keptPortrait: true as const } : {}), ...(request.pagePortrait ? { keptPagePortrait: true as const } : {}), ...(request.shortName ? { keptShortName: true as const } : {}), ...(request.swapped ? { keptSwap: true as const } : {}) } }]
        }
        if (request.kind !== 'operator_photo') return []
        const [row] = await signOperatorPhotos(sanitizeAdHocReferencePaths([request.ref], workspaceId), serviceClient)
        return row ? [{ position, row }] : []
      }))).flat()
    : []
  const searchAgainRequests = [...photoRequests].flatMap(([position, request]) => (request.kind === 'search_again' ? [{ position, request }] : []))
  const searchAgain: (PhotoDeskSearchAgain & { slides: number[] }) | undefined = searchAgainRequests.length > 0
    ? {
        slides: searchAgainRequests.map((entry) => entry.position),
        ...(searchAgainRequests.find((entry) => entry.request.subject)?.request.subject
          ? { subject: searchAgainRequests.find((entry) => entry.request.subject)!.request.subject }
          : {}),
        // ENG-2038 — a "Fix slides" round carries one note per slide: every one leads the searches.
        ...(searchAgainRequests.filter((entry) => entry.request.subject).length > 1
          ? { subjects: Array.from(new Set(searchAgainRequests.flatMap((entry) => (entry.request.subject ? [entry.request.subject] : [])))) }
          : {}),
        excludePages: Array.from(new Set(searchAgainRequests.flatMap((entry) => entry.request.excludePages))),
        triedQueries: Array.from(new Set(searchAgainRequests.flatMap((entry) => entry.request.triedQueries))),
      }
    : undefined
  // ENG-2038 — each slide's own note, for the Pexels round.
  const slideSubjects = new Map(searchAgainRequests.flatMap((entry) => (entry.request.subject ? [[entry.position, entry.request.subject] as const] : [])))
  // ENG-977 fix-up — the operator ruled out outside material ("no web search", "only my figures",
  // "no external images"): no web or photo-library search and no cited source's photo. Their own
  // photos are still placed; a slide none covers takes the style's artwork, or is text-only under
  // "no illustrations" (ENG-856/917). Read from their own words (the brief, the draft taken out).
  // Asking in chat to search again (ENG-921) is their newer word, and searches as asked.
  const outsidePhotosOff = !illustrationsOnly && !searchAgain && outsidePhotosRuledOut(
    readOperatorBrief((run as { metadata?: unknown } | null)?.metadata).brief,
    readOwnCopyArticle(news)?.draft || formatIntent?.operatorCopy,
  )
  // A photo asked for in chat makes the slides it is for a photo ask, whatever the deck's own policy.
  const chatPhotoAskCount = operatorPhotoRows.length + askingPhotoRequests
  const baseTheme = resolveCarouselTheme(brand)
  // ENG-1890 (Andre, 4 Nov) — an example the operator attached sets the LAYOUT, type and treatment of
  // this piece; the COLOURS stay the brand's. The brand kit's own palette (not a style set's, not the
  // house default the reference-led profile carries) is what the slides are painted in. A kit with
  // no colours of its own keeps the example's, as before.
  //
  // ENG-1893 — the same for a look copied from an example in chat ("in the style of <Instagram
  // carousel>"): the example became a one-off style set, so the set's own hexes (`styleProfile.colors`
  // below) are the example's and must not win. Keyed on the choice this version is painted in, so a
  // switch to one of the brand's sets paints in that set's colours again.
  const referenceBrand = adHocReferences.length > 0 || isChatReferenceChoice(styleMetadata)
    ? referenceBrandColours(identity)
    : null
  // ─── An attachment silences the saved LOOK, but not the saved SKELETON ───
  //
  // Replacing the reference IMAGES was not enough, because the brand's look reaches the render
  // through a second, stronger channel: `visual_identity.carousel_style_profile` carries exact
  // hexes and a per-slide-class layout spec, and line ~690 below spreads `styleProfile.colors`
  // OVER the theme. On staging 2026-08-30 that profile's `background: '#586435'` painted the olive
  // green the operator saw while their bright reference sat in the slots being ignored. A prompt
  // asking a model to follow a reference cannot outvote a hex applied literally.
  //
  // So the visual half yields to the neutral house profile, and only the structural half is
  // carried across: `copyCapacity` is how much text a slide can hold. A single attached poster
  // cannot tell us that, and dropping it overflows or starves every slide.
  const brandStyleProfile = await resolveCarouselStyleProfile(brand, serviceClient)
  const chosenStyleProfile = adHocReferences.length > 0
    ? referenceLedStyleProfile(brandStyleProfile)
    : brandStyleProfile
  // ENG-846 — the operator asked for photos (the policy, or their own photos attached) and the
  // chosen set has no picture box anywhere: give its layouts one in their free space, for this
  // render only, so a photo can be placed. Every other deck keeps its profile as saved.
  const styleProfile = carouselPhotoAsk({ photoPolicy, noIllustrations, operatorPhotoCount: chatPhotoAskCount })
    ? withPhotoAskPictureBoxes(chosenStyleProfile)
    : chosenStyleProfile
  const headingRequest = headingFontRequestForCategory(styleProfile.heading.family)
  let resolvedFonts: CarouselRenderInput['theme']['fontProvenance'] = {}
  let fontFaces: Partial<Record<'heading' | 'body' | 'bodyBold' | 'accent', { dataUrl: string; weight: number; variable: boolean }>> = {}
  try {
    const [workspaceHeading, workspaceBody, workspaceBodyBold, workspaceAccent, bundledHeading, bundledBody, bundledBodyBold, bundledAccent] = await Promise.all([
      loadWorkspaceFont(serviceClient, workspaceId, 'heading', baseTheme.headingFont, 800, {
        catalogFallbackFamily: headingRequest,
      }),
      loadWorkspaceFont(serviceClient, workspaceId, 'body', baseTheme.bodyFont, 500, {
        catalogFallbackFamily: 'Montserrat',
      }),
      loadWorkspaceFont(serviceClient, workspaceId, 'body', baseTheme.bodyFont, 700, {
        catalogFallbackFamily: 'Montserrat',
      }),
      loadWorkspaceFont(serviceClient, workspaceId, 'accent', baseTheme.headingFont, 700, {
        catalogFallbackFamily: headingRequest,
      }),
      loadApprovedCarouselFont(headingRequest, 'heading'),
      loadApprovedCarouselFont(baseTheme.bodyFont, 'body'),
      loadApprovedCarouselFont(baseTheme.bodyFont, 'body_bold'),
      loadApprovedCarouselFont(headingRequest, 'accent'),
    ])
    const heading = workspaceHeading ?? bundledHeading
    const body = workspaceBody ?? bundledBody
    const bodyBold = workspaceBodyBold ?? bundledBodyBold
    const accent = workspaceAccent ?? bundledAccent
    fontFaces = {
      heading: { dataUrl: heading.dataUrl, weight: heading.weight, variable: workspaceHeading?.variable ?? bundledHeading.variable },
      body: { dataUrl: body.dataUrl, weight: body.weight, variable: workspaceBody?.variable ?? false },
      bodyBold: { dataUrl: bodyBold.dataUrl, weight: bodyBold.weight, variable: workspaceBodyBold?.variable ?? false },
      accent: { dataUrl: accent.dataUrl, weight: accent.weight, variable: workspaceAccent?.variable ?? bundledAccent.variable },
    }
    resolvedFonts = {
      heading: workspaceHeading ? workspaceProvenance(workspaceHeading) : bundledProvenance(bundledHeading),
      body: workspaceBody ? workspaceProvenance(workspaceBody) : bundledProvenance(bundledBody),
      bodyBold: workspaceBodyBold ? workspaceProvenance(workspaceBodyBold) : bundledProvenance(bundledBodyBold),
      accent: workspaceAccent ? workspaceProvenance(workspaceAccent) : bundledProvenance(bundledAccent),
    }
  } catch (error) {
    console.warn('[html-carousel] font resolution unavailable:', error)
  }
  // ENG-979 — the operator's attached logo for this piece, else the brand kit's. ONE theme field
  // (`brandMarkUrl`) carries it to every renderer: painted, template, compositor stamp and export.
  const brandMark = await loadCarouselLogo(formatIntent?.operatorLogo, workspaceId, serviceClient)
  const theme: CarouselRenderTheme = applyManualColorOverrides({
    ...baseTheme,
    ...(styleProfile.colors ?? {}),
    ...(referenceBrand?.roles ?? {}),
    headingFontCategory: styleProfile.heading.family === 'serif'
      ? 'serif'
      : styleProfile.heading.family === 'condensed_sans'
        ? 'condensed_sans'
        : 'sans',
    headingFontDataUrl: fontFaces.heading?.dataUrl,
    headingFontWeight: fontFaces.heading?.weight,
    headingFontVariable: fontFaces.heading?.variable,
    headingFontResolvedName: resolvedFonts.heading?.family,
    headingFontResolvedFile: resolvedFonts.heading?.file,
    headingFontMatched: resolvedFonts.heading?.exact,
    bodyFontDataUrl: fontFaces.body?.dataUrl,
    bodyFontWeight: fontFaces.body?.weight,
    bodyFontVariable: fontFaces.body?.variable,
    bodyBoldFontDataUrl: fontFaces.bodyBold?.dataUrl,
    bodyBoldFontWeight: fontFaces.bodyBold?.weight,
    bodyBoldFontVariable: fontFaces.bodyBold?.variable,
    accentFont: resolvedFonts.accent?.family,
    accentFontDataUrl: fontFaces.accent?.dataUrl,
    accentFontWeight: fontFaces.accent?.weight,
    accentFontVariable: fontFaces.accent?.variable,
    fontProvenance: resolvedFonts,
    brandMarkUrl: brandMark?.signedUrl,
    brandMarkStoragePath: brandMark?.storagePath,
    ...(brandMark?.operatorLogo ? { operatorLogo: true } : {}),
    // ENG-979 follow-up — "the logo on every slide", read from the run so a redo or an added slide keeps it.
    ...(formatIntent?.logoEverySlide ? { logoEverySlide: true } : {}),
    // ENG-803 — the brand's own logo position and size; null = follow the reference, as before.
    logoPlacement: brand.logoPlacement ?? null,
  }, brand.colorOverrides)
  const verifiedSources = normalizeSources(news.sources)
  const exactCopy = storedMeaning?.exactCopy === true
  // ENG-994 — written from the operator's own copy: an own-copy article (ENG-893, the pipeline's
  // `operatorCopyFor` reads it first) or the intent's pasted draft.
  const ownCopyDeck = Boolean(readOwnCopyArticle(news)) || Boolean(formatIntent?.operatorCopy?.trim())
  const sourceLine = carouselSourceLine(news.sources)
  const sourceLineOverBudgetPositions: number[] = []
  const slideDrafts: CarouselRenderSlide[] = storedSlides.map((slide, index) => {
    const content = slide.content ?? {}
    const kind = carouselSlideKindForPosition(index + 1, storedSlides.length, storedMeaning?.closing)
    // ENG-609 — the copy pass persists the brand end card as `copy_policy.archetype_role:
    // 'close_cta'`, and every re-render (variants, regenerate-slide, export) rebuilds its slides
    // from THIS row, so the role has to be read back here or the end card is re-rendered as a
    // "The takeaway" content slide on the second pass.
    const persistedRole = (slide as { copy_policy?: { archetype_role?: unknown } }).copy_policy?.archetype_role
    const isEndCard = persistedRole === 'close_cta' && index === storedSlides.length - 1
    const endsOnStory = index > 0 && index === storedSlides.length - 1 && (storedMeaning?.closing === 'story' || storedMeaning?.closing === 'as_written')
    const referenceLayout = resolveCarouselReferenceEntry(styleProfile, {
      position: index + 1,
      kind,
      ...(endsOnStory ? { endsOnStory: true as const } : {}),
      ...(isEndCard ? { styleArchetypeRole: 'close_cta' as const } : {}),
    })?.layout
    const dateBadge = referenceLayout?.dateBadge
    const sourceDate = text(news.date) || verifiedSources.find((source) => source.published_date)?.published_date
    const fittedSourceLine = referenceLayout?.sourceFooter?.present && !exactCopy
      ? fitCarouselSecondaryCopy(
          sourceLine,
          resolveCarouselSafeAreaContract({
            profile: styleProfile,
            slide: { position: index + 1, kind },
            canvas: { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT },
            hasBrandMark: Boolean(brandMark?.signedUrl),
            logoPlacement: brand.logoPlacement ?? null,
            copySample: sourceLine,
          }).slots.footer,
          { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT },
        )
      : undefined
    if (fittedSourceLine?.overBudget) sourceLineOverBudgetPositions.push(index + 1)
    // ENG-995 — the closing call to action itself, told from a story slide on a closer's layout (a
    // two-slide deck's slide 2) by the meaning the deck pass stored; a deck stored without one has none.
    const closingCallToAction = isEndCard && storedMeaning
      ? isCarouselEndCardSlide({ position: index + 1, styleArchetypeRole: 'close_cta' }, storedMeaning)
      : false
    return {
      position: index + 1,
      kind,
      ...(isEndCard ? { styleArchetypeRole: 'close_cta' as const } : {}),
      ...(closingCallToAction ? { endCard: true as const } : {}),
      // ENG-2330 — the closing slide of a product brand's deck: the product, from the photo matched when it was written.
      ...(closingCallToAction && storedMeaning?.closing === 'product' ? { productClose: true as const } : {}),
      ...(endsOnStory ? { endsOnStory: true as const } : {}),
      // ENG-975 — an exact-copy deck carries the operator's words and nothing else: no date badge, no
      // source footer (above), and no article title standing in for a cover they left without a headline.
      dateLabel: carouselSlideDateLabel({ sourceDate, dateBadge, exactCopy, ownCopy: ownCopyDeck }),
      ...storedSlideCopy(content, { isCover: index === 0 && !exactCopy, articleTitle: news.title }),
      highlightPhrase: text(content.highlight_phrase) || text(content.accent_text) || undefined,
      // ENG-762 — the second text block, when the copy pass wrote one.
      secondaryBody: text(content.secondary_body) || undefined,
      attribution: text(content.credit) || text(content.attribution),
      // ENG-416 — bound to the footer slot's measured capacity. `carouselSourceLine` already caps
      // the raw string; this caps it against THIS slide's resolved geometry, which is what the
      // renderer actually paints into. Unbounded copy here reached the canvas edge on 2026-08-30.
      //
      // `overBudget` is recorded, not discarded: a shortened or dropped attribution is exactly the
      // kind of change that must not ship silently, and this is the only place that knows it
      // happened. It reaches QA through `sourceLineOverBudgetPositions` below.
      sourceLine: fittedSourceLine?.text || undefined,
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    }
  })
  // ENG-808 — the painter's style references, warmed once its routing is knowable: raw mode routes
  // by slide position/role alone, so the exact set is read off the manifests' own routing.
  if (referencePrewarm && earlyPainterStyleUrls && options.prewarmPainterReferences) {
    const { referenceMode } = options.prewarmPainterReferences
    const draftInput: CarouselRenderInput = {
      runId,
      contentOutputId: contentOutput.id,
      width: CAROUSEL_RENDER_WIDTH,
      height: CAROUSEL_RENDER_HEIGHT,
      theme,
      styleProfile,
      // Routing input only — the raw routing never reads it. The two real inputs set it below.
      referenceLed: false,
      slides: slideDrafts,
    }
    void earlyPainterStyleUrls
      .then((styleUrls) => {
        if (!styleUrls?.length) return
        referencePrewarm.warm(
          painterStyleReferenceUrls({ input: draftInput, styleUrls, mode: referenceMode }),
          'style',
          { describeStyle: referenceMode === 'raw' },
        )
      })
      // Warming is an optimisation: a routing error here leaves the painter to prepare its own.
      .catch(() => {})
  }
  // Staging, 29 Sep (review round 1) — the painted path's photo spots, read off the routed references'
  // PIXELS once (run on through a photo's dark tail to its flat panel, never under the body copy), and
  // carried on the profile this render hands on: the photo desk sizes its windows from the very spots
  // the painter keys and fills. Started now, so the downloads overlap the photo search; a reference
  // that cannot be fetched keeps its analysed spots, for the desk and the painter alike.
  const spotReadingPromise = options.photoDesk === true && !illustrationsOnly && painterAdHocStyleUrls.length === 0 && carouselSetHasPhotoSpot(styleProfile)
    ? (async () => {
        const styleUrls = (await earlyPainterStyleUrls)
          ?? await loadSelectedStyleReferenceUrls(styleReferenceAssetIds, serviceClient).catch(() => [] as string[])
        return readRoutedPhotoSpots({
          input: { runId, contentOutputId: contentOutput.id, width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT, theme, styleProfile, slides: slideDrafts },
          styleUrls,
          // The painter's references are already being prepared: their bytes are reused.
          ...(referencePrewarm ? { prewarm: referencePrewarm } : {}),
          // ENG-1893 — only a look copied from an example in chat has its stacked photos read as panels.
          splitStackedPanels: STACKED_PANEL_SPLIT && isChatReferenceChoice(styleMetadata),
        })
      })().catch(() => undefined)
    : undefined
  if (!videoStills) {
    videoStills = (async () => {
      const reading = spotReadingPromise ? await spotReadingPromise : undefined
      const sizes = photoWindowSizes({
        input: { runId, contentOutputId: contentOutput.id, width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT, theme, styleProfile: reading?.profile ?? styleProfile, slides: slideDrafts },
        styleCount: painterAdHocStyleUrls.length || styleReferenceAssetIds.length,
      })
      const panels = slideDrafts.reduce((count, slide) => count + Math.max(1, sizes.get(slide.position)?.spotCount ?? 1), 0)
      // ENG-1893 (Andre, 5 Nov) — one quote moment per slide; the panels' further moments spread over the video.
      return panels > storedSlides.length
        ? startVideoStills(panels, MAX_VIDEO_STILLS_FOR_PANELS, storedSlides.length)
        : oneStillPerSlide()
    })().catch(() => [] as VideoStill[])
  }
  const primaryImageUrl = text(news.image_scrape_url)
  const articleTitle = text(news.title) || slideDrafts[0]?.headline || 'News update'
  const subjectInput = {
    articleTitle,
    articleSummary: text(news.summary),
    slides: slideDrafts.map((slide) => ({
      position: slide.position,
      headline: slide.headline,
      body: slide.body,
    })),
    verifiedSources: verifiedSources.map((source) => ({
      title: source.title,
      excerpt: source.excerpt,
    })),
  }
  // ENG-2326 — a product brand with a saved product photo: which slides are about exactly that product, asked while the photo
  // search runs. Null (and no call) for every other workspace. A slide whose layout has no picture box is asked about
  // only where the painter paints it a picture anyway: a painted deck with no style set or example to follow.
  const paintsPicturesWithoutBox = options.prewarmPainterReferences !== undefined
    && styleReferenceAssetIds.length === 0 && adHocReferences.length === 0
  // Never where the operator chose: an illustrations-only deck, a slide's own photo, note or search, chosen artwork.
  // A real-photo deck takes the photo itself, so only on a layout with a picture box.
  const brandProductPhotos = options.assetResolution === 'stored_only' || !workspaceId || illustrationsOnly
    ? Promise.resolve(null)
    : loadBrandProductPhotos(serviceClient, workspaceId, styleReferenceAssetIds)
  const brandProductPromise = options.assetResolution === 'stored_only' || !workspaceId || illustrationsOnly
    ? Promise.resolve(null)
    : (async () => {
        const photos = await brandProductPhotos
        if (!photos) return null
        const repainted = options.repaintOnly ? new Set(options.repaintOnly) : undefined
        const plan = await planBrandProductSlides({
          brandName: publicBrandName(baseTheme.brandName),
          photos,
          articleTitle,
          ...(formatIntent?.instructions ? { brief: formatIntent.instructions } : {}),
          slides: slideDrafts
            .filter((slide) => slide.styleArchetypeRole !== 'close_cta'
              && (!repainted || repainted.has(slide.position))
              && !photoRequests.has(slide.position) && !chosenArtwork.has(slide.position) && !textOnlyFor(slide.position)
              && ((paintsPicturesWithoutBox && !deckPhotoAsk) || referenceSlideHasPictureBox(styleProfile, slide)))
            .map((slide) => ({ position: slide.position, headline: slide.headline, ...(slide.body ? { body: slide.body } : {}) })),
          // ENG-2421 — the product on every picture slide, drawn by the painter: a painted deck not asked for real photos.
          fillScenes: options.prewarmPainterReferences !== undefined && !deckPhotoAsk,
          // A repaint sees only some slides: its scenes take the photo the deck closes on, when it has one.
          ...(options.repaintOnly && storedMeaning?.closingProduct?.assetId ? { deckPhotoAssetId: storedMeaning.closingProduct.assetId } : {}),
          ...(options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }),
          attribution: runCostAttribution(runId, run as { client_workspace_id?: string | null; metadata?: unknown } | null),
        })
        return plan.status === 'no_product_photo' ? null : { photos, plan }
      })().catch((error) => {
        console.warn('[render-html-carousel] brand product slides not planned:', error instanceof Error ? error.message : error)
        return null
      })
  // ENG-889 — the deck's one entity-classifier call (10 s at most), started as soon as the slides'
  // copy is known and awaited only after the source-photo wait it runs beside; skipped near the
  // caller's deadline. An export replay does not ask: it re-derives nothing a photo decision hangs on.
  const entityClassification: Promise<CarouselEntityClassification> = options.assetResolution === 'stored_only'
    ? Promise.resolve({ status: 'unavailable', reason: 'not asked on an export replay' })
    : classifyCarouselEntities({
        // ENG-2231 — and the names in the editors' picture notes, so a person named only there can be confirmed.
        // FIRST: the classifier keeps only its first 40 phrases, and a note's name must never be the one cut.
        phrases: Array.from(new Set([
          ...[...slideSubjects.values()].flatMap((note) => pictureNotePhrases(note)),
          ...carouselSubjectCandidatePhrases(subjectInput),
        ])),
        articleTitle,
        articleSummary: subjectInput.articleSummary,
        deadlineAt: options.deadlineAt,
      })
  // ENG-2444 — each slide's picture brief (who or what its photo shows, and its Google Images searches), asked beside
  // the classifier and awaited with it. Only for a render with the photo desk; never on an export replay, an illustrations-only deck or one the operator kept
  // off outside material; skipped near the deadline, as the classifier is. Skipped or failed, the desk runs as before.
  const pictureBriefsPromise: Promise<PictureBriefResult> = options.photoDesk !== true || options.assetResolution === 'stored_only' || illustrationsOnly || outsidePhotosOff
    ? Promise.resolve({ status: 'skipped', briefs: [] })
    : planCarouselPictureBriefs({
        articleTitle,
        slides: slideDrafts
          .filter((slide) => slide.styleArchetypeRole !== 'close_cta')
          .map((slide) => ({ position: slide.position, headline: slide.headline, ...(slide.body ? { body: slide.body } : {}) })),
        sources: verifiedSources.map((source) => ({ title: source.title ?? null, url: source.url })),
        deadlineAt: options.deadlineAt,
      })
  // ENG-808 — the photo search starts here: source photos, the matcher, the web search, the fetches.
  const photoSearchStartedAt = Date.now()
  const resolvedSourceImages = await earlySourceImages
  const sourcePhotos: CarouselSourcePhotosWindow = {
    startedAt: sourcePhotosStartedAt,
    endedAt: sourcePhotosEndedAt ?? Date.now(),
  }
  const verifiedRealImageRows: ResolvedSourceImage[] = [
    ...(primaryImageUrl ? [primarySourcePhotoRow(primaryImageUrl, verifiedSources[0], resolvedSourceImages)] : []),
    ...resolvedSourceImages.filter(
      (candidate) =>
        candidate.imageUrl !== primaryImageUrl &&
        (!primaryImageUrl || candidate.sourceUrl !== verifiedSources[0]?.url),
    ),
  ].slice(0, storedSlides.length)

  const [subjectEntityClassification, pictureBriefs] = await Promise.all([entityClassification, pictureBriefsPromise])
  const derivedRequirements = deriveCarouselSubjectRequirements({
    ...subjectInput,
    ...(subjectEntityClassification.status === 'classified' ? { entityKinds: subjectEntityClassification.kinds } : {}),
  })
  // ENG-2245 — a picture note asking to show a real person makes them the slide's named person: the photo desk
  // looks for a real photo of them first (never on an export replay, which re-derives nothing).
  const noteRequirements = options.assetResolution === 'stored_only' || subjectEntityClassification.status !== 'classified'
    ? derivedRequirements
    : withPictureNotePeople(derivedRequirements, slideSubjects, subjectEntityClassification.kinds)
  // ENG-2444 — the briefs of the slides the operator did not ask about (a note, their own photo, a kept photo own those):
  // a person brief names who the slide's photo shows, and every brief leads the desk's Google Images search.
  const deskBriefs = new Map<number, PictureBrief>(pictureBriefs.briefs
    .filter((brief) => !photoRequests.has(brief.position))
    .map((brief) => [brief.position, brief]))
  const subjectRequirements = applyPictureBriefs(noteRequirements, deskBriefs, { notedPositions: new Set(photoRequests.keys()) })
  const requirementByPosition = new Map(
    subjectRequirements.map((requirement) => [requirement.position, requirement]),
  )
  // ENG-889 — a slide of this deck names someone who may be a person: every story picture is checked.
  const deckNamesPeople = subjectRequirements.some((requirement) => (requirement.identityEntities?.length ?? 0) > 0)
  // ENG-2231 (Andre, 22 Nov) — the real people a slide with no real photo shows as a likeness: the ones its editor's
  // picture note asks for, or, with no note, the ones its words name; classifier-confirmed people only. Not on an
  // export replay (it re-derives nothing) and not where the editor asked for the people drawn as sketches (ENG-2233).
  const entityKinds = subjectEntityClassification.status === 'classified' ? subjectEntityClassification.kinds : undefined
  const likenessNamesFor = (position: number): string[] => {
    if (options.assetResolution === 'stored_only' || photoPolicy === 'illustrations_with_people') return []
    const note = slideSubjects.get(position)
    return note ? requestedLikenessNames(note, entityKinds) : wordsLikenessNames(requirementByPosition.get(position))
  }
  /**
   * ENG-2231 review — the names in a slide's picture note the classifier did not place (cut, unavailable or unsure):
   * possibly real people, so the slide keeps the figure ban (they are redacted from the prompt) and goes to review.
   * Not where the note already gives a likeness, nor on an export replay.
   */
  const unconfirmedNoteNamesFor = (position: number): string[] => {
    if (options.assetResolution === 'stored_only' || likenessNamesFor(position).length > 0) return []
    return unconfirmedNoteNames(slideSubjects.get(position), entityKinds)
  }
  /**
   * ENG-2231 — what a painter-drawn artwork slide (the photo desk's, or one a repaint's operator chose as artwork)
   * carries for the person its note or words name: their likeness and its hold; or, for a note's name nobody could
   * place, the figure ban and its hold.
   */
  const artworkPersonFields = (position: number): {
    reasonCodes: string[]
    rationale?: string
    figureBan?: 'slide'
    personLikeness?: { names: string[]; depiction: 'photo_real' | 'drawn' }
  } => {
    const likeness = likenessNamesFor(position)
    if (likeness.length > 0) {
      return {
        reasonCodes: [AI_PERSON_LIKENESS_CODE],
        rationale: `No real photo of ${personLikenessNames(likeness)} passed for this slide, so the painter paints a likeness of them. It is held for a person to check before it posts.`,
        personLikeness: { names: likeness, depiction: noPhotoPictureRegister({ photoPolicy, noIllustrations }) === 'photographic' ? 'photo_real' : 'drawn' },
      }
    }
    if (allowRealPeople !== true && unconfirmedNoteNamesFor(position).length > 0) {
      return { reasonCodes: [PICTURE_NOTE_PERSON_UNCONFIRMED_CODE], figureBan: 'slide' }
    }
    return { reasonCodes: [] }
  }

  if (options.assetResolution === 'stored_only') {
    // Replay the render's own semantic assignment. Pairing source N with slide N — which is what
    // this path used to do — has no relationship to what the matcher decided, so an export could
    // put slide 3's photo on slide 1 and attribute it to the wrong outlet. A legacy variant with no
    // persisted manifest keeps the old positional behaviour, flagged in its reason code.
    const variantManifest = options.semanticAssignmentSource !== undefined
      ? inspectCarouselSemanticAssignments(options.semanticAssignmentSource)
      : { status: 'absent' as const, assignments: [] as const }
    const copyManifest = inspectCarouselSemanticAssignments(carouselCopy.render_metadata)
    const persistedManifest = variantManifest.status === 'absent' ? copyManifest : variantManifest
    // ENG-921 — a photo the operator put on one slide in chat is not among the run's slide photos:
    // its stored ref is re-checked against this workspace and signed fresh too.
    const chatPhotoRefs = Array.from(new Set(persistedManifest.assignments
      // ENG-2326 — and so is a brand's own product photo.
      .filter((entry) => (entry.candidateId?.startsWith(OPERATOR_PHOTO_ID_PREFIX) || entry.candidateId === BRAND_PRODUCT_CANDIDATE_ID) && entry.sourceUrl
        && !operatorPhotoRows.some((row) => row.sourceUrl === entry.sourceUrl))
      .map((entry) => entry.sourceUrl!)))
    const replayOperatorRows = chatPhotoRefs.length > 0 && workspaceId
      ? [...operatorPhotoRows, ...await signOperatorPhotos(sanitizeAdHocReferencePaths(chatPhotoRefs, workspaceId), serviceClient)]
      : operatorPhotoRows
    const slides = slideDrafts.map((slide, index) => {
      const replayed = replayAssignedPhoto({
        position: slide.position,
        index,
        manifest: persistedManifest,
        legacyRows: verifiedRealImageRows,
      })
      // ENG-757 B — an operator photo's stored URL is its own-storage ref (a signed link would have
      // expired by the time an export replays it); sign it fresh from the rows loaded above.
      const replayedOperatorRow = replayed && (replayed.candidateId?.startsWith(OPERATOR_PHOTO_ID_PREFIX) || replayed.candidateId === BRAND_PRODUCT_CANDIDATE_ID)
        ? replayOperatorRows.find((row) => row.sourceUrl === replayed.sourceUrl)
        : undefined
      // ENG-2326 — a product photo that is gone (removed from the brand kit) has no address of its own to fall back to.
      const lostProductPhoto = replayed?.candidateId === BRAND_PRODUCT_CANDIDATE_ID && !replayedOperatorRow
      const resolved = replayed && !lostProductPhoto
        ? {
            // ENG-2330 — a closing product slide that shows the product is replayed as the picture slide it was.
            ...(slide.productClose && replayed.candidateId === BRAND_PRODUCT_CANDIDATE_ID ? asPictureSlide(slide) : slide),
            resolvedImageUrl: replayedOperatorRow?.imageUrl ?? replayed.imageUrl,
            // ENG-1893 — the further panel photos the render stored, at their stored addresses.
            ...(replayed.extraPhotos?.length ? { extraResolvedImageUrls: replayed.extraPhotos.map((extra) => extra.imageUrl) } : {}),
            asset: {
              assetType: 'real_photo' as const,
              reasonCode: replayed.reasonCode,
              sourceUrl: replayed.sourceUrl,
              credit: replayed.credit,
              candidateId: replayed.candidateId,
              matchScore: replayed.matchScore,
              subjectGate: replayed.subjectGate,
              reasonCodes: replayed.reasonCodes,
              ...(replayed.extraPhotos?.length ? { extraPhotos: replayed.extraPhotos } : {}),
            },
          }
        : slide
      const archetype = selectCarouselSlideArchetype(styleProfile, resolved, slideDrafts.length, deckArchetypeIdAt(slide.position))
      return {
        ...resolved,
        styleArchetypeId: archetype.id,
        styleArchetypeRole: archetype.role,
        styleArchetypeReason: archetype.reason,
      }
    })
    return {
      carouselCopy,
      articleTitle: text(news.title) || slideDrafts[0]?.headline || 'News update',
      articleSummary: text(news.summary),
      brandVoiceBrief: carouselVoiceBrief,
      copyMeaning,
      researchSourceCount: verifiedSources.length,
      resolvedRealImageCount: verifiedRealImageRows.length,
      requestedImageCount: storedSlides.length,
      imageMatch: {
        model: persistedManifest.status === 'present'
          ? 'persisted-semantic-assignment'
          : persistedManifest.status === 'unreadable'
            ? 'unreadable-semantic-assignment'
            : 'stored-source-order',
        status: 'matched',
        analyses: [],
        scores: [],
        gateResults: [],
        assignments: [],
      },
      visualSearch: {
        provider: 'openrouter', model: 'disabled-for-export', status: 'skipped',
        requestedImages: 0, candidatePages: [],
      },
      adHocStyleReferenceUrls: adHocStyleReferenceUrls(brand),
      styleReferenceAssetIds,
      subjectRequirements,
      subjectEntityClassification,
      ...(photoPolicy ? { photoPolicy } : {}),
      ...(noIllustrations ? { noIllustrations: true as const } : {}),
      ...(noIllustrationsLessonIds.length > 0 ? { noIllustrationsLessonIds } : {}),
      sourcePhotos,
      semanticAssignments: persistedManifest.status === 'present' ? persistedManifest.assignments : [],
      input: {
        runId,
        contentOutputId: contentOutput.id,
        width: CAROUSEL_RENDER_WIDTH,
        // ENG-1591 — an export describes slides that exist: a deck painted 4:5 is 1350 tall.
        height: options.canvasHeight ?? CAROUSEL_RENDER_HEIGHT,
        theme,
        styleProfile,
        referenceLed: adHocReferences.length > 0,
        ...(referenceBrand ? { referenceBrandPalette: referenceBrand.palette } : {}),
        ...lessonsField(await visualLessonsPromise),
        slides,
      },
    }
  }
  // ENG-609 — the brand end card takes no photograph and no generated content image: its pixels
  // are the closer's layout plus the logo. Leaving it in the pool let the matcher hand it a source
  // photo and flip its archetype to photo_explainer — and a photo on a "Follow us" card is the
  // wrong thing on the client's account, not a near miss.
  const storySlideDrafts = slideDrafts.filter((slide) => slide.styleArchetypeRole !== 'close_cta')
  // ENG-762 (3) — only a slide whose layout has a picture box takes a picture: no photo from the
  // pool, no web search, no generated picture for a text card on plain background.
  // ENG-1893 — a deck painted from an operator's example AND made from a YouTube video: every story
  // slide may take a picture. The reference-led profile is the house default, whose text slides have
  // no picture box, so the video's own stills reached the cover alone while the painter drew AI art
  // on every other slide from the example (staging, 4 Nov). The subject gate still decides each one.
  const exampleFromVideo = adHocReferences.length > 0 && !illustrationsOnly && youtubeVideoSource(normalizeSources(news.sources)) !== null
  const allPictureSlideDrafts = storySlideDrafts.filter((slide) => exampleFromVideo || referenceSlideHasPictureBox(styleProfile, slide))
  // ENG-917 (review round 1) — a repaint searches only the slides it paints that may still take a
  // photo: a kept slide is the earlier render's, and a slide chosen for artwork is artwork.
  const repaintOnly = options.repaintOnly ? new Set(options.repaintOnly) : undefined
  const pictureSlideDrafts = repaintOnly
    ? allPictureSlideDrafts.filter((slide) => repaintOnly.has(slide.position) && !chosenArtwork.has(slide.position))
    : allPictureSlideDrafts
  const repaintArtworkWithoutSearch = new Map<number, Pick<CarouselRenderSlide, 'asset'>>(
    repaintOnly
      ? allPictureSlideDrafts
          .filter((slide) => repaintOnly.has(slide.position) && chosenArtwork.has(slide.position))
          .map((slide) => {
            // ENG-2231 review — a repaint's artwork slide gets the same likeness (or ban) as the photo desk's.
            const person = artworkPersonFields(slide.position)
            return [slide.position, {
              asset: {
                assetType: 'typographic_fallback' as const,
                reasonCode: 'no_semantic_image_match' as const,
                reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK, ...person.reasonCodes],
                rationale: person.rationale ?? 'The operator chose artwork for this slide, which had no real photo: the painter draws the set\'s picture as artwork, no real face, never a photograph.',
                ...(requirementByPosition.get(slide.position)?.kind ? { subjectKind: requirementByPosition.get(slide.position)!.kind } : {}),
                ...((requirementByPosition.get(slide.position)?.personEntities?.length ?? 0) > 0 || person.figureBan ? { figureBan: 'slide' as const } : {}),
                ...(person.personLikeness ? { personLikeness: person.personLikeness } : {}),
              },
            }] as const
          })
      : [],
  )
  /** ENG-917 — a slide a repaint keeps: never painted, so never pictured; its record is the earlier render's. */
  const keptByRepaint = new Map<number, Pick<CarouselRenderSlide, 'asset'>>(
    repaintOnly
      ? slideDrafts.filter((slide) => !repaintOnly.has(slide.position)).map((slide) => [slide.position, {
          asset: { assetType: 'typographic_fallback' as const, reasonCode: 'layout_has_no_picture' as const, reasonCodes: ['kept_from_earlier_render'] },
        }])
      : [],
  )
  const noPictureByPosition = new Map<number, Pick<CarouselRenderSlide, 'asset'>>(
    storySlideDrafts
      .filter((slide) => !allPictureSlideDrafts.includes(slide))
      .map((slide) => [slide.position, {
        asset: {
          assetType: 'typographic_fallback' as const,
          reasonCode: 'layout_has_no_picture' as const,
          // ENG-981 — except under "no illustrations": the painter paints no picture on it at all.
          ...(textOnlyFor(slide.position) ? { reasonCodes: [NO_ILLUSTRATIONS_TEXT_CARD_CODE] } : {}),
          // ENG-889 — the painter now keeps STYLE's picture on a slide with no story picture; on a
          // slide that names a confirmed person it must keep it WITHOUT a figure (its ban keys on
          // `figureBan`).
          ...((requirementByPosition.get(slide.position)?.personEntities?.length ?? 0) > 0
            ? { subjectKind: 'named_person' as const, figureBan: 'slide' as const }
            : {}),
        },
      }]),
  )
  // ENG-921 (review round 1) — what the operator said the photo should show is read by the matcher too,
  // so a photo of it is judged against their ask as well as the slide's words.
  const subjectFor = (position: number) => {
    const request = photoRequests.get(position)
    return request?.kind === 'search_again' ? request.subject : undefined
  }
  // ENG-2444 — the slide's picture brief, as soft context only: never the strict `photoWanted`, which is the operator's.
  const briefSubjectFor = (position: number) => {
    const brief = deskBriefs.get(position)
    return brief && brief.kind !== 'none' && brief.subject ? brief.subject : undefined
  }
  const matchSlides: CarouselImageMatchSlide[] = pictureSlideDrafts.map((slide) => ({
    position: slide.position,
    headline: slide.headline,
    body: subjectFor(slide.position)
      ? `${slide.body ?? ''}\nPhoto wanted: ${subjectFor(slide.position)}`.trim()
      : briefSubjectFor(slide.position)
        ? `${slide.body ?? ''}\nPicture brief: ${briefSubjectFor(slide.position)}`.trim()
        : slide.body,
    // ENG-2061 — and a frame that does not show it never covers the slide, however well it fits the words.
    ...(subjectFor(slide.position) ? { photoWanted: subjectFor(slide.position) } : {}),
  }))
  const operatorCandidates: CarouselImageCandidate[] = [...operatorPhotoRows, ...pinnedPhotoRows.map((entry) => entry.row)].map((candidate, index) => ({
    ...candidate,
    id: `${OPERATOR_PHOTO_ID_PREFIX}${index + 1}`,
  }))
  // ENG-921 — each photo the operator put on a named slide in chat: its candidate id → that slide.
  const pinnedOperatorPhotos = new Map(pinnedPhotoRows.map((entry, index) => [`${OPERATOR_PHOTO_ID_PREFIX}${operatorPhotoRows.length + index + 1}`, entry.position]))
  const excludedPages = new Set(searchAgain?.excludePages ?? [])
  // ENG-983 — a repaint never places again an operator photo one of its kept slides shows. It stays in
  // the pool, so its copies are grouped with it and kept off the repainted slides too.
  const keptPhotoKeys = new Set((options.keptPhotoUrls ?? []).map((url) => photoUrlKey(url) ?? url))
  const notKept = (candidate: CarouselImageCandidate) => !isOperatorPhotoCandidate(candidate)
    || (!keptPhotoKeys.has(photoUrlKey(candidate.imageUrl) ?? candidate.imageUrl) && !keptPhotoKeys.has(candidate.sourceUrl))
  // ENG-1820 (4/4) — the video's stills compete with the cited photos: the matcher places one only
  // where it fits its slide (subject gate, scores, duplicate groups), never forced like an attachment.
  const videoStillRows = await videoStills
  const verifiedCandidates: CarouselImageCandidate[] = illustrationsOnly ? [] : [
    ...operatorCandidates,
    ...videoStillRows
      .map((candidate, index) => ({ ...candidate, id: `${SOURCE_VIDEO_STILL_ID_PREFIX}${index + 1}` }))
      // ENG-921 — searching again, a still the last search turned down for the slide is left out too.
      .filter((candidate) => !excludedPages.has(candidate.sourceUrl)),
    ...(outsidePhotosOff ? [] : verifiedRealImageRows)
      .map((candidate, index) => ({ ...candidate, id: `${VERIFIED_SOURCE_IMAGE_ID_PREFIX}${index + 1}` }))
      // ENG-921 — searching again, a cited photo the last search turned down for the slide is left out.
      .filter((candidate) => !excludedPages.has(candidate.sourceUrl)),
  ]
  // ENG-891 — on the painted path the PHOTO DESK searches every source at once (cited, the web from
  // three angles, Wikimedia Commons), measures every candidate, and checks each pair — for every
  // slide that needs a real image (Andre, 29 Sep: "where real images are needed, search the web
  // instead of leaving them blank"): every picture slide on a photo ask, and on any other deck each
  // slide whose style reference shows a photograph. No photo passes → the set's picture as artwork.
  const photoAsk = carouselPhotoAsk({ photoPolicy, noIllustrations, operatorPhotoCount: chatPhotoAskCount })
  const spotReading = spotReadingPromise ? await spotReadingPromise : undefined
  // The profile the desk sizes from and the painter renders with: the same photo spots in both.
  const paintedStyleProfile = spotReading?.profile ?? styleProfile
  const deskWindows = options.photoDesk === true && !illustrationsOnly
    ? photoWindowSizes({
        input: { runId, contentOutputId: contentOutput.id, width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT, theme, styleProfile: paintedStyleProfile, slides: slideDrafts },
        styleCount: painterAdHocStyleUrls.length || styleReferenceAssetIds.length,
      })
    : undefined
  const deskPositions = new Set(deskWindows
    ? pictureSlideDrafts.filter((slide) => photoAsk || (keptPhotoOnly && photoRequests.has(slide.position)) || deskWindows.get(slide.position)?.photoSpot).map((slide) => slide.position)
    : [])
  const photoDeskOn = deskPositions.size > 0
  /**
   * ENG-891 — the desk's assignment over a match: its desk slides checked and assigned by the desk,
   * then (a deck with no photo ask) the other picture slides as they always were, from the photos the
   * desk left — a photo and its near-duplicates are used once, on every slide (review, 1 Oct).
   */
  /** ENG-983 — which candidates are the same photo (dHash where measured, address, unmeasured page). */
  const photoGroupsOf = (candidates: CarouselImageCandidate[], measurements: Map<string, CandidatePhotoMeasurement>) =>
    duplicatePhotoGroups(candidates.map((candidate) => ({
      id: candidate.id,
      dhash: measurements.get(candidate.id)?.dhash,
      imageUrl: candidate.imageUrl,
      sourceUrl: candidate.sourceUrl,
    })))
  /** ENG-983 — the candidates that are a photo already on a slide: `placed`, or one a repaint keeps. */
  const takenPhotoCandidates = (
    candidates: CarouselImageCandidate[],
    measurements: Map<string, CandidatePhotoMeasurement>,
    placed: Array<Pick<CarouselImageAssignment, 'candidateId'>>,
  ) => candidatesOfTakenPhotos({
    groups: photoGroupsOf(candidates, measurements),
    candidates,
    taken: placed.map((assignment) => assignment.candidateId),
    takenUrls: options.keptPhotoUrls ?? [],
  })
  const allowPhotoViolence = await photoViolencePromise
  const assignForDesk = (params: {
    match: CarouselImageMatchResult
    candidates: CarouselImageCandidate[]
    measurements: Map<string, CandidatePhotoMeasurement>
    operatorAssignments: CarouselImageAssignment[]
    /** ENG-1841 — photo groups the scene check found showing one subject: each used once. */
    sameScene?: string[][]
  }) => {
    if (params.match.status !== 'matched') return { deskAssignment: undefined, otherAssignments: [] as CarouselImageAssignment[] }
    const operatorTaken = new Set(params.operatorAssignments.map((assignment) => assignment.slidePosition))
    // ENG-983 — the operator's photos and the photos a repaint keeps are already on a slide: neither
    // they nor a copy of them (same address, same page unmeasured, or dHash) is placed again.
    const taken = takenPhotoCandidates(params.candidates, params.measurements, params.operatorAssignments)
    const free = (candidateId: string) => !candidateId.startsWith(OPERATOR_PHOTO_ID_PREFIX) && !taken.has(candidateId)
    const eligible = eligibleScoresForPhotoPolicy({
      match: params.match,
      slides: matchSlides,
      candidates: params.candidates,
      requirements: subjectRequirements,
      policy: photoPolicy,
    })
    const deskSlides = matchSlides.filter((slide) => deskPositions.has(slide.position) && !operatorTaken.has(slide.position))
    const otherSlides = matchSlides.filter((slide) => !deskPositions.has(slide.position))
    const deal = (pairs: CarouselSlideImageScore[]) => assignWithPhotoDesk({
      slides: deskSlides,
      candidates: params.candidates.filter((candidate) => free(candidate.id)),
      eligible: pairs.filter((score) => free(score.candidateId)),
      // ENG-2245 — what was found for each slide and dropped before the desk, so a slide's "no photo" says why.
      screened: screenedOutPairs({ match: params.match, eligible }).filter((pair) => free(pair.candidateId)),
      // ENG-2444 — and the matcher's reading of each refused photo of people on a named-person slide.
      scores: params.match.scores,
      analyses: params.match.analyses,
      measurements: params.measurements,
      windowFor: (position) => deskWindows?.get(position),
      requirements: subjectRequirements,
      minScore: PHOTO_POLICY_MIN_SCORE,
      ...(params.sameScene ? { sameScene: params.sameScene } : {}),
      // ENG-2444 phase 2b — a photo of people never goes on a slide whose brief is of something else.
      briefKindFor: (position) => deskBriefs.get(position)?.kind,
      ...(allowPhotoViolence ? { allowViolence: true } : {}),
    })
    const analysisById = new Map(params.match.analyses.map((analysis) => [analysis.candidateId, analysis]))
    const candidateById = new Map(params.candidates.map((candidate) => [candidate.id, candidate]))
    const dealOthers = (desk: ReturnType<typeof deal>) => {
      const deskUsed = new Set(desk.assignments.map((assignment) => desk.duplicates.get(assignment.candidateId) ?? assignment.candidateId))
      return relaxGateForPhotoPolicy({
        // ENG-2444 phase 2b — the desk's one person check holds off the desk too.
        match: {
          ...params.match,
          scores: offDeskPairsWithoutPersonRefusals({
            scores: params.match.scores,
            gateResults: params.match.gateResults,
            refusals: desk.personRefused,
            requirementFor: (position) => requirementByPosition.get(position),
            briefKindFor: (position) => deskBriefs.get(position)?.kind,
            analysisFor: (candidateId) => analysisById.get(candidateId),
            // Review: the operator's own photos are exempt off the desk too, as on it.
            exempt: (candidateId) => {
              const candidate = candidateById.get(candidateId)
              return !candidate || isSourceVideoStillCandidate(candidate) || isOperatorPhotoCandidate(candidate)
            },
            // ENG-2444 2c review — violence is checked before `exempt`: only the operator's own photos are spared it.
            operatorPhoto: (candidateId) => {
              const candidate = candidateById.get(candidateId)
              return candidate !== undefined && isOperatorPhotoCandidate(candidate)
            },
            ...(allowPhotoViolence ? { allowViolence: true } : {}),
          }),
        },
        slides: otherSlides,
        candidates: params.candidates.filter((candidate) => !taken.has(candidate.id)
          && !deskUsed.has(desk.duplicates.get(candidate.id) ?? candidate.id)),
        requirements: subjectRequirements,
        policy: photoPolicy,
        sameAs: desk.duplicates,
      })
    }
    const { desk: deskAssignment, others: otherAssignments } = dealDeskThenOthers({
      eligible,
      deskPositions: new Set(deskSlides.map((slide) => slide.position)),
      deal,
      dealOthers: otherSlides.length > 0 ? dealOthers : undefined,
    })
    return { deskAssignment, otherAssignments }
  }
  /**
   * The picture slides a pool covers under the desk's own checks: the operator's photos, the desk's
   * assignments and the other picture slides' (one rule for before and after the search, ENG-1358).
   * ENG-2385 — a portrait standing in for an event's photo covers nothing: every round still looks for the event's own.
   */
  const slidesCoveredBy = (pool: { match: CarouselImageMatchResult; candidates: CarouselImageCandidate[]; measured: Map<string, { measurement: CandidatePhotoMeasurement }> }) => {
    const operatorPlaced = operatorPhotoAssignments({ match: pool.match, slides: matchSlides, candidates: pool.candidates.filter(notKept), pinned: pinnedOperatorPhotos })
    const planned = assignForDesk({
      match: pool.match,
      candidates: pool.candidates,
      measurements: new Map([...pool.measured].map(([id, entry]) => [id, entry.measurement])),
      operatorAssignments: operatorPlaced,
    })
    return new Set([
      ...operatorPlaced.map((assignment) => assignment.slidePosition),
      ...slidesWithTheirOwnPhoto([...(planned.deskAssignment?.assignments ?? []), ...planned.otherAssignments]),
    ])
  }
  /**
   * ENG-2445 phase 3 — the photos to mend for the slides still without one: the deal taken again as if every outlet's
   * mark were gone (`withPhotosCleaned`), and per bare slide the best photo failing only on size or softness, or
   * passing outright once cleaned. The operator's photos and the deck's own video stills are never mended.
   */
  const fixablePhotos = (pool: { match: CarouselImageMatchResult; candidates: CarouselImageCandidate[]; measured: Map<string, { measurement: CandidatePhotoMeasurement }> }, bare: number[]) => {
    if (pool.match.status !== 'matched') return []
    const { match, cleanable } = withPhotosCleaned(pool.match)
    const operatorPlaced = operatorPhotoAssignments({ match, slides: matchSlides, candidates: pool.candidates.filter(notKept), pinned: pinnedOperatorPhotos })
    const planned = assignForDesk({
      match,
      candidates: pool.candidates,
      measurements: new Map([...pool.measured].map(([id, entry]) => [id, entry.measurement])),
      operatorAssignments: operatorPlaced,
    })
    const byId = new Map(pool.candidates.map((candidate) => [candidate.id, candidate]))
    const scoreByPair = new Map(match.scores.map((score) => [`${score.slidePosition}:${score.candidateId}`, score.totalScore]))
    const printed = new Map(pool.match.analyses.map((analysis) => [analysis.candidateId, analysis.embeddedText]))
    return pickFixablePhotos({
      overlayTextOf: (candidateId) => printed.get(candidateId),
      verdicts: planned.deskAssignment?.verdicts ?? [],
      bare,
      cleanable,
      scoreOf: (slide, candidateId) => scoreByPair.get(`${slide}:${candidateId}`) ?? 0,
      mendable: (candidateId) => {
        const candidate = byId.get(candidateId)
        // Review — nor the brand's own product photo: its product is never redrawn by AI.
        return candidate !== undefined && !candidate.photoFix && !isOperatorPhotoCandidate(candidate) && !isSourceVideoStillCandidate(candidate)
          && candidate.id !== BRAND_PRODUCT_CANDIDATE_ID
      },
      max: FIX_MAX_PHOTOS,
    })
  }
  // ENG-1141 — the photo matcher's calls are spent on this run.
  const matcherAttribution = runCostAttribution(runId, run as { client_workspace_id?: string | null; metadata?: unknown } | null)
  const photoDesk = photoDeskOn && deskWindows
    ? await runPhotoDeskSearch({
        articleTitle,
        attribution: matcherAttribution,
        slides: matchSlides,
        verifiedCandidates,
        requirements: subjectRequirements,
        portraits: true,
        ...(text(news.date) ? { eventDate: text(news.date).slice(0, 10) } : {}),
        sourceOutlets: Array.from(new Set(
          verifiedSources.map((source) => source.source_name).filter((name): name is string => Boolean(name)),
        )).slice(0, 6),
        largestWindow: [...deskWindows.values()].reduce(
          (largest, size) => (size.width * size.height > largest.width * largest.height ? size : largest),
          { width: Math.round(CAROUSEL_RENDER_WIDTH * 0.6), height: Math.round(CAROUSEL_RENDER_HEIGHT * 0.4) },
        ),
        // Sharpness is measured at each slide's own window size too (review, 1 Oct).
        windows: [...deskWindows.values()].map(({ width, height }) => ({ width, height })),
        webIdPrefix: WEB_PHOTO_ID_PREFIX,
        isOperatorCandidate: isOperatorPhotoCandidate,
        ...(searchAgain ? { again: searchAgain } : {}),
        ...(outsidePhotosOff ? { outsideSearch: false as const } : {}),
        // ENG-2444 — the uncovered slides' brief searches run on Google Images in the first round.
        ...(deskBriefs.size > 0 ? { briefs: deskBriefs } : {}),
        // ENG-2444 phase 2c — a bare person slide may read up to two Instagram or Facebook photo posts Google found
        // (Apify's single-post reader, no backup reads; its spend on this run's ledger, as the reader records it).
        socialPosts: {
          read: (postUrl, deadlineAt) => resolveSocialPostMedia(postUrl, {
            service: serviceClient,
            workspaceId,
            runId,
            ...(matcherAttribution.taskId ? { taskId: matcherAttribution.taskId } : {}),
          }, { deadlineAt, backup: false }),
        },
        // The web and Commons are searched only for the picture slides the operator's and the cited
        // sources' photos leave uncovered — none at all when they cover every one (review, 1 Oct).
        // ENG-2061 (production 6982aaae) — a slide with a picture note is always searched for it: the
        // story's own Metro photo "covered" the slide asked for an airplane, so nothing was searched.
        coveredSlides: ({ match, measured }) => new Set([...slidesCoveredBy({ match, candidates: verifiedCandidates, measured })]
          .filter((position) => !slideSubjects.has(position))),
        // ENG-1358 (Andre, 16 Oct) — "try harder for real photos": the slides the whole first pool
        // leaves without a photo get one wider, bounded round before any of them goes to artwork or
        // to the operator's choice (ENG-917). Same desk checks decide what covers a slide.
        ...(searchAgain ? {} : {
          tryHarder: {
            deadlineAt: options.deadlineAt,
            coveredAfter: slidesCoveredBy,
          },
        }),
        // ENG-2445 phase 3 — before Pexels, a bare slide may take a real photo mended with Gemini (an outlet's mark
        // removed, or enlarged to 2K), checked against its original and stored under this run.
        fix: {
          deadlineAt: options.deadlineAt,
          coveredAfter: slidesCoveredBy,
          fixable: fixablePhotos,
          store: async (bytes, candidateId) => {
            const path = `Graphic/${runId}/photo-fix-${candidateId.replace(/[^a-z0-9-]/gi, '')}.jpg`
            const { error } = await serviceClient.storage.from('A47').upload(path, bytes, { contentType: 'image/jpeg', upsert: true })
            return error ? null : serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
          },
        },
        // ENG-2038 (Andre, 11 Nov) — web first, then Pexels, then an AI picture: the slides the web
        // rounds leave without a photo get one Pexels round, under the same desk checks.
        stock: {
          deadlineAt: options.deadlineAt,
          coveredAfter: slidesCoveredBy,
          ...(slideSubjects.size > 0 ? { subjects: slideSubjects } : {}),
        },
      })
    : undefined
  const initialMatch = photoDesk?.initialMatch ?? await matchCarouselImages(matchSlides, verifiedCandidates, subjectRequirements, { portraits: true, attribution: matcherAttribution })
  const initiallyCoveredSlides = initialMatch.status === 'matched'
    ? slidesWithTheirOwnPhoto(initialMatch.assignments).length
    : 0
  const initialShortfall = Math.max(0, pictureSlideDrafts.length - initiallyCoveredSlides)
  const visualSearch = photoDesk?.visualSearch ?? await discoverPerplexityVisualSources({
    articleTitle,
    slides: pictureSlideDrafts.map((slide) => ({
      position: slide.position,
      headline: slide.headline,
      body: slide.body,
    })),
    // ENG-761 — zero under illustrations-only: the search records itself as skipped.
    // ENG-977 fix-up — zero too when the operator ruled out outside material.
    requestedImages: illustrationsOnly || outsidePhotosOff ? 0 : initialShortfall,
    protectedEntities: Array.from(new Set(
      subjectRequirements.flatMap((requirement) => requirement.protectedEntities),
    )),
    eventLabel: subjectRequirements.find((requirement) => requirement.eventLabel)?.eventLabel,
    sourceOutlets: Array.from(new Set(
      verifiedSources.map((source) => source.source_name).filter((name): name is string => Boolean(name)),
    )).slice(0, 6),
  })
  const seenImageUrls = new Set(verifiedRealImageRows.map((row) => row.imageUrl))
  const discoveryRows: ResolvedSourceImage[] = visualSearch.candidatePages
    .filter((candidate) => candidate.status === 'usable' && candidate.imageUrl)
    .filter((candidate) => {
      if (seenImageUrls.has(candidate.imageUrl!)) return false
      seenImageUrls.add(candidate.imageUrl!)
      return true
    })
    .map((candidate) => ({
      imageUrl: candidate.imageUrl!,
      sourceUrl: candidate.pageUrl,
      sourceName: candidate.pageTitle,
      outlet: candidate.outlet,
    }))
  // Candidate count is a SEARCH/vision safety cap, not the number of output slides. Keep the full
  // usable pool so the matcher can compare several photos against each slide's copy.
  // The operator's photos lead the pool so the cap can never cut them.
  const realImageCandidates: CarouselImageCandidate[] = photoDesk?.candidates ?? [
    ...verifiedCandidates,
    ...discoveryRows.map((candidate, index) => ({
      ...candidate,
      id: `visual-search-image-${index + 1}`,
    })),
  ].slice(0, Math.max(MAX_CITED_SET_SIZE, verifiedCandidates.length))
  // ENG-848 — only the web photos go to the matcher again; the source photos keep the scores call 1
  // gave them, and the gates and the assignment run over the merged set (`extendCarouselImageMatch`).
  // A failed second call leaves call 1's matches as they were.
  const verifiedCandidateIds = new Set(verifiedCandidates.map((candidate) => candidate.id))
  const foundMatch = photoDesk ? photoDesk.imageMatch : discoveryRows.length > 0
    ? await extendCarouselImageMatch({
        slides: matchSlides,
        previous: initialMatch,
        previousCandidates: verifiedCandidates,
        newCandidates: realImageCandidates.filter((candidate) => !verifiedCandidateIds.has(candidate.id)),
        requirements: subjectRequirements,
        portraits: true,
        attribution: matcherAttribution,
      })
    : initialMatch
  // Fail closed: an unavailable matcher must never approve candidates in source order. That path
  // admitted a Wikipedia circuit schematic after an unrelated publisher URL returned 403.
  //
  // ENG-757 — the one exception is the operator's own ask. Under `photo_policy` a deck whose matcher
  // failed takes the VERIFIED sources' photos in source order (never the web-search rows — the
  // schematic came from the wider pool), skipping any slide about a named person, whose photo the
  // gate never confirmed. `resolveRealAsset(…, true)` stamps `vision_matcher_unavailable` +
  // `source_order_fallback` on each such slide, so the review note is on the record.
  const matcherUnavailable = foundMatch.status !== 'matched'
  const operatorAssignments = operatorPhotoAssignments({
    match: foundMatch,
    slides: matchSlides,
    candidates: realImageCandidates.filter(notKept),
    pinned: pinnedOperatorPhotos,
  })
  const operatorTakenSlides = new Set(operatorAssignments.map((assignment) => assignment.slidePosition))
  // ENG-757 C (Andre, 20 Sept): a web-found photo may go on a client's slide by default — an
  // unconfirmed event, or an unverified person on a GENERIC slide — flagged for review. A named-
  // person slide still needs the identity check; the operator's own policy widens this to every
  // candidate as before.
  // ENG-891 — the photo desk checks every pair the gates admitted (size for its window, sharpness,
  // a photograph, right person, no duplicate, …) before the one-to-one assignment.
  const deskMeasurements = new Map([...(photoDesk?.measured ?? [])].map(([id, measured]) => [id, measured.measurement]))
  // ENG-983 — off the desk too, a photo is placed once: its copies share a group, and a photo already
  // on a slide (the operator's, or one a repaint keeps) is not placed again.
  const photoGroups = photoGroupsOf(realImageCandidates, deskMeasurements)
  const takenPhotos = takenPhotoCandidates(realImageCandidates, deskMeasurements, operatorAssignments)
  // ENG-2444 (Andre, 27 Nov; review of PR #2874) — a page portrait nobody recognised is placed only where a second site's
  // photo of the same face confirms it, compared here, on the deal that is really placed (never in a search round's race).
  const pagePortraits = await settlePagePortraits({
    match: foundMatch,
    candidates: realImageCandidates,
    requirements: subjectRequirements,
    // Review — only what a slide will really show: never a slide the operator's photo takes or their chosen artwork fills.
    place: (match) => assignmentsShown(match.status !== 'matched' ? [] : photoDesk
      ? (({ deskAssignment: desk, otherAssignments: others }) => [...(desk?.assignments ?? []), ...others])(assignForDesk({ match, candidates: realImageCandidates, measurements: deskMeasurements, operatorAssignments }))
      : relaxGateForPhotoPolicy({
          match,
          slides: matchSlides,
          candidates: realImageCandidates.filter((candidate) => !takenPhotos.has(candidate.id)),
          requirements: subjectRequirements,
          policy: photoPolicy,
          sameAs: photoGroups,
        }), new Set([...operatorTakenSlides, ...chosenArtwork]), (candidateId) => isOperatorPhotoCandidate({ id: candidateId })),
    samePhoto: photoGroups,
    // The desk's own downloads; off the desk, the matcher's fetcher.
    ...(photoDesk ? { fetchPhoto: async (candidate: CarouselImageCandidate) => photoDesk.measured.get(candidate.id)?.bytes ?? null } : {}),
    attribution: matcherAttribution,
    // Review — the time left is read again before each comparison and each download.
    timeoutMs: PAGE_PORTRAIT_COMPARE_MS,
    ...(options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt, reserveMs: PAGE_PORTRAIT_COMPARE_RESERVE_MS }),
  })
  if (pagePortraits.checks.length > 0) console.info('[html-carousel] page portrait checks', { runId, checks: pagePortraits.checks })
  const imageMatch = pagePortraits.match
  const firstDeskAssignment = photoDesk
    ? assignForDesk({ match: imageMatch, candidates: realImageCandidates, measurements: deskMeasurements, operatorAssignments })
    : { deskAssignment: undefined, otherAssignments: [] as CarouselImageAssignment[] }
  // ENG-1841 — two different photos of one place (the Bursa building on slides 1 and 2): the placed
  // photos that may show one subject go to the deck's repeat check before anything is painted, and a
  // group it finds is placed once. Most decks have no such pair and make no call.
  const sceneCheck = photoDesk && firstDeskAssignment.deskAssignment
    ? await separateRepeatedScenes<ReturnType<typeof assignForDesk>>({
        first: firstDeskAssignment,
        assignmentsOf: (planned) => [...(planned.deskAssignment?.assignments ?? []), ...planned.otherAssignments],
        reassign: (sameScene) => assignForDesk({ match: imageMatch, candidates: realImageCandidates, measurements: deskMeasurements, operatorAssignments, sameScene }),
        analyses: imageMatch.analyses,
        bytesOf: (candidateId) => photoDesk.measured.get(candidateId)?.bytes,
        // One attempt, no retry: the paint stage's time is what is left (review).
        findRepeats: (photos) => findRepeatedCarouselPictures(photos, { timeoutMs: PHOTO_DESK_SCENE_CHECK_TIMEOUT_MS, maxRetries: 0, attribution: matcherAttribution }),
        // A "no illustrations" slide with no photo would be text-only: the repeat is the lesser fault.
        mustKeepPhoto: textOnlyFor,
        deadlineAt: options.deadlineAt,
      })
    : undefined
  const { deskAssignment, otherAssignments } = sceneCheck?.result ?? firstDeskAssignment
  /** ENG-983 photo groups, with ENG-1841's scene groups joined: one group grounds one slide. */
  const photoAndSceneGroups = mergeSameScene(photoGroups, sceneCheck?.record?.status === 'checked' ? sceneCheck.record.groups : undefined)
  if (sceneCheck?.record) {
    console.info('[html-carousel] photo scene check', { runId, ...sceneCheck.record })
    if (sceneCheck.record.status === 'checked' && deskAssignment) {
      for (const move of sceneCheck.record.moved) {
        const record = deskAssignment.records.get(move.position)
        if (record && move.scene_repeat) deskAssignment.records.set(move.position, { ...record, scene_repeat: move.scene_repeat })
      }
    }
  }
  // The matcher down: the verified sources' photos in source order (below), still measured.
  const deskPassesUnscored = (slide: CarouselImageMatchSlide, candidate: CarouselImageCandidate) => !photoDesk || !deskPositions.has(slide.position) || checkPhotoForSlide({
    slidePosition: slide.position,
    candidate,
    score: { totalScore: 1, entityMatch: 0 },
    analysis: undefined,
    measurement: deskMeasurements.get(candidate.id),
    window: deskWindows?.get(slide.position),
    requirement: requirementByPosition.get(slide.position),
    minScore: 0,
    ...(allowPhotoViolence ? { allowViolence: true } : {}),
  }).pass
  const automaticAssignments = deskAssignment
    ? [...deskAssignment.assignments, ...otherAssignments]
    : imageMatch.status === 'matched'
      ? relaxGateForPhotoPolicy({
          match: imageMatch,
          slides: matchSlides,
          candidates: realImageCandidates.filter((candidate) => !takenPhotos.has(candidate.id)),
          requirements: subjectRequirements,
          policy: photoPolicy,
          sameAs: photoGroups,
        })
      : photoPolicyPlacesPhotos(photoPolicy)
        ? sourceOrderAssignments({
            slides: matchSlides,
            candidates: verifiedCandidates.filter((candidate) => !isOperatorPhotoCandidate(candidate) && !takenPhotos.has(candidate.id)),
            requirements: subjectRequirements,
            // A photo the desk refuses for this slide is passed over for the next verified one.
            // ENG-2061 — unscored, nothing says it shows the slide's picture note: that slide gets none.
            accepts: (slide, candidate) => !slide.photoWanted && deskPassesUnscored(slide, candidate),
            sameAs: photoGroups,
          })
        : []
  // The operator's photos win their slides; automation fills the rest and never re-uses one.
  const assignments = [
    ...operatorAssignments,
    ...automaticAssignments.filter((assignment) =>
      !operatorTakenSlides.has(assignment.slidePosition) && !isOperatorPhotoCandidate(assignment.candidate),
    ),
  ]
  const assignmentByPosition = new Map(assignments.map((assignment) => [
    assignment.slidePosition,
    assignment,
  ]))
  /** ENG-891 — the desk's record for each slide it placed a photo on (the operator's photos too). */
  const deskRecordFor = (assignment: CarouselImageAssignment): PhotoDeskRecord | undefined => {
    if (!photoDesk || !deskPositions.has(assignment.slidePosition)) return undefined
    const recorded = deskAssignment?.records.get(assignment.slidePosition)
    if (recorded?.outcome === 'placed' && recorded.candidate_id === assignment.candidateId) return recorded
    const operator = isOperatorPhotoCandidate(assignment.candidate)
    // The matcher was down: the photo was taken in source order, unscored — no relevance bar to fail.
    const unscored = assignment.reasonCodes.includes('source_order_fallback')
    return placedPhotoRecord({
      assignment,
      candidate: assignment.candidate,
      verdict: checkPhotoForSlide({
        slidePosition: assignment.slidePosition,
        candidate: assignment.candidate,
        score: assignment,
        analysis: imageMatch.analyses.find((analysis) => analysis.candidateId === assignment.candidateId),
        measurement: deskMeasurements.get(assignment.candidateId),
        window: deskWindows?.get(assignment.slidePosition),
        requirement: requirementByPosition.get(assignment.slidePosition),
        minScore: operator || unscored ? 0 : PHOTO_POLICY_MIN_SCORE,
        operatorSupplied: operator,
        ...(allowPhotoViolence ? { allowViolence: true } : {}),
      }),
      operatorSupplied: operator,
    })
  }
  const realAssetsByPosition = new Map<number, Pick<CarouselRenderSlide, 'resolvedImageUrl' | 'asset' | 'extraResolvedImageUrls'>>()
  await Promise.all(assignments.map(async (assignment) => {
    const asset = await resolveRealAsset(
      assignment,
      imageMatch.model,
      matcherUnavailable && !isOperatorPhotoCandidate(assignment.candidate),
      photoDesk ? { bytes: photoDesk.measured.get(assignment.candidateId)?.bytes, record: deskRecordFor(assignment) } : undefined,
    )
    if (asset) realAssetsByPosition.set(assignment.slidePosition, asset)
  }))
  // ENG-917 — the operator chose artwork for these slides: a photo this search found does not undo it.
  for (const position of chosenArtwork) realAssetsByPosition.delete(position)
  /** ENG-2444 — what became of each Google photo the desk tried, read off this deck's own pool, match and deal. */
  const googleFates = (trace: GooglePhotoTrace[]) => googlePhotoFates({
    trace,
    pooled: new Set(realImageCandidates.map((candidate) => candidate.id)),
    downloadFailures: photoDesk?.downloadFailures,
    scored: new Set(imageMatch.analyses.map((analysis) => analysis.candidateId)),
    // Review: placed only where the slide's photo resolved (not where the operator chose artwork, or it would not load).
    placed: placedPhotosForFates(assignments, realAssetsByPosition),
    verdicts: deskAssignment?.verdicts ?? [],
    screened: imageMatch.status === 'matched'
      ? screenedOutPairs({
          match: imageMatch,
          eligible: eligibleScoresForPhotoPolicy({ match: imageMatch, slides: matchSlides, candidates: realImageCandidates, requirements: subjectRequirements, policy: photoPolicy }),
        })
      : [],
  })
  // ENG-1893 (staging f4e91105, 4 Nov: a 3-panel example slide got ONE still and two painted panels) —
  // a desk slide whose reference shows several photographs takes a different real photo in each: from
  // the photos the desk already passed for THAT slide (the subject gate's pairs, the video's stills
  // first), never a copy of one on the slide or a photo or scene on another. The main photo stays its
  // first panel; with too few, the painter repeats it in the rest (Andre, 4 Nov).
  /** ENG-1893 — each desk slide's ask for further panel photos, and why each photo was passed over. */
  const extraPanelTrace = new Map<number, ExtraPanelTrace & { main_asset?: string; panels?: number }>()
  if (photoDesk && deskAssignment && deskWindows) {
    for (const position of deskPositions) {
      const panels = deskWindows.get(position)?.spotCount ?? 0
      if (panels > 1) extraPanelTrace.set(position, { want: 0, chosen: [], skipped: [], panels, main_asset: realAssetsByPosition.get(position)?.asset.assetType ?? 'none' })
    }
    // ENG-2402 — every admitted pair, portraits marked: a portrait's panels are filled after every other slide's.
    const extraEligible = eligibleScoresForPhotoPolicy({
      match: imageMatch,
      slides: matchSlides,
      candidates: realImageCandidates,
      requirements: subjectRequirements,
      policy: photoPolicy,
    })
    const extraPicks = pickExtraPanelPhotos({
      assignments: assignments.filter((assignment) => realAssetsByPosition.has(assignment.slidePosition)),
      extraCount: (position) => (deskPositions.has(position) && realAssetsByPosition.get(position)?.asset.assetType === 'real_photo'
        ? Math.max(0, (deskWindows.get(position)?.spotCount ?? 0) - 1)
        : 0),
      verdicts: deskAssignment.verdicts,
      eligible: extraEligible,
      samePhoto: photoGroups,
      deckGroups: photoAndSceneGroups,
      isStill: (candidateId) => candidateId.startsWith(SOURCE_VIDEO_STILL_ID_PREFIX),
      excluded: new Set([...takenPhotos, ...realImageCandidates.filter(isOperatorPhotoCandidate).map((candidate) => candidate.id)]),
      trace: extraPanelTrace,
      // ENG-1893 (Andre, 5 Nov: "other moments, same shot") — the second of the video each still shows.
      momentOf: (candidateId) => {
        const candidate = candidateId.startsWith(SOURCE_VIDEO_STILL_ID_PREFIX) ? realImageCandidates.find((entry) => entry.id === candidateId) : undefined
        // `https://youtu.be/<id>?t=<seconds>` (`videoStillsForDeck`).
        const t = candidate ? /[?&]t=(\d+)/.exec(candidate.sourceUrl ?? '')?.[1] : undefined
        return t === undefined ? undefined : Number(t)
      },
    })
    await Promise.all([...extraPicks].map(async ([position, candidateIds]) => {
      const placed = realAssetsByPosition.get(position)
      if (!placed) return
      const extras = (await Promise.all(candidateIds.map(async (candidateId) => {
        const candidate = realImageCandidates.find((entry) => entry.id === candidateId)
        const bytes = photoDesk.measured.get(candidateId)?.bytes
        if (!candidate || !bytes) return null
        // Auto-oriented as the main photo is (`resolveRealAsset`).
        const png = await sharp(bytes).rotate().png().toBuffer().catch(() => null)
        if (!png) return null
        const web = isWebPhotoCandidate(candidate)
        const credit = placedPhotoCreditLine(candidate)
        return {
          url: `data:image/png;base64,${png.toString('base64')}`,
          photo: {
            imageUrl: candidate.imageUrl,
            sourceUrl: candidate.sourceUrl,
            ...(credit ? { credit } : {}),
            candidateId,
            ...(web ? { web: true as const } : {}),
          },
          // ENG-1978 — a cited panel photo is recorded with its site, as the main photo is.
          outlet: placedPhotoOutlet(candidate, isOperatorPhotoCandidate(candidate)),
        }
      }))).filter((extra): extra is NonNullable<typeof extra> => extra !== null)
      if (extras.length === 0) return
      const desk = placed.asset.photoDesk
      // ENG-1893 — a panel still the gate passed on an unconfirmed face holds the slide for a check too.
      const unconfirmedStill = extras.some((extra) => extraEligible.some((score) => score.slidePosition === position
        && score.candidateId === extra.photo.candidateId && score.reasonCodes.includes(SOURCE_VIDEO_FRAME_UNCONFIRMED)))
      // ENG-2402 — and so does a panel photo the desk passed only by a short form of the person's name.
      const shortNamePanel = extras.some((extra) => deskAssignment.verdicts.some((verdict) => verdict.slidePosition === position
        && verdict.candidateId === extra.photo.candidateId && verdict.checks.right_person === PERSON_NAMED_BY_SHORT_NAME))
      const panelHolds = [...(unconfirmedStill ? [SOURCE_VIDEO_FRAME_UNCONFIRMED] : []), ...(shortNamePanel ? [PERSON_NAMED_BY_SHORT_NAME] : [])]
      realAssetsByPosition.set(position, {
        ...placed,
        extraResolvedImageUrls: extras.map((extra) => extra.url),
        asset: {
          ...placed.asset,
          ...(panelHolds.length > 0
            ? { reasonCodes: Array.from(new Set([...(placed.asset.reasonCodes ?? []), ...panelHolds])) }
            : {}),
          extraPhotos: extras.map((extra) => extra.photo),
          ...(desk?.outcome === 'placed'
            ? {
                photoDesk: {
                  ...desk,
                  extra_photos: extras.map((extra) => ({
                    candidate_id: extra.photo.candidateId,
                    image_url: extra.photo.imageUrl,
                    source_url: extra.photo.sourceUrl,
                    ...(extra.outlet ? { outlet: extra.outlet } : {}),
                    // ENG-2385 — a portrait in a further panel is recorded as one too (ENG-2444: as the kind it is).
                    ...(extraEligible.some((score) => score.slidePosition === position && score.candidateId === extra.photo.candidateId
                      && score.reasonCodes.includes(NAMED_PERSON_PORTRAIT)) ? { named_person_portrait: true as const } : {}),
                    ...(extraEligible.some((score) => score.slidePosition === position && score.candidateId === extra.photo.candidateId
                      && score.reasonCodes.includes(NAMED_PERSON_PAGE_PORTRAIT)) ? { named_person_page_portrait: true as const } : {}),
                  })),
                },
              }
            : {}),
        },
      })
    }))
  }

  // ENG-2447 (phase 5) — each desk slide with a placed photo keeps up to three other photos the desk passed for it, for
  // the reviewer to swap in with one tap (no new search). Never a photo already on a slide, a copy, or the operator's own.
  if (photoDesk && deskAssignment) {
    const onSlides = new Set([...realAssetsByPosition.values()].flatMap(({ asset }) => [
      ...(asset.candidateId ? [asset.candidateId] : []),
      ...(asset.extraPhotos ?? []).map((extra) => extra.candidateId).filter((id): id is string => Boolean(id)),
    ]))
    const scoreByPair = new Map(imageMatch.scores.map((score) => [`${score.slidePosition}:${score.candidateId}`, score]))
    for (const [position, placed] of realAssetsByPosition) {
      const desk = placed.asset.photoDesk
      if (desk?.outcome !== 'placed' || !deskPositions.has(position)) continue
      const runnerUps = pickRunnerUps({
        position,
        placedId: desk.candidate_id,
        verdicts: deskAssignment.verdicts,
        scoreOf: (candidateId) => {
          const score = scoreByPair.get(`${position}:${candidateId}`)
          return score ? { total: score.totalScore, codes: score.reasonCodes } : undefined
        },
        groupOf: (candidateId) => photoAndSceneGroups.get(candidateId) ?? candidateId,
        taken: new Set([...onSlides, ...takenPhotos]),
        // Review of #2887 — never a still of the deck's video (its signed address expires within the hour) nor a copy the
        // fix round mended (swapped in as is, it would lose its "cleaned" note).
        // ENG-2459 — nor the brand's product photo: a swap may be extended, and its product is never redrawn by AI.
        excluded: (candidateId) => isOperatorPhotoCandidate({ id: candidateId }) || candidateId.startsWith(SOURCE_VIDEO_STILL_ID_PREFIX)
          || candidateId === BRAND_PRODUCT_CANDIDATE_ID
          || Boolean(realImageCandidates.find((entry) => entry.id === candidateId)?.photoFix),
      }).flatMap((candidateId) => {
        const candidate = realImageCandidates.find((entry) => entry.id === candidateId)
        const score = scoreByPair.get(`${position}:${candidateId}`)
        if (!candidate || !score) return []
        const credit = placedPhotoCreditLine(candidate)
        const outlet = placedPhotoOutlet(candidate, false)
        return [{
          candidate_id: candidateId,
          image_url: candidate.imageUrl,
          source_url: candidate.sourceUrl,
          ...(outlet ? { outlet } : {}),
          ...(credit ? { credit } : {}),
          score: Math.round(score.totalScore * 100) / 100,
        }]
      })
      if (runnerUps.length > 0) realAssetsByPosition.set(position, { ...placed, asset: { ...placed.asset, photoDesk: { ...desk, runner_ups: runnerUps } } })
    }
  }

  // ENG-2326 — a slide about exactly the product in a saved photo takes that photo, over any the search found. The
  // operator's own photo and a slide showing a real person always win. The photo ITSELF (a photo window, a real-photo
  // deck, the layered page) is placed on one slide of the deck at most, and only where it is big enough; a painted
  // slide paints the product from it. A slide about the brand's own product that takes none is guarded: a found photo
  // on it that shows another company's product is left off. Every other slide is as it was.
  // ENG-2421 — on a painted deck the photo is never placed itself: every product slide is painted from it (see placesPhotoItself).
  const brandProduct = await brandProductPromise
  const brandProductAssets = new Map<number, ReturnType<typeof brandProductAsset>>()
  const droppedFoundPhotos = new Map<number, string>()
  const guardedSlides = new Set<number>()
  /** ENG-2330 — painted slides about one of the brand's products that no saved photo shows: held for a person. */
  const productNotShown = new Set<number>()
  let brandProductDeck: BrandProductDeck | undefined
  /** The photo itself would be on the slide, not a picture painted from it. */
  // ENG-2421 (Andre, 27 Nov) — on a painted deck the saved photo is the painter's guide on every product slide, each its
  // own scene: never the photo itself pasted in a photo spot. Only a deck asked for real photos, or one with no painter,
  // places the photo itself.
  const placesPhotoItself = (_position: number): boolean => options.prewarmPainterReferences === undefined || deckPhotoAsk
  const placedPhotos = new Set(options.keptPhotoUrls ?? [])
  // ENG-2330 — the closing product slide takes the photo matched when the deck was written, never asked again; and first:
  // where the photo itself goes on one slide only, that is the slide the deck closes on.
  const closingSlide = slideDrafts.find((slide) => slide.productClose && !keptByRepaint.has(slide.position))
  const closingPhoto = closingSlide && storedMeaning?.closingProduct
    ? (await brandProductPhotos)?.find((photo) => photo.assetId === storedMeaning.closingProduct!.assetId)
    : undefined
  if (closingSlide && closingPhoto) {
    const itself = placesPhotoItself(closingSlide.position)
    if (itself) placedPhotos.add(closingPhoto.ref)
    brandProductAssets.set(closingSlide.position, brandProductAsset({ photo: closingPhoto, slide: storedMeaning!.closingProduct! }, itself ? 'photo' : 'reference'))
  }
  if (brandProduct) {
    const brandName = publicBrandName(baseTheme.brandName)
    const keptForOperatorOrPerson = (position: number): boolean => {
      const candidate = realAssetsByPosition.has(position) ? assignmentByPosition.get(position)?.candidate : undefined
      return Boolean(candidate && isOperatorPhotoCandidate(candidate))
        || (requirementByPosition.get(position)?.personEntities?.length ?? 0) > 0
        || likenessNamesFor(position).length > 0 || unconfirmedNoteNamesFor(position).length > 0
    }
    const notUsed: Array<{ position: number; why: string }> = []
    /** ENG-2412 — slides that paint the product from the photo because the photo itself could not go there. */
    const paintedInstead: Array<{ position: number; why: string }> = []
    /** ENG-2418 — slides left without the photo for its placement alone: a picture made for them is drawn from it. */
    const drawFrom = new Map<number, { url: string; note: string }>()
    /** ENG-2421 — scene slides: a fallback picture for them is drawn from the photo too, recorded on their own. */
    const sceneSlides: number[] = []
    // One encoding per saved photo, however many slides draw from it.
    const photoUrls = new Map<string, string>()
    const photoUrlOf = (photo: BrandProductPhoto) => photoUrls.get(photo.ref) ?? photoUrls.set(photo.ref, `data:image/png;base64,${photo.png.toString('base64')}`).get(photo.ref)!
    for (const [position, entry] of [...brandProduct.plan.bySlide].sort(([a], [b]) => a - b)) {
      if (keptForOperatorOrPerson(position)) {
        notUsed.push({ position, why: 'the operator\'s photo or a real person' })
        continue
      }
      const itself = placesPhotoItself(position)
      const problem = !itself ? null
        : placedPhotos.has(entry.photo.ref) ? 'the photo is on another slide'
        : !photoFitsWindow(entry.photo, deskWindows?.get(position) ?? { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT }).pass ? 'the photo is too small for this slide'
        : null
      const use = productPhotoUse({ itself, problem, painted: options.prewarmPainterReferences !== undefined, realPhotosAsked: deckPhotoAsk })
      if (use === 'none') {
        notUsed.push({ position, why: problem! })
        guardedSlides.add(position)
        drawFrom.set(position, { url: photoUrlOf(entry.photo), note: brandProductDrawNote(entry.slide) })
        continue
      }
      if (use === 'photo') placedPhotos.add(entry.photo.ref)
      if (problem) paintedInstead.push({ position, why: problem })
      // ENG-2421 — a scene slide that falls back to the template or a rescue picture is drawn from the photo, in its scene.
      if (entry.slide.scene) {
        drawFrom.set(position, { url: photoUrlOf(entry.photo), note: brandProductDrawNote(entry.slide) })
        sceneSlides.push(position)
      }
      brandProductAssets.set(position, brandProductAsset(entry, use))
      realAssetsByPosition.delete(position)
      assignmentByPosition.delete(position)
    }
    for (const position of brandProduct.plan.ownOther.keys()) if (!keptForOperatorOrPerson(position)) guardedSlides.add(position)
    const found = [...realAssetsByPosition].filter(([position]) => guardedSlides.has(position)).flatMap(([position, placed]) => {
      const slide = slideDrafts.find((draft) => draft.position === position)
      return [placed.resolvedImageUrl, ...(placed.extraResolvedImageUrls ?? [])].flatMap((url) => {
        const bytes = url?.startsWith('data:') ? Buffer.from(url.slice(url.indexOf(',') + 1), 'base64') : undefined
        return slide && bytes ? [{ position, bytes, headline: slide.headline, ...(slide.body ? { body: slide.body } : {}) }] : []
      })
    })
    const check = await checkFoundPhotosForOtherProducts({
      brandName,
      product: brandProduct.plan.products,
      photos: brandProduct.photos,
      found,
      ...(options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }),
      attribution: matcherAttribution,
    })
    for (const [position, why] of check.drop) {
      droppedFoundPhotos.set(position, why)
      realAssetsByPosition.delete(position)
      assignmentByPosition.delete(position)
    }
    // ENG-2330 (Andre, 27 Nov) — on a painted deck the product is only ever painted from its saved photo. A picture slide
    // not painted from it shows no product at all, never a blank look-alike; one naming an item of the brand that no
    // saved photo shows is also held for a person to add that photo or change the slide. A slide keeping a found photo,
    // the operator's or a real person's, is left as it was.
    const paintsProductOnly = options.prewarmPainterReferences !== undefined && !deckPhotoAsk
    const paintedWithout = (position: number) => !brandProductAssets.has(position) && !keptForOperatorOrPerson(position) && !realAssetsByPosition.has(position)
    if (paintsProductOnly) for (const position of brandProduct.plan.notShown.keys()) if (guardedSlides.has(position) && paintedWithout(position)) productNotShown.add(position)
    const withoutProduct = new Set(paintsProductOnly
      ? [...brandProduct.plan.withoutProduct, ...brandProduct.plan.ownOther.keys()].filter(paintedWithout)
      : [])
    brandProductDeck = {
      brandName,
      products: brandProduct.plan.products,
      guarded: guardedSlides,
      ...(withoutProduct.size > 0 ? { withoutProduct, notShownNames: brandProduct.plan.notShown } : {}),
      ...(drawFrom.size > 0 ? { drawFrom } : {}),
      record: {
        plan: brandProduct.plan.status,
        ...(brandProduct.plan.error ? { plan_error: brandProduct.plan.error } : {}),
        products: brandProduct.plan.products,
        saved_photos: brandProduct.photos.map((photo) => photo.assetId),
        slides: [...brandProductAssets].map(([position, placed]) => ({ position, ...placed.asset.brandProduct })),
        ...(notUsed.length > 0 ? { not_used: notUsed } : {}),
        ...(paintedInstead.length > 0 ? { painted_from_photo: paintedInstead } : {}),
        ...([...drawFrom.keys()].some((position) => !sceneSlides.includes(position))
        ? { drawn_from_photo: [...drawFrom.keys()].filter((position) => !sceneSlides.includes(position)).sort((a, b) => a - b) }
        : {}),
      ...(sceneSlides.length > 0 ? { product_scenes: sceneSlides } : {}),
        ...(brandProduct.plan.ownOther.size > 0 ? { other_product_of_brand: [...brandProduct.plan.ownOther].map(([position, why]) => ({ position, why })) } : {}),
        ...(withoutProduct.size > 0 ? { no_product_painted: [...withoutProduct].sort((a, b) => a - b) } : {}),
        found_photos: check.status,
        ...(check.error ? { found_photos_error: check.error } : {}),
        ...(droppedFoundPhotos.size > 0 ? { dropped: [...droppedFoundPhotos].map(([position, why]) => ({ position, why })) } : {}),
      },
    }
  }
  const brandProductNoteFor = (position: number): string | undefined => {
    if (brandProductDeck?.withoutProduct?.has(position)) return brandProductNoProductNote(brandProductDeck, brandProductDeck.notShownNames?.get(position))
    if (!brandProductDeck || !guardedSlides.has(position)) return undefined
    const drawn = brandProductDeck.drawFrom?.get(position)
    return drawn ? `${brandProductDeckNote(brandProductDeck)} ${drawn.note}` : brandProductDeckNote(brandProductDeck)
  }

  const photoSearch: CarouselPhotoSearchWindow = { startedAt: photoSearchStartedAt, endedAt: Date.now() }
  const uncoveredSlides = pictureSlideDrafts.filter((slide) => !realAssetsByPosition.has(slide.position) && !brandProductAssets.has(slide.position))
  // Why each uncovered slide has no photo — the cause an illustration or a text-only slide records.
  const fallbackReasonFor = (slide: CarouselRenderSlide) => unresolvedCarouselPhotoReason({
    matcherStatus: imageMatch.status,
    candidateCount: realImageCandidates.length,
    assigned: assignmentByPosition.has(slide.position),
    gateResults: imageMatch.gateResults.filter((gate) => gate.slidePosition === slide.position),
    requirementKind: requirementByPosition.get(slide.position)?.kind,
  })
  // ENG-891 — under the photo desk nothing is generated (Andre, 29 Sep: "never a blank or text-only
  // slide where the reference has a picture"): the painter paints the set's picture as artwork, with
  // no real face and never as a photograph. The operator's explicit "no illustrations" (ENG-856)
  // wins over that: its uncovered slides stay text-only, with the ENG-856 note (review, 1 Oct).
  // ENG-917 — except the slides an unattended run or the operator's choice lets be artwork.
  const uncoveredDeskSlides = photoDesk ? uncoveredSlides.filter((slide) => deskPositions.has(slide.position) && !textOnlyFor(slide.position)) : []
  const uncoveredOtherSlides = uncoveredSlides.filter((slide) => !uncoveredDeskSlides.includes(slide))
  const artworkByDesk = new Map<number, Pick<CarouselRenderSlide, 'asset'>>(
    photoDesk
      ? uncoveredDeskSlides.map((slide) => {
          // ENG-2231 — the painter paints the named person's likeness here (photo-real or drawn, as the slide's
          // register decides in the painter), held for a person to check.
          const person = artworkPersonFields(slide.position)
          return [slide.position, {
            asset: {
              assetType: 'typographic_fallback' as const,
              reasonCode: fallbackReasonFor(slide),
              candidateCount: realImageCandidates.length,
              reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK, ...person.reasonCodes],
              rationale: person.rationale ?? 'No real photo passed the photo desk for this slide, so the painter drew the set\'s picture as artwork: no real face, never a photograph.',
              ...(requirementByPosition.get(slide.position)?.kind ? { subjectKind: requirementByPosition.get(slide.position)!.kind } : {}),
              // ENG-889 — a slide naming a CONFIRMED person paints its artwork with no people at all.
              ...((requirementByPosition.get(slide.position)?.personEntities?.length ?? 0) > 0 || person.figureBan ? { figureBan: 'slide' as const } : {}),
              ...(person.personLikeness ? { personLikeness: person.personLikeness } : {}),
              ...(deskAssignment?.records.get(slide.position) && !droppedFoundPhotos.has(slide.position) ? { photoDesk: deskAssignment.records.get(slide.position)! } : {}),
            },
          }] as const
        })
      : [],
  )
  // ENG-856 — under "no illustrations" nothing is generated: every uncovered slide is text-only,
  // desk slides included (the desk paints no artwork on such a deck).
  const textOnlyByRequest = new Map<number, Pick<CarouselRenderSlide, 'asset'>>(
    uncoveredOtherSlides.filter((slide) => textOnlyFor(slide.position)).map((slide) => {
          const textOnly = noRealPhotoTextOnlyAsset({
            fallbackReason: fallbackReasonFor(slide),
            candidateCount: realImageCandidates.length,
            subjectKind: requirementByPosition.get(slide.position)?.kind,
            personConfirmed: (requirementByPosition.get(slide.position)?.personEntities?.length ?? 0) > 0,
          })
          // ENG-891 — a desk slide keeps the desk's record: which photos it checked and why none passed.
          const deskRecord = deskAssignment?.records.get(slide.position)
          return [slide.position, deskRecord ? { asset: { ...textOnly.asset, photoDesk: deskRecord } } : textOnly]
        }),
  )
  // A picture slide the desk does not cover (no photo spot, on a deck with no photo ask) keeps its
  // generated story picture, as before.
  // ENG-917 — on a "no illustrations" deck, only a slide allowed artwork gets one (off the desk).
  const unresolvedSlides = uncoveredOtherSlides.filter((slide) => !textOnlyFor(slide.position))
  // Explicit models (the story-picture setting on both render paths, ENG-848) use the shared
  // carousel fan-out so a 7-slide GPT background run fits the 300s HTTP budget. The omitted auto
  // ladder stays serial — its GPT first rung congests OpenRouter when several slides race.
  const assetConcurrency = options.contentAssetModel ? CAROUSEL_AI_MAX_CONCURRENCY : 1
  // Which slides had every candidate refused by the subject gate, and why. This is the difference
  // between "we found nothing" and "we found something and would not stand behind it" — the second
  // has to reach both the reason code and the operator.
  const gateRefusalByPosition = new Map<number, string[]>()
  for (const gate of imageMatch.gateResults) {
    if (gate.passed) continue
    const existing = gateRefusalByPosition.get(gate.slidePosition) ?? []
    gateRefusalByPosition.set(gate.slidePosition, [...existing, ...gate.reasonCodes])
  }

  const candidateById = new Map(realImageCandidates.map((candidate) => [candidate.id, candidate]))
  // An operator's photo is placed as pixels on ONE slide; it is never handed to the painter as a
  // content reference for another, which would repaint its people onto a slide they were not given.
  const contentReferencesByPosition = selectContentReferenceUrls({
    match: imageMatch,
    candidates: realImageCandidates.filter((candidate) => !isOperatorPhotoCandidate(candidate)),
    allowPeople: allowRealPeople,
    // ENG-983 — the photos that ended on a slide (and the ones a repaint keeps) are never repainted
    // onto another one.
    // ENG-1841 — and neither is another photo of a scene a slide shows (the building's second photo,
    // moved off its slide, would come back painted).
    exclude: candidatesOfTakenPhotos({
      groups: photoAndSceneGroups,
      candidates: realImageCandidates,
      taken: [...realAssetsByPosition.keys()].flatMap((position) => assignmentByPosition.get(position) ?? []).map((assignment) => assignment.candidateId),
      takenUrls: options.keptPhotoUrls ?? [],
    }),
    sameAs: photoAndSceneGroups,
    slides: new Set(unresolvedSlides.map((slide) => slide.position)),
    ...(subjectEntityClassification.status === 'classified' ? { entityKinds: subjectEntityClassification.kinds } : {}),
  })

  // ENG-722 — the stage's plan, taken now (after the matcher and the photo fetches, which have
  // already spent some of the deadline), so a starved deck is skipped honestly rather than painted
  // from what the pictures left over.
  const stagePlan = carouselContentStagePlan({
    pictureCount: unresolvedSlides.length,
    nominalBudgetMs: CONTENT_ASSET_LADDER_BUDGET_MS,
    concurrency: assetConcurrency,
    deadlineAt: options.deadlineAt,
  })
  const stageStartedAt = Date.now()
  /**
   * ENG-2446 (Andre, 27 Nov: drawn sets "paint from a real photo") — each slide that will show a likeness keeps a real
   * photo of the person, never placed: the painter draws them from it where it reads the set as drawn. On a desk deck,
   * picked from the photos the desk already found and read (one too small to place is still a good likeness); on a deck
   * with no photo spot, from one Google Images round of its own, beside the story pictures. Not with too little time left.
   */
  const likenessPositions = options.photoDesk === true && deskWindows
    && (options.deadlineAt === undefined || options.deadlineAt - Date.now() >= LIKENESS_REFERENCE_MIN_LEFT_MS)
    // Staging c5f4f01f (28 Nov): the likeness was the desk's own artwork slide (a photo spot no photo passed), not a
    // story-picture slide — both kinds keep a photo.
    // Story-picture slides first (one photo is one slide's reference), as before.
    ? [...unresolvedSlides, ...uncoveredDeskSlides].filter((slide) => likenessNamesFor(slide.position).length > 0).map((slide) => slide.position)
    : []
  const likenessWindow = deskWindows
    ? [...deskWindows.values()].reduce<{ width: number; height: number }>((largest, size) => (size.width * size.height > largest.width * largest.height ? { width: size.width, height: size.height } : largest), { width: CAROUSEL_RENDER_WIDTH, height: Math.round(CAROUSEL_RENDER_HEIGHT * 0.5) })
    : { width: CAROUSEL_RENDER_WIDTH, height: Math.round(CAROUSEL_RENDER_HEIGHT * 0.5) }
  const storeLikenessPhoto = async (bytes: Buffer, position: number) => {
    const path = `Graphic/${runId}/likeness-photo-${position}.jpg`
    const jpeg = await sharp(bytes).rotate().jpeg({ quality: 90 }).toBuffer()
    const { error } = await serviceClient.storage.from('A47').upload(path, jpeg, { contentType: 'image/jpeg', upsert: true })
    return error ? null : { url: serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl, path }
  }
  const likenessCommon = {
    ...(allowPhotoViolence ? { allowViolence: true } : {}),
    briefKindFor: (position: number) => deskBriefs.get(position)?.kind,
    positions: likenessPositions,
    requirements: subjectRequirements,
    window: likenessWindow,
    isOperatorCandidate: isOperatorPhotoCandidate,
    minScore: PHOTO_POLICY_MIN_SCORE,
    credit: (candidate: CarouselImageCandidate) => placedPhotoCreditLine(candidate) ?? webPhotoCreditLine(candidate),
    store: storeLikenessPhoto,
  }
  const likenessPhotos: Promise<Map<number, LikenessPhoto>> = likenessPositions.length === 0
    ? Promise.resolve(new Map())
    : withinMs(LIKENESS_REFERENCE_MAX_MS, new Map<number, LikenessPhoto>(), photoDesk
      ? referencesFromPool({ ...likenessCommon, pool: { match: imageMatch, candidates: realImageCandidates, measured: photoDesk.measured } })
        .then((photos) => {
          console.info('[html-carousel] likeness references', { runId, from: 'photo_desk', slides: likenessPositions, found: Object.fromEntries([...photos].map(([position, photo]) => [String(position), photo.candidateId])) })
          return photos
        })
        .catch(() => new Map<number, LikenessPhoto>())
      : findLikenessReferences({
          ...likenessCommon,
          articleTitle,
          slides: matchSlides,
          verifiedCandidates: verifiedCandidates.filter((candidate) => !isOperatorPhotoCandidate(candidate)),
          briefs: deskBriefs,
          sourceOutlets: Array.from(new Set(verifiedSources.map((source) => source.source_name).filter((name): name is string => Boolean(name)))).slice(0, 6),
          webIdPrefix: WEB_PHOTO_ID_PREFIX,
          attribution: matcherAttribution,
        }).then(({ photos, record }) => {
          console.info('[html-carousel] likeness references', { runId, from: 'own_round', ...record })
          return photos
        }))
  const pictureMs = new Array<number>(unresolvedSlides.length).fill(0)
  const pictureReferencesMs = new Array<number | null>(unresolvedSlides.length).fill(null)
  const madeAssets = await mapWithConcurrency(unresolvedSlides, assetConcurrency, async (slide, pictureIndex) => {
    const pictureStartedAt = Date.now()
    const requirement = requirementByPosition.get(slide.position)
    const fallbackReason = fallbackReasonFor(slide)
    // ENG-2431 (Andre, 27 Nov) — a slide naming a real venue or landmark gets a drawing, never a photo-style picture of it.
    const namesLandmark = landmarksNamedIn([slide.headline, slide.body, slideSubjects.get(slide.position)].filter(Boolean).join('. '), subjectEntityClassification).length > 0
    const landmarkCodes = (resolved: { resolvedImageUrl?: string; asset: { assetType: string; imageRegister?: string } }) => (
      namesLandmark && resolved.resolvedImageUrl && resolved.asset.assetType === 'ai_fallback' && resolved.asset.imageRegister === 'illustration'
        && noPhotoPictureRegister({ photoPolicy, noIllustrations }) === 'photographic'
        ? [LANDMARK_DRAWN_CODE, ...(landmarkDrawnAmongPhotos({ photoPolicy, noIllustrations, namesLandmark }) ? [LANDMARK_DRAWN_AMONG_PHOTOS_CODE] : [])]
        : []
    )
    return resolveAiAsset({
      position: slide.position,
      total: slideDrafts.length,
      articleTitle,
      headline: slide.headline,
      body: slide.body || '',
      ...(subjectFor(slide.position) ? { pictureWanted: subjectFor(slide.position) } : {}),
      brandContext: brand.paletteDirective,
      referenceImageUrls: brand.referenceImageUrls,
      // The slide names people and no verified photograph of them survived the gate. Naming them to
      // the model would be asking it to invent the face we just refused to approximate. ENG-889 —
      // every name that MIGHT be a person is redacted (the wide reading, as the photo gate uses).
      protectedPersonNames: [...(requirement?.identityEntities ?? []), ...unconfirmedNoteNamesFor(slide.position)],
      subjectKind: requirement?.kind,
      allowRealPeople,
      ...(photoPolicy === 'illustrations_with_people' ? { personSketch: true } : {}),
      // ENG-2231 — the real person the note or the words name, shown as a likeness when no photo of them passed.
      ...(likenessNamesFor(slide.position).length > 0 ? { personLikeness: likenessNamesFor(slide.position) } : {}),
      // ENG-889 — the figure ban is the slide's own (ENG-723's piece-wide ban is retired), and only
      // for a CONFIRMED person: a figure on a slide about a place cannot be read as anyone.
      // ENG-2231 review — and for a name in the editor's note the classifier could not place.
      personConfirmed: (requirement?.personEntities?.length ?? 0) > 0 || unconfirmedNoteNamesFor(slide.position).length > 0,
      // ENG-889 — but the figure CHECK covers every picture of a deck that names someone.
      deckNamesPeople,
      // ENG-857 — the picture keeps calm where this slide's text will actually sit.
      textBand: storyPictureTextBand(resolveCarouselReferenceEntry(styleProfile, slide)?.layout, slide),
      ...(brandProductNoteFor(slide.position) ? { brandProductNote: brandProductNoteFor(slide.position) } : {}),
      // Never on a named-person slide: the only researched photo worth grounding on there would be
      // of the person, and that is a likeness the model must not be asked to reproduce.
      // ENG-2231 — nor on a likeness slide: its picture is the person, never another photo's scene.
      // ENG-2326 — nor is a found photo on a guarded slide: nothing checked it for another company's product.
      // ENG-2418 — except the saved product photo itself, on a slide about exactly that product it could not go on.
      contentReferenceUrls: brandProductDeck?.drawFrom?.get(slide.position)
        ? [brandProductDeck.drawFrom.get(slide.position)!.url]
        : requirement?.kind === 'named_person' || likenessNamesFor(slide.position).length > 0 || guardedSlides.has(slide.position)
          ? undefined
          : contentReferencesByPosition.get(slide.position),
      fallbackReason,
      candidateCount: realImageCandidates.length,
      model: options.contentAssetModel,
      fallbackModels: options.contentAssetFallbackModels,
      resolution: options.contentAssetResolution,
      budgetMs: stagePlan.perPictureBudgetMs,
      stageDeadlineAt: stagePlan.stageDeadlineAt,
      onReferencesMs: (ms) => { pictureReferencesMs[pictureIndex] = ms },
      ...(referencePrewarm ? { referencePrewarm } : {}),
      attribution: runCostAttribution(runId, run as { client_workspace_id?: string | null; metadata?: unknown } | null),
      // ENG-1358 — photographic for every deck but "illustrations only" (after ENG-1162's later photo
      // ask) and a "no illustrations" deck, whose allowed artwork (ENG-917) stays illustrated.
      pictureRegister: noPhotoPictureRegister({ photoPolicy, noIllustrations, namesLandmark }),
    }).then((resolved) => (
      landmarkCodes(resolved).length > 0
        ? { ...resolved, asset: { ...resolved.asset, reasonCodes: Array.from(new Set([...(resolved.asset.reasonCodes ?? []), ...landmarkCodes(resolved)])) } }
        : resolved
    )).then((resolved) => (
      // ENG-2231 review — a note naming someone the classifier could not place: the slide goes to review.
      unconfirmedNoteNamesFor(slide.position).length > 0 && allowRealPeople !== true
        ? { ...resolved, asset: { ...resolved.asset, reasonCodes: Array.from(new Set([...(resolved.asset.reasonCodes ?? []), PICTURE_NOTE_PERSON_UNCONFIRMED_CODE])) } }
        : resolved
    )).then((resolved) => (
      // ENG-2233 PR B — a drawn picture of a slide naming a real person, on a deck that asked for them drawn: noted for review.
      photoPolicy === 'illustrations_with_people' && resolved.asset.assetType === 'ai_fallback' && (requirement?.personEntities?.length ?? 0) > 0
        && !(resolved.asset.reasonCodes ?? []).includes(GENERATED_FIGURE_REDRAWN)
        ? { ...resolved, asset: { ...resolved.asset, reasonCodes: [...(resolved.asset.reasonCodes ?? []), REQUESTED_PERSON_SKETCH_CODE] } }
        : resolved
    )).finally(() => {
      pictureMs[pictureIndex] = Date.now() - pictureStartedAt
    })
  })
  // ENG-2446 — the real photo found for each person a likeness shows, for a drawn set to draw them from: attached once
  // every picture is made (never holding a picture's turn), and only as long as its round's own time allows.
  const foundLikenessPhotos = await likenessPhotos
  // The desk's artwork slides that show a likeness keep their photo too.
  for (const [position, entry] of artworkByDesk) {
    const likeness = entry.asset.personLikeness
    const photo = likeness ? foundLikenessPhotos.get(position) : undefined
    if (likeness && photo) artworkByDesk.set(position, { ...entry, asset: { ...entry.asset, personLikeness: { ...likeness, photo } } })
  }
  const aiAssets = foundLikenessPhotos.size === 0 ? madeAssets : madeAssets.map((resolved, index) => {
    const likeness = resolved.asset.personLikeness
    const photo = likeness ? foundLikenessPhotos.get(unresolvedSlides[index].position) : undefined
    return likeness && photo ? { ...resolved, asset: { ...resolved.asset, personLikeness: { ...likeness, photo } } } : resolved
  })
  const contentStage: CarouselContentStageRecord | undefined = unresolvedSlides.length
    ? {
        ...stagePlan,
        pictures: unresolvedSlides.length,
        skippedOutOfTime: aiAssets.filter((asset) => asset.asset.reasonCodes?.includes('content_picture_out_of_time')).length,
        elapsedMs: Date.now() - stageStartedAt,
        pictureMs,
        pictureReferencesMs,
      }
    : undefined
  const aiAssetsByPosition = new Map(unresolvedSlides.map((slide, index) => [
    slide.position,
    // ENG-761 — the record says the picture is illustrated BECAUSE the operator asked, not because
    // no photo matched.
    illustrationsOnly
      ? {
          ...aiAssets[index],
          asset: {
            ...aiAssets[index].asset,
            reasonCodes: [ILLUSTRATIONS_BY_REQUEST, ...(aiAssets[index].asset.reasonCodes ?? [])],
          },
        }
      : aiAssets[index],
  ]))
  // ENG-917 — a "no illustrations" slide painted as artwork says so, and why it was allowed.
  const noPhotoArtworkCode = noPhotoArtwork
    ? (noPhotoArtwork.by === 'unattended' ? NO_REAL_PHOTO_ARTWORK_UNATTENDED_CODE : NO_REAL_PHOTO_ARTWORK_CHOSEN_CODE)
    : undefined
  const noPhotoArtworkPositions: number[] = []
  /**
   * ENG-2231 (closing-slide gap, staging 22 Nov) — every slide carrying an editor's picture note leaves here with
   * that note checked for real people. The photo desk, a repaint's artwork and the story picture already apply the
   * likeness (or the ban) for theirs; a slide outside the picture flow (the closing slide, a layout with no picture
   * box) did not, yet the painter still drew the note: Mattar Al Tayer, painted on slide 5 with no hold. Such a
   * slide now gets the same likeness and hold, or the ban and its hold, as a desk slide. A slide kept text only on
   * request paints no picture, so its note is left unchecked and never reaches the painter.
   */
  const withPictureNoteChecked = (position: number, resolved: CarouselRenderSlide): CarouselRenderSlide => {
    if (options.assetResolution === 'stored_only' || !slideSubjects.has(position) || keptByRepaint.has(position)) return resolved
    if (textOnlyByRequest.has(position) || textOnlyFor(position)) return resolved
    const evaluated = repaintArtworkWithoutSearch.has(position) || realAssetsByPosition.has(position) || brandProductAssets.has(position)
      || aiAssetsByPosition.has(position) || artworkByDesk.has(position)
    if (!evaluated) return { ...resolved, asset: checkedPictureNoteAsset(resolved.asset, artworkPersonFields(position)) }
    // Review — a path that decided for itself is "checked" only when its outcome covers the person the note names:
    // the likeness shipped, or the note names nobody to show. A story picture out of time, failed or redrawn with
    // nobody, or a real photo of them, leaves the note unchecked, so no painter or rescue draws that person unheld.
    const covered = likenessNamesFor(position).length === 0 || Boolean(personLikenessOf(resolved.asset))
    return covered ? { ...resolved, asset: checkedPictureNoteAsset(resolved.asset) } : resolved
  }
  const slides = slideDrafts.map((slide) => {
    const picked = keptByRepaint.get(slide.position)
      ?? brandProductAssets.get(slide.position)
      ?? repaintArtworkWithoutSearch.get(slide.position)
      ?? realAssetsByPosition.get(slide.position)
      ?? aiAssetsByPosition.get(slide.position)
      ?? artworkByDesk.get(slide.position)
      ?? textOnlyByRequest.get(slide.position)
      ?? noPictureByPosition.get(slide.position)
    // ENG-2038 (review) — every uncovered slide now takes a picture; only the slides the operator chose
    // (ENG-917) are recorded as their choice.
    const madeArtwork = Boolean(noPhotoArtworkCode && picked?.asset
      && (noPhotoArtwork?.by !== 'operator' || chosenArtwork.has(slide.position))
      && (artworkByDesk.has(slide.position) || aiAssetsByPosition.has(slide.position) || repaintArtworkWithoutSearch.has(slide.position)))
    if (madeArtwork) noPhotoArtworkPositions.push(slide.position)
    const resolved = withPictureNoteChecked(slide.position, {
      ...slide,
      ...(madeArtwork && picked
        ? { ...picked, asset: { ...picked.asset, reasonCodes: [...(picked.asset.reasonCodes ?? []), noPhotoArtworkCode!] } }
        : picked),
    })
    // ENG-2326 — a product photo on a layout with no picture box is only the painter's reference: the layout stays.
    // ENG-2330 — the closing product slide: a picture slide with its photo. Its photo gone since the deck was written
    // (removed from the brand kit), it has its words and no picture, and a person checks it before it posts.
    const closesOnProduct = Boolean(slide.productClose && brandProductOf(resolved.asset))
    const layoutSlide = closesOnProduct
      ? asPictureSlide(resolved)
      : brandProductOf(resolved.asset) && noPictureByPosition.has(slide.position)
      ? { ...resolved, resolvedImageUrl: undefined }
      : resolved
    const archetype = selectCarouselSlideArchetype(styleProfile, layoutSlide, slideDrafts.length, deckArchetypeIdAt(slide.position))
    const addedCodes = [
      ...(slide.productClose && !closesOnProduct && !keptByRepaint.has(slide.position) ? [CLOSING_WITHOUT_PRODUCT_CODE] : []),
      ...(droppedFoundPhotos.has(slide.position) && !brandProductOf(resolved.asset) ? [OTHER_PRODUCT_PHOTO_DROPPED_CODE] : []),
      ...(productNotShown.has(slide.position) && !brandProductOf(resolved.asset) ? [BRAND_PRODUCT_NOT_SHOWN_CODE] : []),
    ]
    return {
      ...resolved,
      ...(addedCodes.length > 0 ? { asset: { ...resolved.asset, reasonCodes: Array.from(new Set([...(resolved.asset.reasonCodes ?? []), ...addedCodes])) } } : {}),
      styleArchetypeId: archetype.id,
      styleArchetypeRole: archetype.role,
      styleArchetypeReason: archetype.reason,
    }
  })
  const resolvedRealImageCount = realAssetsByPosition.size + brandProductAssets.size
  // ENG-808 — settled long ago in practice (it began before the photo search). Only the brand's own
  // selected set is handed on: an attachment's URLs already reach the manifests unchanged, and an
  // empty answer leaves the manifests to sign as before.
  const signedStyleReferences = painterAdHocStyleUrls.length === 0 ? await earlyPainterStyleRefs : undefined
  const signedStyleReferenceUrls = signedStyleReferences?.map((ref) => ref.url)
  const signedStyleReferenceIds = signedStyleReferences?.every((ref) => ref.id) ? signedStyleReferences.map((ref) => ref.id!) : undefined

  const gateForAssigned = new Map(
    imageMatch.gateResults
      .filter((gate) => gate.passed)
      .map((gate) => [`${gate.slidePosition}:${gate.candidateId}`, gate]),
  )
  const semanticAssignments: CarouselSemanticAssignmentRecord[] = slides.map((slide) => {
    const requirement = requirementByPosition.get(slide.position)
    const assignment = assignmentByPosition.get(slide.position)
    const candidate = assignment ? candidateById.get(assignment.candidateId) : undefined
    const gate = assignment ? gateForAssigned.get(`${slide.position}:${assignment.candidateId}`) : undefined
    const refusals = gateRefusalByPosition.get(slide.position) ?? []
    return {
      position: slide.position,
      assetType: slide.asset.assetType,
      reasonCode: slide.asset.reasonCode,
      requirement: {
        kind: requirement?.kind ?? 'generic',
        protectedEntities: requirement?.protectedEntities ?? [],
        requiresExactEvent: requirement?.requiresExactEvent ?? false,
        eventLabel: requirement?.eventLabel,
      },
      // The candidate's OWN image URL, not the article page — an export has to re-fetch the picture.
      // An operator photo stores its own-storage ref instead: its signed link dies in an hour, and the
      // replay re-signs the ref.
      // ENG-2326 — a brand's own product photo too, when the photo itself is on the slide; a picture painted from it is
      // no placed photo (an export lays none, and a redo is free to place the photo).
      imageUrl: slide.asset.assetType === 'real_photo'
        ? (brandProductOf(slide.asset) ? (brandProductOf(slide.asset)!.use === 'photo' ? slide.asset.sourceUrl : undefined) : candidate && isOperatorPhotoCandidate(candidate) ? candidate.sourceUrl : candidate?.imageUrl)
        : undefined,
      sourceUrl: slide.asset.sourceUrl,
      credit: slide.asset.credit,
      outlet: candidate?.outlet,
      candidateId: slide.asset.candidateId,
      matchScore: slide.asset.matchScore,
      // ENG-1893 — the slide's further panel photos, so a replay shows the same photos in its panels.
      ...(slide.asset.assetType === 'real_photo' && slide.asset.extraPhotos?.length
        ? { extraPhotos: slide.asset.extraPhotos.map((extra) => ({ imageUrl: extra.imageUrl, sourceUrl: extra.sourceUrl, ...(extra.credit ? { credit: extra.credit } : {}), candidateId: extra.candidateId })) }
        : {}),
      gate: brandProductOf(slide.asset)
        ? { passed: true, reasonCodes: [BRAND_PRODUCT_PHOTO_CODE] }
        : gate
        ? { passed: true, reasonCodes: gate.reasonCodes }
        : refusals.length
          ? { passed: false, reasonCodes: Array.from(new Set(refusals)) }
          : undefined,
      contentReferencesSent: slide.asset.referenceTrace
        ?.filter((entry) => entry.label === 'content')
        .map((entry) => ({
          role: 'content',
          host: entry.host,
          status: entry.status,
          reason: entry.reason,
        })),
      fallbackReason: slide.asset.assetType === 'real_photo' ? undefined : slide.asset.reasonCode,
    }
  })

  return {
    carouselCopy,
    articleTitle,
    articleSummary: text(news.summary),
    articleGrounding: text(news.deep_research_article) || text(news.summary),
    // ENG-890 — this is the RENDER path, and its fit loop is the rewriter that reads the voice. It
    // was null here since ENG-481 round 2 (the comment had the two paths swapped), so the layered
    // render rewrote copy with no brand voice at all.
    brandVoiceBrief: carouselVoiceBrief,
    copyMeaning,
    researchSourceCount: verifiedSources.length,
    resolvedRealImageCount,
    requestedImageCount: storedSlides.length,
    imageMatch,
    visualSearch,
    adHocStyleReferenceUrls: adHocStyleReferenceUrls(brand),
    styleReferenceAssetIds,
    paintedStyleChoice,
    subjectRequirements,
    subjectEntityClassification,
    ...(photoPolicy ? { photoPolicy } : {}),
    ...(noIllustrations ? { noIllustrations: true as const } : {}),
    ...(noIllustrationsLessonIds.length > 0 ? { noIllustrationsLessonIds } : {}),
    ...(noPhotoArtwork && noPhotoArtworkPositions.length > 0 ? { noPhotoArtwork: { by: noPhotoArtwork.by, positions: noPhotoArtworkPositions } } : {}),
    semanticAssignments,
    sourceLineOverBudgetPositions,
    ...(contentStage ? { contentStage } : {}),
    ...(referencePrewarm ? { referencePrewarm } : {}),
    photoSearch,
    photoAsk,
    ...(brandProductDeck ? { brandProduct: brandProductDeck } : {}),
    sourcePhotos,
    ...(signedStyleReferenceUrls?.length ? { signedStyleReferenceUrls, ...(signedStyleReferenceIds ? { signedStyleReferenceIds } : {}) } : {}),
    ...(photoDesk
      ? {
          photoDesk: {
            scope: photoAsk ? 'photo_ask' as const : 'photo_spots' as const,
            desk_slides: [...deskPositions].sort((a, b) => a - b),
            windows: Object.fromEntries([...(deskWindows ?? new Map())].map(([position, size]) => [String(position), size])),
            ...(spotReading?.record ? { spot_reading: spotReading.record } : {}),
            candidates: photoDesk.candidates.length,
            measured: photoDesk.measured.size,
            searched_for: photoDesk.searchedFor,
            ...(outsidePhotosOff ? { outside_ruled_out: true as const } : {}),
            web_searches: photoDesk.visualSearch.searches ?? [],
            commons: {
              status: photoDesk.commons.status,
              queries: photoDesk.commons.queries,
              photos: photoDesk.commons.photos.length,
              ...(photoDesk.commons.error ? { error: photoDesk.commons.error } : {}),
            },
            openverse: {
              status: photoDesk.openverse.status,
              queries: photoDesk.openverse.queries,
              photos: photoDesk.openverse.photos.length,
              ...(photoDesk.openverse.error ? { error: photoDesk.openverse.error } : {}),
            },
            google: {
              status: photoDesk.google.status,
              queries: photoDesk.google.queries,
              // Review: the Google photos the pool took (`tried`: every one the desk tried to download).
              photos: (photoDesk.googleTrace ?? []).filter((entry) => realImageCandidates.some((candidate) => candidate.id === entry.id)).length,
              ...(photoDesk.googleTrace ? { tried: photoDesk.googleTrace.length } : {}),
              ...(photoDesk.google.error ? { error: photoDesk.google.error } : {}),
              ...(photoDesk.googlePlan ? { per_slide: Object.fromEntries(photoDesk.googlePlan.map((slide) => [String(slide.position), slide.limit])) } : {}),
              ...(photoDesk.googleTrace ? { fates: googleFates(photoDesk.googleTrace) } : {}),
            },
            ...(photoDesk.social ? { social: { ...photoDesk.social, ...(photoDesk.socialTrace ? { fates: googleFates(photoDesk.socialTrace) } : {}) } } : {}),
            ...(allowPhotoViolence ? { violence_allowed: true as const } : {}),
            ...(photoDesk.matcherErrors?.length ? { matcher_errors: photoDesk.matcherErrors } : {}),
            picture_briefs: {
              status: pictureBriefs.status,
              ...(pictureBriefs.error ? { error: pictureBriefs.error } : {}),
              // Review: the briefs the desk used; a slide the operator asked about keeps its own ask.
              ...(pictureBriefs.briefs.some((brief) => !deskBriefs.has(brief.position))
                ? { set_aside: pictureBriefs.briefs.filter((brief) => !deskBriefs.has(brief.position)).map((brief) => brief.position) }
                : {}),
              slides: [...deskBriefs.values()].map((brief) => ({
                position: brief.position,
                kind: brief.kind,
                subject: brief.subject,
                people: brief.people,
                occasion: brief.occasion,
                occasionRequired: brief.occasionRequired,
                queries: brief.queries,
              })),
            },
            library_queries: {
              status: photoDesk.libraryQueries.status,
              by_slide: Object.fromEntries([...photoDesk.libraryQueries.bySlide].map(([position, queries]) => [String(position), queries])),
              ...(photoDesk.libraryQueries.error ? { error: photoDesk.libraryQueries.error } : {}),
            },
            pairs_checked: deskAssignment?.verdicts.length ?? 0,
            pairs_passed: deskAssignment?.verdicts.filter((verdict) => verdict.pass).length ?? 0,
            duplicate_groups: new Set([...(deskAssignment?.samePhoto ?? new Map()).entries()]
              .filter(([id, canonical]) => id !== canonical).map(([, canonical]) => canonical)).size,
            subject_repeat_penalties: [...(deskAssignment?.penalised ?? new Map<number, string>())]
              .map(([position, subject]) => ({ position, subject })),
            ...(extraPanelTrace.size > 0
              ? { extra_panels: Object.fromEntries([...extraPanelTrace].map(([position, trace]) => [String(position), trace])) }
              : {}),
            ...(searchAgain
              ? { search_again: { slides: searchAgain.slides, ...(searchAgain.subject ? { subject: searchAgain.subject } : {}), ...(slideSubjects.size > 0 ? { subjects: Object.fromEntries([...slideSubjects].map(([position, subject]) => [String(position), subject])) } : {}), excluded_pages: searchAgain.excludePages.length } }
              : {}),
            // ENG-2038 — the Pexels round.
            ...(photoDesk?.stock ? { stock: photoDesk.stock } : {}),
            ...(photoDesk?.fix ? { fix: photoDesk.fix } : {}),
            // ENG-1358 — the wider round for the slides the first search left without a photo.
            ...(photoDesk?.tryHarder ? { try_harder: photoDesk.tryHarder } : {}),
          },
        }
      : {}),
    input: {
      runId,
      contentOutputId: contentOutput.id,
      width: CAROUSEL_RENDER_WIDTH,
      height: options.canvasHeight ?? CAROUSEL_RENDER_HEIGHT,
      theme,
      styleProfile: paintedStyleProfile,
      referenceLed: adHocReferences.length > 0,
      ...(referenceBrand ? { referenceBrandPalette: referenceBrand.palette } : {}),
      ...lessonsField(await visualLessonsPromise),
      slides,
    },
  }
}

/** ENG-892 — the `lessons` key only when there are lessons, so an input without any is unchanged. */
function lessonsField(lessons: string[]): Pick<CarouselRenderInput, 'lessons'> {
  return lessons.length > 0 ? { lessons } : {}
}

async function saveSlideUrls(
  context: HtmlCarouselContext,
  urls: string[],
  serviceClient: SupabaseClient,
  layoutMetrics: CarouselLayoutMetric[],
  phase: 'rendering' | 'complete' | 'failed',
): Promise<CarouselQaSnapshot> {
  const slides = context.carouselCopy.slides ?? []
  slides.forEach((slide, index) => {
    if (urls[index]) {
      slide.content = { ...(slide.content ?? {}), image_url: urls[index] }
    } else if (slide.content && 'image_url' in slide.content) {
      const contentWithoutImage = { ...slide.content }
      delete contentWithoutImage.image_url
      slide.content = contentWithoutImage
    }
  })
  const renderMetadata: Record<string, unknown> = {
    renderer: 'html_css',
    version: 2,
    rendered_at: new Date().toISOString(),
    width: context.input.width,
    height: context.input.height,
    style_profile: context.input.styleProfile,
    style_profile_version: context.input.styleProfile.version,
    style_reference_asset_ids: context.styleReferenceAssetIds,
    palette_analysis: context.input.styleProfile.paletteEvidence
      ? {
          version: context.input.styleProfile.paletteAnalysisVersion,
          status: 'pass',
          graphic: context.input.styleProfile.paletteEvidence.graphic,
          photo: context.input.styleProfile.paletteEvidence.photo,
          rejected_photo_colors: context.input.styleProfile.paletteEvidence.rejectedPhotoColors,
          contrast: context.input.styleProfile.paletteEvidence.contrast,
          reason_codes: context.input.styleProfile.paletteEvidence.rejectedPhotoColors.length > 0
            ? ['photo_color_rejected_as_accent']
            : [],
        }
      : {
          version: context.input.styleProfile.paletteAnalysisVersion,
          status: 'degraded',
          reason_codes: ['palette_measurement_unavailable'],
        },
    resolved_theme: {
      background: context.input.theme.background,
      foreground: context.input.theme.foreground,
      accent: context.input.theme.accent,
      color_provenance: context.input.theme.colorProvenance,
      heading_font: context.input.styleProfile.heading.family,
      bundled_heading_font: Boolean(context.input.theme.headingFontDataUrl),
      resolved_heading_font: context.input.theme.headingFontResolvedName,
      resolved_heading_font_file: context.input.theme.headingFontResolvedFile,
      detected_heading_font_matched: context.input.theme.headingFontMatched,
      middle_heading_font: context.input.styleProfile.middle.headingFamily,
      bundled_body_font: Boolean(context.input.theme.bodyFontDataUrl),
      font_provenance: context.input.theme.fontProvenance,
    },
    layout_metrics: layoutMetrics,
    // ENG-808 — the brand references prepared while the photo search ran, against that search.
    timings: referencePrewarmTimings(context),
    research_source_count: context.researchSourceCount,
    research_source_limit: MAX_CITED_SET_SIZE,
    requested_image_count: context.requestedImageCount,
    resolved_real_image_count: context.resolvedRealImageCount,
    real_image_shortfall: Math.max(
      0,
      context.requestedImageCount - context.resolvedRealImageCount,
    ),
    image_matcher: {
      model: context.imageMatch.model,
      status: context.imageMatch.status,
      error: context.imageMatch.error,
      analyses: context.imageMatch.analyses,
      scores: context.imageMatch.scores,
      gate_results: context.imageMatch.gateResults,
      // ENG-848 — the web photos' own call, when the source photos' scores were reused.
      ...(context.imageMatch.webPhotoMatch ? { web_photo_match: context.imageMatch.webPhotoMatch } : {}),
    },
    // ENG-761 — the operator's ask about the pictures, on the durable record.
    photo_policy: context.photoPolicy ?? null,
    // ENG-856 — and whether they said "no illustrations".
    no_illustrations: context.noIllustrations === true,
    // ENG-981 — or whether the client's photo-only lessons switched it on, and which.
    ...(context.noIllustrationsLessonIds?.length ? { no_illustrations_lessons: context.noIllustrationsLessonIds } : {}),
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
    // The durable per-position decision the PPTX and Canva exports replay. Written LAST in spirit:
    // everything above explains it, this is the thing another surface actually acts on.
    semantic_image_assignments: serializeCarouselSemanticAssignments(context.semanticAssignments),
    visual_search: {
      provider: context.visualSearch.provider,
      model: context.visualSearch.model,
      status: context.visualSearch.status,
      requested_images: context.visualSearch.requestedImages,
      error: context.visualSearch.error,
      candidate_pages: context.visualSearch.candidatePages.map((candidate) => ({
        page_url: candidate.pageUrl,
        page_title: candidate.pageTitle,
        image_url: candidate.imageUrl,
        outlet: candidate.outlet,
        status: candidate.status,
      })),
    },
    asset_decisions: context.input.slides.map((slide) => {
      const referenceEntry = resolveCarouselReferenceEntry(context.input.styleProfile, slide)
      return {
      position: slide.position,
      asset_type: slide.asset.assetType,
      // ENG-476 — structured medium + pool size must land on the durable row, not only in memory.
      image_register: slide.asset.imageRegister,
      // ENG-1358 — the photo-style picture's check, on the durable row beside its register.
      ...(slide.asset.photoStyleCheck ? { photo_style_check: slide.asset.photoStyleCheck } : {}),
      candidate_count: slide.asset.candidateCount,
      reason_code: slide.asset.reasonCode,
      source_url: slide.asset.sourceUrl,
      credit: slide.asset.credit,
      candidate_id: slide.asset.candidateId,
      match_score: slide.asset.matchScore,
      reason_codes: slide.asset.reasonCodes,
      rationale: slide.asset.rationale,
      matcher_model: slide.asset.matcherModel,
      subject_gate: slide.asset.subjectGate,
      reference_trace: slide.asset.referenceTrace,
      generation_model: slide.asset.generationModel,
      generation_prompt: slide.asset.generationPrompt,
      fell_back_from: slide.asset.fellBackFrom,
      figure_ban: slide.asset.figureBan,
      // ENG-2231 — the real people the picture shows as a likeness, and how (photo-real or drawn).
      ...(slide.asset.personLikeness ? { person_likeness: slide.asset.personLikeness } : {}),
      figure_check: slide.asset.figureCheck,
      subject_kind: slide.asset.subjectKind,
      // ENG-825 — why the generated picture failed, when it did.
      ...(slide.asset.pictureFailure ? { picture_failure: pictureFailureRecord(slide.asset.pictureFailure) } : {}),
      style_archetype_id: slide.styleArchetypeId,
      style_archetype_role: slide.styleArchetypeRole,
      style_archetype_reason: slide.styleArchetypeReason,
      reference_position: referenceEntry?.position,
      reference_archetype: referenceEntry?.archetypeId,
      reference_slide_class: referenceEntry?.slideClass,
      media_mode: context.input.styleProfile.slideArchetypes.find(
        (entry) => entry.id === slide.styleArchetypeId,
      )?.mediaMode,
      image_assigned: Boolean(slide.resolvedImageUrl),
      image_rendered: Boolean(
        slide.resolvedImageUrl &&
        context.input.styleProfile.slideArchetypes.find(
          (entry) => entry.id === slide.styleArchetypeId,
        )?.mediaMode !== 'none'
      ),
      palette_source: context.input.styleProfile.slideArchetypes.find(
        (entry) => entry.id === slide.styleArchetypeId,
      )?.colors ? 'archetype' : 'global',
      }
    }),
  }
  const qaSnapshot = buildCarouselQaSnapshot({
    runId: context.input.runId,
    contentOutputId: context.input.contentOutputId,
    phase,
    expectedSlideCount: context.input.slides.length,
    imageUrls: urls,
    renderMetadata,
  })
  renderMetadata.qa_snapshot = qaSnapshot
  context.carouselCopy.render_metadata = renderMetadata
  // ENG-2325 — this copy was loaded before the paint: a caption saved since then is kept.
  const { error } = await writeCarouselCopy(serviceClient, {
    contentOutputId: context.input.contentOutputId,
    copy: context.carouselCopy,
    generated_image_urls: urls.filter(Boolean),
  })
  if (error) throw new Error(`content output update failed: ${error.message}`)
  return qaSnapshot
}

export interface HtmlFallbackSlideResult {
  /** The posted slide: satori background + scrim + text + logo, flattened. */
  composite: Buffer
  /** The clean, text-free background alone — persisted so the Canva export layers editable text on
   *  THIS instead of OCR-reconstructing one from the composite. */
  background: Buffer
  /**
   * ENG-1731 — the slot(s) the no-model copy-fit fitted, and how, when the slide's words did not fit
   * the template's box as written. Absent when they fit.
   */
  copyFitFallback?: CarouselCopyFitFallbackResult['fallback']
  /** ENG-1731 — the words actually drawn, when `copyFitFallback` changed them. */
  drawnCopy?: CarouselFallbackCopy
  /**
   * ENG-1731 review — `operator_words_kept_over_box` when the operator's own words did not fit even at
   * the readable minimum: drawn at it, never cut by a fallback, and the slide goes to a reviewer.
   */
  copyShortening?: CarouselCopyShortening[]
  /**
   * ENG-1819 — the slide's photo was NOT drawn: its style's picture box is a strip (under the photo
   * desk's minimum side), so the words took the page instead. The photo is neither shown nor credited.
   */
  photoDropped?: true
  /**
   * ENG-2064 — `background` already carries what keeps the words readable: the style's panel or fade
   * (the under-tint fade over a full-bleed photo included), or the plain page a slide with no picture
   * takes. The editable export lays no text panel of its own over it. Absent when the background has
   * none of these (the words then rely on the composite's scrim, so the export keeps its panel).
   */
  textBackdropPainted?: true
  /** ENG-2133 — what the compositor drew: the sizes the headline and body were set at, on the record. */
  metrics?: ComposeSatoriSlideResult['metrics']
  /** ENG-2133 review — the words took the plain page: no picture drawn (the picture branch did not run). */
  textOnlyPage?: true
  /** ENG-2133 review — the words drawn, exactly (a size-only compose draws these again). */
  composedCopy?: { headline: string; body?: string; highlightPhrase?: string }
  /** ENG-2133 review — the picture drawn, as bytes: a size-only compose is not made to download it again. */
  picture?: Buffer
  /** ENG-2208 — the picture's lettering and people its crop kept whole (`photoProtect`): a size-only compose crops it alike. */
  pictureProtect?: NormalizedBox[]
  /** ENG-2229 — the words as drawn, line by line with their slot: the slide's editable text layers. */
  textItems?: ComposeSatoriSlideResult['textItems']
  /** ENG-2219 — the headline ran past its box onto something else, and what was done about it. */
  headlineClear?: HeadlineClear
}

/** ENG-2060 — how far above the copy the under-tint fade starts, as a share of the slide's height. */
const UNDER_TINT_FADE_LEAD = 0.25
const HEX_COLOUR = /^#[0-9a-f]{6}$/i

/**
 * ENG-2060 (A47 News, prod 12 Nov, Maserati Island slides 3 and 6) — the template's layout for a style
 * whose photo runs on under a dark tint to the slide's edge (`photoUnderTint`, ENG-1358). The analysis
 * measured that tint as a solid panel below a photo box, and the template drew exactly that: the photo
 * stopping at a hard edge over a flat dark block, where every painted slide shows one photo fading to
 * dark behind the words. The pixel reading already knows better (`pixelReading.underTint`); the
 * template now follows it: the photo fills the slide, the panel goes, and one fade in the tint's colour
 * runs from just above the copy to full strength where the copy starts, then holds to the edge, so the
 * words stay readable. Null for any other layout (kept as it is). PURE.
 */
export function underTintFallbackLayout(
  layout: CarouselReferenceLayout | undefined,
  textBoxes: Array<{ x: number; y: number; width: number; height: number }>,
): CarouselReferenceLayout | null {
  const spot = layout?.photoSpots?.length === 1 ? layout.photoSpots[0] : undefined
  const analysed = spot?.pixelReading?.underTint ? spot.pixelReading.analysedBox : undefined
  const scrim = spot?.scrims?.at(-1)
  if (!layout || !analysed || !scrim) return null
  // The scrim's colour, else the measured tint's (the panel the analysis drew), else black.
  const measured = layout.backgroundTreatment?.color
  const color = scrim.color && HEX_COLOUR.test(scrim.color) ? scrim.color
    : measured && HEX_COLOUR.test(measured) ? measured : '#000000'
  const round = (value: number) => Math.round(value * 1000) / 1000
  let fade: NonNullable<CarouselReferenceLayout['overlayTreatments']>[number]
  if (scrim.side === 'bottom') {
    const tintStart = analysed.y + analysed.height
    // The copy on the tint: every box reaching below where the photo meets it.
    const below = textBoxes.filter((box) => box.y + box.height > tintStart).map((box) => box.y)
    const copyTop = below.length ? Math.min(...below) : tintStart
    const top = Math.max(0, Math.min(tintStart, copyTop) - UNDER_TINT_FADE_LEAD)
    const solidFrom = Math.max(top + 0.05, Math.min(copyTop, 1))
    fade = {
      type: 'linear_fade', box: { x: 0, y: round(top), width: 1, height: round(1 - top) }, color, opacity: scrim.opacity,
      direction: 'top_to_bottom', startPercent: 0, endPercent: Math.min(100, Math.round(((solidFrom - top) / (1 - top)) * 100)),
      confidence: 1, source: 'pixel_measurement',
    }
  } else {
    const tintEnd = analysed.y
    const above = textBoxes.filter((box) => box.y < tintEnd).map((box) => box.y + box.height)
    const copyBottom = above.length ? Math.max(...above) : tintEnd
    const bottom = Math.min(1, Math.max(tintEnd, copyBottom) + UNDER_TINT_FADE_LEAD)
    const solidTo = Math.min(bottom - 0.05, Math.max(copyBottom, 0))
    fade = {
      type: 'linear_fade', box: { x: 0, y: 0, width: 1, height: round(bottom) }, color, opacity: scrim.opacity,
      direction: 'bottom_to_top', startPercent: 0, endPercent: Math.min(100, Math.round(((bottom - solidTo) / bottom) * 100)),
      confidence: 1, source: 'pixel_measurement',
    }
  }
  return { ...layout, mediaBox: { x: 0, y: 0, width: 1, height: 1 }, backgroundTreatment: undefined, overlayTreatments: [fade] }
}

/**
 * ENG-2208 — the reference's own scrims over an under-tint style's photo, in slide px, as the full-bleed
 * paste draws them (`spotScrimsPx`): what the template's under-copy gradient is drawn over. Each band ends at
 * the ANALYSED spot's edge (where the reference's photo meets its tint), not the slide's, and holds from there
 * to the slide's edge (`insetPx`). Null for any layout `underTintFallbackLayout` keeps as it is. PURE.
 */
export function underTintReferenceScrims(layout: CarouselReferenceLayout | undefined, slideHeight: number): ReferenceScrim[] | null {
  if (!underTintFallbackLayout(layout, [])) return null
  const spot = layout!.photoSpots![0]
  const analysed = spot.pixelReading!.analysedBox
  return spotScrimsPx(spot, slideHeight).map((scrim) => ({
    ...scrim,
    insetPx: Math.max(0, Math.round((scrim.side === 'bottom' ? 1 - (analysed.y + analysed.height) : analysed.y) * slideHeight)),
  }))
}

/** ENG-2208 — the longest a template slide waits for its photo's lettering and people before cropping without them. */
const PHOTO_PROTECT_TIMEOUT_MS = 8_000
/** ENG-2208 — what that wait leaves before the render's deadline (the compose and its uploads). */
const PHOTO_PROTECT_RESERVE_MS = 5_000

/**
 * ENG-615 — compose ONE slide with the satori template, writing nothing.
 *
 * The AI-reference renderer calls this when its image model refuses a slide (or fails to render it):
 * that slide is composed here from the same brand template the `html_css` renderer uses, so the
 * piece completes with a template-styled slide in the gap instead of the whole card being thrown
 * away. Andre's 2026-09-11 decision — the refused prompt never leaves the provider that refused it,
 * which the model-fallback ladder would have violated (its "no provider-shopping" invariant), and a
 * court/crime story does not need an illustration to be a card.
 *
 * ── Deliberately NOT the loop's compose ──
 * `renderHtmlCarouselForRun`'s per-slide loop runs up to two `rewriteCarouselCopyToFit` LLM passes
 * to fit copy. This does not: the slide's per-image-model budget is already spent by the refusal,
 * and two more model calls per rescued slide would blow the 300s render ceiling. It lays out once
 * and composes. ENG-1731 — when the words overflow the template's box, the loop's ENG-866 fallback
 * (`fitCarouselCopyWithFallback`: smaller type, then the slide's own words cut at a word boundary)
 * fits them first, so the compositor never cuts them with "…". ENG-1733 — before that cut, ONE rewrite
 * of the headline when the render still has the loop's margin (`RENDER_REWRITE_MIN_REMAINING_MS`).
 *
 * ── Touches no rows, mutates no shared state ──
 * The AI renderer runs `CAROUSEL_AI_PAINT_CONCURRENCY` workers over ONE shared
 * `context.input.slides`; `normalizeCarouselCopyForSlots` mutates the slide it is given, so this
 * works on a shallow CLONE. Persistence (uploads, `content_outputs`, the variant row) stays with
 * the caller, position-aligned.
 */
export async function composeHtmlFallbackSlide(params: FallbackComposeParams): Promise<HtmlFallbackSlideResult> {
  return (await composeFallbackSlide(params))!
}

/**
 * ENG-2133 review — a painted deck's template slide composed again with ONLY its headline's size raised,
 * toward its painted siblings' measured size: the first compose's drawn words exactly (`copy`), no rewrite
 * (no model call), no planned copy and no cut; the body at the size it was drawn (`bodyFontPx`). It tries
 * `headlineSizePx`, then ×0.92 steps while above `fromPx` (the size drawn before), and keeps the largest
 * size at which those words fit whole. ENG-2207 — at each size the headline takes the lines it needs
 * (`headlineRoomForLines`), whatever its alignment; the body may move, never set smaller. Null when no size
 * fits, the deadline passes, or the slide does not take the picture branch (its words on the plain page).
 * The first compose's copy-fit record is carried over unchanged (`carry`).
 */
export async function composeHtmlFallbackSlideAtHeadlineSize(
  params: Omit<FallbackComposeParams, 'headlineSizePx' | 'keepBody'> & { headlineSizePx: number; sizeOnly: FallbackSizeOnly },
): Promise<HtmlFallbackSlideResult | null> {
  return composeFallbackSlide({ ...params, keepBody: true })
}

/** ENG-2229 — how a deck slide's words were fitted (best first). */
export type DeckTemplateFit = 'deck_size' | 'floor_size' | 'over_template' | 'template_own'

/**
 * ENG-2229 — the deck layout's slide (Andre, 21 Nov): the slide's own style-set template (its text boxes, its photo box,
 * panel or full-bleed picture, its alignment and capitals) with the words at exactly the deck's sizes, and the stricter
 * legibility. The words keep their template box when they fit it there; else the template makes room (more lines, never
 * over the photo). Staging, 21 Nov (Torchlight 10): a template whose boxes are made for small type could not take the
 * deck's size without crossing its photo or logo, and the template's own fit then shrank AND cut the words ("RONALDO
 * ENDS"). So, in order: the deck's sizes; the readable minimum (`floor`); the minimum with the words allowed past the
 * template's other areas (the contrast check still holds); only then the template's own fit, which may shrink or cut.
 */
export async function composeDeckTemplateSlide(params: {
  context: HtmlCarouselContext
  slide: CarouselRenderSlide
  /** The slide's text-free picture; absent, the slide has none (its words take the plain page where the style has a picture box). */
  picture?: Buffer
  pictureProtect?: NormalizedBox[]
  logo?: Buffer
  headlinePx: number
  bodyPx: number
  /** The readable minimum the deck never goes under. Absent: the deck's sizes. */
  floor?: { headlinePx: number; bodyPx: number }
  deadlineAt?: number
}): Promise<{ result: HtmlFallbackSlideResult; fit: DeckTemplateFit }> {
  const slide: CarouselRenderSlide = params.picture ? params.slide : { ...params.slide, resolvedImageUrl: undefined }
  const copy = { headline: slide.headline, body: slide.body, highlightPhrase: slide.highlightPhrase }
  const base = {
    context: params.context,
    slide,
    logo: params.logo,
    keepBody: true,
    strictLegibility: true,
    ...(params.picture ? { picture: params.picture } : {}),
    ...(params.pictureProtect ? { pictureProtect: params.pictureProtect } : {}),
  }
  const deckSizes = { headlinePx: params.headlinePx, bodyPx: params.bodyPx }
  // Never larger than the deck's own size (a redo of a deck drawn smaller keeps its size).
  const floor = params.floor
    ? { headlinePx: Math.min(params.floor.headlinePx, deckSizes.headlinePx), bodyPx: Math.min(params.floor.bodyPx, deckSizes.bodyPx) }
    : deckSizes
  const atSize = (sizes: { headlinePx: number; bodyPx: number }, firstMetrics?: SatoriSlideMetrics | null, crossingsAllowed = false) => composeFallbackSlide({
    ...base,
    ...(params.deadlineAt === undefined ? {} : { deadlineAt: params.deadlineAt }),
    headlineSizePx: sizes.headlinePx,
    sizeOnly: {
      exact: true, fromPx: sizes.headlinePx, bodyFontPx: sizes.bodyPx, copy, carry: {},
      ...(firstMetrics ? { firstMetrics } : {}),
      ...(crossingsAllowed ? { crossingsAllowed: true } : {}),
    },
  })
  const exact = await atSize(deckSizes)
  if (exact) return { result: exact, fit: 'deck_size' }
  // Every crossing was refused against no first layout: the template's own fit says what it already crosses. No
  // deadline is passed, so it makes no second headline rewrite (the deck made its one). Never shipped unless all else fails.
  const own = await composeFallbackSlide(base)
  if (!own) throw new Error('The slide could not be composed in its template.')
  const firstMetrics = own.metrics ?? null
  const again = firstMetrics ? await atSize(deckSizes, firstMetrics) : null
  if (again) return { result: again, fit: 'deck_size' }
  const smaller = floor.headlinePx < deckSizes.headlinePx || floor.bodyPx < deckSizes.bodyPx
  const atFloor = smaller ? await atSize(floor, firstMetrics) : null
  if (atFloor) return { result: atFloor, fit: 'floor_size' }
  const over = await atSize(floor, firstMetrics, true)
  if (over) return { result: over, fit: 'over_template' }
  return { result: own, fit: 'template_own' }
}

/**
 * ENG-2229 — the deck layout's size search: whether this slide's headline and body fit their template boxes at these
 * sizes, within the boxes' own line budgets (no room made), measured only (no background composed). PURE but for
 * registering the faces.
 */
export function measureDeckTemplateSlide(params: {
  context: Pick<HtmlCarouselContext, 'input' | 'copyMeaning'>
  slide: CarouselRenderSlide
  hasPicture: boolean
  headlinePx: number
  bodyPx: number
}): { headline: boolean; body: boolean } {
  const { context, slide } = params
  const theme = context.input.theme
  const styleProfile = coverHeadlineInEmptyPanel(context.input.styleProfile, slide) ?? context.input.styleProfile
  const meaning = context.copyMeaning ? { ...context.copyMeaning, painted: false } : undefined
  const canvas = { width: context.input.width, height: context.input.height }
  const resolvedSlots = resolveCarouselCopySlots(styleProfile, slide, {
    hasBrandMark: Boolean(theme.brandMarkUrl?.trim()),
    logoPlacement: theme.logoPlacement,
    copySample: `${slide.headline} ${slide.body ?? ''}`,
    canvas,
    ...(meaning ? { meaning } : {}),
  })
  const copySlots = (slide.body?.trim() ? keptBodySlots(resolvedSlots) : null) ?? resolvedSlots
  const mediaBox = resolveCarouselReferenceEntry(styleProfile, slide)?.layout?.mediaBox
  const photoDropped = Boolean(params.hasPicture && mediaBox && !isUsablePhotoSpace(mediaBox, canvas))
  const textOnlyPage = (!params.hasPicture || photoDropped) && referenceSlideHasPictureBox(styleProfile, slide)
  const words = { headline: slide.headline, body: slide.body, highlightPhrase: slide.highlightPhrase, eyebrow: slide.eyebrow, secondaryBody: slide.secondaryBody }
  const theme_ = resolveArchetypeRenderTheme(theme, copySlots.archetype)
  const fitFloorPx = { headline: params.headlinePx, body: params.bodyPx }
  const measureParams: ComposeSatoriSlideParams = textOnlyPage
    ? (() => {
        const page = deckSizedPage(copySlots, canvas.height, params.headlinePx, params.bodyPx)
        return { slide: { ...words, eyebrow: undefined }, archetype: page.archetype, headlineSlot: page.headline, bodySlot: page.body, theme: theme_, ...canvas, fitFloorPx }
      })()
    : (() => {
        const atSizes = withBodySizePx(withHeadlineSizePx(copySlots, params.headlinePx), params.bodyPx)
        // The compose's own rule for a body column too narrow for its words (`deckBodySlots`): measured as it will be drawn.
        const sized = deckBodySlots(atSizes, (slots) => !measureSatoriSlideText({
          slide: words, archetype: slots.archetype, headlineSlot: slots.headline, bodySlot: slots.body, theme: theme_, ...canvas, safeArea: slots.safeArea, fitFloorPx,
        }).body?.truncated)
        return {
          slide: words, archetype: sized.archetype, headlineSlot: sized.headline, bodySlot: sized.body,
          ...(sized.secondaryBody ? { secondaryBodySlot: sized.secondaryBody } : {}),
          theme: theme_, ...canvas, safeArea: sized.safeArea, fitFloorPx,
        }
      })()
  const measured = measureSatoriSlideText(measureParams)
  const fits = (slot: typeof measured.headline, px: number) => !slot || (!slot.truncated && Math.abs(slot.fontSizePx - px) < 0.5)
  return { headline: fits(measured.headline, params.headlinePx), body: fits(measured.body, params.bodyPx) }
}

/**
 * ENG-2229 — a body column too narrow for its words at a readable size, widened from its own anchored edge (left, right
 * or centre) toward the headline's width (at least 60% of the safe area), inside the safe area, and only as far as it
 * stays clear of the second block and every protected region it did not already overlap (the logo, a date pill, a
 * portrait, a screenshot...). Its line and character budgets grow with it. Null when it cannot widen. PURE.
 */
export function deckBodyWidened<S extends Pick<CarouselResolvedCopySlots, 'headline' | 'body' | 'safeArea'> & { secondaryBody?: CarouselTextSlotContract }>(slots: S): S | null {
  const safe = slots.safeArea.safeArea
  const resolved = slots.safeArea.slots.body
  const original = resolved.box
  const target = Math.min(safe.width, Math.max(slots.headline.box.width, safe.width * 0.6))
  if (original.width >= target - 0.001) return null
  const place = (box: CarouselNormalizedBox, width: number): CarouselNormalizedBox => {
    const align = slots.body.align
    const x = align === 'right' ? box.x + box.width - width : align === 'center' ? box.x + box.width / 2 - width / 2 : box.x
    return { ...box, x: Math.max(safe.x, Math.min(x, safe.x + safe.width - width)), width }
  }
  const tolerance = CAROUSEL_PROTECTED_OVERLAP_TOLERANCE
  // Not the headline's BOX: a template can reserve a tall one its headline fills only the top of (staging, Torchlight 10
  // "Euro 2016": a box to 76% of the slide for one line). The compose refuses any real overlap of the drawn words.
  const keepClear = [
    ...(slots.secondaryBody && slots.secondaryBody.presence !== 'forbidden' ? [slots.secondaryBody.box] : []),
    ...slots.safeArea.protectedRegions.filter((region) => !carouselBoxesOverlap(original, region.box, tolerance)).map((region) => region.box),
  ]
  const clearOf = (box: CarouselNormalizedBox) => keepClear.every((other) => !carouselBoxesOverlap(box, other, tolerance))
  // The widest that keeps clear, in steps down from the target; none wider than the column by at least 5%: no widening.
  let width = target
  while (width > original.width + 0.05 && !clearOf(place(original, width))) width -= 0.04
  if (width <= original.width + 0.05) return null
  const scale = width / original.width
  const widen = (box: CarouselNormalizedBox) => place(box, Math.max(box.width, width))
  return {
    ...slots,
    body: { ...slots.body, box: widen(slots.body.box) },
    safeArea: {
      ...slots.safeArea,
      slots: {
        ...slots.safeArea.slots,
        body: {
          ...resolved,
          box: widen(resolved.box),
          requestedBox: widen(resolved.requestedBox),
          budget: { ...resolved.budget, maxCharacters: Math.round(resolved.budget.maxCharacters * scale), maxWords: Math.round(resolved.budget.maxWords * scale) },
        },
      },
    },
  }
}

/**
 * ENG-2229 — the one rule both the deck's size search and its compose use: a body that does not fit its own column at
 * these sizes gets the widened column, when it can widen. `bodyFits` measures the slots given. PURE but for the measure.
 */
export function deckBodySlots<S extends Pick<CarouselResolvedCopySlots, 'headline' | 'body' | 'safeArea'> & { secondaryBody?: CarouselTextSlotContract }>(
  slots: S,
  bodyFits: (slots: S) => boolean,
): S {
  if (bodyFits(slots)) return slots
  return deckBodyWidened(slots) ?? slots
}

/** ENG-2229 — the plain page a slide with no picture takes (`textOnlyPageSlots`), at the deck's sizes. PURE. */
function deckSizedPage(
  copySlots: Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body'>,
  canvasHeight: number,
  headlinePx: number,
  bodyPx: number | undefined,
): { archetype: CarouselResolvedCopySlots['archetype']; headline: CarouselTextSlotContract; body: CarouselTextSlotContract } {
  const page = textOnlyPageSlots(copySlots.headline, copySlots.body, canvasHeight)
  const archetype = { ...copySlots.archetype, gradientOpacity: 0, ...(page.headline.typography ? {} : { headingSizePx: headlinePx }) }
  const headline = page.headline.typography ? { ...page.headline, typography: { ...page.headline.typography, sizePx: headlinePx } } : page.headline
  if (!bodyPx) return { archetype, headline, body: page.body }
  const bodyType = page.body.typography
    ?? { family: CAROUSEL_BODY_TEXT_DEFAULTS.family, weight: copySlots.archetype.bodyWeight, lineHeight: CAROUSEL_BODY_TEXT_DEFAULTS.lineHeight, letterSpacingEm: 0, sizePx: bodyPx }
  return { archetype, headline, body: { ...page.body, typography: { ...bodyType, sizePx: bodyPx } } }
}

/** ENG-2229 — `composeFallbackSlide`'s plain page for the deck layout: the words at exactly the deck's sizes. */
async function composeDeckTextOnlyPage(params: {
  context: HtmlCarouselContext
  slide: CarouselRenderSlide
  copySlots: CarouselResolvedCopySlots
  slideTheme: ComposeSatoriSlideParams['theme']
  logo?: Buffer
  referenceLayout: CarouselReferenceLayout | undefined
  headlinePx: number
  bodyPx: number | undefined
  strictLegibility?: boolean
  /** The slide had a picture its template's picture box was too small to show (ENG-1819). */
  photoDropped?: boolean
}): Promise<HtmlFallbackSlideResult> {
  const { context, slide, copySlots } = params
  const page = deckSizedPage(copySlots, context.input.height, params.headlinePx, params.bodyPx)
  const composed = await composeSatoriCarouselSlide({
    slide: { headline: slide.headline, body: slide.body, highlightPhrase: slide.highlightPhrase, secondaryBody: slide.secondaryBody },
    archetype: page.archetype,
    headlineSlot: page.headline,
    bodySlot: page.body,
    ...(copySlots.secondaryBody ? { secondaryBodySlot: pageSecondarySlot(copySlots.secondaryBody, slide.secondaryBody) } : {}),
    theme: params.slideTheme,
    width: context.input.width,
    height: context.input.height,
    logo: params.logo,
    ...(params.referenceLayout
      ? { referenceLayout: { ...params.referenceLayout, mediaBox: undefined, backgroundTreatment: undefined, overlayTreatments: [] } }
      : {}),
    fitFloorPx: { headline: params.headlinePx, ...(params.bodyPx ? { body: params.bodyPx } : {}) },
    ...(params.strictLegibility ? { strictLegibility: true } : {}),
  })
  return {
    ...composed,
    textBackdropPainted: true,
    textOnlyPage: true,
    ...(params.photoDropped ? { photoDropped: true as const } : {}),
    composedCopy: { headline: slide.headline, body: slide.body, highlightPhrase: slide.highlightPhrase },
  }
}

/** ENG-2133 review — what a size-only compose keeps of the first one. */
export interface FallbackSizeOnly {
  /** The headline size the first compose drew: only larger sizes are tried. */
  fromPx: number
  /** The body size the first compose drew: held exactly, or raised toward `bodySizePx`, never smaller. */
  bodyFontPx?: number
  /**
   * ENG-2208 — the body size wanted (its painted siblings' median), above `bodyFontPx`: at each headline size
   * it is tried first, then halfway, then the first compose's size. With it the headline may also stay at
   * `fromPx` (`headlineSizePx` equal to it): only the body is raised.
   */
  bodySizePx?: number
  /** ENG-2208 review — with `bodySizePx`: the least headline and body sizes worth shipping (the caller's match share and gain). */
  minHeadlinePx?: number
  minBodyPx?: number
  /** The words the first compose drew. */
  copy: { headline: string; body?: string; highlightPhrase?: string }
  /** The first compose's copy-fit record, carried onto the result as it was. */
  carry: Pick<HtmlFallbackSlideResult, 'copyFitFallback' | 'drawnCopy' | 'copyShortening' | 'headlineClear'>
  /**
   * ENG-2229 — the deck layout: exactly `headlineSizePx` and `bodyFontPx`, no search; the words keep their template box
   * when they fit it, else the template makes room (as for a raised size). A slide with no picture is set on its plain
   * page at these sizes too.
   */
  exact?: boolean
  /**
   * ENG-2229 — with `exact`, the last try before the template's own fit: the words may run past the template's other
   * areas (its photo, a panel, another block) rather than be shrunk or cut; the caller flags the slide.
   */
  crossingsAllowed?: boolean
  /**
   * ENG-2207 (staging 2a2d75ea slide 2) — the first compose's layout metrics: a size whose drawn text crosses
   * what the first's did not (another block's text, the safe area's edge, a protected region such as the logo
   * or a panel layout's photo), or crosses it further, is refused (`drawnCrossings`). Absent: every crossing is.
   */
  firstMetrics?: SatoriSlideMetrics | null
  /**
   * ENG-2318 / ENG-2207 — a slide over an under-tint photo (drawn full-bleed, `underTintFallbackLayout`): the headline
   * may grow over the photo where the reference's own tint is really dark, never over its clear part
   * (`photoRegionAboveTint`). A cover: no size whose words cover a face in this photo (`photoFaces`) further than the
   * first compose's did. An inner slide: what its own layout finds without the rule is the floor (never a smaller headline
   * or body), and no size whose words cover more of any face than that or the first compose does.
   */
  overTint?: 'cover' | 'inner'
}

interface FallbackComposeParams {
  context: HtmlCarouselContext
  slide: CarouselRenderSlide
  logo?: Buffer
  /**
   * ENG-1731 review — the render's deadline (epoch ms), when the caller knows it: the copy-fit's
   * layout passes stop at it and the slide is composed as it stands.
   */
  deadlineAt?: number
  /**
   * ENG-1910 — the rescue of a PAINTED slide: a body the style's layout forbids, which the painted deck
   * opened (and its sibling slides show), stays a body under the headline instead of being merged into
   * the headline and shrunk to fit its box.
   */
  keepBody?: boolean
  /**
   * ENG-2133 (staging, Torchlight 10 `2a2d75ea`: the painter sets headlines about twice its reference's
   * size) — a painted deck's template slide composed again with its headline at the size its painted
   * siblings were measured at. Only with `keepBody`, on the picture branch; the body keeps its size.
   */
  headlineSizePx?: number
  /** ENG-2133 review — the picture the first compose drew (`picture` on its result): not downloaded again. */
  picture?: Buffer
  /** ENG-2133 review — see `composeHtmlFallbackSlideAtHeadlineSize`. */
  sizeOnly?: FallbackSizeOnly
  /**
   * ENG-2208 — the picture's lettering and people (the painted slides' `photoTextOf`), which its crop keeps
   * whole as the photo pastes do. Absent or late (8 s): the paste's salient crop.
   */
  photoProtect?: (picture: Buffer) => Promise<NormalizedBox[]>
  /** ENG-2208 — those boxes, already read for this picture (`pictureProtect` on the first compose's result). */
  pictureProtect?: NormalizedBox[]
  /** ENG-2229 — the deck layout's stricter legibility (`ComposeSatoriSlideParams.strictLegibility`). */
  strictLegibility?: boolean
  /** ENG-2335 — a cover whose joined words had to be cut: its body is placed apart whenever it fits (`coverBodyInHeadlineFoot`). */
  splitCover?: boolean
  /**
   * ENG-2509 — the one automatic fix of a template slide whose words were still hard to read: every block over its photo
   * on a solid panel of the brand's background colour (`ComposeSatoriSlideParams.solidTextPanels`).
   */
  solidTextPanels?: boolean
}

/** ENG-2439 — the slide's picture is the brand's own saved product photo (not a picture drawn from it). PURE. */
function isBrandProductPhotoSlide(slide: Pick<CarouselRenderSlide, 'asset'>): boolean {
  return slide.asset?.reasonCode === 'brand_product_photo' && Boolean(slide.asset.brandProduct)
}

/** ENG-2439 — the bytes of a picture carried inline on the slide (`data:` URL), else undefined. PURE. */
function inlinePictureOf(slide: Pick<CarouselRenderSlide, 'resolvedImageUrl'>): Buffer | undefined {
  const url = slide.resolvedImageUrl
  return url?.startsWith('data:') ? Buffer.from(url.slice(url.indexOf(',') + 1), 'base64') : undefined
}

/**
 * The one compose behind both public functions; null only for a size-only compose that found no size, or a `splitCover`
 * one with no room. ENG-2439 (Andre, 27 Nov: words never sit on the product) — on a slide drawn with the brand's own
 * product photo that found no free space beside its words (`whole_photo_on_…` not drawn: it would be cropped under
 * them), the same slide is composed again with no picture: its words take the plain page and the photo is not shown
 * (`photoDropped`). ENG-2468 (Andre, 28 Nov: "cover and closing too") — the cover and the closing card as well, where
 * ENG-2392's crop put the words on the product. Any other picture is drawn as before.
 */
async function composeFallbackSlide(params: FallbackComposeParams): Promise<HtmlFallbackSlideResult | null> {
  const guarded = isBrandProductPhotoSlide(params.slide)
    && Boolean(params.slide.resolvedImageUrl) && (!params.picture || Boolean(inlinePictureOf(params.slide)?.equals(params.picture)))
  const withoutPhoto = async () => {
    const { picture: _picture, pictureProtect: _protect, photoProtect: _photoProtect, ...rest } = params
    const plain = await composeFallbackSlideOnce({ ...rest, slide: { ...params.slide, resolvedImageUrl: undefined } })
    return plain ? { ...plain, photoDropped: true as const } : plain
  }
  // A size-only compose is handed the picture its first compose drew: none, so that one left the photo off too.
  if (guarded && params.sizeOnly && !params.picture) return withoutPhoto()
  const result = await composeFallbackSlideOnce(params)
  if (!guarded || !result || !result.picture || result.textOnlyPage || result.photoDropped) return result
  return (result.metrics?.photoFit?.edits ?? []).some((edit) => edit.startsWith('whole_photo_on_')) ? result : withoutPhoto()
}

async function composeFallbackSlideOnce(params: FallbackComposeParams): Promise<HtmlFallbackSlideResult | null> {
  const { context, logo } = params
  // Clone: normalizeCarouselCopyForSlots mutates, and this slide is shared across concurrent workers.
  const slide: CarouselRenderSlide = { ...params.slide }
  const theme = context.input.theme
  // ENG-1733 — a cover with no standfirst puts its headline in the style's empty colour panel.
  const styleProfile = coverHeadlineInEmptyPanel(context.input.styleProfile, slide) ?? context.input.styleProfile
  // ENG-890 review, finding 8 — the same stored meaning policy as the deck pass. Review round 3,
  // finding 4 — this compose DRAWS the type in the real box, like the main loop, so the painted
  // allowances never apply here; the policy's other fields are kept.
  const meaning = context.copyMeaning ? { ...context.copyMeaning, painted: false } : undefined
  const resolvedSlots = resolveCarouselCopySlots(styleProfile, slide, {
    hasBrandMark: Boolean(theme.brandMarkUrl?.trim()),
    logoPlacement: theme.logoPlacement,
    copySample: `${slide.headline} ${slide.body ?? ''}`,
    canvas: { width: context.input.width, height: context.input.height },
    ...(meaning ? { meaning } : {}),
  })
  let background: Buffer | undefined = params.picture
  const bgUrl = slide.resolvedImageUrl
  const inlineUrl = inlinePictureOf(slide)
  if (bgUrl && !background) {
    if (inlineUrl) {
      background = inlineUrl
    } else {
      // ENG-588 — a kept or replayed picture can be one of our own `A47` / `hero-images` objects.
      const downloaded = await downloadStoredImageAsBase64(bgUrl).catch(() => null)
      if (downloaded) background = Buffer.from(downloaded.base64, 'base64')
    }
  }

  // ENG-2392 (Andre, 26 Nov: "whole photo, plain colour") — a slide drawn with the brand's own saved product photo: shown
  // whole, never its sides cut, beside its words (ENG-2439: every slide, not only the cover). Any other photo (news,
  // people, places, a rescue) is cropped as before.
  const wholeProductPhoto = isBrandProductPhotoSlide(slide)
    && Boolean(background) && (!params.picture || Boolean(inlineUrl?.equals(params.picture)))
  const referenceLayout = resolveCarouselReferenceEntry(styleProfile, slide)?.layout
  // ENG-1132 — a slide drawn with NO picture on a style whose layout keeps room for one (a refused or
  // fake-photo paint) used that layout's small text boxes around an empty picture area: 7 Oct, a taxi
  // slide came out as a few small lines on a bare page. The words take the page instead, in the
  // brand's own type and colours, larger. A style with no picture area keeps its own layout.
  // 8 Oct (berita ks, slide 3): a set with only a COVER reference gives a middle slide NO reference
  // layout, so the room for a picture is the slide's archetype's (`mediaMode`); keying on the
  // reference alone drew the archetype's small boxes at the foot of an empty page. The same rule the
  // photo pool uses to decide which slides take a picture.
  // ENG-1819 (Aurum, 31 Oct, Big Caring slide 3) — a style whose picture box is a strip (0.7 × 0.02 of
  // the slide) drew its photo as a 29 px sliver at the foot, with the words tiny in that layout's boxes
  // around a bare page. ENG-984 sends such a slide to this template; the template never measured the
  // box. A picture box too small for a photo (the desk's own rule) is no picture box: the words take
  // the page, as on a slide with no picture.
  const mediaBox = referenceLayout?.mediaBox
  const photoDropped = Boolean(background && mediaBox
    && !isUsablePhotoSpace(mediaBox, { width: context.input.width, height: context.input.height }))
  /** ENG-2133 review — the words took the plain page (no picture drawn): no size-only compose for it. */
  const textOnlyPage = (!background || photoDropped) && referenceSlideHasPictureBox(styleProfile, slide)
  // ENG-1910 (staging d2234f08, slide 4) — a refused photo-window slide in a Khaleej-style set (body box
  // forbidden) came out with its body merged into the headline, all of it shrunk to body size: no
  // headline. Kept apart: the body gets a box right under the measured headline box.
  // ENG-1955 (production a7eed298, 6 Nov) — a quotation body is kept apart on every rescue, painted or
  // not: merged into the headline, the copy-fit's planned headline replaced the merged words and the
  // slide shipped with no quote at all.
  const originalBody = slide.body
  // ENG-1972 — a body quoting mid-sentence counts too ("Ronaldo said it was time to “pass it on…”").
  const quoteBody = holdsQuotation(slide.body)
  const slideTheme = resolveArchetypeRenderTheme(theme, resolvedSlots.archetype)
  const bodyUnderHeadline = (params.keepBody || quoteBody) && slide.body?.trim() ? keptBodySlots(resolvedSlots) : null
  // ENG-2335 — a painted deck's cover with no room under its headline (never the deck layout's: it sets its own sizes): the
  // foot of the headline's box; on the plain page, the page's own body box.
  const coverBody = bodyUnderHeadline || !params.keepBody || params.strictLegibility || slide.position !== 1 || !slide.headline.trim() || !slide.body?.trim() ? null
    : textOnlyPage ? coverBodyOnPage(resolvedSlots, slide, context.input)
      : await coverBodyInHeadlineFoot(resolvedSlots, slide, {
          theme: slideTheme, canvas: { width: context.input.width, height: context.input.height }, layout: referenceLayout,
          joined: normalizeCarouselCopyForSlots(slide, styleProfile, meaning),
          // A raised size draws the first compose's words: apart when they were.
          split: params.sizeOnly ? Boolean(params.sizeOnly.copy.body?.trim()) : params.splitCover === true,
        })
  // Asked only for the two apart: with no room there is nothing to draw.
  if (params.splitCover && !coverBody) return null
  if (coverBody) slide.body = coverBody.body
  const keptBody = bodyUnderHeadline ?? coverBody?.slots ?? null
  const copySlots = keptBody ?? resolvedSlots
  const normalized = keptBody ? { changed: false, headline: slide.headline, body: slide.body, highlightPhrase: slide.highlightPhrase } : normalizeCarouselCopyForSlots(slide, styleProfile, meaning)
  // ENG-1955 — no room for a body under the headline, so the quote joined the headline: that headline is
  // now the speaker's words too, and is only ever set smaller (never swapped for the planned headline).
  const quoteMergedIntoHeadline = quoteBody && normalized.changed && !normalized.body?.trim()
    && drawnCopyKeepsQuotation(originalBody, { headline: normalized.headline, body: '' })
  if (normalized.changed) {
    slide.headline = normalized.headline
    slide.body = normalized.body
    slide.highlightPhrase = normalized.highlightPhrase
  }

  let composeParams: ComposeSatoriSlideParams
  let textBackdropPainted = false
  /** ENG-2133 — the slots drawn: a painted deck's headline may take more lines in the free space by it. */
  let drawnSlots = copySlots
  /** ENG-2133 — how small a painted deck's template slide sets the writer's words before shortening them. */
  let keptTypeFloor: { headline: number; body: number } | undefined
  // ENG-2208 — what the picture's crop keeps whole, read once (a size-only compose is handed it); never for a
  // picture that is not drawn, and never past the render's deadline (late: the salient crop).
  let pictureProtect = params.pictureProtect
  const protectWaitMs = Math.min(PHOTO_PROTECT_TIMEOUT_MS, params.deadlineAt === undefined ? PHOTO_PROTECT_TIMEOUT_MS : params.deadlineAt - Date.now() - PHOTO_PROTECT_RESERVE_MS)
  if (background && !photoDropped && !textOnlyPage && !pictureProtect && params.photoProtect && protectWaitMs > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined
    pictureProtect = await Promise.race([
      params.photoProtect(background),
      new Promise<NormalizedBox[]>((resolve) => { timer = setTimeout(() => resolve([]), protectWaitMs) }),
    ]).catch(() => []).finally(() => clearTimeout(timer))
  }
  /**
   * The picture branch's compose, its headline at `headlineSizePx` when given (a painted deck only).
   * `drawn` — ENG-2207: a size-only compose's own slots, drawn as given.
   */
  const pictureCompose = (headlineSizePx: number | undefined, drawn?: typeof copySlots) => {
    let slots = copySlots
    let floor: { headline: number; body: number } | undefined
    // ENG-2133 (A47 News, prod: a sixth of a painted deck's slides were template slides with much smaller
    // type than their painted siblings) — the template keeps its type near the painted size: the headline
    // first takes more lines where there is room, then is set at most 15% smaller, then shortened.
    if (drawn) {
      slots = drawn
    } else if (params.keepBody) {
      const sized = headlineSizePx ? withHeadlineSizePx(copySlots, headlineSizePx) : copySlots
      // ENG-2335 — a cover's headline already holds its place over its body (a box grown over the photo is read for its colour).
      slots = (coverBody ? null : headlineGrownIntoFreeSpace(sized, slide, context.input.height)) ?? sized
      floor = keptTypeFloorPx(slots)
    }
    const copyBoxes = [
      slots.headline.presence !== 'forbidden' ? (slots.safeArea?.slots.headline.box ?? slots.headline.box) : null,
      slots.body.presence !== 'forbidden' && slide.body?.trim() ? (slots.safeArea?.slots.body.box ?? slots.body.box) : null,
      slots.secondaryBody && slots.secondaryBody.presence !== 'forbidden' && slide.secondaryBody?.trim() ? slots.secondaryBody.box : null,
    ].filter((box): box is NonNullable<typeof box> => Boolean(box))
    const tinted = underTintFallbackLayout(referenceLayout, copyBoxes)
    // ENG-2208 (Andre, 19 Nov: a template slide looks like its painted siblings) — over an under-tint photo,
    // the painted slides' full-bleed paste's gradient in place of the one fade.
    const tintScrims = tinted ? underTintReferenceScrims(referenceLayout, context.input.height) : null
    const built: ComposeSatoriSlideParams = {
      slide: {
        headline: slide.headline,
        body: slide.body,
        highlightPhrase: slide.highlightPhrase,
        eyebrow: slide.eyebrow,
        secondaryBody: slide.secondaryBody,
      },
      archetype: slots.archetype,
      headlineSlot: slots.headline,
      bodySlot: slots.body,
      // ENG-1819 — the second text block's own slot, as the main loop draws it.
      secondaryBodySlot: slots.secondaryBody,
      theme: slideTheme,
      width: context.input.width,
      height: context.input.height,
      background,
      logo,
      referenceLayout: tinted ?? referenceLayout,
      safeArea: slots.safeArea,
      // ENG-2208 — the photo cropped as the painted slides' pastes crop it. ENG-2392 / ENG-2439 — the brand's own product
      // photo is shown whole instead (with no room for it, `composeFallbackSlide` leaves it off).
      ...(background ? { photoFit: { protect: pictureProtect ?? [], ...(wholeProductPhoto ? { whole: true as const } : {}) } } : {}),
      ...(tintScrims ? { underCopyGradient: { scrims: tintScrims } } : {}),
      ...(params.strictLegibility ? { strictLegibility: true } : {}),
      // ENG-2398 — this is the plain cover: its headline over a photo is treated like its body.
      ...(slide.position === 1 ? { plainCover: true as const } : {}),
      // ENG-2509 — words over the photo are read on the ground under their letters too; ENG-2509's one fix panels them solid.
      ...(background ? { inkGround: true as const } : {}),
      ...(background && params.solidTextPanels ? { solidTextPanels: true as const } : {}),
    }
    // The clean background is painted with exactly these treatments (`composeCleanBackground`).
    return { composeParams: built, drawnSlots: slots, keptTypeFloor: floor, textBackdropPainted: legibilityTreatmentsFor(built).length > 0 }
  }
  if (params.sizeOnly?.exact && textOnlyPage && params.headlineSizePx) {
    return composeDeckTextOnlyPage({
      context, slide: { ...slide, ...params.sizeOnly.copy }, copySlots, slideTheme, logo, referenceLayout,
      headlinePx: params.headlineSizePx, bodyPx: params.sizeOnly.bodyFontPx, strictLegibility: params.strictLegibility,
      photoDropped,
    })
  }
  if (params.sizeOnly) {
    if (textOnlyPage || !params.headlineSizePx) return null
    const { fromPx, bodyFontPx, copy, carry } = params.sizeOnly
    const exact = params.sizeOnly.exact === true
    const textSlide = { ...slide, ...copy }
    // The size floors the compositor: it never shrinks the headline, and the body stays as drawn (or as raised).
    const trialOf = (size: number, drawn: typeof copySlots, bodyPx = bodyFontPx) => {
      const sized = pictureCompose(size, drawn)
      const trial: ComposeSatoriSlideParams = {
        ...sized.composeParams,
        slide: { ...sized.composeParams.slide, ...copy },
        fitFloorPx: { headline: size, ...(bodyPx ? { body: bodyPx } : {}) },
      }
      return { sized, trial }
    }
    // ENG-2208 review — a body cut at its size is no fit (the next, smaller one is tried), unless the first compose's was cut too.
    // A body the first compose cut is drawn cut, as it was: never raised, never given more lines (its record names the cut).
    const bodyCutBefore = Boolean(params.sizeOnly.firstMetrics?.body?.truncated)
    const firstBodyBlock = params.sizeOnly.firstMetrics?.textBlocks?.find((block) => block.slot === 'body')
    const firstBodyInkPx = firstBodyBlock ? firstBodyBlock.bottom - firstBodyBlock.top : 0
    const whole = (laid: Pick<SatoriSlideMetrics, 'headline' | 'body'>, size: number, bodyPx = bodyFontPx) => Boolean(laid.headline && !laid.headline.truncated && laid.headline.fontSizePx === size
      && !(bodyPx && laid.body && laid.body.fontSizePx !== bodyPx) && !(laid.body?.truncated && !bodyCutBefore))
    // ENG-2208 — the body sizes tried at each headline size: the wanted one, halfway, then the first's (never smaller).
    const raiseBody = !exact && !bodyCutBefore && Boolean(bodyFontPx && params.sizeOnly.bodySizePx && params.sizeOnly.bodySizePx > bodyFontPx)
    // ENG-2208 review — with the body raised too (one joint search), a size that would not ship on its own (`minHeadlinePx`,
    // `minBodyPx`: under the match share and the 15% gain) is never taken for the other's sake.
    const { minHeadlinePx = 0, minBodyPx = 0 } = params.sizeOnly
    const bodySizes = raiseBody
      ? [...new Set([Math.round(params.sizeOnly.bodySizePx!), Math.round((params.sizeOnly.bodySizePx! + bodyFontPx!) / 2)])].filter((px) => px >= minBodyPx).concat(bodyFontPx!)
      : [bodyFontPx]
    const headlineSizes: number[] = []
    if (exact) headlineSizes.push(Math.round(params.headlineSizePx))
    else for (let size = Math.round(params.headlineSizePx); size > fromPx; size = Math.round(size * 0.92)) if (!raiseBody || size >= minHeadlinePx) headlineSizes.push(size)
    if (raiseBody) headlineSizes.push(fromPx)
    const canvas = { width: context.input.width, height: context.input.height }
    // ENG-2229 — the deck layout's last try may set words over the template's photo area, and over no more than the edge
    // of a framed photo or portrait (a fifth of it: staging 2a2d75ea slide 3's polaroid), so never across a face; never
    // over other words, the logo, a date pill, a chart, a document or a screenshot, nor past the safe area.
    const crossingsAllowed = exact && params.sizeOnly.crossingsAllowed === true
    const photoFree = (metrics: Pick<SatoriSlideMetrics, 'placements' | 'textBlocks' | 'safeArea'>) => {
      const crossings = drawnCrossings(metrics, canvas, isLayoutPhotoRegion)
      for (const region of metrics.safeArea?.protectedRegions ?? []) {
        if (region.kind !== 'portrait') continue
        const area = region.box.width * region.box.height
        for (const [key, amount] of crossings) if (key.endsWith(`:covers:portrait:${region.id}`) && amount <= area * 0.2) crossings.delete(key)
      }
      return crossings
    }
    const firstPhotoFree = crossingsAllowed && params.sizeOnly.firstMetrics ? photoFree(params.sizeOnly.firstMetrics) : new Map<string, number>()
    const { firstMetrics } = params.sizeOnly
    type Laid = Pick<SatoriSlideMetrics, 'placements' | 'textBlocks' | 'safeArea' | 'photoFaces'>
    /** The room a size is looked for in: its slots, and the free space its headline is given (clear of `keepClear`, each tried in turn). */
    const roomOf = (slots: typeof copySlots, facesClear: (laid: Laid) => boolean = () => true, keepClearOf: SlotBox[][] = [[]]) => {
      // ENG-2207 review — the style decides whether the headline may cover the photo (Andre, 19 Nov): one whose
      // own box already lies over the photo's area (text over it, under a fade) may grow over more of it; one
      // beside it (a text panel) stays clear. A full-bleed photo is no region at all.
      // ENG-2208 — the body the same way: one the style already sets over the photo may grow over more of it.
      const { coverPhoto, bodyCoverPhoto, mayCover } = layoutPhotoCover(copySlots, slots.safeArea.protectedRegions)
      const crossingsOf = (metrics: Parameters<typeof drawnCrossings>[0]) => drawnCrossings(metrics, canvas, mayCover)
      // ENG-2207 (staging 2a2d75ea slide 2: a four-line headline in a two-line box ran down over the body line)
      // — read off the drawn lines, never the slot boxes: nothing the first compose kept clear of (another
      // block's text, the safe area's edge, a protected region) is crossed, and nothing it crossed is crossed
      // further.
      const firstCrossings = firstMetrics ? crossingsOf(firstMetrics) : new Map<string, number>()
      const clear = (laid: Laid) => (crossingsAllowed
        ? !crossesFurther(firstPhotoFree, photoFree(laid))
        : !crossesFurther(firstCrossings, crossingsOf(laid))) && facesClear(laid)
      return { slots, coverPhoto, bodyCoverPhoto, crossingsOf, clear, keepClearOf }
    }
    type SizePair = readonly [size: number, bodyPx: number | undefined]
    /** The first of `pairs` that fits in `room`; `geometryOnly`: where its words land, no background composed or read. */
    const fitIn = async (room: ReturnType<typeof roomOf>, pairs: readonly SizePair[], geometryOnly = false) => {
      for (const [size, bodyPx] of pairs) {
        if (params.deadlineAt !== undefined && Date.now() >= params.deadlineAt) return null
        // The first compose again: nothing to try (the deck layout's exact size is always tried).
        if (!exact && size === fromPx && bodyPx === bodyFontPx) continue
        // ENG-2207 — the body is set at the size it was drawn (never smaller), not shrunk toward it.
        const atSizes = withBodySizePx(withHeadlineSizePx(room.slots, size), bodyPx)
        // How many lines the headline takes at this size (the line count only, no background read: a word
        // wider than the box is not helped by more lines).
        const probeOf = (slots: typeof copySlots) => {
          const headlineBudget = withLineBudget(slots, 'headline', HEADLINE_MAX_LINES)
          return { budgeted: headlineBudget, probe: measureSatoriSlideText(trialOf(size, bodyCutBefore ? headlineBudget : withLineBudget(headlineBudget, 'body', BODY_MAX_LINES), bodyPx).trial) }
        }
        // ENG-2229 (staging, Torchlight 10) — a body column made for small type that cannot hold its words at the deck's size
        // is widened, by the same rule the deck's size search measured with (`deckBodySlots`).
        const base = exact && !bodyCutBefore
          ? deckBodySlots(atSizes, (slots) => !measureSatoriSlideText(trialOf(size, slots, bodyPx).trial).body?.truncated)
          : atSizes
        const { budgeted, probe } = probeOf(base)
        if (!whole(probe, size, bodyPx)) continue
        // ENG-2208 — and the body's: more lines than its budget, or more height than its box (review: three lines at
        // 24 px in a box drawn for 13 px), it is given room for them (`bodyRoomForLines`), or the size is refused.
        const bodyLines = probe.body?.lines ?? 0
        const withBodyRoom = (drawn: typeof copySlots | null) => {
          if (!drawn || bodyCutBefore || !probe.body || !bodyPx) return drawn
          // A body as tall as the first compose drew it (which may already run past a tight box) needs no more room.
          const fits = bodyLines <= drawn.safeArea.slots.body.budget.maxLines
            && Math.max(drawn.safeArea.slots.body.box.height * context.input.height, firstBodyInkPx) >= drawnHeightPx(drawn, 'body', bodyPx, bodyLines)
          return fits ? drawn : bodyRoomForLines(drawn, textSlide, context.input.height, { bodyLines }, { coverPhoto: room.bodyCoverPhoto })
        }
        // ENG-2207 (prod: a centred headline kept its two-line box and no larger size fitted) — the free space
        // by it first (ENG-2133) when its box HOLDS those lines (a line budget alone lets them run past the box),
        // else room made for them whatever its alignment, the body moved, never smaller. Each candidate's
        // layout composes its own clean background: its copy boxes set the treatments under the text.
        const lines = probe.headline!.lines
        // ENG-2335 — a cover's headline over its placed body grows only by the lines it needs, never off its colour panel.
        const grown = (coverBody ? null : headlineGrownIntoFreeSpace(base, textSlide, context.input.height)) ?? base
        const holds = grown.safeArea.slots.headline.budget.maxLines >= lines
          && grown.safeArea.slots.headline.box.height * context.input.height >= drawnHeightPx(grown, 'headline', size, lines, textSlide)
        // ENG-2229 — the deck layout keeps the words in their own template box when they fit it there.
        const ownBoxHolds = exact && base.safeArea.slots.headline.budget.maxLines >= lines
          && base.safeArea.slots.headline.box.height * context.input.height >= drawnHeightPx(base, 'headline', size, lines, textSlide)
        const candidates = [
          ...(ownBoxHolds ? [() => withBodyRoom(base)] : []),
          () => withBodyRoom(holds ? grown : null),
          ...room.keepClearOf.map((keepClear) => () => withBodyRoom(headlineRoomForLines(base, textSlide, context.input.height, { headlineLines: lines, ...(probe.body ? { bodyLines: probe.body.lines } : {}) }, { coverPhoto: room.coverPhoto, keepClear, ...(coverPanels ? { panels: coverPanels } : {}) }))),
          // ENG-2219 — last, the room the first compose clears a headline by (the body clear of its descenders, never out of the safe area).
          ...room.keepClearOf.map((keepClear) => () => withBodyRoom(headlineRoomForLines(base, textSlide, context.input.height, { headlineLines: lines, ...(probe.body ? { bodyLines: probe.body.lines } : {}) },
            {
              coverPhoto: room.coverPhoto, keepClear, bodyGap: Math.max(GROWN_HEADLINE_GAP, (descendersPx(base, size, lines) + 1) / context.input.height), keepBodyInside: true,
              panels: panelsHolding(base, pictureCompose(size, base).composeParams.referenceLayout, params.sizeOnly!.firstMetrics?.placements),
            }))),
          // ENG-2229 — the deck layout's last try, after the room-making ones: the headline takes the lines it needs from its
          // own box down, the body given room under it, over the template's photo if need be (`clear` still refuses the rest).
          ...(crossingsAllowed ? [() => withBodyRoom(budgeted)] : []),
        ]
        for (const candidate of candidates) {
          const drawn = candidate()
          if (!drawn) continue
          if (params.deadlineAt !== undefined && Date.now() >= params.deadlineAt) return null
          const attempt = trialOf(size, drawn, bodyPx)
          // ENG-2207 — where its words land first, no background composed: a refused candidate costs milliseconds.
          const placed = (await layoutSatoriSlideGeometry(attempt.trial)).metrics
          if (!whole(placed, size, bodyPx) || !room.clear({ ...placed, photoFaces: firstMetrics?.photoFaces })) continue
          if (geometryOnly) return { ...attempt, room, size, bodyPx, placed }
          const laid = (await layoutSatoriSlideText(attempt.trial)).metrics
          if (whole(laid, size, bodyPx) && room.clear(laid)) return { ...attempt, room, size, bodyPx, placed: laid }
        }
      }
      return null
    }
    const coverPanels = coverBody ? panelsHolding(copySlots, referenceLayout) : undefined
    const pairs: SizePair[] = headlineSizes.flatMap((size) => bodySizes.map((bodyPx) => [size, bodyPx] as const))
    const { overTint } = params.sizeOnly
    const tintSlots = overTint ? photoRegionAboveTint(copySlots, referenceLayout) : copySlots
    const firstFaces = firstMetrics ? faceCoverPx(firstMetrics) : 0
    const ownRoom = overTint === 'cover' ? roomOf(tintSlots, (laid) => faceCoverPx(laid) <= firstFaces) : roomOf(copySlots)
    let fitted: Awaited<ReturnType<typeof fitIn>> = null
    // ENG-2207 — an inner slide over its photo's dark tint. A style that sets the headline over its photo already may grow
    // over it. What the slide's own room gives is the floor: only a headline and body no smaller are looked for over the tint.
    const photo = copySlots.safeArea.protectedRegions.find(isLayoutPhotoRegion)?.box
    if (overTint === 'inner' && photo && tintSlots !== copySlots && !ownRoom.coverPhoto) {
      const floor = await fitIn(ownRoom, pairs, true)
      const [floorPx, floorBodyPx = 0] = floor ? [floor.size, floor.bodyPx] : [fromPx, bodyFontPx]
      // Each face in two: over the photo, and past its edge (where the style sets its text). Neither part is covered more.
      const edges = [0, photo.y * canvas.height, (photo.y + photo.height) * canvas.height, canvas.height]
      const faces = (firstMetrics?.photoFaces ?? []).flatMap((face) => edges.slice(1).map((end, index) => ({ ...face, y0: Math.max(face.y0, edges[index]), y1: Math.min(face.y1, end) })))
        .filter((face) => face.y1 > face.y0)
      const covered = (laid: Pick<Laid, 'textBlocks'> | null | undefined) => faces.map((face) => laid ? faceCoverPx({ photoFaces: [face], textBlocks: laid.textBlocks }) : 0)
      const [byFirst, byFloor] = [covered(firstMetrics), covered(floor?.placed)]
      const tintRoom = roomOf(tintSlots, (laid) => covered(laid).every((px, index) => px <= Math.max(byFirst[index], byFloor[index])),
        faces.length === 0 ? [[]] : [[], faces.map((face) => ({ x: face.x0 / canvas.width, y: face.y0 / canvas.height, width: (face.x1 - face.x0) / canvas.width, height: (face.y1 - face.y0) / canvas.height }))])
      fitted = await fitIn(tintRoom, pairs.filter(([size, bodyPx]) => size >= floorPx && (bodyPx ?? 0) >= floorBodyPx && (size > floorPx || (bodyPx ?? 0) > floorBodyPx)))
    }
    fitted ??= await fitIn(ownRoom, pairs)
    if (!fitted) return null
    const { sized, trial, room } = fitted
    const composed = await composeSatoriCarouselSlide(trial)
    return {
      ...composed,
      ...(photoDropped ? { photoDropped: true as const } : {}),
      ...(sized.textBackdropPainted ? { textBackdropPainted: true as const } : {}),
      ...(carry.copyFitFallback ? { copyFitFallback: carry.copyFitFallback } : {}),
      ...(carry.drawnCopy ? { drawnCopy: carry.drawnCopy } : {}),
      ...(carry.copyShortening ? { copyShortening: carry.copyShortening } : {}),
      // ENG-2219 — a headline the first compose left over other content, still over it at this size, stays flagged.
      ...(carry.headlineClear?.outcome === 'left' && [...room.crossingsOf(composed.metrics)].some(([key]) => key.includes('headline') && key !== 'headline:outside_safe_area')
        ? { headlineClear: carry.headlineClear }
        : {}),
      composedCopy: copy,
      ...(background ? { picture: background } : {}),
      ...(pictureProtect ? { pictureProtect } : {}),
    }
  }
  if (textOnlyPage) {
    const page = textOnlyPageSlots(copySlots.headline, copySlots.body, context.input.height)
    // The words take a plain page in the brand's background: nothing for a panel to sit over.
    textBackdropPainted = true
    composeParams = {
      // No eyebrow: with no eyebrow slot the compositor sets it a fixed step above the headline BOX,
      // which a bottom-aligned headline does not fill — it would float far above its headline
      // (review of PR 1489). The eyebrow is a section label; the headline and body carry the story.
      slide: { headline: slide.headline, body: slide.body, highlightPhrase: slide.highlightPhrase, secondaryBody: slide.secondaryBody },
      archetype: { ...copySlots.archetype, gradientOpacity: 0 },
      headlineSlot: page.headline,
      bodySlot: page.body,
      // ENG-1819 — the second text block (a slide's short list) under the page's body, never dropped.
      ...(copySlots.secondaryBody ? { secondaryBodySlot: pageSecondarySlot(copySlots.secondaryBody, slide.secondaryBody) } : {}),
      theme: slideTheme,
      width: context.input.width,
      height: context.input.height,
      logo,
      // The style's measured logo slot, so the mark sits where it does on the painted slides. The
      // picture area, its cards and its fades go: with no picture they would be bands across the
      // body text (review of PR 1489, round 2).
      ...(referenceLayout
        ? { referenceLayout: { ...referenceLayout, mediaBox: undefined, backgroundTreatment: undefined, overlayTreatments: [] } }
        : {}),
      ...(params.strictLegibility ? { strictLegibility: true } : {}),
    }
  } else {
    const built = pictureCompose(params.headlineSizePx)
    composeParams = built.composeParams
    drawnSlots = built.drawnSlots
    keptTypeFloor = built.keptTypeFloor
    textBackdropPainted = built.textBackdropPainted
  }

  // ENG-1731 (27 Oct, Torchlight 10, Dubai Fitness Challenge) — a cover whose photo window failed was
  // drawn here, and its headline, fitted against the painter's roomier allowance, was cut mid-word with
  // "…" by the compositor's last-resort clamp ("…begins its 10th edition on Satu…"). A cover never ends
  // mid-word (Andre): the words are fitted first by the loop's ENG-866 fallback, no model call: the
  // same words set smaller (never below the slot's readable minimum), then the writer's own copy, then
  // the slide's own words cut at a word boundary (the operator's own words are only set smaller).
  // Nothing fits → today's compose, as the loop does.
  const storedSlide = context.carouselCopy?.slides?.[slide.position - 1]
  // ENG-1733 — ONE rewrite before any cut, as the loop's cover rule does, held to the same checks: a
  // shorter headline, still over the slot's floor, that stands alone as a cover. Only with the render's
  // deadline known and the loop's margin before it; otherwise the cut, as before.
  const deadlineAt = params.deadlineAt
  const rewriteHeadline = deadlineAt !== undefined && Date.now() + RENDER_REWRITE_MIN_REMAINING_MS <= deadlineAt
    ? async (
      copy: CarouselFallbackCopy,
      metrics: { headline: { lines: number; truncated: boolean } | null; body: { lines: number; truncated: boolean } | null },
    ) => {
      const current = { ...slide, ...copy }
      const rewritten = await rewriteCarouselCopyRemembering({ previousRefusal: null }, {
        slide: current,
        metric: { headlineLines: metrics.headline?.lines ?? 0, bodyLines: metrics.body?.lines ?? 0, fitScale: 1, headlineOverflow: true },
        profile: styleProfile,
        articleTitle: context.articleTitle,
        articleSummary: context.articleSummary,
        reasons: ['headline_overfilled'],
        // The OTHER slides, as the loop passes them: a rewrite is refused for overlapping a sibling, and
        // a trim of this slide's own headline would overlap itself (review).
        siblingSlides: context.input.slides
          .filter((other) => other.position !== slide.position)
          .map((other) => ({ position: other.position, kind: other.kind, headline: other.headline, body: other.body })),
        ...(meaning ? { meaning } : {}),
        brandVoiceBrief: context.brandVoiceBrief,
        layered: true,
      })
      if (!rewritten) return null
      const standsAlone = carouselWordCount(rewritten.headline) < carouselWordCount(copy.headline)
        && carouselWordCount(rewritten.headline) >= copySlots.headline.minWords
        && !evaluateCarouselCopyContract(
          { ...current, headline: rewritten.headline },
          styleProfile,
          context.input.slides.filter((other) => other.position !== slide.position).map((other) => other.headline),
          meaning,
        ).reasons.some(isCoverMeaningReason)
      // Drawn, and recorded as the slide's `drawn_copy`; `carousel_copy` keeps the writer's words, as for
      // ENG-1731's cuts (an AI-reference deck's Canva copy is read from the painted slides, not from it).
      return standsAlone ? { headline: rewritten.headline, highlightPhrase: rewritten.highlightPhrase } : null
    }
    : undefined
  // The loop's rule: an exact-copy deck's every field is the operator's, else the fields the deck pass marked.
  const operatorFields: readonly OperatorWordsField[] = meaning?.exactCopy
    ? OPERATOR_WORDS_FIELDS
    : meaning?.operatorCopy
      ? readOperatorWordFields(storedSlide?.copy_policy?.operator_fields)
      : []
  // ENG-2430 — the cover's own headline is set smaller whole before any cut; one its body was joined onto is ENG-2335's to
  // split (shrinking the joined words would set the body in headline type).
  const fitCopy = (rewrite: typeof rewriteHeadline, cover = slide.position === 1 && !normalized.changed) => fitFallbackSlideCopy({
    rewriteHeadline: rewrite,
    params: composeParams,
    operatorFields,
    // ENG-1955 — the fields holding a quotation: only ever set smaller, kept whole when even that fails.
    verbatimFields: [
      ...(quoteMergedIntoHeadline ? ['headline' as const] : []),
      ...(quoteBody && slide.body?.trim() ? ['body' as const] : []),
    ],
    // The boxes drawn (the page's, on a slide with no picture), with the slot's word caps kept.
    slots: {
      ...drawnSlots,
      headline: { ...drawnSlots.headline, ...composeParams.headlineSlot },
      body: { ...drawnSlots.body, ...composeParams.bodySlot },
    },
    planned: writerCopy(storedSlide?.source_content),
    language: meaning?.language,
    deadlineAt: params.deadlineAt,
    ...(keptTypeFloor ? { floorPx: keptTypeFloor } : {}),
    ...(cover ? { cover: true } : {}),
  })
  let fit = await fitCopy(rewriteHeadline)
  // ENG-2335 — a cover whose body could only join its headline, and whose joined words were then cut ("A sunflower brings a
  // little Sunday brightness. November 19"): the two apart when both fit; else its own headline alone (no second rewrite),
  // the body left out and flagged.
  if (params.keepBody && !params.strictLegibility && slide.position === 1 && normalized.changed && params.slide.headline.trim()
    && fit?.fallback.headline === 'shortened' && !operatorFields.includes('body')) {
    const split = params.splitCover || textOnlyPage ? null
      : await composeFallbackSlide({ ...params, splitCover: true, ...(background ? { picture: background } : {}), ...(pictureProtect ? { pictureProtect } : {}) })
    if (split?.composedCopy?.body?.trim()) return split
    const own = { headline: params.slide.headline, body: '', highlightPhrase: params.slide.highlightPhrase }
    const joined = composeParams
    composeParams = { ...joined, slide: { ...joined.slide, ...own } }
    const alone: NonNullable<typeof fit> = await fitCopy(undefined, true) ?? { copy: own, fitFloorPx: {}, fallback: {}, operatorKeptOverBox: false, verbatimKeptOverBox: false }
    const drawnPx = (on: NonNullable<typeof fit>) => measureSatoriSlideText({ ...joined, slide: { ...joined.slide, ...on.copy }, fitFloorPx: on.fitFloorPx }).headline?.fontSizePx ?? 0
    // Never set smaller for it, nor cut itself.
    if (drawnPx(alone) >= drawnPx(fit) && alone.fallback.headline !== 'shortened') fit = { ...alone, fallback: { ...alone.fallback, body: 'shortened' } }
    else composeParams = joined
  }
  // ENG-2219 — never a headline drawn past its box onto what is under it (a plain page has no such box).
  let headlineClear: HeadlineClear | undefined
  if (!textOnlyPage) {
    const fitted = composeParams
    const cleared = await headlineClearOfCrossings({
      slots: drawnSlots,
      slide: { ...slide, ...fit?.copy },
      deadlineAt: params.deadlineAt,
      // ENG-2133 — a painted deck's template headline is at most 15% smaller than its style's.
      ...(params.keepBody ? { minShare: KEPT_TYPE_SHARE } : {}),
      composeOn: (on, headlineFloorPx) => ({
        ...pictureCompose(undefined, on).composeParams,
        slide: { ...fitted.slide, ...fit?.copy },
        ...(fit || headlineFloorPx ? { fitFloorPx: { ...fit?.fitFloorPx, ...(headlineFloorPx ? { headline: headlineFloorPx } : {}) } } : {}),
      }),
    }).catch((error) => {
      console.warn('[html-carousel] fallback slide: headline left as it was drawn:', error instanceof Error ? error.message : error)
      return null
    })
    headlineClear = cleared?.record
    if (cleared?.compose) {
      composeParams = cleared.compose
      textBackdropPainted = legibilityTreatmentsFor(cleared.compose).length > 0
    }
  }
  const layoutFlags = {
    ...(photoDropped ? { photoDropped: true as const } : {}),
    ...(textBackdropPainted ? { textBackdropPainted: true as const } : {}),
    ...(textOnlyPage ? { textOnlyPage: true as const } : {}),
    // ENG-2133 review — the picture as drawn, for a size-only compose of the same slide.
    ...(background ? { picture: background } : {}),
    ...(pictureProtect ? { pictureProtect } : {}),
  }
  // ENG-1955 — whatever path the words took, a quotation the slide carried is drawn, or the slide says so.
  const quoteLost = (drawn: Pick<CarouselRenderSlide, 'headline' | 'body'>) =>
    quoteBody && !drawnCopyKeepsQuotation(originalBody, drawn)
  // ENG-2353 — the writer's body drawn clipped is the copy fit's work too: the reviewer is told.
  const clippedBody = (metrics: { body?: { truncated?: boolean } | null } | undefined): CarouselCopyFitFallbackResult['fallback'] =>
    metrics?.body?.truncated && !quoteBody && !operatorFields.includes('body') ? { body: 'shortened' } : {}
  // ENG-2430 (Andre, 27 Nov: shrink, then hold) — read from what was drawn, on every path (a joined body, nothing that
  // fitted, a render out of time): a cover whose headline is cut, or clipped by the compose, waits for a person.
  // Review: only the writer's OWN headline counts — a body joined onto it and cut leaves it whole ("A sunflower brings a
  // little Sunday brightness" kept, "November 19" cut), and a headline that ends on its own "…" is not a cut.
  const plainWords = (text: string | undefined) => (text ?? '').toLocaleLowerCase().replace(/[.!?…]+$/u, '').replace(/\s+/g, ' ').trim()
  const ownHeadline = params.slide.headline ?? ''
  const coverHeadlineCut = (headlineFit: CarouselCopyFitFallbackResult['fallback']['headline'], drawnHeadline: string | undefined, metrics: { headline?: { truncated?: boolean } | null } | undefined) =>
    slide.position === 1 && (
      ((headlineFit === 'shortened' || headlineFit === 'highlight_phrase') && !plainWords(drawnHeadline).includes(plainWords(ownHeadline)))
      || (Boolean(metrics?.headline?.truncated) && !ownHeadline.trim().endsWith('…'))
    )
  if (!fit) {
    const composedAsIs = withHeadlineScale(await composeSatoriCarouselSlide(composeParams), headlineClear)
    return {
      ...composedAsIs,
      ...layoutFlags,
      ...(headlineClear ? { headlineClear } : {}),
      composedCopy: { headline: composeParams.slide.headline, body: composeParams.slide.body, highlightPhrase: composeParams.slide.highlightPhrase },
      ...(clippedBody(composedAsIs.metrics).body ? { copyFitFallback: clippedBody(composedAsIs.metrics) } : {}),
      ...(quoteLost({ headline: composeParams.slide.headline, body: composeParams.slide.body }) || coverHeadlineCut(undefined, composeParams.slide.headline, composedAsIs.metrics)
        ? { copyShortening: [
          ...(quoteLost({ headline: composeParams.slide.headline, body: composeParams.slide.body }) ? ['copy_did_not_fit' as const] : []),
          ...(coverHeadlineCut(undefined, composeParams.slide.headline, composedAsIs.metrics) ? ['cover_headline_cut' as const] : []),
        ] }
        : {}),
    }
  }
  const composed = withHeadlineScale(await composeSatoriCarouselSlide({
    ...composeParams,
    slide: { ...composeParams.slide, ...fit.copy },
    fitFloorPx: { ...fit.fitFloorPx, ...composeParams.fitFloorPx },
  }), headlineClear)
  const fallback = { ...clippedBody(composed.metrics), ...fit.fallback }
  const shortening: CarouselCopyShortening[] = [
    ...(fit.operatorKeptOverBox ? ['operator_words_kept_over_box' as const] : []),
    ...(fit.verbatimKeptOverBox || quoteLost(fit.copy) ? ['copy_did_not_fit' as const] : []),
    ...(coverHeadlineCut(fit.fallback.headline, fit.copy.headline, composed.metrics) ? ['cover_headline_cut' as const] : []),
  ]
  return {
    ...composed,
    ...layoutFlags,
    ...(headlineClear ? { headlineClear } : {}),
    composedCopy: { ...composeParams.slide, ...fit.copy },
    ...(Object.keys(fallback).length > 0 ? { copyFitFallback: fallback, ...(Object.keys(fit.fallback).length > 0 ? { drawnCopy: fit.copy } : {}) } : {}),
    ...(shortening.length > 0 ? { copyShortening: shortening } : {}),
  }
}

/**
 * ENG-1731 — the rescue compose's copy-fit: null when the slide's words already fit their boxes (or
 * the layout pass itself fails, or the render's deadline is reached, which leaves today's compose to
 * answer), else the copy and floors to draw. ENG-1733 — at most ONE model call, `rewriteHeadline`, which
 * the caller passes only when the render has the loop's margin left.
 *
 * The writer's words: smaller type, then (ENG-1733) one rewrite of the headline, then the planned copy,
 * then a cut at a word boundary. Never a lone
 * highlight phrase (review): with no rewrite before it, "October 31, 2026" would become the cover.
 * The operator's own words (the loop's rule, review round 3, finding 1) are only ever set smaller;
 * when even the readable minimum cannot hold them they are drawn at it and flagged
 * `operator_words_kept_over_box`, as the loop does.
 */
async function fitFallbackSlideCopy(input: {
  params: ComposeSatoriSlideParams
  slots: Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'safeArea'>
  planned: CarouselFallbackCopy[]
  operatorFields: readonly OperatorWordsField[]
  /**
   * ENG-1955 — fields holding a quotation (a quote body, or a headline a quote was merged into): fitted
   * like the operator's words, set smaller and never swapped or cut; kept whole and flagged
   * `copy_did_not_fit` when even the readable minimum cannot hold them.
   */
  verbatimFields?: readonly ('headline' | 'body')[]
  deadlineAt?: number
  /**
   * ENG-2133 — the smallest the WRITER's words are set before they are rewritten, swapped or cut (85% of
   * the slot's size on a painted deck's template slide): no "smaller type" step at it, which could never
   * fit, but the rewrite, the planned copy, then a cut at a word. Only when no candidate fits there are they
   * set down to the readable minimum, as before. A slide that fits returns these floors (no fallback) so
   * its compose is held to them too. The operator's and quoted words never take it: they are checked,
   * and set smaller, exactly as before.
   */
  floorPx?: { headline?: number; body?: number }
  /** ENG-2353 — the deck's recorded language, when known: an English body is only cut at a whole clause. */
  language?: string
  /**
   * ENG-2430 (Andre, 27 Nov) — the slide is its deck's cover: its own headline is set smaller, whole, down to the
   * readable minimum before anything rewrites or cuts it (a cut one is held by `composeFallbackSlide`).
   */
  cover?: boolean
  /** ENG-1733 — one rewrite of a writer's headline that does not fit, or null when refused or unfit. */
  rewriteHeadline?: (
    copy: CarouselFallbackCopy,
    metrics: { headline: { lines: number; truncated: boolean } | null; body: { lines: number; truncated: boolean } | null },
  ) => Promise<Pick<CarouselFallbackCopy, 'headline' | 'highlightPhrase'> | null>
}): Promise<(CarouselCopyFitFallbackResult & { operatorKeptOverBox: boolean; verbatimKeptOverBox: boolean }) | null> {
  const { params } = input
  const verbatim = (field: 'headline' | 'body') => Boolean(input.verbatimFields?.includes(field))
  const layout = async (copy: CarouselFallbackCopy, fitFloorPx: { headline?: number; body?: number }) => {
    // Each pass is a real layout (background included); none starts once the render is out of time.
    if (input.deadlineAt !== undefined && Date.now() >= input.deadlineAt) throw new Error('render deadline reached')
    return (await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...copy }, fitFloorPx })).metrics
  }
  const current: CarouselFallbackCopy = {
    headline: params.slide.headline,
    body: params.slide.body ?? '',
    highlightPhrase: params.slide.highlightPhrase,
  }
  // ENG-1955 — a quotation field is held like the operator's own words: never rewritten, swapped or cut.
  const own = (field: OperatorWordsField) => input.operatorFields.includes(field)
    || ((field === 'headline' || field === 'body') && verbatim(field))
  // ENG-2133 — the kept size is the writer's fields' only.
  const writerFloors = (['headline', 'body'] as const).flatMap((field) => (input.floorPx?.[field] !== undefined && !own(field) ? [[field, input.floorPx[field]!] as const] : []))
  const floorPx: { headline?: number; body?: number } | undefined = writerFloors.length > 0 ? Object.fromEntries(writerFloors) : undefined
  const keptAtFloor = () => (floorPx ? { copy: current, fitFloorPx: { ...floorPx }, fallback: {}, operatorKeptOverBox: false, verbatimKeptOverBox: false } : null)
  try {
    const metrics = await layout(current, { ...floorPx })
    const overflow = { headline: Boolean(metrics.headline?.truncated), body: Boolean(metrics.body?.truncated) }
    if (!overflow.headline && !overflow.body) return keptAtFloor()
    let copy = current
    const fitFloorPx: CarouselCopyFitFallbackResult['fitFloorPx'] = { ...floorPx }
    const fallback: CarouselCopyFitFallbackResult['fallback'] = {}
    let operatorKeptOverBox = false
    let verbatimKeptOverBox = false

    const writerOverflow = { headline: overflow.headline && !own('headline'), body: overflow.body && !own('body') }
    let writerLeft = writerOverflow
    // ENG-2430 (Andre, 27 Nov: shrink, then hold) — a cover's headline whole and smaller first, down to the readable
    // minimum: production Kettle & Co `7cda50fe` cut a ten-word cover headline to "KETTLE" at the kept size.
    if (input.cover && writerOverflow.headline) {
      const readablePx = input.slots.safeArea.slots.headline.budget.minFontSizePx
      const laid = await layout(copy, { ...fitFloorPx, headline: readablePx })
      if (laid.headline && !laid.headline.truncated) {
        fitFloorPx.headline = readablePx
        fallback.headline = 'smaller_type'
        writerLeft = { ...writerOverflow, headline: false }
      }
    }
    // ENG-1733 — a cut headline reads unfinished ("…forecasts paired morning fog"): before any cut, the
    // writer's own headline set smaller, then ONE rewrite to a complete shorter headline when the
    // render has time for it (`rewriteHeadline` is absent when it has not).
    if (writerLeft.headline && input.rewriteHeadline) {
      // ENG-2133 — at the kept size the words already did not fit: straight to the rewrite (Andre: keep the
      // text big, shorten the copy).
      const smaller = floorPx?.headline !== undefined ? null : await fitCarouselCopyWithFallback({
        current: copy,
        planned: [],
        slots: input.slots,
        overflow: { headline: true, body: false },
        layout: (trial, floor) => layout(trial, { ...fitFloorPx, ...floor }),
        onlySmallerType: true,
      })
      if (smaller) {
        copy = smaller.copy
        Object.assign(fitFloorPx, smaller.fitFloorPx)
        Object.assign(fallback, smaller.fallback)
      } else {
        const rewritten = await input.rewriteHeadline(copy, metrics).catch(() => null)
        if (rewritten) {
          const floor = floorPx?.headline ?? input.slots.safeArea.slots.headline.budget.minFontSizePx
          const laid = await layout({ ...copy, ...rewritten }, { ...fitFloorPx, headline: floor })
          if (laid.headline && !laid.headline.truncated) {
            copy = { ...copy, ...rewritten }
            fitFloorPx.headline = floor
            fallback.headline = 'rewritten'
          }
        }
      }
      if (fallback.headline) writerLeft = { ...writerOverflow, headline: false }
    }
    if (writerLeft.headline || writerLeft.body) {
      const writerStep = (floor?: { headline?: number; body?: number }, over = writerLeft) => fitCarouselCopyWithFallback({
        current: copy,
        planned: input.planned,
        slots: input.slots,
        overflow: over,
        layout: (trial, laidFloor) => layout(trial, { ...fitFloorPx, ...laidFloor }),
        // At the kept size the headline as it stands already did not fit: its "smaller type" is no candidate.
        excludeFallbacks: floor ? ['highlight_phrase', 'smaller_type'] : ['highlight_phrase'],
        // ENG-2353 — only once even the smallest readable type holds no whole clause of the body, and a body its
        // layout requires is never left out (the main loop's rule).
        ...(floor ? { floorPx: floor } : { bodyLastResort: input.slots.body.presence === 'required' ? 'cut' as const : 'leave_out' as const }),
        language: input.language,
      })
      // ENG-2133 — the words shortened at the kept size first; set smaller than it only when nothing fits
      // there (a single word wider than the box at that size).
      // ENG-2353 — a required body with no whole clause that fits never costs the headline its own fit.
      const headlineOnly = writerLeft.headline && writerLeft.body ? { headline: true, body: false } : null
      const step = (floorPx ? await writerStep(floorPx) : null) ?? await writerStep()
        ?? (headlineOnly ? (floorPx ? await writerStep(floorPx, headlineOnly) : null) ?? await writerStep(undefined, headlineOnly) : null)
      if (step) {
        copy = step.copy
        Object.assign(fitFloorPx, step.fitFloorPx)
        Object.assign(fallback, step.fallback)
      } else {
        console.warn('[html-carousel] fallback slide: no copy fits its box even at the smallest readable size')
      }
    }

    const operatorOverflow = (['headline', 'body'] as const).filter((field) => overflow[field] && own(field))
    if (operatorOverflow.length > 0) {
      const step = await fitCarouselCopyWithFallback({
        current: copy,
        planned: [],
        slots: input.slots,
        overflow: { headline: operatorOverflow.includes('headline'), body: operatorOverflow.includes('body') },
        layout: (trial, floor) => layout(trial, { ...fitFloorPx, ...floor }),
        onlySmallerType: true,
      })
      if (step) {
        Object.assign(fitFloorPx, step.fitFloorPx)
        Object.assign(fallback, step.fallback)
      } else {
        // Over the slot's caps (no smaller-type candidate), or too long even at the readable minimum.
        for (const field of operatorOverflow) fitFloorPx[field] = input.slots.safeArea.slots[field].budget.minFontSizePx
        // ENG-1955 — a quotation kept whole over its box is its own review note; the operator's words keep theirs.
        if (operatorOverflow.some((field) => input.operatorFields.includes(field))) operatorKeptOverBox = true
        if (operatorOverflow.some((field) => verbatim(field) && !input.operatorFields.includes(field))) verbatimKeptOverBox = true
        console.warn('[html-carousel] fallback slide: protected words do not fit even at the smallest readable size — kept whole, flagged for review')
      }
    }
    // Nothing fitted even at the readable minimum: today's compose (no floor), as before.
    if (Object.keys(fallback).length === 0 && !operatorKeptOverBox && !verbatimKeptOverBox) return null
    return { copy, fitFloorPx, fallback, operatorKeptOverBox, verbatimKeptOverBox }
  } catch (error) {
    console.warn('[html-carousel] fallback slide copy-fit skipped:', error instanceof Error ? error.message : error)
    return null
  }
}

/**
 * ENG-1733 — the style with this cover's headline moved into its empty colour panel, or null.
 *
 * A set like "Design 6 Visual Feature" draws its cover as a picture on top, a solid colour panel
 * below, the headline on the picture's lower edge and a standfirst in the panel. A rescued cover
 * whose writer gave no standfirst (staging 27 Oct, `d330479a`) kept the headline in its small box on
 * the picture and left half the page an empty blue block. With no body to fill it, the panel holds
 * the headline: the picture stays clear, and the headline gets the panel's room instead of being cut
 * to fit its small box. Only the style passed to the rescue compose changes; the profile is cloned. PURE.
 */
export function coverHeadlineInEmptyPanel(
  profile: CarouselStyleProfile,
  slide: Pick<CarouselRenderSlide, 'position' | 'kind' | 'body' | 'styleArchetypeId' | 'styleArchetypeRole'>,
): CarouselStyleProfile | null {
  if ((slide.body ?? '').trim()) return null
  const entry = resolveCarouselReferenceEntry(profile, slide)
  const layout = entry?.layout
  const panel = layout?.backgroundTreatment
  const headline = layout?.headlineSlot
  if (!entry || entry.slideClass !== 'cover' || !layout || !headline || headline.presence === 'forbidden') return null
  if (panel?.type !== 'solid_panel' || !panel.box || panel.box.height < 0.25 || panel.box.width < 0.7) return null
  // Only a headline that sits ABOVE the panel (on the picture, or across its edge) leaves it empty.
  if (headline.box.y >= panel.box.y) return null
  // The headline's own side margin, kept on both sides of the panel.
  const margin = Math.max(0.04, headline.box.x - panel.box.x)
  const box = {
    x: panel.box.x + margin,
    y: panel.box.y + panel.box.height * 0.1,
    width: panel.box.width - 2 * margin,
    // The lower part stays free: Instagram's bottom bar and the logo's corner are resolved by the
    // safe-area contract from this box like any other.
    height: panel.box.height * 0.7,
  }
  const index = profile.referenceSequence.indexOf(entry)
  if (index < 0) return null
  const maxLines = Math.max(headline.maxLines, 4)
  const moved: CarouselTextSlotContract = {
    ...headline,
    box,
    verticalAlign: 'center',
    maxLines,
    targetLines: Math.min(Math.max(headline.targetLines, 2), maxLines),
    // The panel holds a whole headline the small box could not: its word cap is the panel's.
    maxWords: Math.max(headline.maxWords, 16),
    overflow: 'fit',
  }
  const referenceSequence = [...profile.referenceSequence]
  referenceSequence[index] = { ...entry, layout: { ...layout, headlineSlot: moved } }
  return { ...profile, referenceSequence }
}

/**
 * ENG-1132 — the brand's headline and body slots, laid over the whole page for a slide with no
 * picture: headline in the upper half, body below it, the brand's families, weights and colours kept,
 * sizes raised to a page's worth, but never past what the box holds at the slot's full line count.
 */
/**
 * ENG-1819 — the second text block on a text-only page: the style's own slot, moved to the band under
 * the page's body (the compositor moves it clear of the body's ink), with a line per row.
 */
function pageSecondarySlot(slot: CarouselTextSlotContract, text: string | undefined): CarouselTextSlotContract {
  const rows = (text ?? '').split(/\n+/).filter((row) => row.trim()).length
  return { ...slot, box: { x: 0.08, y: 0.7, width: 0.84, height: 0.16 }, maxLines: Math.max(slot.maxLines, rows) }
}

/**
 * ENG-1910 — a body slot right under the headline's measured box, for a style whose own body box is
 * forbidden. Null when the style allows its body (its own box is used), forbids the headline, or leaves
 * no room under the headline before the foot of the slide (the body is then merged, as before). PURE.
 */
export function bodyUnderHeadlineSlot<T extends CarouselTextSlotContract>(
  headline: CarouselTextSlotContract,
  body: T,
): T | null {
  const FOOT = 0.95
  const GAP = 0.012
  const y = headline.box.y + headline.box.height + GAP
  const height = Math.min(0.3, FOOT - y)
  if (height < 0.05) return null
  return openedBodySlot(headline, body, { x: headline.box.x, y, width: headline.box.width, height })
}

/** ENG-1910 — a body slot whose own box is forbidden, opened in `box` beside its headline (its type half the headline's). Null when the body is allowed or the headline is not. PURE. */
function openedBodySlot<T extends CarouselTextSlotContract>(headline: CarouselTextSlotContract, body: T, box: SlotBox): T | null {
  if (body.presence !== 'forbidden' || headline.presence === 'forbidden') return null
  const bodyType = body.typography ?? (headline.typography
    ? { ...headline.typography, sizePx: Math.max(22, Math.round(headline.typography.sizePx * 0.5)), weight: 400 }
    : undefined)
  return {
    ...body,
    presence: 'optional',
    box,
    align: headline.align,
    verticalAlign: 'top',
    minLines: 0,
    targetLines: 2,
    maxLines: 4,
    minWords: 0,
    maxWords: Math.max(body.maxWords, 40),
    overflow: 'fit',
    ...(bodyType ? { typography: bodyType } : {}),
  } as T
}

/**
 * ENG-1910 — the resolved slots with the body under the headline (`bodyUnderHeadlineSlot`), and the
 * safe-area contract's body slot to match: the compositor draws from the contract's box and line
 * budget, which for a forbidden body is 0 lines (staging 5f9243e4 slide 4: the headline was kept and
 * the body dropped). The box stays inside the safe area. Null when there is no room. PURE.
 */
function keptBodySlots<S extends { headline: CarouselTextSlotContract; body: CarouselTextSlotContract; safeArea: CarouselSafeAreaContract }>(slots: S): S | null {
  const opened = bodyUnderHeadlineSlot(slots.headline, slots.body)
  if (!opened) return null
  const safe = slots.safeArea.safeArea
  const bottom = Math.min(opened.box.y + opened.box.height, safe.y + safe.height)
  const box = { x: Math.max(opened.box.x, safe.x), y: opened.box.y, width: Math.min(opened.box.width, safe.x + safe.width - Math.max(opened.box.x, safe.x)), height: bottom - opened.box.y }
  if (box.height < 0.04 || box.width <= 0) return null
  return withOpenedBody(slots, opened, box)
}

/** ENG-1910 — the slots, and the safe-area contract's, with the opened body slot in `box`. PURE. */
function withOpenedBody<S extends { body: CarouselTextSlotContract; safeArea: CarouselSafeAreaContract }>(slots: S, opened: S['body'], box: SlotBox): S {
  const contractBody = slots.safeArea.slots.body
  const sizePx = opened.typography?.sizePx ?? contractBody.typography.sizePx
  return {
    ...slots,
    body: { ...opened, box },
    safeArea: {
      ...slots.safeArea,
      slots: {
        ...slots.safeArea.slots,
        body: {
          ...contractBody,
          presence: 'optional',
          box,
          requestedBox: box,
          align: opened.align,
          verticalAlign: 'top',
          typography: { ...contractBody.typography, sizePx, ...(opened.typography ? { weight: opened.typography.weight, lineHeight: opened.typography.lineHeight } : {}) },
          budget: { ...contractBody.budget, maxLines: opened.maxLines, maxWords: opened.maxWords, maxCharacters: Math.max(contractBody.budget.maxCharacters, opened.maxWords * 7), measuredAtFontSizePx: sizePx },
        },
      },
    },
  }
}

/** ENG-2133 — the share of its slot's size a painted deck's template type keeps before its words are shortened. */
const KEPT_TYPE_SHARE = 0.85

/** ENG-2335 — a script written with no spaces between its words. */
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
/** Marks that never start a line. */
const NO_LINE_START = /[、。，．・：；？！）」』】》〉〕’”…,.!?:;)]/u

/**
 * ENG-2335 — Chinese or Japanese words broken to lines of `widthPx` at `sizePx`: the compositor breaks lines at spaces only,
 * and cuts a run wider than the line with "…". Each piece fills its line, so its space is the line break. Any other text,
 * or one that fits, is returned as it is. PURE.
 */
export function unspacedWordsBroken(text: string, widthPx: number, sizePx: number, weight: number): string {
  if (!UNSPACED_SCRIPT.test(text)) return text
  const fits = (piece: string) => measureLineWidth(piece, sizePx, weight >= 600 ? 700 : 400) <= widthPx
  return text.trim().split(/\s+/).flatMap((word) => {
    if (fits(word) || !UNSPACED_SCRIPT.test(word)) return [word]
    const pieces: string[] = []
    let piece: string[] = []
    // A figure or a Latin word stays whole: "3.08亿" is never split inside its number.
    for (const character of word.match(/[A-Za-z0-9][A-Za-z0-9.,%+\-]*|[\s\S]/gu) ?? []) {
      if (piece.length === 0 || fits([...piece, character].join(''))) {
        piece.push(character)
        continue
      }
      const carried = NO_LINE_START.test(character) && piece.length > 1 ? [piece.pop()!] : []
      pieces.push(piece.join(''))
      piece = [...carried, character]
    }
    return [...pieces, piece.join('')]
  }).join(' ')
}

/** ENG-2335 — the cover's body given the plain page's own body box (`textOnlyPageSlots`), its headline slot as it is. Null when the style has a body box. PURE. */
function coverBodyOnPage(
  slots: CarouselResolvedCopySlots,
  slide: CarouselRenderSlide,
  canvas: { width: number; height: number },
): { slots: CarouselResolvedCopySlots; body: string } | null {
  const opened = openedBodySlot(slots.headline, slots.body, slots.safeArea.slots.headline.box)
  if (!opened) return null
  const { body } = textOnlyPageSlots(slots.headline, opened, canvas.height)
  return {
    slots: withOpenedBody(slots, opened, opened.box),
    body: unspacedWordsBroken(slide.body!, body.box.width * canvas.width, body.typography?.sizePx ?? CAROUSEL_BODY_TEXT_DEFAULTS.sizePx, body.typography?.weight ?? slots.archetype.bodyWeight),
  }
}

/**
 * ENG-2335 (staging 7d67e817, 8d4d5368: "Huang offered to return. Nvidia's board said no. Jensen Huang said he was ready…",
 * 20 words all set as the headline) — a COVER whose style forbids a body and leaves no room for one under its headline's
 * box (`keptBodySlots` null): the body takes the foot of that box. Headline and body whole, the body clear of the headline's
 * ink, the headline's own vertical alignment kept, each box no taller than its lines (what is under the words is what their
 * colour is read against). Only where the joined words (`joined`) fit whole, or had to be cut (`split`). The largest headline
 * that holds, never smaller than the words are drawn without this (joined, or alone where they are cut). It may grow into the space `headlineGrownIntoFreeSpace` gives it, never
 * off its panel. Then the largest body, half the slot's headline size or less, never under its readable minimum. Null when
 * they do not fit: the body joins the headline, as before.
 */
async function coverBodyInHeadlineFoot(
  slots: CarouselResolvedCopySlots,
  slide: CarouselRenderSlide,
  params: {
    theme: ComposeSatoriSlideParams['theme']
    canvas: { width: number; height: number }
    layout: CarouselReferenceLayout | undefined
    joined: Pick<CarouselRenderSlide, 'headline' | 'body' | 'highlightPhrase'>
    split: boolean
  },
): Promise<{ slots: CarouselResolvedCopySlots; body: string } | null> {
  const { theme, canvas } = params
  const contract = slots.safeArea
  const area = contract.slots.headline
  const opened = openedBodySlot(slots.headline, slots.body, area.box)
  if (!opened || area.presence === 'forbidden') return null
  const paramsOn = (on: CarouselResolvedCopySlots, words: Partial<CarouselRenderSlide>, floor: { headline: number; body?: number }): ComposeSatoriSlideParams => ({
    slide: { ...slide, ...words }, archetype: on.archetype, headlineSlot: on.headline, bodySlot: on.body, theme, ...canvas, safeArea: on.safeArea, fitFloorPx: floor,
  })
  const slotPx = slots.headline.typography?.sizePx ?? slots.archetype.headingSizePx
  const lineHeight = slots.headline.typography?.lineHeight ?? slots.archetype.headingLineHeight
  const leastBodyPx = contract.slots.body.budget.minFontSizePx
  const mostBodyPx = Math.max(leastBodyPx, Math.min(opened.typography?.sizePx ?? CAROUSEL_BODY_TEXT_DEFAULTS.sizePx, Math.round(slotPx / 2)))
  // The size the headline is drawn at today: joined to the body when that fits, else alone.
  const ownSlots = headlineGrownIntoFreeSpace(slots, { ...slide, ...params.joined }, canvas.height) ?? slots
  const ownFloor = keptTypeFloorPx(ownSlots)
  const drawnToday = (words: Partial<CarouselRenderSlide>) => measureSatoriSlideText(paramsOn(ownSlots, { ...words, body: '' }, ownFloor)).headline
  const [together, alone] = [drawnToday(params.joined), drawnToday({})]
  const joins = Boolean(together && !together.truncated)
  // Words with no spaces are read by their characters: joined, the compositor finds nowhere to break them.
  const ownType = ownSlots.headline.typography?.weight ?? ownSlots.archetype.headingWeight
  const broken = unspacedWordsBroken(params.joined.headline, ownSlots.safeArea.slots.headline.box.width * canvas.width, ownFloor.headline, ownType)
  const joinsBroken = broken !== params.joined.headline && drawnToday({ ...params.joined, headline: broken })?.truncated === false
  // Joined words that do not fit are the copy fit's: the planned headline alone, larger, or (`split`) a cut.
  if (!joins && !joinsBroken && !params.split) return null
  const leastPx = Math.min(slotPx, joins ? together!.fontSizePx : alone?.fontSizePx ?? slotPx)
  const stepsDown = (fromPx: number, toPx: number, by: number) => {
    const sizes: number[] = []
    for (let px = fromPx; px > toPx; px = Math.min(px - 1, Math.round(px * by))) sizes.push(px)
    return [...sizes, toPx]
  }
  const { verticalAlign } = slots.headline
  const bottom = area.box.y + area.box.height
  // The space above its box the headline may grow into (`headlineGrownIntoFreeSpace`), never off the panel that holds it.
  const grownBox = headlineGrownIntoFreeSpace({ ...slots, safeArea: { ...contract, slots: { ...contract.slots, headline: { ...area, budget: { ...area.budget, maxLines: 0 } } } } }, slide, canvas.height)?.safeArea.slots.headline.box
  const freeTop = verticalAlign === 'bottom' ? Math.max(grownBox?.y ?? area.box.y, panelsHolding(slots, params.layout).headline?.y ?? 0) : area.box.y
  for (const headlinePx of stepsDown(slotPx, leastPx, 0.97)) {
    for (const bodyPx of stepsDown(mostBodyPx, leastBodyPx, 0.92)) {
      const sized = withBodySizePx(withHeadlineSizePx(withOpenedBody(slots, opened, area.box), headlinePx), bodyPx)
      const body = unspacedWordsBroken(slide.body!, area.box.width * canvas.width, bodyPx, sized.body.typography?.weight ?? sized.archetype.bodyWeight)
      const probe = measureSatoriSlideText(paramsOn(withLineBudget(withLineBudget(sized, 'headline', HEADLINE_MAX_LINES), 'body', BODY_MAX_LINES), { body }, { headline: headlinePx, body: bodyPx }))
      const linesOf = (slot: typeof probe.headline, px: number) => (slot && !slot.truncated && slot.fontSizePx === px ? slot.lines : 0)
      const [headlineLines, bodyLines] = [linesOf(probe.headline, headlinePx), linesOf(probe.body, bodyPx)]
      if (!headlineLines || !bodyLines) continue
      const eyebrowHeight = drawnHeightPx(sized, 'headline', headlinePx, 1, slide) - drawnHeightPx(sized, 'headline', headlinePx, 1)
      const headlineHeight = (headlineLines * headlinePx * lineHeight + eyebrowHeight + 1) / canvas.height
      const bodyHeight = drawnHeightPx(sized, 'body', bodyPx, bodyLines) / canvas.height
      // A tight line height draws the last line's descenders under the headline's lines.
      const gap = Math.max(GROWN_HEADLINE_GAP, (descendersPx(sized, headlinePx, headlineLines) + TEXT_BLOCK_GAP_PX) / canvas.height)
      const spare = area.box.height - headlineHeight - gap - bodyHeight
      // What is left over goes where the headline's alignment leaves it: below, above, or both.
      const above = verticalAlign === 'top' ? 0 : Math.max(0, spare) / (verticalAlign === 'center' ? 2 : 1)
      const bodyBox = { ...area.box, y: spare >= 0 ? area.box.y + above + headlineHeight + gap : bottom - bodyHeight, height: bodyHeight }
      const box = { ...area.box, y: bodyBox.y - gap - headlineHeight, height: headlineHeight }
      // The box alone is too small: only the free space above it, its lines still on their panel.
      if (spare < 0 && box.y < freeTop) continue
      const opens = withLineBudget(withOpenedBody(sized, sized.body, bodyBox), 'body', bodyLines)
      const placed = withLineBudget({ ...opens, headline: { ...opens.headline, box }, safeArea: { ...opens.safeArea, slots: { ...opens.safeArea.slots, headline: { ...area, box } } } }, 'headline', headlineLines)
      const laid = await layoutSatoriSlideGeometry(paramsOn(placed, { body }, { headline: headlinePx, body: bodyPx }))
      const ink = laid.metrics.textBlocks?.find((block) => block.slot === 'headline')
      if (ink && ink.bottom <= bodyBox.y * canvas.height) return { slots: placed, body }
    }
  }
  return null
}

/**
 * ENG-2133 — the floors that keep a painted deck's template slide near its painted siblings' type: 85% of
 * each slot's size (the size the compositor starts from), never below the slot's readable minimum. PURE.
 */
export function keptTypeFloorPx(slots: Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'safeArea'>): { headline: number; body: number } {
  const headlineSizePx = slots.headline.typography?.sizePx ?? slots.archetype.headingSizePx
  const bodySizePx = slots.body.typography?.sizePx ?? CAROUSEL_BODY_TEXT_DEFAULTS.sizePx
  return {
    headline: Math.max(slots.safeArea.slots.headline.budget.minFontSizePx, Math.round(KEPT_TYPE_SHARE * headlineSizePx)),
    body: Math.max(slots.safeArea.slots.body.budget.minFontSizePx, Math.round(KEPT_TYPE_SHARE * bodySizePx)),
  }
}

/** ENG-2133 — the slots with the headline set at `sizePx` (its slot's own type, else the archetype's). PURE. */
function withHeadlineSizePx<S extends Pick<CarouselResolvedCopySlots, 'archetype' | 'headline'>>(slots: S, sizePx: number): S {
  return slots.headline.typography
    ? { ...slots, headline: { ...slots.headline, typography: { ...slots.headline.typography, sizePx } } }
    : { ...slots, archetype: { ...slots.archetype, headingSizePx: sizePx } }
}

/** ENG-2133 — the clear space kept between a grown headline and what it grows towards, as a share of the height. */
const GROWN_HEADLINE_GAP = 0.015
/** A slot holds at most 12 lines (the profile's own cap). */
const HEADLINE_MAX_LINES = 12

/**
 * ENG-2207 — the slots with the body set at `sizePx` (a size-only compose holds the body at its first size). ENG-2208
 * (staging e0590ed1 slide 5) — a body slot with no type of its own gets the compositor's own defaults at that size
 * (`CAROUSEL_BODY_TEXT_DEFAULTS`, the archetype's body weight): without it the compositor set it from its default
 * size, so no size asked for was ever drawn. PURE.
 */
function withBodySizePx<S extends Pick<CarouselResolvedCopySlots, 'body' | 'archetype'>>(slots: S, sizePx: number | undefined): S {
  if (!sizePx) return slots
  const typography = slots.body.typography
    ?? { family: CAROUSEL_BODY_TEXT_DEFAULTS.family, weight: slots.archetype.bodyWeight, lineHeight: CAROUSEL_BODY_TEXT_DEFAULTS.lineHeight, letterSpacingEm: 0, sizePx }
  return { ...slots, body: { ...slots.body, typography: { ...typography, sizePx } } }
}

/** ENG-2208 — the most lines a size-only compose gives a body (its own budget, when larger, stands). */
const BODY_MAX_LINES = 8

/** ENG-2207 / ENG-2208 — the slots with `slot` allowed `maxLines` lines in its own box (or its own budget, when larger): how many it takes. PURE. */
function withLineBudget<S extends Pick<CarouselResolvedCopySlots, 'headline' | 'body' | 'safeArea'>>(slots: S, slot: 'headline' | 'body', maxLines: number): S {
  const resolved = slots.safeArea.slots[slot]
  const lines = Math.max(maxLines, resolved.budget.maxLines)
  return {
    ...slots,
    [slot]: { ...slots[slot], maxLines: Math.max(lines, slots[slot].maxLines) },
    safeArea: { ...slots.safeArea, slots: { ...slots.safeArea.slots, [slot]: { ...resolved, budget: { ...resolved.budget, maxLines: lines } } } },
  }
}

/**
 * ENG-2207 / ENG-2208 — the drawn height (px) of `lines` lines of `slot` at `sizePx`: the compositor's own line
 * advances and last line's ink (`paintedExtent`), and over a headline the eyebrow set a step above its box when
 * the eyebrow has no slot of its own. PURE.
 */
function drawnHeightPx(
  slots: Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'safeArea'>,
  slot: 'headline' | 'body',
  sizePx: number,
  lines: number,
  slide?: Pick<CarouselRenderSlide, 'eyebrow'>,
): number {
  const lineHeight = slot === 'headline'
    ? slots.headline.typography?.lineHeight ?? slots.archetype.headingLineHeight
    : slots.body.typography?.lineHeight ?? CAROUSEL_BODY_TEXT_DEFAULTS.lineHeight
  const eyebrow = slots.safeArea.slots.eyebrow
  const eyebrowAbove = slot === 'headline' && slide?.eyebrow?.trim() && (!eyebrow || eyebrow.presence === 'forbidden') ? Math.round((eyebrow?.typography.sizePx ?? 23) * 1.6) : 0
  return (lines - 1) * Math.round(sizePx * lineHeight) + Math.round(sizePx * 1.16) + eyebrowAbove
}

type SlotBox = { x: number; y: number; width: number; height: number }

/**
 * ENG-2208 — the span a slot's box may grow into: from the lowest edge above it to the highest edge below it (each a
 * gap clear), inside the safe area. ENG-2208 review — an obstacle straddling the box's own rows (a logo across its
 * foot) is no longer passed over: it closes the side its centre is on. PURE.
 */
function freeSpanAround(box: SlotBox, obstacles: readonly SlotBox[], safe: SlotBox, gap = GROWN_HEADLINE_GAP): { top: number; floor: number } {
  const bottomOf = (other: SlotBox) => other.y + other.height
  const above = (other: SlotBox) => bottomOf(other) <= box.y + 0.001
    || (other.y < bottomOf(box) - 0.001 && other.y + other.height / 2 < box.y + box.height / 2)
  return {
    top: Math.max(safe.y, ...obstacles.filter(above).map((other) => bottomOf(other) + gap)),
    floor: Math.min(safe.y + safe.height, ...obstacles.filter((other) => !above(other)).map((other) => other.y - gap)),
  }
}

/**
 * ENG-2207 / ENG-2208 — how far a box grows up and down for `extra` more height: first the way its alignment grows
 * it (down when top-aligned, up when bottom-aligned, both ways when centred), then the other way, then down by
 * `downMore` (room a moved neighbour makes). Null when `extra` does not fit. PURE.
 */
function growByAlignment(extra: number, align: string, room: { up: number; down: number }, downMore = room.down): { up: number; down: number } | null {
  let left = extra
  let up = 0
  let down = 0
  const grow = (side: 'up' | 'down', capacity: number) => {
    const taken = Math.max(0, Math.min(left, capacity - (side === 'up' ? up : down)))
    if (side === 'up') up += taken
    else down += taken
    left -= taken
  }
  if (align === 'top') {
    grow('down', room.down)
    grow('up', room.up)
  } else if (align === 'bottom') {
    grow('up', room.up)
    grow('down', room.down)
  } else {
    const half = left / 2
    grow('up', Math.min(half, room.up))
    grow('down', room.down)
    grow('up', room.up)
  }
  grow('down', downMore)
  return left > 0.0005 ? null : { up, down }
}

/**
 * ENG-2208 (staging e0590ed1 slide 5: a centred narrow column over a full-bleed photo held "Portugal's longest
 * international." at 24 px on no line budget it had, so the body stayed at 13 px) — a size-only compose's body
 * given room for the `bodyLines` it takes at its size: its box grows the way its alignment grows it
 * (`growByAlignment`), inside the safe area and a gap clear of the headline, the eyebrow, the second block, the
 * header zone and the protected regions (the logo; the photo's own area unless `coverPhoto` — the style sets the
 * body over it). Never wider, never smaller type, never onto the headline. Its line budget rises to those lines.
 * Null when they do not fit. PURE.
 */
export function bodyRoomForLines<S extends Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'secondaryBody' | 'safeArea'>>(
  slots: S,
  slide: Pick<CarouselRenderSlide, 'headline' | 'body' | 'eyebrow' | 'secondaryBody'>,
  canvasHeight: number,
  need: { bodyLines: number },
  options: { coverPhoto?: boolean } = {},
): S | null {
  const contract = slots.safeArea
  const resolved = contract.slots.body
  if (slots.body.presence === 'forbidden' || resolved.presence === 'forbidden' || !slide.body?.trim() || need.bodyLines > BODY_MAX_LINES) return null
  const box = resolved.box
  const sizePx = slots.body.typography?.sizePx ?? CAROUSEL_BODY_TEXT_DEFAULTS.sizePx
  const extra = Math.max(0, drawnHeightPx(slots, 'body', sizePx, need.bodyLines) / canvasHeight - box.height)
  const across = (other: SlotBox) => Math.min(other.x + other.width, box.x + box.width) - Math.max(other.x, box.x) > 0
  const headlineBox = slots.headline.presence !== 'forbidden' && contract.slots.headline.presence !== 'forbidden' && slide.headline?.trim() ? contract.slots.headline.box : null
  const secondaryBox = slots.secondaryBody && slots.secondaryBody.presence !== 'forbidden' && slide.secondaryBody?.trim() ? slots.secondaryBody.box : null
  const eyebrow = contract.slots.eyebrow
  const eyebrowBox = slide.eyebrow?.trim() && eyebrow && eyebrow.presence !== 'forbidden' ? eyebrow.box : null
  const regions = contract.protectedRegions.filter((region) => !(options.coverPhoto && isLayoutPhotoRegion(region)))
  const obstacles = [headlineBox, secondaryBox, eyebrowBox, contract.headerZone, ...regions.map((region) => region.box)]
    .filter((other): other is SlotBox => Boolean(other) && across(other!))
  const { top, floor } = freeSpanAround(box, obstacles, contract.safeArea)
  const grow = growByAlignment(extra, slots.body.verticalAlign, { up: Math.max(0, box.y - top), down: Math.max(0, floor - (box.y + box.height)) })
  if (!grow) return null
  const grown = { ...box, y: box.y - grow.up, height: box.height + grow.up + grow.down }
  const maxLines = Math.max(need.bodyLines, resolved.budget.maxLines)
  const before = Math.max(1, resolved.budget.maxLines)
  const characters = (cap: number) => Math.round((cap * maxLines) / before)
  return {
    ...slots,
    body: { ...slots.body, box: grown, maxLines: Math.max(maxLines, slots.body.maxLines), maxCharacters: characters(slots.body.maxCharacters) },
    safeArea: {
      ...contract,
      slots: { ...contract.slots, body: { ...resolved, box: grown, budget: { ...resolved.budget, maxLines, maxCharacters: characters(resolved.budget.maxCharacters) } } },
    },
  }
}

/** ENG-2207 — the layout's photo area (`mediaBox`, region id `media`); a screenshot, also kind `media`, is not it. PURE. */
function isLayoutPhotoRegion(region: Pick<CarouselProtectedRegion, 'id' | 'kind'>): boolean {
  return region.kind === 'media' && region.id === 'media'
}

/** ENG-2318 — the least tint (share of black) a raised headline may be set over, and the most of the photo's height it may take. */
const TINT_COVERS_FROM = 0.4
const TINT_MAX_PHOTO_SHARE = 1 / 3

/**
 * ENG-2318 (prod 937bef38: an A47 News cover drawn full-bleed under its tint was held under the ANALYSED photo box, so
 * no size near the style set's fitted) — the slots with the layout's photo region given up only where the reference's
 * tint is drawn `TINT_COVERS_FROM` strong or more over the photo's inner edge: the band is `extent` of the ANALYSED
 * box's height, at full strength at that edge and fading linearly (`spotScrimsPx`, `blendReferenceScrims`). Never more
 * than a third of the photo. Only an under-tint layout (`underTintFallbackLayout`); any other's slots as they are. PURE.
 */
export function photoRegionAboveTint<S extends Pick<CarouselResolvedCopySlots, 'safeArea'>>(slots: S, layout: CarouselReferenceLayout | undefined): S {
  if (!underTintFallbackLayout(layout, [])) return slots
  const spot = layout!.photoSpots![0]
  const { side, extent, opacity } = spot.scrims!.at(-1)!
  const { height } = spot.pixelReading!.analysedBox
  const reach = height * Math.min(TINT_MAX_PHOTO_SHARE, extent * Math.max(0, 1 - TINT_COVERS_FROM / Math.max(opacity, 0.01)))
  const clear = (region: CarouselProtectedRegion): CarouselProtectedRegion => ({
    ...region,
    box: { ...region.box, y: region.box.y + (side === 'top' ? reach : 0), height: Math.max(0, region.box.height - reach) },
  })
  return { ...slots, safeArea: { ...slots.safeArea, protectedRegions: slots.safeArea.protectedRegions.map((region) => isLayoutPhotoRegion(region) ? clear(region) : region) } }
}

/** ENG-2318 — how much of the photo's faces a laid-out slide's words cover (px²). PURE. */
function faceCoverPx(metrics: Pick<SatoriSlideMetrics, 'photoFaces' | 'textBlocks'>): number {
  return (metrics.photoFaces ?? []).reduce((sum, face) => sum + (metrics.textBlocks ?? []).reduce((covered, block) => covered
    + Math.max(0, Math.min(face.x1, block.right) - Math.max(face.x0, block.left)) * Math.max(0, Math.min(face.y1, block.bottom) - Math.max(face.y0, block.top)), 0), 0)
}

/** ENG-2207 review — how much further than the first compose a size-only compose may cross what it crossed: the overlap tolerance's band across the slide. */
const CROSSING_TOLERANCE = CAROUSEL_PROTECTED_OVERLAP_TOLERANCE

/**
 * ENG-2207 review — what a laid-out slide's drawn text crosses, keyed by what it crosses (another block's text
 * or ink, the safe area's edge, a protected region by kind and id), with how much (the crossing's area, as a
 * share of the slide's). `ignoreRegion`: a region the text of that slot may cover. `panels`: the colour panel that
 * holds a slot (ENG-2219): its text running off the panel's top or bottom is a crossing too. PURE.
 */
export function drawnCrossings(
  metrics: Pick<SatoriSlideMetrics, 'placements' | 'textBlocks' | 'safeArea'>,
  canvas: { width: number; height: number },
  ignoreRegion?: (region: CarouselProtectedRegion, slot: CarouselTextPlacement['slot']) => boolean,
  panels?: HeldByPanels,
): Map<string, number> {
  type Box = { x: number; y: number; width: number; height: number }
  const crossings = new Map<string, number>()
  const add = (key: string, amount: number) => {
    if (amount > 0) crossings.set(key, (crossings.get(key) ?? 0) + amount)
  }
  const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  const placements = metrics.placements ?? []
  const audit = metrics.safeArea
  // ENG-2219 — words running off the top or bottom of the colour panel that holds them.
  for (const placement of placements) {
    const panel = placement.slot === 'headline' || placement.slot === 'body' ? panels?.[placement.slot] : undefined
    if (panel) add(`${placement.slot}:leaves_panel`, placement.box.width * offPanel(placement.box, panel))
  }
  for (const placement of placements) {
    if (!audit) break
    if (!carouselBoxInside(placement.box, audit.safeArea)) add(`${placement.slot}:outside_safe_area`, placement.box.width * placement.box.height - shared(placement.box, audit.safeArea))
    for (const region of audit.protectedRegions) {
      if (ignoreRegion?.(region, placement.slot) || !carouselBoxesOverlap(placement.box, region.box, CAROUSEL_PROTECTED_OVERLAP_TOLERANCE)) continue
      add(`${placement.slot}:covers:${region.kind}:${region.id}`, shared(placement.box, region.box))
    }
  }
  const pair = (a: string, b: string) => [a, b].sort().join('+')
  placements.forEach((placement, index) => {
    for (const other of placements.slice(index + 1)) {
      if (carouselBoxesOverlap(placement.box, other.box, 0.0005)) add(`text:${pair(placement.slot, other.slot)}`, shared(placement.box, other.box))
    }
  })
  const blocks = metrics.textBlocks ?? []
  const inkBox = (block: PaintedTextBlock): Box => ({ x: block.left / canvas.width, y: block.top / canvas.height, width: (block.right - block.left) / canvas.width, height: (block.bottom - block.top) / canvas.height })
  blocks.forEach((block, index) => {
    for (const other of blocks.slice(index + 1)) {
      if (textBlocksOverlap(block, other)) add(`ink:${pair(block.slot, other.slot)}`, shared(inkBox(block), inkBox(other)))
    }
  })
  return crossings
}

/**
 * ENG-2207 review — whether `next` crosses anything `first` did not (any amount), or crosses what it did by
 * more than the tolerance. PURE.
 */
export function crossesFurther(first: ReadonlyMap<string, number>, next: ReadonlyMap<string, number>): boolean {
  return [...next].some(([key, amount]) => !first.has(key) || amount > first.get(key)! + CROSSING_TOLERANCE)
}

/** ENG-2219 — the colour panel that holds each slot. */
type HeldByPanels = { headline?: SlotBox; body?: SlotBox }
/** ENG-2219 — the least share of a slot's box on a colour panel for the panel to hold it whatever is drawn. */
const PANEL_HOLDS_FROM = 0.5

/**
 * ENG-2219 review — the style's own colour panels (its background treatment and overlays) that hold the headline and the
 * body: where its words are drawn inside the panel's top and bottom (`placements`, the first layout's: a box may overshoot
 * its panel with its words well inside), or at least half its box is on it. A bound on both, so neither grows or moves off
 * it (onto the photo, half on and half off). A fade is not one: it has no edge, and the compositor reads each text's
 * colour against what is really under it. PURE.
 */
export function panelsHolding(
  slots: Pick<CarouselResolvedCopySlots, 'safeArea'>,
  layout: CarouselReferenceLayout | undefined,
  placements: readonly Pick<CarouselTextPlacement, 'slot' | 'box'>[] = [],
): HeldByPanels {
  const panels = [layout?.backgroundTreatment, ...(layout?.overlayTreatments ?? [])].flatMap((treatment) => treatment?.type === 'solid_panel' && treatment.box ? [treatment.box] : [])
  const across = (box: SlotBox, panel: SlotBox) => Math.max(0, Math.min(box.x + box.width, panel.x + panel.width) - Math.max(box.x, panel.x))
  const down = (box: SlotBox, panel: SlotBox) => Math.max(0, Math.min(box.y + box.height, panel.y + panel.height) - Math.max(box.y, panel.y))
  const holding = (slot: 'headline' | 'body'): SlotBox | undefined => {
    const { box } = slots.safeArea.slots[slot]
    const drawn = placements.find((placement) => placement.slot === slot)?.box
    return panels
      .filter((panel) => across(box, panel) * down(box, panel) >= PANEL_HOLDS_FROM * box.width * box.height
        || Boolean(drawn && drawn.height > 0 && across(drawn, panel) >= PANEL_HOLDS_FROM * drawn.width && offPanel(drawn, panel) === 0))
      .sort((a, b) => a.width * a.height - b.width * b.height)[0]
  }
  const headline = holding('headline')
  const body = holding('body')
  return { ...(headline ? { headline } : {}), ...(body ? { body } : {}) }
}

/** ENG-2219 — how far a box runs off a panel's top and bottom edges (a share of the height; its sides are the style's own). PURE. */
function offPanel(box: SlotBox, panel: SlotBox): number {
  const past = Math.max(0, panel.y - box.y) + Math.max(0, box.y + box.height - panel.y - panel.height)
  return past > 0.002 ? past : 0
}

/**
 * ENG-2207 / ENG-2208 — whether the style itself sets the headline (or the body) over the layout's photo area: text it
 * sets there may cover more of it (Andre, 19 Nov), any other text stays clear. PURE.
 */
function layoutPhotoCover(slots: Pick<CarouselResolvedCopySlots, 'safeArea'>, regions: readonly CarouselProtectedRegion[] = slots.safeArea.protectedRegions) {
  const photo = regions.find(isLayoutPhotoRegion)
  const covers = (slot: 'headline' | 'body') => Boolean(photo && carouselBoxesOverlap(slots.safeArea.slots[slot].box, photo.box, CAROUSEL_PROTECTED_OVERLAP_TOLERANCE))
  const coverPhoto = covers('headline')
  const bodyCoverPhoto = covers('body')
  const mayCover = (region: CarouselProtectedRegion, slot: CarouselTextPlacement['slot']) => isLayoutPhotoRegion(region) && (coverPhoto || (bodyCoverPhoto && slot === 'body'))
  return { coverPhoto, bodyCoverPhoto, mayCover }
}

/**
 * ENG-2207 (Andre, 19 Nov: a template headline matches its painted siblings' size; a long one may cover
 * more of the photo; the body is never set smaller for it) — a size-only compose's headline given room for
 * the `headlineLines` it takes at its size, whatever its vertical alignment: its box grows first the way
 * its alignment grows it (down when top-aligned, up when bottom-aligned, both ways when centred), then the
 * other way, inside the safe area and a gap clear of the eyebrow, the header zone and the protected regions
 * (the logo; the photo's own area unless `coverPhoto` — the style sets the headline over it) and `keepClear`. A body
 * under it keeps its size and width; only when the free space is too little does it move down, never past
 * the safe area or what is below it in its own columns. `liftOffBody` (ENG-2388): a body that cannot move and is left closer
 * than the gap has the headline lifted off it, up to that gap, as far as there is room above. Null when those lines do not fit. PURE.
 */
export function headlineRoomForLines<S extends Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'secondaryBody' | 'safeArea'>>(
  slots: S,
  slide: Pick<CarouselRenderSlide, 'body' | 'eyebrow' | 'secondaryBody'>,
  canvasHeight: number,
  need: { headlineLines: number; bodyLines?: number },
  options: { coverPhoto?: boolean; gap?: number; bodyGap?: number; keepBodyInside?: boolean; liftOffBody?: number; panels?: HeldByPanels; keepClear?: readonly SlotBox[] } = {},
): S | null {
  const contract = slots.safeArea
  // ENG-2219 — the clear space kept to what the headline grows towards, and to a body under it.
  const gap = options.gap ?? GROWN_HEADLINE_GAP
  const bodyGap = options.bodyGap ?? gap
  const resolved = contract.slots.headline
  if (slots.headline.presence === 'forbidden' || resolved.presence === 'forbidden' || need.headlineLines > HEADLINE_MAX_LINES) return null
  type Box = { x: number; y: number; width: number; height: number }
  const box = resolved.box
  const bottomOf = (other: Box) => other.y + other.height
  const sizePx = slots.headline.typography?.sizePx ?? slots.archetype.headingSizePx
  const lineHeight = slots.headline.typography?.lineHeight ?? slots.archetype.headingLineHeight
  const extra = Math.max(0, (need.headlineLines * sizePx * lineHeight) / canvasHeight - box.height)
  const across = (other: Box) => Math.min(other.x + other.width, box.x + box.width) - Math.max(other.x, box.x) > 0
  const bodyBox = slots.body.presence !== 'forbidden' && contract.slots.body.presence !== 'forbidden' && slide.body?.trim() ? contract.slots.body.box : null
  const bodyBelow = bodyBox && across(bodyBox) && bodyBox.y >= bottomOf(box) - 0.001 ? bodyBox : null
  const secondaryBox = slots.secondaryBody && slots.secondaryBody.presence !== 'forbidden' && slide.secondaryBody?.trim() ? slots.secondaryBody.box : null
  const eyebrow = contract.slots.eyebrow
  const eyebrowShown = Boolean(slide.eyebrow?.trim())
  const eyebrowBox = eyebrowShown && eyebrow && eyebrow.presence !== 'forbidden' ? eyebrow.box : null
  // ENG-2207 (staging 2a2d75ea) — every protected region blocks, the photo's own box too unless the style sets
  // the headline over it (`coverPhoto`): there "the headline may cover more of the photo" (Andre, 19 Nov); a
  // photo in its own area beside a text panel keeps the headline in the panel. A full-bleed photo is no region.
  const regions = contract.protectedRegions.filter((region) => !(options.coverPhoto && isLayoutPhotoRegion(region)))
  const obstacles = [bodyBelow ? null : bodyBox, secondaryBox, eyebrowBox, contract.headerZone, ...regions.map((region) => region.box), ...(options.keepClear ?? [])]
    .filter((other): other is Box => Boolean(other))
  const fixed = obstacles.filter(across)
  const safe = contract.safeArea
  const span = freeSpanAround(box, fixed, safe, gap)
  // An eyebrow with no slot of its own is set a step above the headline BOX: its top stays.
  // ENG-2219 — a panel that holds a slot bounds it: the headline's growth, the body's move.
  const { headline: headlinePanel, body: bodyPanel } = options.panels ?? {}
  const top = eyebrowShown && !eyebrowBox ? box.y : Math.min(box.y, Math.max(span.top, headlinePanel ? headlinePanel.y + gap : 0))
  const floor = Math.max(bottomOf(box), Math.min(span.floor, headlinePanel ? bottomOf(headlinePanel) - gap : 1))
  const bodyPx = slots.body.typography?.sizePx ?? CAROUSEL_BODY_TEXT_DEFAULTS.sizePx
  const bodyInk = bodyBelow ? (need.bodyLines ? (need.bodyLines * bodyPx * (slots.body.typography?.lineHeight ?? CAROUSEL_BODY_TEXT_DEFAULTS.lineHeight)) / canvasHeight : bodyBelow.height) : 0
  // A moved body stops above whatever sits under it in ITS columns too (a logo beside a narrow headline).
  const bodyFloor = bodyBelow
    ? Math.min(Math.max(bottomOf(box), span.floor), ...obstacles
      .filter((other) => Math.min(other.x + other.width, bodyBelow.x + bodyBelow.width) - Math.max(other.x, bodyBelow.x) > 0 && other.y >= bodyBelow.y - 0.001)
      .map((other) => other.y - gap), bodyPanel ? bottomOf(bodyPanel) - gap : 1)
    : floor
  const upRoom = box.y - top
  const downFree = Math.max(0, (bodyBelow ? Math.min(bodyBelow.y - bodyGap, floor) : floor) - bottomOf(box))
  // The body moves only down, and only with nothing between it and the headline's free space.
  const downMoved = bodyBelow && bodyFloor >= bodyBelow.y + bodyInk - 0.001
    ? Math.max(downFree, Math.min(bodyFloor - bodyInk - bodyGap, floor) - bottomOf(box))
    : downFree
  const grow = growByAlignment(extra, slots.headline.verticalAlign, { up: upRoom, down: downFree }, downMoved)
  if (!grow) return null
  const grown = { ...box, y: box.y - grow.up, height: box.height + grow.up + grow.down }
  const maxLines = Math.max(need.headlineLines, resolved.budget.maxLines)
  const before = Math.max(1, resolved.budget.maxLines)
  const characters = (cap: number) => Math.round((cap * maxLines) / before)
  // ENG-2219 — a body closer to the headline than the gap (a style that sets them touching) moves only as far as it has room.
  const bodyRoom = options.keepBodyInside && bodyBelow ? Math.max(0, bodyFloor - bodyInk - bodyBelow.y) : Infinity
  const shift = bodyBelow ? Math.min(Math.max(0, bottomOf(grown) + bodyGap - bodyBelow.y), bodyRoom) : 0
  // ENG-2388 — a body left closer than the gap (it has no room to move): the headline is lifted off it, into the free space above.
  const clearOfBody = bodyBelow ? bodyBelow.y + shift - bottomOf(grown) : Infinity
  if (options.liftOffBody && clearOfBody < bodyGap - 0.0005) {
    grown.y -= Math.min(Math.max(bodyGap, options.liftOffBody) - clearOfBody, Math.max(0, upRoom - grow.up))
  }
  const movedBody = bodyBelow && shift > 0
    ? { ...bodyBelow, y: bodyBelow.y + shift, height: Math.max(bodyInk, Math.min(bodyBelow.height, bodyFloor - bodyBelow.y - shift)) }
    : null
  return {
    ...slots,
    headline: { ...slots.headline, box: grown, maxLines, maxCharacters: characters(slots.headline.maxCharacters) },
    ...(movedBody ? { body: { ...slots.body, box: movedBody } } : {}),
    safeArea: {
      ...contract,
      slots: {
        ...contract.slots,
        headline: { ...resolved, box: grown, budget: { ...resolved.budget, maxLines, maxCharacters: characters(resolved.budget.maxCharacters) } },
        ...(movedBody ? { body: { ...contract.slots.body, box: movedBody } } : {}),
      },
    },
  }
}

/** ENG-2219 — a last line whose letters reach below the baseline (Latin descenders, any other script). */
const DESCENDING_LETTERS = /[gjpqyQ,;()[\]{}]|[^\u0000-\u024f\u2010-\u2027]/u
/** ENG-2219 review — the render's time a search never uses, and the most one slide's search takes. */
const CLEAR_HEADLINE_RESERVE_MS = 15_000
const CLEAR_HEADLINE_BUDGET_MS = 2_000

/**
 * ENG-2219 — what was done about a headline drawn past its box onto something else: `room` (its own size, its box grown
 * or the body moved), `smaller` (no room: set at `toPx`), or `left` (its letters are over other content, drawn as before:
 * a reviewer looks). `scale`: the size drawn against the style's own for this slot.
 */
export interface HeadlineClear {
  outcome: 'room' | 'smaller' | 'left'
  fromPx: number
  toPx: number
  scale: number
}

/** ENG-2219 — the compose's headline scale against the style's own size: a lowered slot size reads as 1 to the compositor. PURE. */
function withHeadlineScale<T extends ComposeSatoriSlideResult>(composed: T, record: HeadlineClear | undefined): T {
  const headline = composed.metrics?.headline
  if (!record || record.outcome === 'left' || !headline) return composed
  return { ...composed, metrics: { ...composed.metrics, headline: { ...headline, fitScale: record.scale } } }
}

/**
 * ENG-2219 — a template headline drawn past its box onto something else. A slot's line budget is measured at the
 * smallest size its copy may shrink to (70%), and a headline within that budget is never shrunk, so at its full size
 * the lines can be taller than the box and run down onto the body, the photo or the logo, off their panel, or out of
 * the safe area (staging: 13 of 79 template slides).
 *
 * Nothing changes unless the lines past the box really cross something the lines inside it do not (`drawnCrossings`).
 * Then, in order: the same size with room made for its lines (`headlineRoomForLines`: its box grows into free space,
 * the body moves, never smaller, neither off a panel that holds it; a tight 8 px gap if the usual one is too much); only
 * when there is none and its letters are over other content or cut off by the slide's edge (never for the safe area's
 * margin alone), the largest smaller size whose letters clear it, never under `minShare` of the slot's size (a painted
 * deck's 85%, ENG-2133; else the compositor's own 70%) nor its readable minimum. The words are unchanged. Geometry only,
 * within `CLEAR_HEADLINE_BUDGET_MS` and never in the render's last `CLEAR_HEADLINE_RESERVE_MS`. Returns the record, with
 * the compose to draw instead; null when nothing is crossed, or only a margin or descenders with no room.
 */
export async function headlineClearOfCrossings<S extends Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'secondaryBody' | 'safeArea'>>(params: {
  slots: S
  slide: Pick<CarouselRenderSlide, 'body' | 'eyebrow' | 'secondaryBody'>
  /** The slide's compose on these slots, its headline no smaller than `headlineFloorPx` when given. */
  composeOn: (slots: S, headlineFloorPx?: number) => ComposeSatoriSlideParams
  /** The least share of the slot's size it may be set at. */
  minShare?: number
  deadlineAt?: number
}): Promise<{ record: HeadlineClear; compose?: ComposeSatoriSlideParams } | null> {
  const { slots, slide, composeOn } = params
  let stopAt = (params.deadlineAt ?? Infinity) - CLEAR_HEADLINE_RESERVE_MS
  const late = () => Date.now() >= stopAt
  if (late()) return null
  const first = composeOn(slots)
  const canvas = { width: first.width, height: first.height }
  const box = slots.safeArea.slots.headline.box
  const fitted = measureSatoriSlideText(first).headline
  if (!fitted) return null
  const lineHeight = slots.headline.typography?.lineHeight ?? slots.archetype.headingLineHeight
  // A headline its box holds is drawn exactly as before.
  if (fitted.lines * fitted.fontSizePx * lineHeight <= box.height * canvas.height + 1) return null
  type Layout = Awaited<ReturnType<typeof layoutSatoriSlideGeometry>>
  const firstLayout = await layoutSatoriSlideGeometry(first)
  const firstLaid = firstLayout.metrics
  const { coverPhoto, mayCover } = layoutPhotoCover(slots)
  const panels = panelsHolding(slots, first.referenceLayout, firstLaid.placements)
  const crossingsOf = (metrics: Parameters<typeof drawnCrossings>[0]) => drawnCrossings(metrics, canvas, mayCover, panels)
  // What the lines inside the box cross, and how far below it their descenders reach: the style's own, never a reason to act.
  const boxEnd = (box.y + box.height) * canvas.height
  const held = crossingsOf(headlineEndedAt(firstLaid, boxEnd, boxEnd + descendersPx(slots, fitted.fontSizePx, fitted.lines), canvas.height))
  if (!crossesFurther(held, crossingsOf(firstLaid))) return null
  // Where the headline's own letters end (its ink block keeps room for descenders its last line may not have).
  const lettersEnd = (layout: Layout) => {
    const lastLine = layout.items.filter((_, index) => layout.itemSlots[index] === 'headline').at(-1)
    return (lastLine?.baseline ?? 0) + (lastLine?.fontSize ?? 0) * (DESCENDING_LETTERS.test(lastLine?.text ?? '') ? 0.22 : 0.02)
  }
  const letterCrossings = (layout: Layout, air = 0) => crossingsOf(headlineEndedAt(layout.metrics, lettersEnd(layout) + air, lettersEnd(layout) + air, canvas.height))
  // Set smaller, or flagged, only for letters over other content or cut off by the slide's edge: never for the margin alone.
  const overContent = new Map([...letterCrossings(firstLayout)].filter(([key]) => key !== 'headline:outside_safe_area'))
  const lettersCross = crossesFurther(held, overContent) || lettersEnd(firstLayout) > canvas.height
  const slotPx = slots.headline.typography?.sizePx ?? slots.archetype.headingSizePx
  const recordOf = (outcome: HeadlineClear['outcome'], toPx: number): HeadlineClear => ({ outcome, fromPx: fitted.fontSizePx, toPx, scale: toPx / slotPx })
  const left = lettersCross ? { record: recordOf('left', fitted.fontSizePx) } : null
  // The faces in the photo, where its crop puts them (the one thing geometry cannot say): read once, only for a photo with some.
  const photoFaces = first.photoFit?.protect?.some((kept: PersonKeepBox) => kept.face) ? (await layoutSatoriSlideText(first)).metrics.photoFaces : undefined
  // ENG-2388 — the gap a headline is lifted to: the usual one under its last letters, descenders and all.
  const lastLetters = firstLayout.items.filter((_, index) => firstLayout.itemSlots[index] === 'headline').at(-1)?.text ?? ''
  // The search's own two seconds: that read's time is not its.
  stopAt = Math.min(Date.now() + CLEAR_HEADLINE_BUDGET_MS, stopAt)
  const faceCover = (laid: Layout['metrics']) => faceCoverPx({ photoFaces, textBlocks: laid.textBlocks })
  const clears = (layout: Layout, sizePx: number) => {
    const { metrics: laid } = layout
    return Boolean(laid.headline
      && laid.headline.fontSizePx === sizePx
      && laid.headline.lines <= fitted.lines
      && laid.headline.truncated === fitted.truncated
      && laid.body?.fontSizePx === firstLaid.body?.fontSizePx && laid.body?.truncated === firstLaid.body?.truncated
      && !crossesFurther(held, sizePx < fitted.fontSizePx ? letterCrossings(layout, TEXT_BLOCK_GAP_PX) : crossingsOf(laid))
      && faceCover(laid) <= faceCover(firstLaid))
  }
  const floorPx = lettersCross
    ? Math.max(slots.safeArea.slots.headline.budget.minFontSizePx, Math.round((params.minShare ?? RENDERER_SHRINK_FLOOR) * slotPx))
    : fitted.fontSizePx
  for (let sizePx = fitted.fontSizePx; sizePx === fitted.fontSizePx || sizePx >= floorPx; sizePx -= 1) {
    const sized = withHeadlineSizePx(slots, sizePx)
    const lines = measureSatoriSlideText(composeOn(sized, sizePx)).headline?.lines ?? fitted.lines
    const descenders = (descendersPx(sized, sizePx, lines) + 1) / canvas.height
    const liftOffBody = GROWN_HEADLINE_GAP + (DESCENDING_LETTERS.test(lastLetters) ? descenders : 0)
    // ENG-2388 — lifted off a body that cannot move, where there is room above it; else as it was.
    const roomAt = (gap: number) => {
      const room = (lift?: number) => headlineRoomForLines(sized, slide, canvas.height, { headlineLines: lines, ...(firstLaid.body ? { bodyLines: firstLaid.body.lines } : {}) },
        { coverPhoto, gap, bodyGap: Math.max(gap, descenders), keepBodyInside: true, panels, ...(lift ? { liftOffBody: lift } : {}) })
      const [plain, lifted] = [room(), room(liftOffBody)]
      return lifted && plain && lifted.safeArea.slots.headline.box.y < plain.safeArea.slots.headline.box.y ? [lifted, plain] : [plain]
    }
    for (const candidate of [...(sizePx < fitted.fontSizePx ? [sized] : []), ...roomAt(GROWN_HEADLINE_GAP), ...roomAt(TEXT_BLOCK_GAP_PX / canvas.height)]) {
      if (!candidate) continue
      if (late()) return left
      const compose = composeOn(candidate, sizePx)
      if (clears(await layoutSatoriSlideGeometry(compose), sizePx)) return { record: recordOf(sizePx < fitted.fontSizePx ? 'smaller' : 'room', sizePx), compose }
    }
  }
  return left
}

/** ENG-2219 — how far a headline's last descenders reach below its lines' own height (a tight line height draws them under it). PURE. */
function descendersPx(slots: Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'safeArea'>, sizePx: number, lines: number): number {
  return Math.max(0, drawnHeightPx(slots, 'headline', sizePx, lines) - lines * sizePx * (slots.headline.typography?.lineHeight ?? slots.archetype.headingLineHeight))
}

/** ENG-2219 — a laid-out slide with its headline's lines ended at `linesEndPx` and its ink at `inkEndPx`, where they run past them. PURE. */
function headlineEndedAt(metrics: Pick<SatoriSlideMetrics, 'placements' | 'textBlocks' | 'safeArea'>, linesEndPx: number, inkEndPx: number, canvasHeight: number): Pick<SatoriSlideMetrics, 'placements' | 'textBlocks' | 'safeArea'> {
  return {
    safeArea: metrics.safeArea,
    placements: metrics.placements?.map((placement) => placement.slot === 'headline'
      ? { ...placement, box: { ...placement.box, height: Math.max(0, Math.min(placement.box.height, linesEndPx / canvasHeight - placement.box.y)) } }
      : placement),
    textBlocks: metrics.textBlocks?.map((block) => block.slot === 'headline' ? { ...block, bottom: Math.min(block.bottom, Math.round(inkEndPx)) } : block),
  }
}

/**
 * ENG-2133 — reflow before shrink: a headline that needs more lines than its box allows takes them, at its
 * own size, in the free space beside it. A top-aligned headline grows down to the body box under it; a
 * bottom-aligned one up to the safe area's top, or to the eyebrow, body or protected region (the logo)
 * above it. Its line budget rises to what the grown box holds, a gap clear of what it grows towards, so it
 * never reaches the body (the compositor does not move the body for a taller headline). A centred headline,
 * or a top-aligned one with no body box under it, keeps its box. Null when nothing grows. PURE.
 */
export function headlineGrownIntoFreeSpace<S extends Pick<CarouselResolvedCopySlots, 'archetype' | 'headline' | 'body' | 'secondaryBody' | 'safeArea'>>(
  slots: S,
  slide: Pick<CarouselRenderSlide, 'body' | 'eyebrow' | 'secondaryBody'>,
  canvasHeight: number,
): S | null {
  const contract = slots.safeArea
  const resolved = contract.slots.headline
  const align = slots.headline.verticalAlign
  if (slots.headline.presence === 'forbidden' || resolved.presence === 'forbidden' || (align !== 'top' && align !== 'bottom')) return null
  const box = resolved.box
  const sizePx = slots.headline.typography?.sizePx ?? slots.archetype.headingSizePx
  const lineHeight = slots.headline.typography?.lineHeight ?? slots.archetype.headingLineHeight
  const line = (sizePx * lineHeight) / canvasHeight
  type Box = { x: number; y: number; width: number; height: number }
  const across = (other: Box) => Math.min(other.x + other.width, box.x + box.width) - Math.max(other.x, box.x) > 0
  const bodyBox = slots.body.presence !== 'forbidden' && contract.slots.body.presence !== 'forbidden' && slide.body?.trim() ? contract.slots.body.box : null
  const secondaryBox = slots.secondaryBody && slots.secondaryBody.presence !== 'forbidden' && slide.secondaryBody?.trim() ? slots.secondaryBody.box : null
  const eyebrow = contract.slots.eyebrow
  const eyebrowShown = Boolean(slide.eyebrow?.trim())
  const eyebrowBox = eyebrowShown && eyebrow && eyebrow.presence !== 'forbidden' ? eyebrow.box : null
  const obstacles = [bodyBox, secondaryBox, eyebrowBox, contract.headerZone, ...contract.protectedRegions.map((region) => region.box)]
    .filter((other): other is Box => Boolean(other) && across(other!))
  const safe = contract.safeArea
  let grown: Box
  if (align === 'top') {
    const below = obstacles.filter((other) => other.y >= box.y + box.height - 0.001).map((other) => other.y)
    if (!bodyBox || below.length === 0) return null
    grown = { ...box, height: Math.min(...below, safe.y + safe.height) - GROWN_HEADLINE_GAP - box.y }
  } else {
    // An eyebrow with no slot of its own is set a step above the headline BOX: a box moved up would carry it off.
    if (eyebrowShown && !eyebrowBox) return null
    const above = obstacles.filter((other) => other.y + other.height <= box.y + 0.001).map((other) => other.y + other.height + GROWN_HEADLINE_GAP)
    const top = Math.max(safe.y, ...above)
    grown = { ...box, y: top, height: box.y + box.height - top }
  }
  const maxLines = Math.min(HEADLINE_MAX_LINES, Math.floor(grown.height / line))
  const before = Math.max(1, resolved.budget.maxLines)
  if (grown.height <= box.height || maxLines <= resolved.budget.maxLines) return null
  // The character cap grows with the lines (the word cap is the style's own and stays).
  const characters = (cap: number) => Math.round((cap * maxLines) / before)
  return {
    ...slots,
    headline: { ...slots.headline, box: grown, maxLines, maxCharacters: characters(slots.headline.maxCharacters) },
    safeArea: {
      ...contract,
      slots: { ...contract.slots, headline: { ...resolved, box: grown, budget: { ...resolved.budget, maxLines, maxCharacters: characters(resolved.budget.maxCharacters) } } },
    },
  }
}

export function textOnlyPageSlots(
  headline: CarouselTextSlotContract,
  body: CarouselTextSlotContract,
  canvasHeight: number = CAROUSEL_RENDER_HEIGHT,
): { headline: CarouselTextSlotContract; body: CarouselTextSlotContract } {
  const HEADLINE_BOX = { x: 0.08, y: 0.16, width: 0.84, height: 0.3 }
  const BODY_BOX = { x: 0.08, y: 0.5, width: 0.84, height: 0.36 }
  const headlineLines = Math.max(headline.maxLines, 4)
  const bodyLines = Math.max(body.maxLines, 9)
  // Raised to a page's worth, never lowered — and never so big that the slot's full line count
  // outgrows its box: the layout shrinks only on too many LINES, and a bottom-aligned headline taller
  // than its box spills down into the body (review of PR 1489).
  const raise = (slot: CarouselTextSlotContract, floorPx: number, factor: number, boxHeight: number, lines: number) => {
    if (!slot.typography) return undefined
    const fits = Math.floor((boxHeight * canvasHeight) / (lines * slot.typography.lineHeight))
    const wanted = Math.max(floorPx, Math.round(slot.typography.sizePx * factor))
    // The box wins over the brand size too: a brand size bigger than the page box allows would put
    // the overflow straight back (review round 2).
    return { ...slot.typography, sizePx: Math.max(10, Math.min(180, wanted, fits)) }
  }
  const headlineType = raise(headline, 76, 1.5, HEADLINE_BOX.height, headlineLines)
  const bodyType = raise(body, 38, 1.35, BODY_BOX.height, bodyLines)
  return {
    headline: {
      ...headline,
      box: HEADLINE_BOX,
      verticalAlign: 'bottom',
      maxLines: headlineLines,
      targetLines: Math.min(Math.max(headline.targetLines, 2), headlineLines),
      overflow: 'fit',
      ...(headlineType ? { typography: headlineType } : {}),
    },
    body: {
      ...body,
      box: BODY_BOX,
      verticalAlign: 'top',
      maxLines: bodyLines,
      targetLines: Math.min(Math.max(body.targetLines, 4), bodyLines),
      overflow: 'fit',
      ...(bodyType ? { typography: bodyType } : {}),
    },
  }
}

/**
 * ENG-890 review, finding 14 (round 2, finding 11) — model rewrites the layered render may spend on ONE
 * deck for MEANING reasons alone. Real-box fit reasons keep their two per slide.
 */
export const RENDER_MEANING_REWRITES_PER_DECK = 3

/** Codes the deck pass records that this render does not re-judge; they survive its re-evaluation. */
const DECK_PASS_ONLY_REASON_CODES = new Set(['operator_claim_unsupported'])

type LaidOutField = 'headline' | 'body'

/**
 * Review round 3, finding 1 — the fields whose copy does not fit its box: clipped, or wrapped past the
 * slot's lines.
 */
function fieldsOverflowingTheirBox(
  slots: Pick<CarouselResolvedCopySlots, 'headline' | 'body'>,
  metric: { headlineOverflow?: boolean; bodyOverflow?: boolean; headlineLines: number; bodyLines: number },
): LaidOutField[] {
  return [
    ...(metric.headlineOverflow || metric.headlineLines > slots.headline.maxLines ? ['headline' as const] : []),
    ...(metric.bodyOverflow || metric.bodyLines > slots.body.maxLines ? ['body' as const] : []),
  ]
}
/** A render-time rewrite is not started with less than this left before the render's deadline. */
const RENDER_REWRITE_MIN_REMAINING_MS = 45_000

// ENG-1609 — every vendor call rendering this carousel is recorded against its run (its workspace
// and agent task are added once the row is read).
export async function renderHtmlCarouselForRun(...args: Parameters<typeof renderHtmlCarouselForRunInScope>): ReturnType<typeof renderHtmlCarouselForRunInScope> {
  // ENG-2445 — a photo shown whole in a window it does not fill has its surroundings painted on, not a blur of itself.
  const extender = createPhotoExtender({ deadlineAt: args[3]?.deadlineAt })
  return withCostAttribution({ runId: args[0], workspaceId: args[2] ?? null }, () => withPhotoExtender(extender, () => renderHtmlCarouselForRunInScope(...args)))
    .finally(() => { if (extender.attempts.length > 0) console.info('[html-carousel] photo extensions', { runId: args[0], attempts: extender.attempts }) })
}

async function renderHtmlCarouselForRunInScope(
  runId: string,
  serviceClient: SupabaseClient,
  expectedWorkspaceId?: string | null,
  /** ENG-890 — the caller's deadline (epoch ms), when it knows it: no rewrite starts too close to it. */
  options: {
    deadlineAt?: number
    /** ENG-917 — no operator in chat: a "no illustrations" slide no photo passed for gets a picture. */
    unattended?: boolean
  } = {},
): Promise<RenderHtmlCarouselResult> {
  // Layered-path story pictures are TEXT-FREE fields that later carry satori-drawn typography.
  // ENG-848 — drawn on the SAME setting as the painted path (`CAROUSEL_STORY_PICTURE_SETTINGS`: GPT
  // Image 2.5 Flare, medium, 1K, 4:5 asked), one attempt, no fallback model. Was GPT Image 2 at 2K
  // with Seedream 5.0 Lite behind it; that fallback is dropped, not moved: it answered an outage
  // with a model that refuses images under 3,686,400 px and references over 36 MP (ENG-852/853),
  // and the painted path has run with no fallback since #1186. A moderation refusal still never
  // asks another model (ENG-616). A failed picture leaves the slide text-only, as before.
  const context = await loadHtmlCarouselContext(runId, serviceClient, expectedWorkspaceId, {
    contentAssetModel: CAROUSEL_STORY_PICTURE_SETTINGS.model,
    ...(CAROUSEL_STORY_PICTURE_SETTINGS.resolution ? { contentAssetResolution: CAROUSEL_STORY_PICTURE_SETTINGS.resolution } : {}),
    ...(options.unattended ? { noPhotoArtwork: { by: 'unattended' as const } } : {}),
  })
  if (!context) {
    return { ok: false, skipped: true, rendered: 0, total: 0, imageUrls: [], error: 'Not a carousel' }
  }

  const urls = new Array<string>(context.input.slides.length).fill('')
  const layoutMetrics: CarouselLayoutMetric[] = []
  let qaSnapshot: CarouselQaSnapshot | undefined
  try {
    // Satori compositor (plan U3): layers rendered in-process — no browser, identical locally and
    // on Vercel. The measurement loop below keeps the SAME copy-fit contract the browser produced.
    const theme = context.input.theme
    let logo: Buffer | undefined
    if (theme.brandMarkUrl) {
      const downloadedLogo = await downloadImageAsBase64(theme.brandMarkUrl).catch(() => null)
      if (downloadedLogo) logo = Buffer.from(downloadedLogo.base64, 'base64')
    }
    // ENG-762 (6) — the reference's photo tint, measured once per reference image for the run.
    const referenceTreatmentByAssetId = new Map<string, Promise<CarouselPhotoTreatment | null>>()
    const referenceTreatmentFor = (slide: CarouselRenderSlide): Promise<CarouselPhotoTreatment | null> => {
      const entry = resolveCarouselReferenceEntry(context.input.styleProfile, slide)
      // ENG-2238 — `entry.position` is the profile's: it names the picture that loaded there when the profile was
      // built, not the selection's entry at that index.
      const positionIds = context.input.styleProfile?.referencePositionAssetIds ?? context.styleReferenceAssetIds
      const assetId = entry ? positionIds[entry.position - 1] : undefined
      // ENG-846 — a photo-ask box was placed on a text layout: the reference has no photo there,
      // and measuring its plain background would tint the photo the slide's flat colour.
      if (!entry?.layout?.mediaBox || entry.layout.mediaBoxOrigin === 'photo_ask' || !assetId) {
        return Promise.resolve(null)
      }
      const mediaBox = entry.layout.mediaBox
      let pending = referenceTreatmentByAssetId.get(assetId)
      if (!pending) {
        pending = (async () => {
          // ENG-1904 — a saved set's painted sample: its photo's cast is the brand colour we painted, not a treatment.
          if ((await paintedSampleAssetIds(serviceClient, [assetId])).has(assetId)) return null
          const [url] = await loadSelectedStyleReferenceUrls([assetId], serviceClient)
          if (!url) return null
          const downloaded = await downloadImageAsBase64(url).catch(() => null)
          if (!downloaded) return null
          return measurePhotoTreatment(Buffer.from(downloaded.base64, 'base64'), mediaBox).catch(() => null)
        })()
        referenceTreatmentByAssetId.set(assetId, pending)
      }
      return pending
    }
    const backgroundBufferFor = async (candidate: { resolvedImageUrl?: string }): Promise<Buffer | undefined> => {
      const url = candidate.resolvedImageUrl
      if (!url) return undefined
      if (url.startsWith('data:')) return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
      const downloaded = await downloadStoredImageAsBase64(url).catch(() => null)
      return downloaded ? Buffer.from(downloaded.base64, 'base64') : undefined
    }

    // Review round 2, finding 3 — this renderer DRAWS the type in the real box, so the painted
    // allowances never apply here, whatever the stored policy says; its other fields are kept.
    const deckMeaning = context.copyMeaning ? { ...context.copyMeaning, painted: false } : undefined
    let meaningRewritesUsed = 0
    for (let index = 0; index < context.input.slides.length; index++) {
      const slide = context.input.slides[index]
      // ENG-890 review, findings 7 and 14 — the deck pass's own record of this slide: its job (the
      // end card's "no facts" above all), what it already tried a model rewrite for, and (round 3,
      // finding 2) which fields it marked as the operator's own words when it built the slide.
      const storedPolicy = context.carouselCopy.slides?.[index]?.copy_policy ?? {}
      // ENG-975 — an exact-copy deck's every field is the operator's: set smaller, never cut.
      const operatorFields: OperatorWordsField[] = deckMeaning?.exactCopy
        ? [...OPERATOR_WORDS_FIELDS]
        : deckMeaning?.operatorCopy
          ? readOperatorWordFields(storedPolicy.operator_fields)
          : []
      const meaning = deckMeaning
        ? { ...deckMeaning, ...(operatorFields.length > 0 ? { operatorFields } : {}) }
        : undefined
      const operatorField = (field: LaidOutField) => operatorFields.includes(field)
      // PR #1254 review, rounds 1 and 3 — is this the deck's final STORY slide (`finalStorySlidePosition`)?
      const finalStorySlide = meaning ? finalStorySlidePosition(context.input.styleProfile, meaning) === slide.position : false
      const copySlots = resolveCarouselCopySlots(context.input.styleProfile, slide, {
        hasBrandMark: Boolean(theme.brandMarkUrl?.trim()),
        logoPlacement: theme.logoPlacement,
        copySample: `${slide.headline} ${slide.body ?? ''}`,
        canvas: { width: context.input.width, height: context.input.height },
        ...(meaning ? { meaning } : {}),
      })
      const slideTheme = resolveArchetypeRenderTheme(theme, copySlots.archetype)
      const normalized = normalizeCarouselCopyForSlots(slide, context.input.styleProfile, meaning)
      if (normalized.changed) {
        Object.assign(slide, {
          headline: normalized.headline,
          body: normalized.body,
          highlightPhrase: normalized.highlightPhrase,
        })
        const storedSlide = context.carouselCopy.slides?.[index]
        if (storedSlide) {
          storedSlide.content = {
            ...(storedSlide.content ?? {}),
            headline: normalized.headline,
            body: normalized.body,
            highlight_phrase: normalized.highlightPhrase,
          }
        }
      }
      // ENG-866 — the slide's planned copy, before this render rewrites it: what the deck pass fitted,
      // then what the writer wrote. The copy-fit fallback draws only on these and the slide's own
      // current words.
      const plannedCopy: CarouselFallbackCopy[] = [
        { headline: slide.headline, body: slide.body ?? '', highlightPhrase: slide.highlightPhrase },
        ...writerCopy(context.carouselCopy.slides?.[index]?.source_content),
      ]
      let rewriteAttempts = 0
      // ENG-848 (A5, #1180) — why the last rewrite of this slide was refused, told to the next one so
      // the second attempt is a correction, never the first prompt sent again. Same attempt cap.
      const refusalMemory: CopyFitRefusalMemory = { previousRefusal: null }
      let lastReasons: CarouselCopyFitReason[] = []
      let copyFitStatus: CarouselLayoutMetric['copyFitStatus'] = 'pass'
      // Review round 3, finding 7 — fit reasons the rewrites could not resolve (the shortener and the
      // ENG-866 fallback take them). Meaning reasons never set this: they are review notes.
      let fitUnresolved = false
      const copyShortening: CarouselCopyShortening[] = []
      const droppedFigures: string[] = []
      // ENG-866 — set only when the copy-fit fallback fits a slot: its type floor and how it fitted.
      let fitFloorPx: ComposeSatoriSlideParams['fitFloorPx']
      let copyFitFallback: CarouselCopyFitFallbackResult['fallback'] | undefined
      // ENG-890 (RC1; review round 3, finding 3) — a cover whose words are right and whose box is too
      // small gets ONE rewrite to a shorter headline that still stands alone (the set's text size is
      // kept where possible); only when that fails is it set smaller. Each tried once per slide.
      let triedCoverRewrite = false
      let triedSmallerType = false
      // Review round 3, finding 1 — the operator's own words over their box: set smaller once, and when
      // even the readable minimum cannot hold them, kept whole and flagged. Never cut here.
      let triedOperatorSmaller = false
      // ENG-890 follow-up (PR #1247 review, finding 14) — the cover's caveat cut, tried once, measured in
      // the real box and undone when the shorter headline brings a fit reason (the deck pass's rule).
      let triedCaveatCut = false
      let caveatCutUndo: { headline: string; highlightPhrase: string | undefined; reasons: CarouselCopyFitReason[] } | undefined
      let setSmallerByDesign: CarouselLayoutMetric['setSmallerByDesign']
      const storedJob = typeof storedPolicy.narrative_job === 'string' ? storedPolicy.narrative_job.slice(0, 600) : ''
      const endCardSlide = meaning
        ? isCarouselEndCardSlide({ position: slide.position, styleArchetypeRole: slide.styleArchetypeRole }, meaning)
        : false
      const narrativeJob = storedJob || (endCardSlide ? END_CARD_NARRATIVE_JOB : '')
      const deckTriedReasons = new Set(Array.isArray(storedPolicy.attempted_reasons)
        ? storedPolicy.attempted_reasons.filter((reason): reason is string => typeof reason === 'string')
        : [])
      let metric: Omit<
        CarouselLayoutMetric,
        'position' | 'copyFitStatus' | 'copyFitReasons' | 'copyRewriteAttempts'
      >
      const deadlineClose = () => options.deadlineAt !== undefined
        && Date.now() + RENDER_REWRITE_MIN_REMAINING_MS > options.deadlineAt
      /**
       * Review round 3, finding 1 — the reasons as the render acts on them. Type the design set smaller
       * ON PURPOSE (the cover kept whole, the operator's own words) is not `layout_scaled`; a field that
       * shrank on its own still is. The operator's own words over their word cap or their box are the
       * box's problem — smaller type, else kept whole and flagged — never a rewrite.
       */
      const actionableReasons = (reasons: readonly CarouselCopyFitReason[], scales: Record<LaidOutField, number>) => {
        const byDesign = new Set<LaidOutField>(operatorFields.filter((field): field is LaidOutField => field !== 'secondaryBody'))
        if (setSmallerByDesign === 'cover') byDesign.add('headline')
        const scaled = (['headline', 'body'] as const).filter((field) => scales[field] < 0.94)
        const scaledByDesign = scaled.length > 0 && scaled.every((field) => byDesign.has(field))
        if (scaledByDesign && !setSmallerByDesign) setSmallerByDesign = 'operator_words'
        return reasons.filter((reason) => !(reason === 'layout_scaled' && scaledByDesign)
          && !(reason === 'headline_overfilled' && operatorField('headline'))
          && !(reason === 'body_overfilled' && operatorField('body')))
      }
      /** The metric the ENG-846 block rule reads: the operator's own words kept over their box never withhold the slide. */
      const blockingMetric = () => ({
        ...metric!,
        ...(operatorField('headline') ? { headlineOverflow: false, headlineLines: 0 } : {}),
        ...(operatorField('body') ? { bodyOverflow: false, bodyLines: 0 } : {}),
      })

      let slideBackground = await backgroundBufferFor(slide)
      // ENG-762 (6) — a real photo takes the reference's tint. ENG-765 — so does a generated
      // picture on a deck the operator asked to be photographic, so the fallback sits with its
      // tinted neighbours instead of beside them in full colour.
      let photoTreatment: CarouselPhotoTreatment | undefined
      if (slideBackground && takesReferenceTint(slide.asset.assetType, context.photoPolicy)) {
        const measured = await referenceTreatmentFor(slide)
        if (measured) {
          photoTreatment = measured
          if (measured.type === 'duotone') {
            slideBackground = await applyPhotoTreatment(slideBackground, measured).catch(() => slideBackground)
          }
        }
      }
      const referenceLayout = resolveCarouselReferenceEntry(context.input.styleProfile, slide)?.layout
      const composeParams = () => ({
        slide: {
          headline: slide.headline,
          body: slide.body,
          highlightPhrase: slide.highlightPhrase,
          eyebrow: slide.eyebrow,
          secondaryBody: slide.secondaryBody,
          styleArchetypeRole: slide.styleArchetypeRole,
        },
        archetype: copySlots.archetype,
        headlineSlot: copySlots.headline,
        bodySlot: copySlots.body,
        // ENG-762 — the second text block's own slot; absent on a layout that has none.
        secondaryBodySlot: copySlots.secondaryBody,
        theme: slideTheme,
        width: context.input.width,
        height: context.input.height,
        background: slideBackground,
        logo,
        referenceLayout,
        safeArea: copySlots.safeArea,
        // ENG-845 — no photo credit on the slide: a web-found photo is credited in the caption.
        ...(fitFloorPx ? { fitFloorPx } : {}),
      })
      while (true) {
        const laidOut = await layoutSatoriSlideText(composeParams())
        const rendered = laidOut.metrics
        metric = {
          headingFontLoaded: rendered.uploadedFont !== 'unusable',
          bodyFontLoaded: true,
          bodyBoldFontLoaded: true,
          accentFontLoaded: true,
          headlineSize: rendered.headline?.fontSizePx ?? 0,
          supportingSize: rendered.body?.fontSizePx ?? 0,
          fitScale: Math.min(rendered.headline?.fitScale ?? 1, rendered.body?.fitScale ?? 1),
          headlineAnchorOffset: 0,
          headlineLines: rendered.headline?.lines ?? 0,
          bodyLines: rendered.body?.lines ?? 0,
          headlineOverflow: rendered.headline?.truncated ?? false,
          bodyOverflow: rendered.body?.truncated ?? false,
          slotMetrics: undefined,
          fontsUsed: rendered.fontsUsed,
          uploadedFont: rendered.uploadedFont,
          ...(rendered.catalogFonts ? { catalogFonts: rendered.catalogFonts } : {}),
          colorsUsed: rendered.colorsUsed,
          safeArea: rendered.safeArea,
          safeAreaStatus: rendered.safeArea?.status,
          safeAreaReasonCodes: [
            ...(rendered.safeArea ? carouselSafeAreaReasonCodes(rendered.safeArea) : []),
            // The source footer is fitted before render, so no painted placement can report it.
            // Without this the shortening is invisible to QA. (ENG-416)
            ...(context.sourceLineOverBudgetPositions?.includes(slide.position)
              ? ['source_line_over_budget']
              : []),
          ],
        }

        const siblingSlides = context.input.slides.filter((candidate) => candidate.position !== slide.position)
        const verdict = evaluateCarouselCopyFit(
          slide,
          metric,
          context.input.styleProfile,
          siblingSlides.map((candidate) => candidate.headline),
          meaning,
        )
        lastReasons = actionableReasons(verdict.reasons, {
          headline: rendered.headline?.fitScale ?? 1,
          body: rendered.body?.fitScale ?? 1,
        })
        // ENG-890 follow-up — the caveat cut just measured: kept only when the box raised no fit reason
        // the slide did not already have; else the headline goes back as written and the caveat stays a
        // review note.
        if (caveatCutUndo) {
          const { reasons: beforeCut, ...undo } = caveatCutUndo
          caveatCutUndo = undefined
          if (!acceptsCoverCaveatRepair(slide, beforeCut, lastReasons, meaning)) {
            Object.assign(slide, undo)
            continue
          }
          copyShortening.push('cover_caveat_removed')
          const storedCut = context.carouselCopy.slides?.[index]
          if (storedCut) {
            storedCut.content = { ...(storedCut.content ?? {}), headline: slide.headline, highlight_phrase: slide.highlightPhrase }
          }
        }
        // Review round 3, finding 1 — the operator's own words over their box: ONLY those fields are set
        // smaller; when even the readable minimum cannot hold them they are kept whole at it, and the
        // slide goes to a reviewer. No rewrite, shortener or fallback ever cuts them here.
        const operatorOverflow = fieldsOverflowingTheirBox(copySlots, metric).filter(operatorField)
        if (operatorOverflow.length > 0 && !triedOperatorSmaller) {
          triedOperatorSmaller = true
          const overflow = { headline: operatorOverflow.includes('headline'), body: operatorOverflow.includes('body') }
          const smaller = await fitCarouselCopyWithFallback({
            current: { headline: slide.headline, body: slide.body ?? '', highlightPhrase: slide.highlightPhrase },
            planned: [],
            slots: copySlots,
            overflow,
            onlySmallerType: true,
            layout: async (copy, floor) => {
              const base = composeParams()
              return (await layoutSatoriSlideText({ ...base, slide: { ...base.slide, ...copy }, fitFloorPx: { ...fitFloorPx, ...floor } })).metrics
            },
          })
          if (smaller) {
            fitFloorPx = { ...fitFloorPx, ...smaller.fitFloorPx }
            console.warn(`[html-carousel] slide ${slide.position}: operator words kept, type set smaller to fit the box`)
          } else {
            fitFloorPx = {
              ...fitFloorPx,
              ...Object.fromEntries(operatorOverflow.map((field) => [field, copySlots.safeArea.slots[field].budget.minFontSizePx])),
            }
            copyShortening.push('operator_words_kept_over_box')
            console.warn(`[html-carousel] slide ${slide.position}: operator words do not fit even at the smallest readable size — kept whole, flagged for review`)
          }
          setSmallerByDesign = setSmallerByDesign ?? 'operator_words'
          continue
        }
        if (lastReasons.length === 0) break
        // ENG-890 (RC1; review round 3, finding 3) — the cover's words are right and the box too small.
        // The set's text size is kept where possible: ONE rewrite to a shorter headline that still meets
        // the floor and stands alone; only if that fails is the type set smaller.
        if (!triedSmallerType && coverWordsFitButBoxDoesNot(slide, copySlots, lastReasons, metric)) {
          if (!triedCoverRewrite && rewriteAttempts < 2 && !deadlineClose()) {
            triedCoverRewrite = true
            rewriteAttempts++
            const shorter = await rewriteCarouselCopyRemembering(refusalMemory, {
              slide,
              metric,
              profile: context.input.styleProfile,
              articleTitle: context.articleTitle,
              articleSummary: context.articleSummary,
              reasons: lastReasons,
              siblingSlides,
              ...(meaning ? { meaning, ...(narrativeJob ? { narrativeJob } : {}) } : {}),
              brandVoiceBrief: context.brandVoiceBrief,
              layered: true,
            })
            const shorterStandsAlone = shorter
              && carouselWordCount(shorter.headline) < carouselWordCount(slide.headline)
              && carouselWordCount(shorter.headline) >= copySlots.headline.minWords
              && !evaluateCarouselCopyContract(
                { ...slide, headline: shorter.headline },
                context.input.styleProfile,
                siblingSlides.map((candidate) => candidate.headline),
                meaning,
              ).reasons.some(isCoverMeaningReason)
            if (shorter && shorterStandsAlone) {
              Object.assign(slide, { headline: shorter.headline, highlightPhrase: shorter.highlightPhrase })
              const storedSlide = context.carouselCopy.slides?.[index]
              if (storedSlide) {
                storedSlide.content = { ...(storedSlide.content ?? {}), headline: shorter.headline, highlight_phrase: shorter.highlightPhrase }
              }
              continue
            }
          }
          triedSmallerType = true
          const smaller = await fitCarouselCopyWithFallback({
            current: { headline: slide.headline, body: slide.body ?? '', highlightPhrase: slide.highlightPhrase },
            planned: [],
            slots: copySlots,
            overflow: { headline: true, body: false },
            onlySmallerType: true,
            layout: async (copy, floor) => {
              const base = composeParams()
              return (await layoutSatoriSlideText({ ...base, slide: { ...base.slide, ...copy }, fitFloorPx: floor })).metrics
            },
          })
          if (smaller) {
            fitFloorPx = { ...fitFloorPx, ...smaller.fitFloorPx }
            setSmallerByDesign = 'cover'
            console.warn(`[html-carousel] slide ${slide.position}: cover words kept, type set smaller to fit the box`)
            continue
          }
        }
        // ENG-890 review, findings 14 and 11 (round 2, findings 4 and 11) — a fit reason the real box
        // measured gets its rewrites (two per slide, as before ENG-890). A meaning reason the deck pass
        // already tried and could not fix is not paid for again, and meaning-only rewrites are capped
        // per deck. No rewrite starts too close to the deadline.
        const fitRewrite = lastReasons.some((reason) => !isCarouselMeaningReason(reason))
        const meaningRewrite = !fitRewrite
          && lastReasons.some((reason) => !deckTriedReasons.has(reason))
          && meaningRewritesUsed < RENDER_MEANING_REWRITES_PER_DECK
        if (rewriteAttempts >= 2 || (!fitRewrite && !meaningRewrite) || deadlineClose()) {
          // ENG-890 follow-up (PR #1247 review, finding 14) — no rewrite left and the cover is still
          // built on a caveat: its claims without the caveat clause, measured in the box on the next
          // pass (and undone there if they do not fit it). The same cut the deck pass makes.
          if (!fitRewrite && !triedCaveatCut && coverHeadlineIsCaveat(slide, lastReasons, meaning)) {
            triedCaveatCut = true
            const cut = coverCaveatCut(slide, lastReasons, meaning)
            if (cut) {
              caveatCutUndo = { headline: slide.headline, highlightPhrase: slide.highlightPhrase, reasons: [...lastReasons] }
              Object.assign(slide, cut)
              continue
            }
          }
          // Review round 3, finding 7 — meaning reasons alone are review notes: the slide passes. A fit
          // reason left standing goes to the shortener and the ENG-866 fallback below; the slide is
          // `rewrite_failed` only when a rewrite was actually made.
          if (fitRewrite) {
            fitUnresolved = true
            copyFitStatus = hasHardCarouselCopyFailure(carouselCopyBlockingReasons(slide, lastReasons), blockingMetric(), {
              headlineMaxLines: copySlots.headline.maxLines,
              bodyMaxLines: copySlots.body.maxLines,
            })
              ? 'blocked'
              : rewriteAttempts > 0 ? 'rewrite_failed' : 'pass'
          }
          break
        }
        rewriteAttempts++
        if (!fitRewrite) meaningRewritesUsed++
        const rewritten = await rewriteCarouselCopyRemembering(refusalMemory, {
          slide,
          metric,
          profile: context.input.styleProfile,
          articleTitle: context.articleTitle,
          articleSummary: context.articleSummary,
          ...(context.articleGrounding ? { groundingText: context.articleGrounding } : {}),
          reasons: lastReasons,
          siblingSlides,
          // ENG-890 — the same meaning policy; a cover that does not stand alone gets a new headline.
          ...(meaning
            ? {
                meaning,
                ...(narrativeJob ? { narrativeJob } : {}),
                // ENG-890 follow-up — and so does a cover built on a caveat (the deck pass's rule).
                ...(slide.position === 1 && (lastReasons.some(isCoverMeaningReason) || coverHeadlineIsCaveat(slide, lastReasons, meaning))
                  ? { freshCoverHeadline: true }
                  : {}),
              }
            : {}),
          // ENG-481 round 2 — the fit pass keeps the brand's voice (the brief loaded with the
          // rest of this render's identity), instead of flattening what the copy pass wrote.
          brandVoiceBrief: context.brandVoiceBrief,
          // ENG-866 — measured in the real box: a narrow headline's longest word is stated too.
          layered: true,
        })
        if (!rewritten) continue
        const { droppedFigures: rewriteDropped, ...rewrittenCopy } = rewritten
        // PR #1254 review, finding 6 — the deck pass's rule for a rewrite made while the final story
        // slide ends without its takeaway (`closingTakeawayRepairRefusal`), its refusal told to the next
        // attempt. What it was asked to fix is what the box measured plus what the contract judges.
        if (lastReasons.includes('ending_without_takeaway')) {
          const siblingHeadlines = siblingSlides.map((candidate) => candidate.headline)
          const before = [...new Set([...lastReasons, ...evaluateCarouselCopyContract(slide, context.input.styleProfile, siblingHeadlines, meaning).reasons])]
          const after = evaluateCarouselCopyContract({ ...slide, ...rewrittenCopy }, context.input.styleProfile, siblingHeadlines, meaning).reasons
          const refusal = closingTakeawayRepairRefusal(before, after)
          if (refusal) {
            refusalMemory.previousRefusal = refusal
            continue
          }
        }
        if (rewriteDropped?.length) {
          droppedFigures.push(...rewriteDropped)
          if (!copyShortening.includes('figures_dropped_for_fit')) copyShortening.push('figures_dropped_for_fit')
        }
        Object.assign(slide, rewrittenCopy)
        const storedSlide = context.carouselCopy.slides?.[index]
        if (storedSlide) {
          storedSlide.content = {
            ...(storedSlide.content ?? {}),
            headline: rewritten.headline,
            body: rewritten.body,
            highlight_phrase: rewritten.highlightPhrase,
          }
        }
      }

      // Re-measure the slide as it now stands (after the shortener or the ENG-866 fallback changed
      // its copy), and re-judge it against the same contract.
      const remeasure = async () => {
        const remeasured = (await layoutSatoriSlideText(composeParams())).metrics
        metric = {
          ...metric!,
          headlineSize: remeasured.headline?.fontSizePx ?? 0,
          supportingSize: remeasured.body?.fontSizePx ?? 0,
          fitScale: Math.min(remeasured.headline?.fitScale ?? 1, remeasured.body?.fitScale ?? 1),
          headlineLines: remeasured.headline?.lines ?? 0,
          bodyLines: remeasured.body?.lines ?? 0,
          headlineOverflow: remeasured.headline?.truncated ?? false,
          bodyOverflow: remeasured.body?.truncated ?? false,
          colorsUsed: remeasured.colorsUsed,
          safeArea: remeasured.safeArea,
          safeAreaStatus: remeasured.safeArea?.status,
          safeAreaReasonCodes: [
            ...(remeasured.safeArea ? carouselSafeAreaReasonCodes(remeasured.safeArea) : []),
            ...(context.sourceLineOverBudgetPositions?.includes(slide.position) ? ['source_line_over_budget'] : []),
          ],
        }
        const siblingHeadlines = context.input.slides
          .filter((candidate) => candidate.position !== slide.position)
          .map((candidate) => candidate.headline)
        const reasons = evaluateCarouselCopyFit(slide, metric, context.input.styleProfile, siblingHeadlines, meaning).reasons
        lastReasons = actionableReasons(reasons, {
          headline: remeasured.headline?.fitScale ?? 1,
          body: remeasured.body?.fitScale ?? 1,
        })
      }
      const requiredSlotEmpty = () => carouselCopyBlockingReasons(slide, lastReasons)
        .some((reason) => reason === 'headline_required' || reason === 'body_required')
      const storeSlideCopy = () => {
        const stored = context.carouselCopy.slides?.[index]
        if (stored) {
          stored.content = {
            ...(stored.content ?? {}),
            headline: slide.headline,
            body: slide.body,
            highlight_phrase: slide.highlightPhrase,
          }
        }
      }
      // Review round 3, finding 7 — `rewrite_failed` says a rewrite was made and failed; none made, none failed.
      const unresolvedStatus = (): CarouselLayoutMetric['copyFitStatus'] => (rewriteAttempts > 0 ? 'rewrite_failed' : 'pass')

      // ENG-760 — shorten to fit, never drop (Andre, 20 Sept). Two rewrites could not satisfy the
      // slot (or left it overfilled): the deterministic shortener takes the last hand, the slide is
      // re-measured once, and it SHIPS as needs-review with every cut named. Staging abdf5a9f lost
      // its cover to a 10-word headline against a 6-word cap; 42609de9 shipped a 6-line body off
      // the slot. Only a slot with nothing to shorten (a required headline that is empty) stays blocked.
      // Review round 3, finding 1 — never the operator's own words.
      if (fitUnresolved && lastReasons.some((reason) => SHORTENABLE_COPY_REASONS.has(reason))) {
        // PR #1254 review, finding 7 — the final story slide keeps its takeaway (with what it rests on).
        const shortened = shortenCarouselCopyToFit(slide, copySlots, { headline: operatorField('headline'), body: operatorField('body'), takeaway: finalStorySlide })
        if (shortened.changes.length > 0) {
          Object.assign(slide, { headline: shortened.headline, body: shortened.body, highlightPhrase: shortened.highlightPhrase })
          for (const change of shortened.changes) if (!copyShortening.includes(change)) copyShortening.push(change)
          droppedFigures.push(...shortened.droppedFigures.filter((figure) => !droppedFigures.includes(figure)))
          storeSlideCopy()
          await remeasure()
          // A required slot that is still empty after the cut is the one case that stays withheld.
          copyFitStatus = requiredSlotEmpty() ? 'blocked' : unresolvedStatus()
          console.warn(`[html-carousel] slide ${slide.position} shortened to fit: ${shortened.changes.join(', ')}${shortened.droppedFigures.length ? ` (figures dropped: ${shortened.droppedFigures.join(', ')})` : ''}`)
        }
      }

      // ENG-866 — never drop, or clip, a slot for overflow while the slide's own words can fit.
      // Production `bbc11a3e` (28 Sept): the cover's "Paramount wins" was inside its 3-word,
      // 18-character caps, but "Paramount" alone is wider than the 349px box at 88px; the compositor
      // shrinks only for line count, so it was clipped, two rewrites met the same box, the shortener
      // had nothing over the cap to cut, and the cover was withheld. The fallback tries the slot's own
      // copy set smaller (never below its readable minimum), the planned copy, the writer's highlight
      // phrase, then leading words — the first that lays out unclipped ships, flagged for review.
      // Nothing fits → the slide keeps today's outcome, and the chat says which slide and why.
      // Review round 3, finding 1 — the operator's own words are not the fallback's to replace.
      const fallbackOverflow = {
        headline: Boolean(metric!.headlineOverflow) && !operatorField('headline'),
        body: Boolean(metric!.bodyOverflow) && !operatorField('body'),
      }
      if (fitUnresolved && (fallbackOverflow.headline || fallbackOverflow.body) && !requiredSlotEmpty()) {
        const fitted = await fitCarouselCopyWithFallback({
          current: { headline: slide.headline, body: slide.body ?? '', highlightPhrase: slide.highlightPhrase },
          planned: plannedCopy,
          slots: copySlots,
          overflow: fallbackOverflow,
          // ENG-2353 — a required body left out would block the slide anyway, without the writer's words.
          bodyLastResort: copySlots.body.presence === 'required' ? 'cut' : 'leave_out',
          language: meaning?.language,
          layout: async (copy, floor) => {
            const base = composeParams()
            return (await layoutSatoriSlideText({ ...base, slide: { ...base.slide, ...copy }, fitFloorPx: { ...fitFloorPx, ...floor } })).metrics
          },
        })
        if (fitted) {
          Object.assign(slide, fitted.copy)
          fitFloorPx = { ...fitFloorPx, ...fitted.fitFloorPx }
          copyFitFallback = fitted.fallback
          storeSlideCopy()
          await remeasure()
          const overflowing = blockingMetric()
          copyFitStatus = requiredSlotEmpty() || overflowing.headlineOverflow || overflowing.bodyOverflow ? 'blocked' : unresolvedStatus()
          console.warn(`[html-carousel] slide ${slide.position} copy-fit fallback: ${Object.entries(fitted.fallback).map(([slot, how]) => `${slot}=${how}`).join(', ')}`)
        } else {
          console.warn(`[html-carousel] slide ${slide.position}: no fallback copy fits its box even at the smallest readable size`)
        }
      }

      // Review round 3, findings 7 and 8 — what the reviewer is told: meaning reasons still standing
      // (notes, never a block), and the deck pass's own codes this render does not re-judge (the
      // operator's unsupported claim), merged in rather than replaced.
      const meaningNotes = lastReasons.filter(isCarouselMeaningReason)
      const deckOnlyCodes = Array.isArray(storedPolicy.reason_codes)
        ? storedPolicy.reason_codes.filter((code): code is string => typeof code === 'string' && DECK_PASS_ONLY_REASON_CODES.has(code))
        : []
      const copyReviewNotes = [...new Set<string>([...meaningNotes, ...deckOnlyCodes])]
      const storedSlide = context.carouselCopy.slides?.[index]
      if (storedSlide) {
        // This render's own notes replace the deck pass's: a meaning reason it no longer sees is gone.
        const earlierPolicy: Record<string, unknown> = { ...(storedSlide.copy_policy ?? {}) }
        delete earlierPolicy.meaning_notes
        // PR #1254 review, round 2 finding 14 — this render's own cut figures replace the last render's.
        delete earlierPolicy.render_dropped_figures
        storedSlide.copy_policy = {
          ...earlierPolicy,
          version: 1,
          status: copyFitStatus === 'blocked'
            ? 'blocked'
            : copyFitStatus === 'rewrite_failed' || fitUnresolved || copyShortening.includes('operator_words_kept_over_box')
              ? 'needs_review'
              : 'pass',
          contract_source: copySlots.source,
          archetype_id: copySlots.archetype.id,
          archetype_role: copySlots.archetype.role,
          reason_codes: [...new Set<string>([...lastReasons, ...deckOnlyCodes])],
          rewrite_attempts: rewriteAttempts,
          ...(meaningNotes.length > 0 ? { meaning_notes: meaningNotes } : {}),
          // Round 2, finding 14 — the figures THIS render cut, beside the deck pass's `dropped_figures`.
          ...(droppedFigures.length > 0 ? { render_dropped_figures: [...droppedFigures] } : {}),
          // ENG-866 — the slot(s) the copy-fit fallback fitted, and how; the reviewer sees it.
          ...(copyFitFallback ? { copy_fit_fallback: copyFitFallback } : {}),
          // ENG-890 review round 2, finding 12 — information for the reviewer, not a fallback.
          ...(setSmallerByDesign === 'cover' ? { cover_set_smaller: true } : {}),
          ...(setSmallerByDesign === 'operator_words' ? { operator_words_set_smaller: true } : {}),
          ...(copyShortening.includes('operator_words_kept_over_box') ? { operator_words_kept_over_box: true } : {}),
          headline: {
            presence: copySlots.headline.presence,
            text_mode: resolveCarouselTextMode('headline', copySlots.archetype.role, copySlots.headline, finalStorySlide),
            min_words: copySlots.headline.minWords,
            max_words: copySlots.headline.maxWords,
            target_lines: copySlots.headline.targetLines,
            max_lines: copySlots.headline.maxLines,
          },
          body: {
            presence: copySlots.body.presence,
            text_mode: resolveCarouselTextMode('body', copySlots.archetype.role, copySlots.body, finalStorySlide),
            min_words: copySlots.body.minWords,
            max_words: copySlots.body.maxWords,
            target_lines: copySlots.body.targetLines,
            max_lines: copySlots.body.maxLines,
          },
        }
        // ENG-988 review, round 1 finding 4 — this render may have rewritten the cover again (a shorter
        // headline, the shortener, the leading-words fallback) and dropped what the deck pass named. Its
        // scope is re-read on the cover this render ships, so the piece never says "narrowed" over a
        // broad cover, nor keeps a note a rewrite here made untrue.
        const coverScope = index === 0
          ? coverScopeAfterRender(
            earlierPolicy.cover_scope,
            slide.headline,
            // Round 2, findings 2 and 4 — the slides and article the deck pass read: the writer's copy
            // (`source_content`) and the grounding article.
            (context.carouselCopy.slides ?? []).filter((_, other) => other !== index).map((other) => {
              const copy = other.source_content ?? other.content ?? {}
              return [copy.headline, copy.body, copy.secondary_body].filter((value): value is string => typeof value === 'string').join('\n')
            }),
            `${context.articleTitle}\n${context.articleGrounding ?? context.articleSummary}`,
          )
          : null
        if (coverScope) {
          const policy = storedSlide.copy_policy
          const codes = Array.isArray(policy.reason_codes) ? policy.reason_codes as string[] : []
          const notes = Array.isArray(policy.meaning_notes) ? policy.meaning_notes as string[] : []
          policy.cover_scope = coverScope.record
          policy.reason_codes = coverScope.broad ? [...new Set([...codes, 'cover_overgeneralises'])] : codes.filter((code) => code !== 'cover_overgeneralises')
          const keptNotes = coverScope.broad ? [...new Set([...notes, 'cover_overgeneralises'])] : notes.filter((code) => code !== 'cover_overgeneralises')
          if (keptNotes.length > 0) policy.meaning_notes = keptNotes
          else delete policy.meaning_notes
        }
      }

      layoutMetrics[index] = {
        position: slide.position,
        ...metric!,
        copyFitStatus,
        copyFitReasons: lastReasons,
        copyRewriteAttempts: rewriteAttempts,
        ...(copyShortening.length > 0 ? { copyShortening } : {}),
        ...(droppedFigures.length > 0 ? { droppedFigures } : {}),
        ...(copyFitFallback ? { copyFitFallback } : {}),
        ...(setSmallerByDesign ? { setSmallerByDesign } : {}),
        ...(copyReviewNotes.length > 0 ? { copyReviewNotes } : {}),
        ...(photoTreatment ? { photoTreatment } : {}),
      }
      if (copyFitStatus === 'blocked') {
        await saveSlideUrls(context, urls, serviceClient, layoutMetrics.filter(Boolean), 'rendering')
        continue
      }
      // ENG-2219 — never a headline drawn past its box onto what is under it.
      const cleared = await headlineClearOfCrossings({
        slots: copySlots,
        slide,
        deadlineAt: options.deadlineAt,
        composeOn: (on, headlineFloorPx) => ({
          ...composeParams(),
          archetype: on.archetype, headlineSlot: on.headline, bodySlot: on.body, secondaryBodySlot: on.secondaryBody, safeArea: on.safeArea,
          ...(headlineFloorPx ? { fitFloorPx: { ...fitFloorPx, headline: headlineFloorPx } } : {}),
        }),
      }).catch((error) => {
        console.warn(`[html-carousel] slide ${slide.position}: headline left as it was drawn:`, error instanceof Error ? error.message : error)
        return null
      })
      const compose = withHeadlineScale(await composeSatoriCarouselSlide(cleared?.compose ?? composeParams()), cleared?.record)
      layoutMetrics[index] = {
        ...layoutMetrics[index],
        ...(cleared ? { headlineClear: cleared.record } : {}),
        ...(cleared?.compose
          ? {
              headlineSize: compose.metrics.headline?.fontSizePx ?? layoutMetrics[index].headlineSize,
              headlineLines: compose.metrics.headline?.lines ?? layoutMetrics[index].headlineLines,
              fitScale: Math.min(compose.metrics.headline?.fitScale ?? 1, compose.metrics.body?.fitScale ?? 1),
              safeArea: compose.metrics.safeArea,
              safeAreaStatus: compose.metrics.safeArea?.status,
              safeAreaReasonCodes: [
                ...(compose.metrics.safeArea ? carouselSafeAreaReasonCodes(compose.metrics.safeArea) : []),
                ...(context.sourceLineOverBudgetPositions?.includes(slide.position) ? ['source_line_over_budget'] : []),
              ],
            }
          : {}),
        fontsUsed: compose.metrics.fontsUsed,
        uploadedFont: compose.metrics.uploadedFont,
        ...(compose.metrics.catalogFonts ? { catalogFonts: compose.metrics.catalogFonts } : {}),
        colorsUsed: compose.metrics.colorsUsed,
        // ENG-759 — which slots needed a panel behind them; the QA snapshot turns it into a review note.
        legibilityPanels: [
          ...(compose.metrics.colorsUsed.headlinePanel ? ['headline'] : []),
          ...(compose.metrics.colorsUsed.bodyPanel ? ['body'] : []),
          ...(compose.metrics.colorsUsed.secondaryBodyPanel ? ['secondary_body'] : []),
        ],
        // ENG-857 — the second block moved clear of the headline, and any overlap left over.
        ...(compose.metrics.secondaryBody?.shiftedPx ? { secondaryBodyShiftPx: compose.metrics.secondaryBody.shiftedPx } : {}),
        // ENG-2413 — the second block ended on "…": the QA snapshot puts it in front of a reviewer.
        ...(compose.metrics.secondaryBody?.truncated ? { secondaryBodyShortened: true } : {}),
        ...(compose.metrics.textOverlap ? { textOverlap: true } : {}),
        ...(compose.metrics.undrawableScript ? { undrawableScript: true } : {}),
        ...(compose.metrics.logo
          ? {
              logoStamp: {
                box: compose.metrics.logo.box,
                alignX: compose.metrics.logo.alignX,
                alignY: compose.metrics.logo.alignY,
                movedOffText: compose.metrics.logo.movedOffText,
                ...(compose.metrics.logoBackingPlate ? { backingPlate: compose.metrics.logoBackingPlate } : {}),
              },
            }
          : {}),
      }
      const stamp = Date.now()
      // U4 contract: persist the CLEAN background beside the composite so the Canva export ships a
      // text-free media layer instead of the flattened fallback. Best-effort — a bg upload failure
      // degrades the export, never the render.
      const bgPath = `Graphic/${runId}/html-slide-${index + 1}-bg-${stamp}.png`
      const { error: bgError } = await serviceClient.storage.from('A47').upload(bgPath, compose.background, {
        contentType: 'image/png',
        upsert: true,
      })
      if (bgError) console.warn(`[html-carousel] slide ${index + 1} clean-bg upload failed:`, bgError.message)
      else layoutMetrics[index].backgroundUrl = serviceClient.storage.from('A47').getPublicUrl(bgPath).data.publicUrl
      // ENG-2231 — a likeness shown on this slide (photo-real or drawn: a "drawn" one can still come out
      // photo-real) gets its "AI-generated image" label, clear of its words and logo; a label that could not be
      // drawn is on the slide's record for the reviewer.
      // The Satori composer always places a resolved picture (only the deck-template composer can drop one).
      // ENG-2431 — a likeness, or a photo-style AI picture: either reads as a real photo, so it is labelled.
      const likenessLabel = likenessLabelApplies({ resolvedImageUrl: slide.resolvedImageUrl, personLikeness: slide.asset.personLikeness })
        || photoStyleLabelApplies({ resolvedImageUrl: slide.resolvedImageUrl, asset: slide.asset })
        ? await stampAiImageLabel(compose.composite, {
            avoid: composedSlideLabelAvoid({
              width: context.input.width,
              height: context.input.height,
              textItems: compose.textItems,
              logoBox: compose.metrics?.logo?.box,
            }),
          })
        : null
      if (likenessLabel && !likenessLabel.stamped) {
        slide.asset = { ...slide.asset, reasonCodes: Array.from(new Set([...(slide.asset.reasonCodes ?? []), AI_IMAGE_LABEL_FAILED_CODE])) }
      }
      const png = likenessLabel?.png ?? compose.composite
      const path = `Graphic/${runId}/html-slide-${index + 1}-${stamp}.png`
      const { error } = await serviceClient.storage.from('A47').upload(path, png, {
        contentType: 'image/png',
        upsert: true,
      })
      if (error) throw new Error(`slide ${index + 1} upload failed: ${error.message}`)
      urls[index] = serviceClient.storage.from('A47').getPublicUrl(path).data.publicUrl
      await saveSlideUrls(context, urls, serviceClient, layoutMetrics.filter(Boolean), 'rendering')
    }
    qaSnapshot = await saveSlideUrls(
      context,
      urls,
      serviceClient,
      layoutMetrics.filter(Boolean),
      'complete',
    )
  } catch (error) {
    try {
      await saveSlideUrls(context, urls, serviceClient, layoutMetrics.filter(Boolean), 'failed')
    } catch (snapshotError) {
      console.error('[html-carousel] failed to persist render failure snapshot:', snapshotError)
    }
    throw error
  }

  try {
    await onContentEdited(serviceClient, context.input.contentOutputId, null)
  } catch (error) {
    console.error('[html-carousel] compliance onContentEdited failed:', error)
  }

  const ok = urls.some(Boolean)
  return {
    ok,
    rendered: urls.filter(Boolean).length,
    total: urls.length,
    layoutMetrics: layoutMetrics.filter(Boolean),
    ...(context.noIllustrationsLessonIds?.length ? { noIllustrationsLessonIds: context.noIllustrationsLessonIds } : {}),
    // POSITION-ALIGNED, gaps included. A slide whose copy is `blocked` never sets `urls[index]`, so
    // compacting here silently renumbered everything after it: `regenerate-slide` returns
    // `imageUrls[slideIndex]` and the panel maps `imageUrls[index]` onto its items, so a 5-slide
    // carousel withholding slide 2 showed slide 3's image AS slide 2 while the per-slide
    // `content.image_url` stayed right — screen and database disagreeing.
    //
    // The DB column is the opposite contract on purpose: `generated_image_urls` stays COMPACTED
    // above, because the publish surfaces iterate it to upload files and a '' would break them.
    imageUrls: urls,
    qa: qaSnapshot ? summarizeCarouselQa(qaSnapshot) : undefined,
    qaSnapshot,
    error: ok
      ? undefined
      : qaSnapshot?.safeSummary ?? 'No carousel slides could be rendered safely',
    decisions: carouselRenderDecisions(context.input.slides),
  }
}

/** The per-slide picture decision the variant records as `render_metadata.decisions`. */
export function carouselRenderDecisions(
  slides: readonly Pick<CarouselRenderSlide, 'position' | 'asset'>[],
): NonNullable<RenderHtmlCarouselResult['decisions']> {
  return slides.map((slide) => ({
    position: slide.position,
    assetType: slide.asset.assetType,
    reasonCode: slide.asset.reasonCode,
    sourceUrl: slide.asset.sourceUrl,
    // ENG-845 — the photo's credit rides the variant record; the caption prints a web photo's.
    ...(slide.asset.credit ? { credit: slide.asset.credit } : {}),
    // ENG-856 — the codes that say WHY, e.g. `no_real_photo_text_only` on a text-only slide.
    ...(slide.asset.reasonCodes?.length ? { reasonCodes: slide.asset.reasonCodes } : {}),
  }))
}
