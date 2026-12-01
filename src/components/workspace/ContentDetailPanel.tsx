'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, Download, Layers3, Loader2, Move, Pencil, RefreshCw, Settings2, Sparkles } from 'lucide-react'
import { ReviewChecksNotice, type LessonCheckDetail } from '@/components/workspace/ReviewChecksNotice'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { PhoneDecisionBar } from './PhoneDecisionBar'
import { PieceDecisionRow } from './PieceDecisionRow'
import { CaptionBlock, LostCaptionDraft, useCaptionEditor, type CaptionEditor } from './caption-editor'
import { PieceSources } from './PieceSources'
import { SlideshowButton } from './SlideshowButton'
import { VideoCarouselButton } from './VideoCarouselButton'
import { StyledVideoReview } from './StyledVideoReview'
import { ShowcaseStableVideo } from '@/components/dashboard/ShowcaseStableVideo'
import { isMadeVideoKind, isStyledVideoContent, isVideoCarouselContent } from '@/lib/content/agent-media-kinds'
import { PieceBrandClaims } from './PieceBrandClaims'
import type { PieceBrandClaims as PieceBrandClaimsData } from '@/lib/content/brand-claims-review'
import { PieceChatLinks } from './PieceChatLinks'
import { ContentLog } from './client-view/ContentLog'
import { FeedbackTranscript } from './client-view/FeedbackTranscript'
import { versionPageLinks, type ContentLogEntry } from '@/lib/content/content-log'
import type { PieceChatLinks as PieceChatLinksData } from '@/lib/content/piece-chat-link'
import type { ReviewSource, SlidePhotoReason } from '@/lib/content/piece-review-sources'
import { AI_IMAGE_LABEL_FAILED_CODE, AI_PERSON_LIKENESS_REFUSED_CODE, PERSON_CHECK_CODES, PICTURE_NOTE_PERSON_UNCONFIRMED_CODE, PICTURE_PERSON_UNDECIDED_CODE } from '@/lib/content/no-photo-picture-subject'
import { canShowRetract } from '@/lib/compliance/retract-eligibility'
import { reviewAffordances } from './review-affordances'
import { phoneExcerpt, PHONE_EXCERPT_PARAGRAPHS } from '@/lib/content/phone-excerpt'
import { openPieceHref } from './open-piece-param'
import { RichText } from '@/components/content-display/RichText'
import { CopyArticleButton } from '@/components/content-display/CopyArticleButton'
import { DownloadDocxButton } from '@/components/content-display/DownloadDocxButton'
import { downloadFile } from '@/components/ai-videos/utils'
import { replaceArticleBody, resolveArticleBody } from '@/lib/content/article-body'
import {
  ARTICLE_PICTURES_APPROVE_WAIT,
  ARTICLE_PICTURES_EXPORT_WAIT,
  articlePicturesPending,
} from '@/lib/content/article-pictures-state'
import type {
  CarouselQaSnapshot,
  CarouselQaStatus,
  CarouselQaSummary,
} from '@/lib/content/carousel-qa-snapshot'
import {
  deriveFeedRenderState,
  resolveVisibleCarouselSlideImage,
  type FeedRenderRunFacts,
  type FeedRenderStatus,
} from '@/lib/content/feed-image-status'
import {
  carouselStyleContractTitle,
  readCarouselStyleContract,
  type CarouselStyleContract,
} from '@/lib/content/carousel-style-contract'
import type {
  CarouselRenderVariant,
  StoredCarouselRenderMethod,
} from '@/lib/content/carousel-render-variants'
import {
  CAROUSEL_AI_IMAGE_MODEL_OPTIONS,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiAvailabilityFallbackNote,
  carouselAiImageModelLabel,
  isCarouselAiImageModel,
  type CarouselAiReferenceMode,
  type CarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'
import {
  DEFAULT_CAROUSEL_TYPOGRAPHY_MODE,
  carouselTypographyModeLabel,
  type CarouselTypographyMode,
} from '@/lib/content/carousel-typography-mode'
import type { CarouselTypographyResolution } from '@/lib/content/carousel-typography-resolution'
import { DEFAULT_CAROUSEL_RENDER_METHOD } from '@/lib/content/format-intent'
import { variantCanvasAspect } from '@/lib/content/variant-canvas'
import {
  readSlideEditApply,
  SLIDE_EDIT_QUEUED_EVENT,
  slideEditReadyCopy,
  type SlideEditApply,
  type SlideEditQueuedDetail,
  failedEditCopy,
  UNKNOWN_EDIT_COPY,
} from '@/lib/content/slide-edit-card'
import {
  CAROUSEL_EXPORT_BLOCKING_ISSUES,
  type CarouselExportSlideIssue,
  type CarouselExportSlideIssues,
} from '@/lib/content/carousel-export-slide-issues'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { guidelineCheckNeverRan } from '@/lib/content/guideline-verdict'
import { nameClaims, ownCopyFiguresOnSlides, readClaimList, readOwnCopyClaims } from '@/lib/content/own-copy-claims'
import { LayerDecompositionPanel } from '@/components/ai-images/LayerDecompositionPanel'
import { SlideLayerEditor } from '@/components/workspace/SlideLayerEditor'
import { CarouselSeedreamCanvaPanel } from './CarouselSeedreamCanvaPanel'
import {
  SeedreamTargetedEditDialog,
  type SeedreamTargetedEditJob,
  type SeedreamTargetedEditRequest,
} from '@/components/image-edit/SeedreamTargetedEditDialog'
import { currentSignedLinks, keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'
import { PieceStyleBlock, styleSwitchVersions } from './PieceStyleBlock'
import { renderInFlight } from '@/lib/content/render-in-flight'
import { CarouselFixSlides, type SlideSwapAsk } from './CarouselFixSlides'

// The Tiptap/ProseMirror editor stack (~167KB gzip) is only reachable behind the Edit toggle, so
// code-split it out of the workspace bundle — it loads on first edit, not on every panel open.
// ssr:false must live in a client component (Next 16); mirrors StoryStudioWorkspace's canvas.
const TextArticleEditor = dynamic(
  () => import('@/components/content-display/TextArticleEditor').then((m) => m.TextArticleEditor),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[280px] items-center justify-center rounded-xl border border-border bg-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    ),
  },
)

/**
 * How often the open piece re-reads itself while its render is live (ENG-475 / ENG-623).
 *
 * ENG-848 — 5 s, down from 15 s: the operator who opened a piece mid-render is watching it, and
 * the finished slides are in the database the moment the render completes. Still slower than the
 * feed's 3 s rendering cadence, because `/detail` is a heavier read than the narrow image-status
 * question, and it runs only for the one open piece and only while its state is `rendering`.
 */
export const DETAIL_RENDER_POLL_MS = 5_000

function imageDownloadEndpoint(
  contentId: string,
  kind: 'hero' | 'carousel',
  options: { position?: number; variantId?: string } = {},
): string {
  const params = new URLSearchParams({ kind })
  if (options.position !== undefined) params.set('position', String(options.position))
  if (options.variantId) params.set('variantId', options.variantId)
  return `/api/content-feed/${encodeURIComponent(contentId)}/images/download?${params.toString()}`
}

function carouselZipEndpoint(contentId: string, variantId?: string): string {
  const params = new URLSearchParams()
  if (variantId) params.set('variantId', variantId)
  const query = params.toString()
  return `/api/content-feed/${encodeURIComponent(contentId)}/images/download-all${query ? `?${query}` : ''}`
}

function responseFilename(response: Response, fallback: string): string {
  const disposition = response.headers.get('content-disposition') ?? ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
  const quoted = /filename="([^"]+)"/i.exec(disposition)?.[1]
  let filename = quoted ?? fallback
  if (encoded) {
    try {
      filename = decodeURIComponent(encoded)
    } catch {
      filename = fallback
    }
  }
  return filename.replace(/[\\/]/g, '-')
}

function imageDownloadErrorMessage(response: Response, body: unknown): string {
  if (response.status === 401 || response.status === 403) {
    return 'You do not have access to this image.'
  }
  if (response.status === 404) {
    return 'The original image is no longer available.'
  }
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    return body.error
  }
  return 'The download could not be prepared.'
}

function ContentImageDownloadButton({
  endpoint,
  label,
  ariaLabel,
  disabled = false,
  className,
}: {
  endpoint: string
  label: string
  ariaLabel?: string
  disabled?: boolean
  className?: string
}) {
  const [downloading, setDownloading] = useState(false)

  async function download() {
    setDownloading(true)
    try {
      const response = await fetch(endpoint, { headers: { Accept: 'application/octet-stream' } })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(imageDownloadErrorMessage(response, body))
      }

      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = responseFilename(response, label.toLowerCase().replaceAll(' ', '-'))
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
      toast.success(`${label} started`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The download could not be prepared.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={cn('h-8 type-micro', className)}
      aria-label={ariaLabel}
      disabled={disabled || downloading}
      onClick={download}
    >
      {downloading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Download className="mr-1 h-3 w-3" />}
      {downloading ? 'Downloading…' : label}
    </Button>
  )
}

/**
 * The open piece's render state, from the SAME derivation the feed uses.
 *
 * `renderVariants` is already on the detail payload, and the route synthesises a legacy variant for
 * a pre-table row that has images — so a legacy piece reads `ready` here rather than `unknown`, and
 * nothing polls for a render that finished long ago.
 */
function readDetailRenderState(detail: ContentDetail): FeedRenderStatus {
  return deriveFeedRenderState(
    (detail.renderVariants ?? []).map((variant) => ({
      status: variant.status,
      imageCount: variant.imageUrls?.length ?? 0,
      isSelected: variant.isSelected === true,
    })),
    detail.carouselCopy?.slides?.length ?? null,
    detail.renderRun ?? null,
    detail.generatedImageUrls?.length ?? 0,
  )
}

/**
 * ENG-1561 — offer the switch menu only where ENG-1547 will repaint: a painted image carousel (not a
 * Graphic, a video carousel or a photo-layout deck), with no render in flight. A switch queued during
 * the first paint would take the half-painted version as its "previous" one and race it.
 */
function canSwitchStyle(detail: ContentDetail): boolean {
  if (detail.formatName === 'Graphic') return false
  if (isMadeVideoKind((detail.content as { kind?: unknown } | null)?.kind)) return false
  const variants = detail.renderVariants ?? []
  if (variants.find((variant) => variant.isSelected)?.method === 'html_css') return false
  return !variants.some((variant) => renderInFlight(variant.status, variant.updatedAt))
}

/**
 * ENG-2325 — the caption can be edited here: a carousel's or single graphic's own caption (a made video
 * keeps its caption elsewhere), by someone who reviews this client, until the piece is posted. The server
 * decides again on save.
 */
function canEditCaption(detail: ContentDetail, canReview: boolean, viewOnly: boolean): boolean {
  if (!canReview || viewOnly) return false
  if (!detail.carouselCopy || detail.videoUrl || detail.videoCarousel || isStyledVideoContent(detail.content)) return false
  // A regulated piece that went to publishing keeps its approved words, whatever became of the post.
  if (['publishing', 'publish_failed', 'partially_published', 'published', 'retracted'].includes(detail.compliancePieceStatus ?? '')) return false
  return ['draft', 'pending_review', 'approved'].includes(detail.reviewStatus)
    && !detail.socialPosts?.some((post) => post.status !== 'failed')
}

interface DetailSlide {
  content?: { image_url?: string; headline?: string; body?: string } & Record<string, unknown>
  source_content?: { headline?: string; body?: string } & Record<string, unknown>
  copy_policy?: Record<string, unknown>
}

interface ContentDetail {
  id: string
  title: string
  summary: string
  formatName: string
  formatCategory: string
  reviewStatus: string
  /** Posts of this piece: posted or being posted, its caption can't be edited any more. */
  socialPosts?: Array<{ status: string }>
  rejectionReason: string | null
  content: unknown
  carouselCopy: { slides?: DetailSlide[]; caption?: string; style_contract?: unknown; own_copy_claims?: unknown } | null
  /** ENG-526: `ai_reference` evidence arrives as the five-field SUMMARY — no `slides`, no
   *  `paletteStatus`. Anything reading this must narrow before touching either. */
  carouselQa: CarouselQaSnapshot | CarouselQaSummary | null
  /** ENG-845 — "Photo: outlet" lines publishing appends to the caption for web-found photos. */
  photoCredits?: string[]
  /** ENG-1000 — the piece's stored sources (absent from a deployment that predates the field). */
  sources?: ReviewSource[]
  /** ENG-1000 — per slide: where its photo came from and why, or why it has none. */
  slidePhotos?: SlidePhotoReason[]
  /** ENG-980 — the brand's own claims (labelled, team only) and the lines about the brand still checked. */
  brandClaims?: PieceBrandClaimsData | null
  /** ENG-1002 — the chat that made it (none for a routine/automation piece). */
  chatLinks?: PieceChatLinksData | null
  /** ENG-1256 — the same version log the client sees. */
  contentLog?: ContentLogEntry[]
  generatedImageUrls: string[]
  /** ENG-1179 — a video carousel: slide 1 is the video, then `generatedImageUrls`. */
  videoCarousel?: boolean
  /** Why the video carousel's copied slides may no longer post (its carousel changed), or null. */
  videoCarouselStale?: string | null
  /** ENG-1215 — its carousel is still waiting for review: approving this approves both. */
  videoCarouselApprovesCarousel?: boolean
  renderVariants: CarouselRenderVariant[]
  seedreamImageEdits?: SeedreamSavedEdit[]
  /** ENG-859 — `body_images` is `pending` while the pictures inside the article are still landing. */
  heroImage: { image_url?: string; status?: string; body_images?: string } | null
  audioFile: { file_url?: string; mime_type?: string } | null
  videoUrl: string | null
  videoStatus: string | null

  // ─── ENG-370 — the stored checks the attention panel reads (KTD1) ───────────────────────────
  //
  // Every one of these is OPTIONAL on purpose. Each rides a hand-applied migration, so a browser
  // can legitimately be talking to a deployment that does not send it yet — and a check whose field
  // is missing must render as nothing at all, never as a pass and never as a violation (R7).
  createdAt?: string | null
  /**
   * ENG-475 — the run behind this piece, as the SERVER sees it.
   *
   * Optional because a browser can be talking to a deployment that predates the field; absent, the
   * derivation falls back to `unknown` and the piece reads exactly as it did before.
   */
  renderRun?: FeedRenderRunFacts | null
  /** #399 — a regulated workspace decides through the compliance route; the review call 403s. */
  regulated?: boolean
  /** ENG-147 — bound compliance piece for Retract. */
  compliancePieceId?: string | null
  compliancePieceStatus?: string | null
  canRetract?: boolean | null
  guidelineVerdict?: string | null
  guidelineViolations?: GuidelineViolationLine[]
  /**
   * Word-band misses — ADVISORY since 2026-08-22, so deliberately NOT in `guidelineViolations`.
   * Rendered whatever the verdict says, because the verdict no longer mentions them.
   */
  guidelineLengthViolations?: { redLine: string; reason: string }[]
  requirementsStatus?: string | null
  requirementsCheck?: {
    status?: string | null
    initialViolations?: RequirementViolationLine[]
    remainingViolations?: RequirementViolationLine[]
    describesBody?: string | null
    failureReason?: string | null
  } | null
  writingRuleStatus?: string | null
  writingRuleCheck?: {
    status?: string | null
    capsCounted?: boolean
    violations?: WritingRuleViolationLine[]
    sourceCount?: number | null
    sourceMinimum?: number | null
    describesBody?: string | null
    failureReason?: string | null
  } | null
  sourcesGateReason?: string | null
  /** ENG-892 — the client's lessons checked on this piece's copy; absent/null when never checked. */
  lessonCheck?: LessonCheckDetail | null
  /** ENG-1528 — a piece written from a client idea: the figures nothing backs. Null on every other piece. */
  ownCopyClaims?: { status?: string | null; claims?: string[] } | null
  /** ENG-892 — approved by the morning plan's stamp; no person reviewed it. */
  approvedAutomatically?: boolean
}

type SeedreamSavedEdit = {
  id: string
  status: 'queued' | 'processing' | 'provider_unknown' | 'persisting' | 'ready' | 'persistence_incomplete' | 'failed' | 'expired'
  instruction: string
  selection: SeedreamTargetedEditJob['selection']
  protected_areas: SeedreamTargetedEditJob['protectedAreas']
  source_variant_id: string
  source_slide_number: number
  result_variant_id: string | null
  error_code: string | null
  error_message: string | null
  created_at: string
  completed_at: string | null
}

const ACTIVE_SEEDREAM_EDIT_STATUSES = new Set<SeedreamSavedEdit['status']>([
  'queued',
  'processing',
  'persisting',
  'persistence_incomplete',
])

const BLOCKING_SEEDREAM_EDIT_STATUSES = new Set<SeedreamSavedEdit['status']>([
  ...ACTIVE_SEEDREAM_EDIT_STATUSES,
  'provider_unknown',
])

const SEEDREAM_EDIT_REFRESH_ERROR = 'The edited slide is ready, but the carousel could not refresh.'

function seedreamEditSourceKey(edit: Pick<SeedreamSavedEdit, 'source_variant_id' | 'source_slide_number'>): string {
  return `${edit.source_variant_id}:${edit.source_slide_number}`
}

function seedreamEditRefreshError(error: unknown): string {
  return error instanceof Error ? error.message : SEEDREAM_EDIT_REFRESH_ERROR
}

/** ENG-2010 — a finished slide edit is switched in on its own; `apply` says whether it was. */
function seedreamEditStatusCopy(edit: SeedreamSavedEdit, apply: SlideEditApply | null) {
  if (edit.status === 'ready') {
    return slideEditReadyCopy(apply, edit.source_slide_number)
  }
  if (edit.status === 'provider_unknown') return { tone: 'warning' as const, ...UNKNOWN_EDIT_COPY }
  if (edit.status === 'failed' || edit.status === 'expired') return { tone: 'danger' as const, ...failedEditCopy(edit.error_message) }
  return {
    tone: 'working' as const,
    title: edit.status === 'persistence_incomplete' ? 'Saving the edited result…' : 'Creating the edited result…',
    message: 'This continues in the background. You can close this piece and return later.',
  }
}

/** One §15 finding: the client's own rule, quoted back, plus the one-sentence reason. */
interface GuidelineViolationLine {
  redLine: string
  reason: string
  category: string | null
}

/** One ENG-326 structure finding. Read STRUCTURALLY — it is jsonb, and its shape is versioned. */
interface RequirementViolationLine {
  code?: string
  actual?: number
  expected?: number
  index?: number
  max?: number
}

/** One ENG-371 cap breach: the rule, the number counted, the client's limit, the offending text. */
interface WritingRuleViolationLine {
  rule?: string
  measured?: number
  limit?: number
  text?: string
}

/**
 * Inline content viewer — renders one piece wholesale inside the workspace feed (no navigation away).
 * Carousels render per-slide with a "Render again" control (layered decks); painted decks are fixed in
 * the "Fix slides" panel (ENG-1849).
 */
export function ContentDetailPanel({
  contentOutputId,
  workspaceId,
  onClose,
  onReviewChanged,
  onRequestReject,
  onRequestRetract,
  retracted,
  canReview = true,
  viewOnly = false,
}: {
  contentOutputId: string
  /** The workspace this piece belongs to — the pinned bar's compliance link needs it (R14). */
  workspaceId: string
  onClose: () => void
  /**
   * ENG-370 KTD3 — the panel's approve runs through the SAME state path the card's button uses.
   *
   * Without it the feed behind this view keeps the old badge until a refetch, so closing the panel
   * shows a piece the operator just approved still sitting in "Review needed". One state path, one
   * answer.
   */
  onReviewChanged?: (id: string, reviewStatus: string) => void
  /** Hands off to the feed's EXISTING rejection-reason dialog rather than growing a second one. */
  onRequestReject?: (id: string) => void
  /** Hands off to the feed's Retract dialog (ENG-147). */
  onRequestRetract?: (id: string) => void
  /** Feed already applied a retract — hide the button without waiting for a refetch. */
  retracted?: boolean
  /** ENG-930: hide approve/reject when this viewer may only look. */
  canReview?: boolean
  /** ENG-930: external users never get generate, edit, or export. */
  viewOnly?: boolean
}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [detail, setDetail] = useState<ContentDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Unsaved WYSIWYG edits in the detail body — guards the exit paths below.
  const [editDirty, setEditDirty] = useState(false)
  /**
   * Why the pinned bar's Approve is not available yet, when the piece is otherwise reviewable.
   *
   * Shell state, not branch state (KTD5): the bar renders outside `DetailBody`'s four format
   * branches, so a reason raised INSIDE one — a video whose playback has not started — has to be
   * lifted to reach it. Keeping it in the branch would force a second, in-branch Approve control,
   * which is the per-format duplication the bar exists to remove.
   */
  const [approveBlockedReason, setApproveBlockedReason] = useState<string | undefined>(undefined)

  const captionEditor = useCaptionEditor({
    pieceId: contentOutputId,
    savedCaption: detail?.carouselCopy?.caption ?? '',
    onSaved: ({ caption, reviewStatus }) => {
      setDetail((prev) => (prev && prev.id === contentOutputId
        ? { ...prev, carouselCopy: { ...prev.carouselCopy, caption }, reviewStatus: reviewStatus ?? prev.reviewStatus }
        : prev))
      if (reviewStatus && detail && reviewStatus !== detail.reviewStatus) {
        if (reviewStatus === 'draft') toast.message('This client’s posts go back to review after an edit.')
        onReviewChanged?.(contentOutputId, reviewStatus)
      }
    },
  })
  const captionEditable = Boolean(detail) && canEditCaption(detail as ContentDetail, canReview, viewOnly)
  const captionDirty = captionEditable && captionEditor.dirty
  // The piece was posted, rejected or published while the caption was being typed: the words stay, to copy.
  const lostCaptionDraft = !captionEditable && !viewOnly && captionEditor.dirty ? captionEditor.draft : null
  const unsavedEdits = editDirty || captionEditor.dirty
  const confirmLeave = () => !unsavedEdits || window.confirm('Discard your unsaved edits?')

  useEffect(() => setEditDirty(false), [contentOutputId])
  useEffect(() => setApproveBlockedReason(undefined), [contentOutputId])

  function handleClose() {
    if (!confirmLeave()) return
    onClose()
  }

  // Rejecting closes the piece, so it asks first, as Back does.
  const requestReject = onRequestReject
    ? (id: string) => { if (confirmLeave()) onRequestReject(id) }
    : undefined

  // Mirror the server's answer locally so the panel's own "waiting for a decision" line clears
  // immediately, and tell the feed so its card agrees.
  function handleApproved() {
    setDetail((prev) => (prev ? { ...prev, reviewStatus: 'approved' } : prev))
    onReviewChanged?.(contentOutputId, 'approved')
  }

  // ENG-1862 — "Take back approval": the piece waits for a decision again, here and on its feed card.
  function handleTakenBack() {
    setDetail((prev) => (prev ? { ...prev, reviewStatus: 'pending_review' } : prev))
    onReviewChanged?.(contentOutputId, 'pending_review')
  }

  // ENG-1271 — a style-matched video's plan was decided or its video made: read the piece again, and
  // tell the feed only what the server says now (a plan approved is still a draft, not "Approved").
  function refreshDetail() {
    return fetch(`/api/content-feed/${contentOutputId}/detail`, { cache: 'no-store' })
      .then(async (res) => (res.ok ? keepSignedLinks(await res.json()) : null))
      .then((data: ContentDetail | null) => {
        if (!data) return
        setDetail((prev) => {
          if (prev && prev.reviewStatus !== data.reviewStatus) onReviewChanged?.(contentOutputId, data.reviewStatus)
          return data
        })
      })
      .catch(() => undefined)
  }

  // ENG-2325 — after a caption save, show who changed it. Only the log: the rest is already on screen,
  // and a status read before a quick Approve must never put the piece back to waiting here.
  function refreshContentLog() {
    void fetch(`/api/content-feed/${contentOutputId}/detail`, { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as ContentDetail) : null))
      .then((data) => {
        if (data?.contentLog) setDetail((prev) => (prev && prev.id === data.id ? { ...prev, contentLog: data.contentLog } : prev))
      })
      .catch(() => undefined)
  }

  // ENG-588 — the piece's picture links last an hour: read it again before they die. An open editor
  // read its text once at mount, so this does not disturb it.
  useSignedLinkRefresh(detail, refreshDetail)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/content-feed/${contentOutputId}/detail`)
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load content')
        // ENG-588 — one signed link per picture across this panel's refetches and polls.
        return keepSignedLinks(await res.json())
      })
      .then((data: ContentDetail) => {
        if (!cancelled) setDetail(data)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load content')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [contentOutputId])

  /**
   * Keep the OPEN piece current while its pictures are still being drawn — ENG-475.
   *
   * The effect above runs once per `contentOutputId`, so a piece opened mid-render showed its empty
   * slide frames until the operator closed and re-opened it. That is the surface an operator goes to
   * PRECISELY BECAUSE the card looked blank, which made it the worst possible place for a one-shot
   * read.
   *
   * Bounded by the STATE, not a clock, for the same reason the feed's poll is: the variant rows say
   * whether work is happening, and only `rendering` keeps this alive. A finished or failed render
   * stops it on the next state read, and a piece with no variants never starts it.
   *
   * Silent: no `setLoading`, no error surface. This refreshes something already on screen, and a
   * spinner or an error banner replacing a readable piece because one background poll failed is
   * worse than showing the slightly older copy until the next tick.
   */
  // ENG-1349 — a made video with no slides of its own (a styled video, a reel, a slideshow) has no
  // render variants, so it is never "rendering": polling it re-signed its videos every 5 s and
  // none of them could play. A video carousel still waits for its slides.
  const kind = (detail?.content as { kind?: unknown } | null | undefined)?.kind
  const rendersSlides = !isMadeVideoKind(kind) || isVideoCarouselContent(detail?.content)
  const detailRenderState = detail && rendersSlides ? readDetailRenderState(detail) : null
  const detailIsRendering = detailRenderState?.state === 'rendering'
  // ENG-859 — an article's cover and in-body pictures land after it is shown. Same poll, same bound:
  // it runs only while the row says they are coming, and the cron sweep guarantees that ends.
  const detailPicturesPending = detail ? articlePicturesPending(detail.heroImage) : false
  // ENG-1561 — a style switch paints a new version beside the selected one, which keeps its pictures,
  // so the render state stays `ready` throughout. Poll while that version paints, or the new slides
  // (and the end of "Repainting") only show once the piece is opened again.
  const detailSwitchPainting = styleSwitchVersions(detail?.renderVariants)
    .some((version) => renderInFlight(version.status, version.updatedAt))
  const detailIsLive = detailIsRendering || detailPicturesPending || detailSwitchPainting
  useEffect(() => {
    if (!detailIsLive) return
    let cancelled = false
    const timer = setInterval(() => {
      fetch(`/api/content-feed/${contentOutputId}/detail`)
        .then(async (res) => (res.ok ? keepSignedLinks(await res.json()) : null))
        .then((data: ContentDetail | null) => {
          if (!cancelled && data) setDetail(data)
        })
        .catch(() => {
          // Transient. The next tick asks again; the piece on screen stays readable meanwhile.
        })
    }, DETAIL_RENDER_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [detailIsLive, contentOutputId])

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border flex-shrink-0">
        <button
          onClick={handleClose}
          className="inline-flex items-center gap-1.5 type-label-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to feed
        </button>
        {detail && <span className="ml-2 font-semibold text-sm truncate">{detail.title}</span>}
        {detail &&
          onRequestRetract &&
          canShowRetract({
            regulated: detail.regulated,
            compliancePieceId: detail.compliancePieceId,
            compliancePieceStatus: retracted ? 'retracted' : detail.compliancePieceStatus,
            canRetract: detail.canRetract,
          }) && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto type-micro h-11 lg:h-7 px-3"
              onClick={() => onRequestRetract(detail.id)}
            >
              Retract
            </Button>
          )}
      </div>

      {detail && !loading && (
        <PieceChatLinks
          chatLinks={detail.chatLinks}
          workspaceId={workspaceId}
          pieceId={detail.id}
          confirmLeave={confirmLeave}
        />
      )}

      {/* `phone-decision-bar-clearance` only while a bar is actually pinned over this region —
          the bar is `fixed` and takes no space in flow, so its last line would sit underneath it. */}
      <div
        className={cn(
          'flex-1 min-h-0 overflow-y-auto px-5 py-4',
          detail && reviewAffordances(detail).awaitingDecision && !isStyledVideoContent(detail.content) && 'phone-decision-bar-clearance lg:pb-4',
        )}
      >
        {loading && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        )}
        {error && !loading && <div className="text-sm text-destructive py-8 text-center">{error}</div>}
        {detail && !loading && detail.contentLog ? (
          <div className="mb-4">
            <ContentLog entries={detail.contentLog} links={versionPageLinks(detail.contentLog, detail.renderVariants, (variantId) => {
              const params = new URLSearchParams(searchParams?.toString() ?? '')
              params.set('variant', variantId)
              return `${pathname}?${params.toString()}`
            })} />
          </div>
        ) : null}
        {detail && !loading ? <FeedbackTranscript pieceId={detail.id} className="mb-4" /> : null}
        {detail && !loading && (
          <DetailBody
            detail={detail}
            workspaceId={workspaceId}
            onEditDirtyChange={setEditDirty}
            onContentUpdated={(content) => setDetail((prev) => (prev ? { ...prev, content } : prev))}
            onApproved={handleApproved}
            onTakenBack={viewOnly ? undefined : handleTakenBack}
            onRefresh={refreshDetail}
            onRequestReject={requestReject}
            onApproveBlockedReasonChange={setApproveBlockedReason}
            canReview={canReview}
            viewOnly={viewOnly}
            previewVariantId={searchParams?.get('variant') ?? null}
            captionEditor={captionEditable ? captionEditor : undefined}
            onCaptionSaved={refreshContentLog}
            lostCaptionDraft={lostCaptionDraft}
            onDismissLostCaption={captionEditor.cancel}
            confirmLeave={confirmLeave}
          />
        )}
      </div>

      {/* Outside the scroll region and outside every format branch, so no format can be missed
          (KTD5). Renders nothing on desktop and nothing for a piece not awaiting a decision. */}
      {detail && !loading && canReview && (
        <PhoneDecisionBar
          detail={detail}
          workspaceId={workspaceId}
          approveBlockedReason={
            approveBlockedReason ?? (detailPicturesPending ? ARTICLE_PICTURES_APPROVE_WAIT : undefined)
          }
          onApproved={handleApproved}
          onRequestReject={requestReject}
          confirmLeave={confirmLeave}
          saveFirst={captionDirty ? captionEditor.save : undefined}
        />
      )}
    </div>
  )
}

function DetailBody({
  detail,
  workspaceId,
  onEditDirtyChange,
  onContentUpdated,
  onApproved,
  onTakenBack,
  onRequestReject,
  onApproveBlockedReasonChange,
  canReview = true,
  viewOnly = false,
  onRefresh,
  previewVariantId = null,
  captionEditor,
  onCaptionSaved,
  lostCaptionDraft = null,
  onDismissLostCaption,
  confirmLeave,
}: {
  detail: ContentDetail
  workspaceId: string
  onEditDirtyChange: (dirty: boolean) => void
  onContentUpdated: (content: unknown) => void
  onApproved: () => void
  /** ENG-1862 — "Take back approval" on an approved piece. */
  onTakenBack?: () => void
  /** Read the piece again (a style-matched plan decided or its video made). */
  onRefresh?: () => void
  onRequestReject?: (id: string) => void
  /**
   * Lift a reason the pinned bar's Approve should be blocked on, out of a format branch and into
   * the shell that renders the bar (KTD5). Used by the video branch (U9/R16); every other branch
   * leaves it alone.
   */
  onApproveBlockedReasonChange?: (reason: string | undefined) => void
  canReview?: boolean
  viewOnly?: boolean
  /** When set, the slides shown are this saved render instead of the current one. */
  previewVariantId?: string | null
  /** ENG-2325 — present when this viewer may edit the caption. */
  captionEditor?: CaptionEditor
  onCaptionSaved?: () => void
  /** ENG-2325 — words typed into a caption that can no longer be edited. Shown to copy. */
  lostCaptionDraft?: string | null
  onDismissLostCaption?: () => void
  confirmLeave?: () => boolean
}) {
  const [editing, setEditing] = useState(false)
  // A different article in the same panel always exits edit mode (and clears the dirty guard).
  useEffect(() => {
    setEditing(false)
    onEditDirtyChange(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.id])

  const caption = detail.carouselCopy?.caption?.trim()
  const slides = detail.carouselCopy?.slides ?? []

  // ENG-1271 — a style-matched video (its plan, then the video) is reviewed on its own card.
  if (isStyledVideoContent(detail.content)) {
    return (
      <StyledVideoReview
        pieceId={detail.id}
        reviewStatus={detail.reviewStatus}
        content={detail.content as Parameters<typeof StyledVideoReview>[0]['content']}
        canReview={canReview && !viewOnly}
        onApproved={onApproved}
        onPlanChanged={onRefresh ?? (() => undefined)}
        onRequestReject={onRequestReject}
      />
    )
  }

  // ENG-1179 — a video carousel is reviewed as a video (a person watches it before Approve), then
  // its slides, in posting order. Its slides come from its carousel (ENG-1215: approved with it when still waiting).
  if (detail.videoCarousel && detail.videoUrl) {
    return (
      <div className="space-y-3">
        {detail.videoCarouselApprovesCarousel && !detail.videoCarouselStale && (
          <p className="mx-auto max-w-[520px] rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs font-medium text-sky-950">Approving this also approves the carousel it was made from. That carousel&apos;s own checks run first; if one fails, nothing is approved.</p>
        )}
        {detail.videoCarouselStale && (
          <p className="mx-auto max-w-[520px] rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs font-medium text-warning">{detail.videoCarouselStale}</p>
        )}
        <VideoDetail detail={detail} onApproveBlockedReasonChange={onApproveBlockedReasonChange} />
        <div className="mx-auto max-w-[520px]">
          <p className="mb-2 text-xs text-muted-foreground">Then slides 2 to {detail.generatedImageUrls.length + 1}, from the carousel:</p>
          <div className="grid grid-cols-3 gap-2">
            {detail.generatedImageUrls.map((url, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={url} src={url} alt={`Slide ${i + 2}`} className="h-auto w-full rounded-lg border border-border" />
            ))}
          </div>
        </div>
      </div>
    )
  }

  // Carousel / graphic — per-slide, with a regenerate control on each slide.
  const isCarousel = slides.length > 0 || detail.generatedImageUrls.length > 0
  if (isCarousel) {
    return (
      <>
      <ReviewChecksNotice lessonCheck={detail.lessonCheck} approvedAutomatically={detail.approvedAutomatically} />
      {lostCaptionDraft !== null && <LostCaptionDraft text={lostCaptionDraft} onDismiss={onDismissLostCaption} />}
      <CarouselDetail
        contentId={detail.id}
        workspaceId={workspaceId}
        slides={slides}
        fallbackUrls={detail.generatedImageUrls}
        caption={caption}
        photoCredits={detail.photoCredits ?? []}
        sources={detail.sources}
        slidePhotos={detail.slidePhotos}
        reviewStatus={detail.reviewStatus}
        brandClaims={detail.brandClaims}
        qaSnapshot={detail.carouselQa}
        styleContract={readCarouselStyleContract(detail.carouselCopy?.style_contract)}
        ownCopyOffSlideClaims={readOwnCopyClaims(detail.carouselCopy)?.offSlides ?? []}
        ownCopyFigures={ownCopyFiguresOnSlides(readOwnCopyClaims(detail.carouselCopy))}
        renderVariants={detail.renderVariants ?? []}
        previewVariantId={previewVariantId}
        seedreamImageEdits={detail.seedreamImageEdits ?? []}
        renderRun={detail.renderRun ?? null}
        // ENG-708 — a Graphic is one painted picture with no slide copy to reconstruct; the
        // Canva/PPTX export would OCR words that are not carousel copy. The server refuses too.
        exportEnabled={detail.formatName !== 'Graphic'}
        captionEditor={captionEditor}
        onCaptionSaved={onCaptionSaved}
        readOnly={viewOnly}
        style={viewOnly ? undefined : (
          <PieceStyleBlock
            // Its own key: it sits beside PieceDecisionRow, which is keyed by the piece id.
            key={`style-${detail.id}`}
            workspaceId={workspaceId}
            pieceId={detail.id}
            canSwitch={canSwitchStyle(detail)}
            switches={styleSwitchVersions(detail.renderVariants)}
            onSwitched={onRefresh}
          />
        )}
        decision={
          canReview ? (
            <PieceDecisionRow
              // ENG-1504 — a fresh "What worked?" for each piece: a note never carries to the next one.
              key={detail.id}
              detail={detail}
              workspaceId={workspaceId}
              onApproved={onApproved}
              onRequestReject={onRequestReject}
              onTakenBack={onTakenBack}
              saveFirst={captionEditor?.dirty ? captionEditor.save : undefined}
              confirmLeave={confirmLeave}
            />
          ) : undefined
        }
      />
      </>
    )
  }

  if (detail.videoUrl) {
    return (
      <>
        {/* ENG-1561 — a reel shows the look it was made in and why; reels don't switch yet. */}
        {!viewOnly && (
          <div className="mb-4">
            <PieceStyleBlock key={`style-${detail.id}`} workspaceId={workspaceId} pieceId={detail.id} canSwitch={false} switches={[]} />
          </div>
        )}
        <VideoDetail
          detail={detail}
          onApproveBlockedReasonChange={onApproveBlockedReasonChange}
        />
      </>
    )
  }

  // Text article — markdown body rendered as rich text (ENG-32; every text surface routes
  // through RichText). resolveArticleBody is the same resolver the edit-text write path uses,
  // so what is displayed here is exactly the field an edit targets.
  const article = resolveArticleBody(detail.content)
  // ENG-859 — the article is shown before its pictures land. While they are coming, approving and
  // the .docx download wait (the server refuses too), and editing waits: the in-body pictures are
  // written into this same body, and an edit racing them would be refused or would drop them.
  const picturesPending = articlePicturesPending(detail.heroImage)
  return (
    <div className="max-w-[640px] mx-auto space-y-3">
      {/* ENG-370 — ABOVE the body, and present in edit mode too: the thing it explains is the thing
          being edited. No fixed height and no scroll container of its own, so it cannot squeeze the
          editor's sibling the way a fixed-height panel once did
          (docs/solutions/ui-bugs/growing-textarea-in-fixed-height-panel-steals-the-sibling-scroll-region.md).
          Text pieces only: a carousel's coverage is the existing render-details panel, and mounting
          both would say the same thing twice in two different vocabularies (R3). */}
      <ReviewChecksNotice lessonCheck={detail.lessonCheck} approvedAutomatically={detail.approvedAutomatically} />
      <AttentionPanel
        detail={detail}
        onEdit={() => setEditing(true)}
        onApproved={onApproved}
        onRequestReject={onRequestReject}
        waitReason={picturesPending ? ARTICLE_PICTURES_APPROVE_WAIT : undefined}
        canReview={canReview}
        viewOnly={viewOnly}
      />
      <ArticleCoverPicture detail={detail} />
      {detail.heroImage?.image_url && (
        <div className="space-y-2">
          {/* Hero photo — a watermarked source photo (#hero-from-source) or the AI fallback. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={detail.heroImage.image_url}
            alt={detail.title}
            className="w-full rounded-xl border border-border"
          />
          {!viewOnly && (
            <ContentImageDownloadButton
              endpoint={imageDownloadEndpoint(detail.id, 'hero')}
              label="Download hero image"
            />
          )}
        </div>
      )}
      <ArticleBodyPicturesNote detail={detail} />
      {/* ENG-980 — a text piece's brand claims too (a scheduled post closing on a Brand Kit claim). */}
      <PieceBrandClaims claims={detail.brandClaims} />
      {detail.audioFile?.file_url && <audio src={detail.audioFile.file_url} controls className="w-full" />}
      {article ? (
        editing ? (
          <TextArticleEditor
            key={detail.id}
            contentId={detail.id}
            initialMarkdown={article.body}
            onSaved={(newBody) => {
              // Mirror the in-place write locally — the rendered view reflects the edit with no
              // refetch, and the guard state clears.
              onContentUpdated(replaceArticleBody(detail.content, article, newBody))
              setEditing(false)
              onEditDirtyChange(false)
            }}
            onCancel={() => {
              setEditing(false)
              onEditDirtyChange(false)
            }}
            onDirtyChange={onEditDirtyChange}
          />
        ) : (
          <>
            {!viewOnly && (
            <div className="flex items-center gap-4 border-b border-border pb-2">
              <button
                type="button"
                onClick={() => setEditing(true)}
                disabled={picturesPending}
                title={picturesPending ? 'Editing opens when the pictures are in' : undefined}
                className="inline-flex items-center gap-1.5 type-label-sm text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:hover:text-muted-foreground"
              >
                <Pencil className="h-4 w-4" />
                Edit
              </button>
              <CopyArticleButton markdown={article.body} />
              <DownloadDocxButton
                markdown={article.body}
                title={detail.title}
                // Same field the <img> above renders from — the download matches what is on screen.
                heroImageUrl={detail.heroImage?.image_url}
                // ENG-309 — the file carries the cover and the in-body pictures; not before they exist.
                waitingReason={picturesPending ? ARTICLE_PICTURES_EXPORT_WAIT : undefined}
              />
            </div>
            )}
            <PhoneAwareArticleBody markdown={article.body} pieceId={detail.id} />
          </>
        )
      ) : (
        <pre className="whitespace-pre-wrap text-xs text-muted-foreground">
          {JSON.stringify(detail.content, null, 2)}
        </pre>
      )}
    </div>
  )
}

/**
 * ENG-859 — the cover when it is not (yet) a picture.
 *
 * Both of these used to render as NOTHING: a cover still being made and a cover that failed looked
 * identical to a piece that never had one. Since the article is now shown before its cover exists,
 * "coming" is the normal first state, so it has to be said — and a failure has to be said too, or it
 * is lost. The finished picture itself still renders from `image_url` in the article view.
 */
function ArticleCoverPicture({ detail }: { detail: ContentDetail }) {
  const hero = detail.heroImage
  if (hero?.status === 'generating') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/50 px-6 text-center"
      >
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
        <p className="type-label-sm text-foreground">Cover picture coming</p>
        <p className="max-w-[360px] text-xs leading-relaxed text-muted-foreground">
          It is being made now and appears here by itself, usually within a minute. Read the article
          meanwhile — approving, editing and the download open once the pictures are in.
        </p>
      </div>
    )
  }
  if (hero?.status === 'failed' && !hero.image_url) {
    return (
      <div role="status" className="rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs text-warning">
        <p className="font-medium">Cover picture failed</p>
        <p className="mt-0.5 leading-relaxed">
          The cover picture could not be made. The article itself is complete without it.
        </p>
      </div>
    )
  }
  return null
}

/** ENG-859 — the cover is settled but the pictures inside the article are still landing. */
function ArticleBodyPicturesNote({ detail }: { detail: ContentDetail }) {
  const hero = detail.heroImage
  if (!hero || hero.status === 'generating' || hero.body_images !== 'pending') return null
  return (
    <p role="status" aria-live="polite" className="flex items-center gap-2 text-xs text-muted-foreground">
      <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin" aria-hidden="true" />
      Adding the pictures inside the article — they appear by themselves in a minute or two. Approving,
      editing and the download open once they are in.
    </p>
  )
}

/**
 * One slide at a time, with an explicit position (ENG-439 U10, R17).
 *
 * ENG-1009 — the review view on EVERY screen size, not only a phone. A desktop used to see the
 * Canva grid first and the slides inside a closed panel; it now gets this viewer beside the caption
 * and Approve, plus a thumbnail row. The full-size editing stack moved into "Edit slides one by one".
 *
 * ─── Why a count and not just dots ───
 *
 * Consumer apps show plain dots because missing a slide does not matter there. Here it does: a
 * reviewer approving a five-slide carousel needs to know a fifth slide EXISTS. "3 of 5" says so;
 * five small dots do not, and at phone width they are close to unreadable.
 *
 * Approve is deliberately NOT gated on having seen every slide — the product owner judged that more
 * annoying than useful on a clearing-out day. The count informs; it does not block.
 *
 * ─── The half-rendered carousel is a real state, not an edge case ───
 *
 * `carousel-awaiting-images-feed.test.tsx` records a measured production window of about 3m49s in
 * which some slides carry images and others do not. "3 of 5" over a blank frame with no explanation
 * reads as a broken piece rather than an unfinished one, so the viewer says when pictures are still
 * being made.
 */
function SlideViewer({
  contentId,
  items,
  variantId,
  aspect = '1080 / 1350',
  renderState,
  readOnly = false,
}: {
  contentId: string
  items: Array<{ image: string; headline: string }>
  variantId?: string
  /** ENG-708 — the empty frame's CSS aspect-ratio; a Graphic may be 1:1 or 9:16. */
  aspect?: string
  /** ENG-475 — an empty frame says whether its picture is coming, failed, or simply absent. */
  renderState: FeedRenderStatus['state']
  /** ENG-930 — an external viewer can look, not download. */
  readOnly?: boolean
}) {
  const [index, setIndex] = useState(0)
  // The touch's IDENTIFIER, not just its x. Reading `touches[0]` by index meant a resting second
  // finger could supply the `touchend` and flip the carousel to a slide nobody swiped to.
  const touchStartX = useRef<number | null>(null)
  const touchId = useRef<number | null>(null)

  const total = items.length
  const missing = items.filter((it) => !it.image).length
  const safeIndex = Math.min(index, Math.max(total - 1, 0))
  const current = items[safeIndex]

  if (total === 0) return null

  const go = (next: number) => setIndex(Math.min(Math.max(next, 0), total - 1))

  return (
    <div className="space-y-3" data-testid="slide-viewer">
      <div
        onTouchStart={(e) => {
          const touch = e.changedTouches[0]
          if (!touch || touchId.current !== null) return
          touchId.current = touch.identifier
          touchStartX.current = touch.clientX
        }}
        onTouchCancel={() => {
          touchId.current = null
          touchStartX.current = null
        }}
        onTouchEnd={(e) => {
          const start = touchStartX.current
          const id = touchId.current
          const touch = Array.from(e.changedTouches).find((t) => t.identifier === id)
          if (start == null || !touch) return
          touchId.current = null
          touchStartX.current = null
          const delta = touch.clientX - start
          // ~48px of travel, so a tap or a vertical scroll never counts as a swipe.
          if (Math.abs(delta) < 48) return
          go(delta < 0 ? safeIndex + 1 : safeIndex - 1)
        }}
      >
        {current?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={current.image} alt={`Slide ${safeIndex + 1}`} className="w-full rounded-xl border border-border" />
        ) : (
          <div style={{ aspectRatio: aspect }} className="flex w-full items-center justify-center rounded-xl border border-border bg-muted text-xs text-muted-foreground">
            {renderState === 'rendering'
              ? `Slide ${safeIndex + 1} — still being drawn`
              : renderState === 'failed'
                ? `Slide ${safeIndex + 1} — not drawn`
                : `Slide ${safeIndex + 1} — no image yet`}
          </div>
        )}
      </div>

      {total > 1 && (
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => go(safeIndex - 1)}
            disabled={safeIndex === 0}
            aria-label="Previous slide"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border disabled:opacity-40 lg:h-9 lg:w-9"
          >
            &lsaquo;
          </button>
          <span className="min-w-[4.5rem] text-center text-xs font-semibold tabular-nums">
            {safeIndex + 1} of {total}
          </span>
          <button
            type="button"
            onClick={() => go(safeIndex + 1)}
            disabled={safeIndex === total - 1}
            aria-label="Next slide"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border disabled:opacity-40 lg:h-9 lg:w-9"
          >
            &rsaquo;
          </button>
        </div>
      )}

      {/* ENG-1009 — on a desktop every slide is one click away, so a reviewer sees the whole deck at
          a glance instead of scrolling a full-size stack. A phone swipes instead. */}
      {total > 1 && (
        <div className="hidden flex-wrap justify-center gap-1.5 lg:flex">
          {items.map((it, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-label={`Show slide ${i + 1}`}
              aria-current={i === safeIndex ? 'true' : undefined}
              style={{ aspectRatio: aspect }}
              className={cn(
                'h-14 overflow-hidden rounded-md border bg-muted',
                i === safeIndex ? 'border-primary ring-1 ring-primary' : 'border-border opacity-70 hover:opacity-100',
              )}
            >
              {it.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.image} alt="" aria-hidden className="h-full w-full object-cover" />
              )}
            </button>
          ))}
        </div>
      )}

      {current?.image && !readOnly && (
        <div className="flex justify-center">
          <ContentImageDownloadButton
            endpoint={imageDownloadEndpoint(contentId, 'carousel', {
              position: safeIndex + 1,
              variantId,
            })}
            label="Download image"
            ariaLabel={`Download image for current slide ${safeIndex + 1}`}
          />
        </div>
      )}

      {/* A failed render is said by the banner above; "still being made" would be false there. */}
      {missing > 0 && renderState !== 'failed' && (
        <p className="text-center type-micro text-muted-foreground">
          {missing} of {total} pictures are still being made.
        </p>
      )}
    </div>
  )
}

/**
 * A video piece: context above, the video below, and Approve held until it has been started
 * (ENG-439 U9, R16).
 *
 * ─── playsInline is the whole of the "plays in place" requirement ───
 *
 * Without it, iOS Safari takes any `<video>` fullscreen the moment it plays — which is the
 * consumer-entertainment behaviour the settled design explicitly rejected. A reviewer judging work
 * needs the caption and the decision bar on screen beside the picture, not a video player that has
 * eaten the page.
 *
 * ─── Why the gate's state lives here but its EFFECT lives in the shell ───
 *
 * The `play` event fires in this branch; the Approve control is in the pinned bar, which renders
 * from the panel's shell outside every format branch (KTD5). Keeping the state here and reporting
 * it upward is what avoids a second, in-branch Approve button — the per-format duplication the bar
 * exists to remove. Not persisted, deliberately: reopening a piece re-locks it, because the rule is
 * "you looked at this before deciding", which is a property of the sitting rather than of the piece.
 */
function VideoDetail({
  detail,
  onApproveBlockedReasonChange,
}: {
  detail: ContentDetail
  onApproveBlockedReasonChange?: (reason: string | undefined) => void
}) {
  const [played, setPlayed] = useState(false)

  useEffect(() => {
    // Reported unconditionally rather than gated on the viewport: the only consumer is the pinned
    // bar, which is phone-only already. Gating here too would be a second copy of that rule.
    onApproveBlockedReasonChange?.(played ? undefined : 'Press play to enable Approve')
    return () => onApproveBlockedReasonChange?.(undefined)
  }, [played, onApproveBlockedReasonChange])

  // A different piece is a different sitting.
  useEffect(() => setPlayed(false), [detail.id])

  return (
    <div className="mx-auto max-w-[520px] space-y-3">
      {/* Context ABOVE the video (the Glassdoor shape, not a Reels feed): a reviewer should know
          what they are about to watch before it starts, and the caption is what the piece claims. */}
      {detail.summary && <p className="type-body-xs text-foreground/80">{detail.summary}</p>}
      {/* ENG-1349 — a refetch re-signs the link; the player keeps the one it started with. */}
      {detail.videoUrl && (
        <ShowcaseStableVideo
          src={detail.videoUrl}
          preload="auto"
          playsInline
          onPlay={() => setPlayed(true)}
          className="w-full rounded-xl border border-border"
        />
      )}
      {/* ENG-1178 — a slideshow keeps its carousel's sources; shown here like a carousel's. */}
      {(detail.sources ?? []).length > 0 && <PieceSources sources={detail.sources ?? []} />}
    </div>
  )
}

/**
 * The article body, cut to an excerpt on a phone (ENG-439 U8, R15).
 *
 * The settled decision is headline + opening body + flags, not the whole piece: a reviewer on a
 * phone is deciding whether something is right, and scrolling nine paragraphs to reach Approve is
 * what made that expensive. Desktop is untouched and always renders in full.
 *
 * ─── Two ways out, and why both ───
 *
 * R15 asks for "a link that opens the full piece on a desktop". That was impossible when U8 shipped
 * — an open piece was `openId` state with no URL — so the excerpt ended with a control that
 * finished the job here. U17 gave the piece an address, so the link is real now and points at THIS
 * piece rather than at the feed it lives in. Both stay: continuing in place is what most reviewers
 * want, and the desk is for the piece that genuinely needs a proper read.
 */
/**
 * ENG-439 U8 (R15) — the article body, cut to an excerpt on a phone and whole on a desktop.
 *
 * The choice is CSS, not JavaScript. A JS viewport gate cannot decide until its effect lands, so one
 * side always paints wrong first: gating on `isPhone` alone flashed the entire article on a phone and
 * then collapsed it to three paragraphs, and adding `|| !isResolved` moved the flash to the desktop,
 * which showed 3 of 12 paragraphs and then jumped — and made the desktop test race the effect,
 * failing about one run in five.
 *
 * TWO WHOLE DOCUMENTS, NOT ONE DOCUMENT CUT IN HALF. The first attempt at this rendered the excerpt
 * and the remainder as two adjacent `RichText`s to avoid a second copy in the DOM. Markdown is not
 * divisible that way: a reference-style link whose `[f1]: …` definition sits past the cut renders as
 * literal `[the filing][f1]`, a GFM footnote loses its reference, a fenced block straddling the cut
 * becomes two broken fences, a list becomes two lists and its indented continuations are dropped —
 * and because the remainder was what desktop rendered, all of that broke the DESKTOP article too,
 * which had been whole before. The prose-spacing classes are scoped `first:`/`last:` per document,
 * so the seam also lost its paragraph gap.
 *
 * Duplication is the cheaper mistake: each branch renders a COMPLETE markdown document, the phone's
 * one simply being shorter. Both sides are correct in the very first paint, before hydration.
 */
/** How long either clipboard notice stays on screen. One number so they expire together. */
const COPY_NOTICE_MS = 4000

function PhoneAwareArticleBody({ markdown, pieceId }: { markdown: string; pieceId: string }) {
  const pathname = usePathname()
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const { excerpt, total, shown, truncated } = useMemo(
    () => phoneExcerpt(markdown, PHONE_EXCERPT_PARAGRAPHS),
    [markdown],
  )

  // A different piece is a fresh decision; neither an expansion nor a stale clipboard message may
  // carry into it. `copyFailed` was left out of this reset and stranded a failure notice under the
  // next piece's control, where it described something that never happened to it.
  //
  // ENG-1876 — reset while rendering, and only when the text actually changes. As a `useEffect` it
  // also ran on MOUNT, after the first paint: a "Show the rest" tap that landed before that deferred
  // effect flushed was undone by it (a loaded CI worker hit this window every few runs).
  const [shownMarkdown, setShownMarkdown] = useState(markdown)
  if (shownMarkdown !== markdown) {
    setShownMarkdown(markdown)
    setExpanded(false)
    setCopied(false)
    setCopyFailed(false)
  }

  if (!truncated) return <RichText className="text-sm">{markdown}</RichText>

  return (
    <>
      {/* The whole article: every desktop, and a phone once `Show the rest` is tapped. */}
      <div className={expanded ? undefined : 'hidden lg:block'}>
        <RichText className="text-sm">{markdown}</RichText>
      </div>
      {/* The cut opening — a phone, until it asks for the rest. */}
      {!expanded && (
        <div className="lg:hidden">
          <RichText className="text-sm">{excerpt}</RichText>
        </div>
      )}
      {!expanded && (
        <div className="space-y-2 border-t border-dashed border-border pt-3 lg:hidden">
          <p className="text-xs text-muted-foreground">
            Showing the first {shown} of {total} paragraphs.
          </p>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-border type-label-sm"
          >
            Show the rest
          </button>
          {/* R15's real escape. It COPIES the address rather than linking to it: the piece is open
              at exactly this URL, so an `<a href>` pointing there did nothing at all — the reader
              tapped it and stayed where they were. Copying is what actually moves a piece to a
              desk, and it mirrors DesktopHandoffScreen's own control. */}
          <button
            type="button"
            onClick={async () => {
              // Both notices describe THIS tap and expire with it. A failure that outlived its
              // attempt used to sit under the control describing something that had not just
              // happened — after a successful retry, and after an inline edit replaced the body.
              // Clearing on entry and expiring on the same 4s window as the success message means
              // neither can go stale, whatever else changes underneath it.
              setCopied(false)
              setCopyFailed(false)
              try {
                await navigator.clipboard.writeText(
                  new URL(openPieceHref(pathname ?? '', pieceId), window.location.origin).toString(),
                )
                setCopied(true)
                setTimeout(() => setCopied(false), COPY_NOTICE_MS)
              } catch {
                setCopyFailed(true)
                setTimeout(() => setCopyFailed(false), COPY_NOTICE_MS)
              }
            }}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-border type-caption text-muted-foreground"
          >
            {copied ? 'Link copied — open it on a computer' : 'Copy a link to read this at a desk'}
          </button>
          {copyFailed && (
            <p role="status" className="text-center type-micro text-muted-foreground">
              Could not reach the clipboard. Copy this page&rsquo;s address from the browser instead.
            </p>
          )}
        </div>
      )}
    </>
  )
}

/**
 * ENG-684 — an unselected Layered attempt is only worth a card when it could actually be selected:
 * every slide has a picture and the render finished. Anything less is a leftover that reads as
 * "the render failed" next to a perfectly good AI carousel. Same bar as selecting a variant.
 */
function isLayeredVariantWorthShowing(variant: CarouselRenderVariant, expectedSlideCount: number) {
  if (variant.isSelected) return true
  if (variant.status !== 'pass' && variant.status !== 'needs_review') return false
  if (variant.imageUrls.length === 0) return false
  if (expectedSlideCount > 0 && variant.imageUrls.length !== expectedSlideCount) return false
  return variant.imageUrls.every((url) => typeof url === 'string' && url.trim().length > 0)
}

function CarouselDetail({
  contentId,
  workspaceId,
  slides,
  fallbackUrls,
  caption,
  photoCredits = [],
  sources,
  slidePhotos,
  reviewStatus,
  brandClaims,
  qaSnapshot,
  styleContract,
  ownCopyOffSlideClaims = [],
  ownCopyFigures = [],
  renderVariants,
  previewVariantId = null,
  seedreamImageEdits,
  renderRun,
  exportEnabled = true,
  decision,
  style,
  captionEditor,
  onCaptionSaved,
  readOnly = false,
}: {
  contentId: string
  /** ENG-2038 — the workspace a reviewer's own slide photo is uploaded to. */
  workspaceId?: string
  slides: DetailSlide[]
  fallbackUrls: string[]
  caption?: string
  /** ENG-845 — the photo credit lines publishing appends; shown under the caption. */
  photoCredits?: string[]
  /** ENG-1000 — shown under the caption: the cited articles, and why each slide has its photo. */
  sources?: ReviewSource[]
  slidePhotos?: SlidePhotoReason[]
  /** ENG-1178 — an approved carousel offers a slideshow video. */
  reviewStatus?: string
  /** ENG-980 — shown beside Sources: what is labelled the brand's own, and what stays checked. */
  brandClaims?: PieceBrandClaimsData | null
  qaSnapshot: CarouselQaSnapshot | CarouselQaSummary | null
  styleContract: CarouselStyleContract | null
  /** ENG-893 — unsupported claims in the operator's draft that no slide carries (reworded or dropped). */
  ownCopyOffSlideClaims?: string[]
  /** ENG-977 — the operator's own figures on the slides that no source backs. */
  ownCopyFigures?: string[]
  renderVariants: CarouselRenderVariant[]
  /** When set, the slides shown are this saved render instead of the current one. */
  previewVariantId?: string | null
  seedreamImageEdits: SeedreamSavedEdit[]
  renderRun: FeedRenderRunFacts | null
  /** ENG-708 — false for a Graphic: no editable Canva/PPTX export of a single painted picture. */
  exportEnabled?: boolean
  /** ENG-1009 — the desktop Approve/Reject, shown beside the slides and caption. */
  decision?: ReactNode
  /** ENG-1561 — the "Style" block (set in use, why, switch), above the decision. */
  style?: ReactNode
  /** ENG-2325 — the caption editor, for a viewer who may edit it. */
  captionEditor?: CaptionEditor
  onCaptionSaved?: () => void
  /** ENG-930 — hide render, edit, and export for an external viewer. */
  readOnly?: boolean
}) {
  // The selected variant is what the piece actually is. Slide copy / generated_image_urls
  // can still describe a later unselected HTML attempt (compacted leftover, empty slot 0).
  const previewVariant = previewVariantId ? renderVariants.find((variant) => variant.id === previewVariantId) : null
  const selectedUrls = (previewVariant ?? renderVariants.find((variant) => variant.isSelected))?.imageUrls ?? []
  const initial =
    slides.length > 0
      ? slides.map((s, i) => ({
          image: resolveVisibleCarouselSlideImage({
            selectedVariantUrl: selectedUrls[i],
            slideImageUrl: s.content?.image_url,
            fallbackUrl: fallbackUrls[i],
          }),
          headline: (s.content?.headline as string) || '',
        }))
      : selectedUrls.length > 0
        ? selectedUrls.map((url, i) => ({
            image: resolveVisibleCarouselSlideImage({
              selectedVariantUrl: url,
              fallbackUrl: fallbackUrls[i],
            }),
            headline: '',
          }))
        : fallbackUrls.map((u) => ({ image: u, headline: '' }))

  const [items, setItems] = useState(initial)
  const [renderingAll, setRenderingAll] = useState(false)
  const [retryingSlide, setRetryingSlide] = useState<number | null>(null)
  const [qa, setQa] = useState(qaSnapshot)
  // ENG-684 — Layered is no longer an operator render choice. Canva export reconstructs the
  // selected AI variant, so offering the method only produced empty leftover siblings.
  const method = DEFAULT_CAROUSEL_RENDER_METHOD
  const [imageModel, setImageModel] = useState<CarouselAiImageModel>(DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL)
  const [referenceMode, setReferenceMode] = useState<CarouselAiReferenceMode>('raw')
  const [typographyMode, setTypographyMode] = useState<CarouselTypographyMode>(DEFAULT_CAROUSEL_TYPOGRAPHY_MODE)
  const [variants, setVariants] = useState(renderVariants)
  const [exportingVariant, setExportingVariant] = useState<string | null>(null)
  const [preparingVariant, setPreparingVariant] = useState<string | null>(null)
  const [partialExportVariants, setPartialExportVariants] = useState<Set<string>>(() => new Set())
  const [exportReasonCodes, setExportReasonCodes] = useState<Record<string, string[]>>({})
  const [exportSlideIssues, setExportSlideIssues] = useState<Record<string, CarouselExportSlideIssues[]>>({})
  const [exportClassifications, setExportClassifications] = useState<Record<string, 'checking' | 'layered' | 'partial' | 'unavailable'>>({})
  const [exportPreparations, setExportPreparations] = useState<Record<string, {
    required: boolean
    status: string
    completedSlides: number
    expectedSlides: number
  }>>({})
  const [exportFontReports, setExportFontReports] = useState<Record<string, Array<{
    slide: number; role: string; detected: string; selected: string; match: boolean;
    requestedSizePx: number; exportSizePx: number; requestedSizePt: number; exportSizePt: number
  }>>>({})
  const selectedExportVariantId = variants.find((variant) => variant.isSelected)?.id
  const selectedDownloadVariantId = selectedExportVariantId?.startsWith('legacy-')
    ? undefined
    : selectedExportVariantId

  const preflightCanvaExport = async (variantId: string, retries = 2) => {
    const endpoint = `/api/content-feed/${contentId}/render-variants/${variantId}/export-canva`
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const response = await fetch(endpoint)
        const data = await response.json().catch(() => ({}))
        const reasonCodes = Array.isArray(data.reasonCodes) ? data.reasonCodes : []
        const retryableAssetFailure = data.retryableAssetFailure === true
          && reasonCodes.includes('asset_unresolvable')
        if (attempt < retries && retryableAssetFailure) {
          await new Promise((resolve) => window.setTimeout(resolve, 600))
          continue
        }
        return { response, data }
      } catch (error) {
        if (attempt >= retries) throw error
        await new Promise((resolve) => window.setTimeout(resolve, 600))
      }
    }
    throw new Error('Canva export preflight failed')
  }

  useEffect(() => {
    if (!selectedExportVariantId || exportClassifications[selectedExportVariantId]) return
    setExportClassifications((current) => ({ ...current, [selectedExportVariantId]: 'checking' }))
    let cancelled = false
    preflightCanvaExport(selectedExportVariantId)
      .then(({ response, data }) => {
        if (cancelled) return
        const classification = response.ok && ['layered', 'partial', 'unavailable'].includes(data.classification)
          ? data.classification as 'layered' | 'partial' | 'unavailable'
          : 'unavailable'
        setExportClassifications((current) => ({ ...current, [selectedExportVariantId]: classification }))
        setExportPreparations((current) => ({
          ...current,
          [selectedExportVariantId]: {
            required: data.requiresPreparation === true,
            status: typeof data.preparationStatus === 'string' ? data.preparationStatus : 'not_started',
            completedSlides: Number(data.completedSlides ?? 0),
            expectedSlides: Number(data.expectedSlides ?? 0),
          },
        }))
        if (Array.isArray(data.fonts)) {
          setExportFontReports((current) => ({ ...current, [selectedExportVariantId]: data.fonts }))
        }
        if (classification === 'partial') {
          setPartialExportVariants((current) => new Set(current).add(selectedExportVariantId))
        }
        if (Array.isArray(data.reasonCodes)) {
          setExportReasonCodes((current) => ({
            ...current,
            [selectedExportVariantId]: data.reasonCodes.filter((code: unknown) => typeof code === 'string'),
          }))
        }
        setExportSlideIssues((current) => ({ ...current, [selectedExportVariantId]: readSlideIssues(data.slideIssues) }))
      })
      .catch(() => {
        if (!cancelled) setExportClassifications((current) => ({ ...current, [selectedExportVariantId]: 'unavailable' }))
      })
    return () => { cancelled = true }
    // Classification updates must not cancel their own in-flight preflight request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, selectedExportVariantId])

  async function prepareCanvaPptx(variant: CarouselRenderVariant) {
    setPreparingVariant(variant.id)
    const endpoint = `/api/content-feed/${contentId}/render-variants/${variant.id}/prepare-canva`
    try {
      const started = await fetch(endpoint, { method: 'POST' })
      const first = await started.json().catch(() => ({}))
      if (!started.ok) throw new Error(first.error || 'Editable export preparation could not start')
      setExportPreparations((current) => ({
        ...current,
        [variant.id]: {
          required: true,
          status: first.status ?? 'queued',
          completedSlides: Number(first.completedSlides ?? 0),
          expectedSlides: Number(first.expectedSlides ?? variant.imageUrls.length),
        },
      }))

      for (let attempt = 0; attempt < 150; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2_000))
        const response = await fetch(endpoint)
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || 'Editable export status could not be loaded')
        const status = typeof data.status === 'string' ? data.status : 'failed'
        setExportPreparations((current) => ({
          ...current,
          [variant.id]: {
            required: !['ready', 'partial'].includes(status),
            status,
            completedSlides: Number(data.completedSlides ?? 0),
            expectedSlides: Number(data.expectedSlides ?? variant.imageUrls.length),
          },
        }))
        if (status === 'failed') throw new Error(data.error || 'Editable export preparation failed')
        if (status === 'ready' || status === 'partial') {
          const { data: result } = await preflightCanvaExport(variant.id)
          const classification = result.classification === 'partial' ? 'partial' : result.classification === 'layered' ? 'layered' : 'unavailable'
          setExportClassifications((current) => ({ ...current, [variant.id]: classification }))
          setExportSlideIssues((current) => ({ ...current, [variant.id]: readSlideIssues(result.slideIssues) }))
          if (classification === 'partial') {
            setPartialExportVariants((current) => new Set(current).add(variant.id))
          }
          toast.success(status === 'ready' ? 'Canva export is ready' : 'Partially editable Canva export is ready for review')
          return
        }
      }
      throw new Error('Editable export preparation is still running. You can leave this page and check again later.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Editable export preparation failed')
    } finally {
      setPreparingVariant(null)
    }
  }

  async function downloadCanvaPptx(variant: CarouselRenderVariant, allowPartial = false) {
    setExportingVariant(variant.id)
    try {
      const suffix = allowPartial ? '?allowPartial=1' : ''
      const response = await fetch(
        `/api/content-feed/${contentId}/render-variants/${variant.id}/export-canva${suffix}`,
        { method: 'POST', headers: { Accept: 'application/json' } },
      )
      if (response.status === 409) {
        const data = await response.json().catch(() => ({}))
        setPartialExportVariants((current) => new Set(current).add(variant.id))
        toast.warning(data.error || 'Only a partially editable export is available')
        return
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        if (data.classification === 'unavailable' && data.retryableAssetFailure !== true) {
          setExportClassifications((current) => ({ ...current, [variant.id]: 'unavailable' }))
          setPartialExportVariants((current) => {
            const next = new Set(current)
            next.delete(variant.id)
            return next
          })
        }
        throw new Error(data.error || 'Canva export failed')
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (contentType.includes('presentationml.presentation')) {
        const blob = await response.blob()
        const disposition = response.headers.get('content-disposition') ?? ''
        const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'carousel-canva-editable.pptx'
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = filename
        anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
        toast.success('Canva export download started')
        return
      }
      const data = await response.json().catch(() => ({}))
      if (typeof data.downloadUrl !== 'string' || data.downloadUrl.length === 0) {
        throw new Error('Canva export download link could not be prepared')
      }
      const filename = typeof data.filename === 'string' && data.filename.length > 0
        ? data.filename
        : 'carousel-canva-editable.pptx'
      await downloadFile(data.downloadUrl, filename)
      toast.success('Canva export download started')
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Canva export failed')
    } finally {
      setExportingVariant(null)
    }
  }
  const [selectingVariant, setSelectingVariant] = useState<string | null>(null)

  // ENG-1561 — a refetched piece whose selected version changed (a style switch painted and was
  // selected, read by the panel's poll) shows that version, not the slides it opened with.
  const selectedVariantId = renderVariants.find((variant) => variant.isSelected)?.id ?? null
  useEffect(() => {
    setItems(initial)
    setQa(qaSnapshot)
    setVariants(renderVariants)
    // `contentId` resets after a different piece opens. `previewVariantId` resets when
    // "Open this version" switches the saved render, `selectedVariantId` when the server selected
    // another one. `initial` is derived each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, previewVariantId, selectedVariantId])

  // ENG-588 — a refetched piece (the hourly link refresh) re-signs the same pictures: the local
  // copies above take the renewed link for each picture, or the slides, lightbox and versions on
  // screen would die with the first hour's links. Unchanged copies keep their identity.
  useEffect(() => {
    setItems((prev) => currentSignedLinks(prev))
    setVariants((prev) => currentSignedLinks(prev))
  }, [renderVariants, slides, fallbackUrls])

  async function renderAll() {
    setRenderingAll(true)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/render-carousel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, imageModel, typographyMode, referenceMode }),
      })
      const data = keepSignedLinks(await res.json().catch(() => ({})))
      if (Array.isArray(data.variants)) {
        setVariants(data.variants as CarouselRenderVariant[])
        const selected = (data.variants as CarouselRenderVariant[]).find((variant) => variant.isSelected)
        if (selected) {
          setItems((prev) => prev.map((it, index) => ({ ...it, image: selected.imageUrls[index] || it.image })))
        }
      }
      if (res.ok && Array.isArray(data.imageUrls)) {
        if (data.qaSnapshot && typeof data.qaSnapshot === 'object') {
          setQa(data.qaSnapshot as CarouselQaSnapshot | CarouselQaSummary)
        }
        toast.success(`${data.imageUrls.length} AI slides rendered`)
      } else {
        toast.error(data.error || 'Carousel render failed')
      }
    } catch {
      toast.error('Carousel render failed')
    } finally {
      setRenderingAll(false)
    }
  }

  async function selectVariant(variant: CarouselRenderVariant) {
    setSelectingVariant(variant.id)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/render-variants/${variant.id}/select`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Output could not be selected')
      setVariants((current) => current.map((candidate) => ({
        ...candidate,
        isSelected: candidate.id === variant.id,
      })))
      setItems((prev) => prev.map((it, index) => ({ ...it, image: variant.imageUrls[index] || it.image })))
      if (variant.method === 'html_css' && variant.qaSnapshot) {
        setQa(variant.qaSnapshot as unknown as CarouselQaSnapshot | CarouselQaSummary)
      } else if (variant.method === 'ai_reference') {
        setQa(null)
      }
      toast.success(`${variant.method === 'ai_reference' ? 'AI-reference' : 'Layered'} output selected`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Output could not be selected')
    } finally {
      setSelectingVariant(null)
    }
  }

  const latestVariants = (['html_css', 'ai_reference'] as StoredCarouselRenderMethod[])
    .map((candidateMethod) => variants.find((variant) => variant.method === candidateMethod))
    .filter((variant): variant is CarouselRenderVariant => Boolean(variant))
    .filter((variant) => variant.method !== 'html_css' || isLayeredVariantWorthShowing(variant, items.length))
  const selectedMethod = variants.find((variant) => variant.isSelected)?.method ?? DEFAULT_CAROUSEL_RENDER_METHOD
  // ENG-708 — the empty frames take the selected picture's shape (1080x1350 unless a Graphic says otherwise).
  const canvasAspect = variantCanvasAspect(variants.find((variant) => variant.isSelected)?.renderMetadata)
  const selectedVariant = variants.find((variant) => variant.id === selectedDownloadVariantId)

  async function retrySlide(position: number) {
    setRetryingSlide(position)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/regenerate-slide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slideIndex: position - 1 }),
      })
      const data = keepSignedLinks(await res.json().catch(() => ({})))
      if (res.ok && Array.isArray(data.imageUrls)) {
        setItems((prev) => prev.map((it, index) => ({ ...it, image: data.imageUrls[index] || it.image })))
        if (data.qaSnapshot && typeof data.qaSnapshot === 'object') {
          setQa(data.qaSnapshot as CarouselQaSnapshot | CarouselQaSummary)
        }
        toast.success('Carousel drawn again')
      } else {
        toast.error(data.error || `Slide ${position} could not be refreshed`)
      }
    } catch {
      toast.error(`Slide ${position} could not be refreshed`)
    } finally {
      setRetryingSlide(null)
    }
  }

  // ENG-1849 — the "Fix slides" panel: the words it starts from are read again after each round.
  const [copySlides, setCopySlides] = useState(slides)
  useEffect(() => setCopySlides(slides), [slides])
  const [openFixSlides, setOpenFixSlides] = useState(false)
  useEffect(() => {
    if (window.location.hash === '#fix-slides') setOpenFixSlides(true)
  }, [])
  // ENG-2447 — the last swap tapped under "Why each photo" (sent by Fix slides), and each slide's photo reasons, read
  // again with the piece after a round.
  const [swapAsk, setSwapAsk] = useState<SlideSwapAsk | null>(null)
  const [photoReasons, setPhotoReasons] = useState(slidePhotos)
  useEffect(() => { setPhotoReasons(slidePhotos) }, [slidePhotos])
  const refreshForSlideFix = useCallback(async () => {
    const response = await fetch(`/api/content-feed/${contentId}/detail`, { cache: 'no-store' })
    if (!response.ok) return
    const refreshed = keepSignedLinks(await response.json().catch(() => null)) as ContentDetail | null
    if (!refreshed || !Array.isArray(refreshed.renderVariants)) return
    setVariants(refreshed.renderVariants)
    const selected = refreshed.renderVariants.find((variant) => variant.isSelected)
    if (selected) setItems((prev) => prev.map((it, index) => ({ ...it, image: selected.imageUrls[index] || it.image })))
    setCopySlides((refreshed.carouselCopy?.slides as DetailSlide[] | undefined) ?? [])
    // ENG-2447 — and each slide's photo, tag and swaps, so a swapped slide shows its new photo.
    if (Array.isArray(refreshed.slidePhotos)) setPhotoReasons(refreshed.slidePhotos)
  }, [contentId])

  const refreshVariantsAfterTargetedEdit = useCallback(async () => {
    const response = await fetch(`/api/content-feed/${contentId}/detail`, { cache: 'no-store' })
    if (!response.ok) throw new Error('The edited slide is ready, but its carousel could not refresh.')
    const refreshed = keepSignedLinks(await response.json().catch(() => null)) as ContentDetail | null
    if (!refreshed || !Array.isArray(refreshed.renderVariants)) {
      throw new Error('The edited slide is ready, but its carousel returned an invalid response.')
    }
    setVariants(refreshed.renderVariants)
    const selected = refreshed.renderVariants.find((variant) => variant.isSelected)
    if (selected) {
      setItems((prev) => prev.map((it, index) => ({ ...it, image: selected.imageUrls[index] || it.image })))
    }
  }, [contentId])

  const seedream = useCarouselSeedreamEdits({
    contentId,
    allVariants: variants,
    initialSeedreamEdits: seedreamImageEdits,
    onEditReady: refreshVariantsAfterTargetedEdit,
    onSelect: selectVariant,
  })

  /**
   * ENG-475 — the render state, computed ONCE for this piece.
   *
   * Read by the banner AND by every empty slide frame below. They were separate reads at first, and
   * the frames kept saying "no image" underneath a banner announcing an active render — two parts of
   * one screen disagreeing about the same fact.
   */
  const renderState = deriveFeedRenderState(
    renderVariants.map((variant) => ({
      status: variant.status,
      imageCount: variant.imageUrls?.length ?? 0,
      isSelected: variant.isSelected === true,
    })),
    slides.length || null,
    renderRun,
    fallbackUrls.length,
  )

  // Read once per opened piece: a later poll that changes the state must not fold the panel shut
  // under someone working in it.
  const [toolsOpenOnArrival] = useState(() => renderState.state === 'failed')

  return (
    <div className="mx-auto max-w-[1080px] space-y-6">
      {/*
        ENG-475 — the banner that says whether anything is still happening.
        FIRST in the panel, above the render controls, because it is the question an operator opened
        this piece to answer. Below it they see empty slide frames, and empty frames alone cannot
        distinguish a render three minutes in from one that died an hour ago.
        Absent entirely once the render is done: a finished piece needs no status, and a banner that
        is always there is one nobody reads.
      */}
      {(() => {
        const render = renderState
        if (render.state === 'rendering') {
          return (
            <div className="flex items-center gap-3 rounded-xl border border-warning/30 bg-warning/10 p-3">
 <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-warning "/>
              <div>
 <p className="type-label-sm text-warning ">
                  Drawing the images
                  {render.expectedSlides ? ` — ${render.renderedSlides} of ${render.expectedSlides} slides` : ''}
                </p>
                {/* The measured range, so a four-minute wait reads as normal rather than broken.
                    prod 2026-09-01: p50 3.2m, p90 7.8m. */}
 <p className="type-micro text-warning/80 ">
                  This usually takes 3–8 minutes. Slides appear here as they finish — no need to reload.
                </p>
              </div>
            </div>
          )
        }
        if (render.state === 'failed') {
          return (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3">
              <p className="type-label-sm text-destructive">
                The images were not rendered
              </p>
              <p className="type-micro text-destructive/80">
                {readOnly
                  ? 'The copy below is saved. The slides were not drawn.'
                  : 'The copy below is saved and safe to edit. Press Render under “Re-render and Canva export” below to draw the slides again.'}
              </p>
            </div>
          )
        }
        return null
      })()}
      {/*
        ENG-1009 — what a reviewer opened this piece for comes first: the slides, the caption and
        the decision, side by side when the panel is wide enough (see `.piece-review` in globals.css)
        and stacked otherwise. The tools for changing the
        piece (per-slide edits, re-rendering, Canva export) sit below, collapsed but one click away.
      */}
      <div className="piece-review">
      <div className="piece-review-grid">
        {/* Capped so a stacked layout (a narrow panel) still leaves the caption and Approve in view. */}
        <div className="mx-auto w-full max-w-[360px]">
          <SlideViewer
            contentId={contentId}
            items={items}
            variantId={selectedDownloadVariantId}
            aspect={canvasAspect}
            renderState={renderState.state}
            readOnly={readOnly}
          />
        </div>
        <div className="space-y-4">
          {style}
          {/* ENG-2509 — words measured hard to read hold an unattended post; a person sees it before Approve, not only in Render details. */}
          <WordsHardToReadWarning reasonCodes={qa?.reasonCodes} />
          {decision}
          <CaptionBlock
            caption={caption ?? ''}
            photoCredits={photoCredits}
            editor={captionEditor}
            hasSources={(sources?.length ?? 0) > 0}
            onSave={onCaptionSaved}
          />
          {ownCopyFigures.length > 0 && (
            <p className="rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs font-medium text-warning">
              These figures are the operator&apos;s own, from their copy, and no source backs them: {nameClaims(ownCopyFigures, 12)}.
              Check them before approving.
            </p>
          )}
          {ownCopyOffSlideClaims.length > 0 && (
            <p className="rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs font-medium text-warning">
              The operator&apos;s draft says {nameClaims(ownCopyOffSlideClaims, 12)}, which no source backs. The slides reworded or dropped
              {ownCopyOffSlideClaims.length === 1 ? ' it' : ' them'}; check before approving.
            </p>
          )}
          {/* ENG-1000 — where each fact and each photo came from, under the caption, so it is read
              before deciding. */}
          {/* ENG-980 — the brand's own claims, near Sources: labelled for the team, never printed. */}
          <PieceBrandClaims claims={brandClaims} />
          <PieceSources
            sources={sources}
            slidePhotos={photoReasons}
            // ENG-2447 — a swap is a Fix slides round with the chosen runner-up, sent and followed by that panel: offered
            // only where Fix slides is.
            {...(!readOnly && !previewVariantId && variants.find((variant) => variant.isSelected)?.method === 'ai_reference'
              ? {
                  onSwap: async (position: number, candidateId: string) => {
                    setSwapAsk({ position, candidateId, at: Date.now() })
                    return null
                  },
                }
              : {})}
          />
          {/* ENG-1178 — an approved carousel can become a photo slideshow video. */}
          {reviewStatus && <SlideshowButton contentId={contentId} reviewStatus={reviewStatus} />}
          {/* ENG-1179 — an approved carousel can take a reel as slide 1. */}
          {reviewStatus && <VideoCarouselButton contentId={contentId} reviewStatus={reviewStatus} />}
        </div>
      </div>
      </div>
      {styleContract && (
        <CarouselStyleContractNotice contract={styleContract} />
      )}
      <CarouselQaDetails qa={qa} slides={slides} retryingSlide={retryingSlide} onRetrySlide={readOnly ? undefined : retrySlide} />
      {!readOnly && !previewVariantId && variants.find((variant) => variant.isSelected)?.method === 'ai_reference' && (
        <CarouselFixSlides
          key={openFixSlides ? 'opened' : 'closed'}
          contentId={contentId}
          {...(workspaceId ? { workspaceId } : {})}
          slides={items.map((item, index) => ({
            position: index + 1,
            headline: String(copySlides[index]?.content?.headline ?? ''),
            body: String(copySlides[index]?.content?.body ?? ''),
            image: item.image || null,
          }))}
          selectedRenderMetadata={variants.find((variant) => variant.isSelected)?.renderMetadata ?? null}
          selectedVariantId={variants.find((variant) => variant.isSelected)?.id ?? null}
          onRefresh={refreshForSlideFix}
          defaultOpen={openFixSlides}
          swapAsk={swapAsk}
        />
      )}
      {!readOnly && (
      <>
      {/* Desktop only: on a phone the per-slide edit controls sit on the attempt card under
          "Re-render and Canva export". */}
      <details className="group/edit hidden overflow-hidden rounded-xl border border-border bg-background lg:block">
        <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 px-4 py-3 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          <Pencil aria-hidden className="h-3.5 w-3.5" />
          <span>Edit slides one by one</span>
          <ChevronDown aria-hidden className="ml-auto h-3.5 w-3.5 transition-transform group-open/edit:rotate-180" />
        </summary>
        <div className="mx-auto max-w-[520px] space-y-6 border-t border-border/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="type-micro uppercase text-muted-foreground">
                Selected output · {selectedMethod === 'ai_reference' ? 'AI + references' : 'Layered'}
              </p>
              {(items.length > 1 || items.some((item) => !item.image)) && (
                <p className="type-micro text-muted-foreground">
                  {items.filter((item) => item.image).length} of {items.length} slides ready
                </p>
              )}
            </div>
          </div>
        <div className="space-y-6">
        {items.map((it, i) => (
          <div key={i} data-carousel-slide={i + 1} className="space-y-2">
          <div className="relative">
            {it.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={it.image} alt={`Slide ${i + 1}`} className="w-full rounded-xl border border-border" />
            ) : (
              <div style={{ aspectRatio: canvasAspect }} className="w-full rounded-xl border border-border bg-muted flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                {/* ENG-475: an empty frame is not self-explanatory. "no image" reads as broken while
                    the render is working perfectly well — the operator cannot tell a slide that is
                    coming from one that never will. */}
                {renderState.state === 'rendering' ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground/70" />
                    <span>Drawing slide {i + 1}…</span>
                  </>
                ) : renderState.state === 'failed' ? (
                  <span className="text-destructive">Slide {i + 1} — not rendered</span>
                ) : (
                  <span>Slide {i + 1} — no image</span>
                )}
              </div>
            )}
            {retryingSlide === i + 1 && (
              <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/40">
                <Loader2 className="h-6 w-6 animate-spin text-white" />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="type-micro text-muted-foreground">Slide {i + 1}</span>
            <div className="flex items-center gap-2">
              {it.image && (
                <ContentImageDownloadButton
                  endpoint={imageDownloadEndpoint(contentId, 'carousel', {
                    position: i + 1,
                    variantId: selectedDownloadVariantId,
                  })}
                  label="Download image"
                  ariaLabel={`Download image for slide ${i + 1}`}
                  className="h-7 px-2.5"
                />
              )}
              {selectedMethod === 'html_css' && <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 type-micro"
                disabled={retryingSlide !== null}
                // ENG-1849 — no note box: the layered render draws the whole deck again from the same
                // words, so a note about this slide was never used. Said plainly on the button.
                title="Draws the whole carousel again from the same words. To change words, ask in chat."
                onClick={() => void retrySlide(i + 1)}
              >
                <RefreshCw className="mr-1 h-3 w-3" />
                Render again
              </Button>}
            </div>
          </div>
          {selectedVariant && it.image && (
            <CarouselSlideSeedreamControls
              contentId={contentId}
              variant={selectedVariant}
              slideNumber={i + 1}
              url={it.image}
              seedream={seedream}
              className="space-y-2"
            />
          )}

          </div>
        ))}
          </div>
        </div>
      </details>
      {/* ENG-1009 — the render strip and the Canva tools, collapsed. Opens by itself when the
          render failed, because Render is then the next thing to press. */}
      <details
        className="group/tools overflow-hidden rounded-xl border border-border bg-background"
        open={toolsOpenOnArrival || undefined}
      >
        <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 px-4 py-3 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          <Layers3 aria-hidden className="h-3.5 w-3.5" />
          <span>Re-render and Canva export</span>
          <ChevronDown aria-hidden className="ml-auto h-3.5 w-3.5 transition-transform group-open/tools:rotate-180" />
        </summary>
        <div className="space-y-4 border-t border-border/60 p-4">
        <div className="overflow-hidden rounded-xl border border-border bg-background">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Sparkles aria-hidden className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">Render slides</p>
                <p className="truncate text-xs text-muted-foreground">
                  {`AI whole-slide · ${carouselAiImageModelLabel(imageModel)}`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className="h-9 px-4" disabled={renderingAll} onClick={renderAll}>
                {renderingAll ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                Render
              </Button>
              <ContentImageDownloadButton
                endpoint={carouselZipEndpoint(contentId, selectedDownloadVariantId)}
                label="Download all as ZIP"
                ariaLabel="Download all carousel images as ZIP"
                className="h-9 px-4 text-xs"
                disabled={renderingAll || renderState.state === 'rendering' || items.length === 0 || items.some((item) => !item.image)}
              />
            </div>
          </div>
          <details className="group border-t border-border/60">
            <summary className="flex cursor-pointer select-none list-none items-center gap-1.5 bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
              <Settings2 aria-hidden className="h-3.5 w-3.5" />
              <span>Advanced options</span>
              <ChevronDown aria-hidden className="ml-auto h-3.5 w-3.5 transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t border-border/60 p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1">
                <span className="block type-micro text-muted-foreground">References</span>
                <select
                  aria-label="Carousel reference guidance"
                  value={referenceMode}
                  onChange={(event) => setReferenceMode(event.target.value as CarouselAiReferenceMode)}
                  disabled={renderingAll}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  <option value="raw">Raw references — no layout scan</option>
                  <option value="structured">Structured — use detected layout</option>
                </select>
              </label>
              {referenceMode === 'structured' && (
                <label className="space-y-1">
                  <span className="block type-micro text-muted-foreground">Typography</span>
                  <select
                    aria-label="Carousel typography source"
                    value={typographyMode}
                    onChange={(event) => setTypographyMode(event.target.value as CarouselTypographyMode)}
                    disabled={renderingAll}
                    className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                  >
                    <option value="adapt_brand_to_reference">Adapt brand fonts to reference</option>
                    <option value="force_brand">Use brand fonts</option>
                    <option value="match_reference">Match reference typography</option>
                  </select>
                </label>
              )}
              <label className="space-y-1">
                <span className="block type-micro text-muted-foreground">Image model</span>
                <select
                  aria-label="Carousel image model"
                  value={imageModel}
                  onChange={(event) => setImageModel(event.target.value as CarouselAiImageModel)}
                  disabled={renderingAll}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                >
                  {CAROUSEL_AI_IMAGE_MODEL_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="space-y-0.5 type-micro text-muted-foreground">
              <p>{referenceMode === 'raw'
                  ? 'Raw mode uses the selected image as visual evidence and does not require its Gemini/OCR layout scan.'
                  : `${carouselTypographyModeLabel(typographyMode)} · the resolved choice is stored with this attempt.`}</p>
              <p>{carouselAiAvailabilityFallbackNote(imageModel)}</p>
            </div>
            </div>
          </details>
        </div>
        {latestVariants.length > 0 && (
          <CarouselVariantComparison
            contentId={contentId}
            variants={latestVariants}
            seedream={seedream}
            selectingVariant={selectingVariant}
            onSelect={selectVariant}
            exportingVariant={exportingVariant}
            preparingVariant={preparingVariant}
            partialExportVariants={partialExportVariants}
            exportReasonCodes={exportReasonCodes}
            exportSlideIssues={exportSlideIssues}
            exportClassifications={exportClassifications}
            exportPreparations={exportPreparations}
            exportFontReports={exportFontReports}
            onExport={downloadCanvaPptx}
            onPrepareExport={prepareCanvaPptx}
            exportEnabled={exportEnabled}
          />
        )}
        </div>
      </details>
      {seedream.dialog}
      </>
      )}
    </div>
  )
}

const SLIDE_ISSUE_TEXT: Record<CarouselExportSlideIssue, { one: string; many: string }> = {
  whole_slide_flattened: {
    one: 'The slide is one flat picture with the words baked in, so those words can’t be edited in Canva.',
    many: 'Each slide is one flat picture with the words baked in, so those words can’t be edited in Canva.',
  },
  text_kept_as_image: {
    one: 'The headline is part of the picture, not a text box. Retype it in Canva to change it.',
    many: 'The headlines are part of the picture, not text boxes. Retype them in Canva to change them.',
  },
  photo_not_separated: {
    one: 'The photo is stuck to the background, so it can’t be moved or swapped on its own.',
    many: 'The photos are stuck to the background, so they can’t be moved or swapped on their own.',
  },
  background_traces: {
    one: 'Faint traces of the original words may show behind the editable text.',
    many: 'Faint traces of the original words may show behind the editable text.',
  },
  artwork_changed: {
    one: 'Part of the picture was repainted or may be cut off. Compare it with the original before posting.',
    many: 'Parts of the pictures were repainted or may be cut off. Compare them with the originals before posting.',
  },
  text_style_changed: {
    one: 'The headline is editable but uses the closest matching font, so its lettering or line breaks may look different.',
    many: 'The headlines are editable but use the closest matching font, so their lettering or line breaks may look different.',
  },
}

function formatSlideNumbers(slides: number[]): string {
  if (slides.length === 1) return `Slide ${slides[0]}`
  return `Slides ${slides.slice(0, -1).join(', ')} and ${slides.at(-1)}`
}

/** Slides with the exact same problems share one line instead of repeating the same sentence. */
function groupSlideIssues(slideIssues: CarouselExportSlideIssues[]) {
  const groups = new Map<string, { slides: number[]; issues: CarouselExportSlideIssue[] }>()
  for (const entry of slideIssues) {
    const key = entry.issues.join(',')
    const group = groups.get(key)
    if (group) group.slides.push(entry.slide)
    else groups.set(key, { slides: [entry.slide], issues: entry.issues })
  }
  return [...groups.values()]
}
const SLIDE_ISSUE_KEYS = new Set(Object.keys(SLIDE_ISSUE_TEXT))

function readSlideIssues(value: unknown): CarouselExportSlideIssues[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry.slide !== 'number' || !Array.isArray(entry.issues)) return []
    const issues = entry.issues.filter((issue: unknown): issue is CarouselExportSlideIssue => (
      typeof issue === 'string' && SLIDE_ISSUE_KEYS.has(issue)
    ))
    return issues.length > 0 ? [{ slide: entry.slide, issues }] : []
  })
}

function PartialExportNotice({ slideIssues, slideCount }: {
  slideIssues: CarouselExportSlideIssues[]
  slideCount: number
}) {
  const editableCount = Math.max(0, slideCount - slideIssues.length)
  const groups = groupSlideIssues(slideIssues)
  const everySlideSame = groups.length === 1 && editableCount === 0 && slideIssues.length > 1
  // Notices (traces, repainted artwork, a closest-match font) keep every layer editable, so the
  // headline only says "won't be fully editable" when something is genuinely baked in.
  const blocking = slideIssues.some((entry) => entry.issues.some((issue) => CAROUSEL_EXPORT_BLOCKING_ISSUES.has(issue)))
  const slideWord = slideIssues.length === 1 ? '1 slide' : `${slideIssues.length} slides`
  const describe = (issues: CarouselExportSlideIssue[], many: boolean) => (
    issues.map((issue) => SLIDE_ISSUE_TEXT[issue][many ? 'many' : 'one']).join(' ')
  )
  return (
    <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2 type-micro text-warning">
      <AlertTriangle aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
      {everySlideSame ? (
        <div className="min-w-0 space-y-1.5" data-slide-issue="all">
          <p className="font-medium">
            {blocking
              ? `None of the ${slideIssues.length} slides will be fully editable in Canva`
              : `All ${slideIssues.length} slides need a closer look in Canva`}
          </p>
          <p>{describe(groups[0].issues, true)}</p>
          {groups[0].issues.some((issue) => issue === 'whole_slide_flattened' || issue === 'text_kept_as_image') && (
            <p>Those words stay inside the picture — retype them in Canva after you import the file.</p>
          )}
        </div>
      ) : (
        <div className="min-w-0 space-y-1.5">
          <p className="font-medium">
            {blocking ? `${slideWord} won’t be fully editable in Canva` : `${slideWord} need a closer look in Canva`}
          </p>
          <ul className="space-y-1">
            {groups.map((group) => (
              <li key={group.slides.join(',')} data-slide-issue={group.slides.join(',')}>
                <span className="font-medium">{formatSlideNumbers(group.slides)}:</span>{' '}
                {describe(group.issues, group.slides.length > 1)}
              </li>
            ))}
          </ul>
          {editableCount > 0 && (
            <p>{editableCount === 1 ? 'The other slide is fully editable.' : `The other ${editableCount} slides are fully editable.`}</p>
          )}
        </div>
      )}
    </div>
  )
}

function useCarouselSeedreamEdits({
  contentId,
  allVariants,
  initialSeedreamEdits,
  onEditReady,
  onSelect,
}: {
  contentId: string
  allVariants: CarouselRenderVariant[]
  initialSeedreamEdits: SeedreamSavedEdit[]
  onEditReady: () => Promise<void>
  onSelect: (variant: CarouselRenderVariant) => Promise<void>
}) {
  const [layerTarget, setLayerTarget] = useState<{ variantId: string; slideNumber: number } | null>(null)
  const [editTarget, setEditTarget] = useState<{
    variantId: string
    slideNumber: number
    imageUrl: string
    mode: 'compose' | 'status'
  } | null>(null)
  const [editStatusTarget, setEditStatusTarget] = useState<{ variantId: string; slideNumber: number } | null>(null)
  const [savedEdits, setSavedEdits] = useState<Record<string, SeedreamSavedEdit | null>>(() => {
    const indexed: Record<string, SeedreamSavedEdit | null> = {}
    for (const edit of initialSeedreamEdits) {
      const key = seedreamEditSourceKey(edit)
      if (!(key in indexed)) indexed[key] = edit
    }
    return indexed
  })
  const notifiedReadyEdits = useRef(new Set<string>())
  const [editRefreshErrors, setEditRefreshErrors] = useState<Record<string, string>>({})

  const activeEditSources = Object.values(savedEdits).flatMap((edit) => (
    edit && ACTIVE_SEEDREAM_EDIT_STATUSES.has(edit.status)
      ? [{
          key: seedreamEditSourceKey(edit),
          variantId: edit.source_variant_id,
          slideNumber: edit.source_slide_number,
        }]
      : []
  ))
  const activeEditSourceSignature = activeEditSources.map((source) => source.key).join('|')

  const savedEditForVariant = (variantId: string, slideNumber: number) => (
    savedEdits[`${variantId}:${slideNumber}`]
    ?? Object.values(savedEdits).find((edit) => (
      edit?.result_variant_id === variantId && edit.source_slide_number === slideNumber
    ))
    ?? null
  )

  /** The recorded outcome of a finished edit, read off the version it made. */
  const applyForEdit = (edit: SeedreamSavedEdit | null): SlideEditApply | null => {
    if (!edit?.result_variant_id) return null
    return readSlideEditApply(allVariants.find((variant) => variant.id === edit.result_variant_id)?.renderMetadata, edit.id)
  }

  /** A slide whose last edit was switched in is edited from the version now showing, so edits stack. */
  const stackedSource = (variantId: string, slideNumber: number): CarouselRenderVariant | null => {
    const apply = applyForEdit(savedEditForVariant(variantId, slideNumber))
    if (apply?.status !== 'applied' || apply.variant_id === variantId) return null
    return allVariants.find((variant) => variant.id === apply.variant_id) ?? null
  }

  const loadSavedEdits = useCallback(async () => {
    if (activeEditSources.length === 0) return
    const results = await Promise.all(activeEditSources.map(async (source) => {
      try {
        const response = await fetch(
          `/api/content-feed/${contentId}/render-variants/${source.variantId}/edit?slide=${source.slideNumber}`,
          { cache: 'no-store' },
        )
        if (!response.ok) return null
        const body = await response.json().catch(() => ({})) as { edit?: SeedreamSavedEdit | null }
        return body.edit ? [source.key, body.edit] as const : null
      } catch {
        return null
      }
    }))
    const updates = Object.fromEntries(
      results.filter((result): result is readonly [string, SeedreamSavedEdit] => result !== null),
    ) as Record<string, SeedreamSavedEdit>
    const newlyReady = Object.values(updates).find((edit) => (
      edit.status === 'ready' && !notifiedReadyEdits.current.has(edit.id)
    ))
    setSavedEdits((current) => ({ ...current, ...updates }))
    if (newlyReady) {
      notifiedReadyEdits.current.add(newlyReady.id)
      const sourceTarget = {
        variantId: newlyReady.source_variant_id,
        slideNumber: newlyReady.source_slide_number,
      }
      const resultTarget = {
        variantId: newlyReady.result_variant_id ?? newlyReady.source_variant_id,
        slideNumber: newlyReady.source_slide_number,
      }
      const readyKey = seedreamEditSourceKey(newlyReady)
      setEditStatusTarget(sourceTarget)
      setEditRefreshErrors((current) => {
        if (!(readyKey in current)) return current
        const next = { ...current }
        delete next[readyKey]
        return next
      })
      try {
        await onEditReady()
        setEditStatusTarget(resultTarget)
      } catch (error) {
        setEditRefreshErrors((current) => ({
          ...current,
          [readyKey]: seedreamEditRefreshError(error),
        }))
      }
    }
  // The signature is the stable identity boundary; the derived array is recreated with the same data.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, activeEditSourceSignature, onEditReady])

  const refreshReadyEditCarousel = useCallback(async (
    edit: SeedreamSavedEdit,
    options: { notifyOnSuccess?: boolean } = {},
  ) => {
    const key = seedreamEditSourceKey(edit)
    setEditRefreshErrors((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
    try {
      await onEditReady()
      setEditStatusTarget({
        variantId: edit.result_variant_id ?? edit.source_variant_id,
        slideNumber: edit.source_slide_number,
      })
      if (options.notifyOnSuccess) toast.success('Edited carousel refreshed.')
    } catch (error) {
      setEditRefreshErrors((current) => ({
        ...current,
        [key]: seedreamEditRefreshError(error),
      }))
    }
  }, [onEditReady])

  useEffect(() => {
    const active = activeEditSources[0]
    if (!active) return
    setEditStatusTarget((current) => current ?? {
      variantId: active.variantId,
      slideNumber: active.slideNumber,
    })
    const timer = window.setInterval(() => void loadSavedEdits(), 4_000)
    return () => window.clearInterval(timer)
  // The signature is the actual timer boundary; the derived array is intentionally excluded.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEditSourceSignature, loadSavedEdits])

  const queueEdit = async (request: SeedreamTargetedEditRequest) => {
    if (!editTarget) return
    const response = await fetch(`/api/content-feed/${contentId}/render-variants/${editTarget.variantId}/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slideIndex: editTarget.slideNumber - 1,
        instruction: request.instruction,
        selection: request.selection,
        protectedAreas: request.protectedAreas,
        requestKey: request.requestKey,
      }),
    })
    const body = await response.json().catch(() => ({})) as { error?: string; edit?: SeedreamSavedEdit }
    if (!response.ok) throw new Error(body.error ?? 'The edit could not be queued.')
    if (!body.edit) throw new Error('The server did not return a durable edit record.')
    const key = `${editTarget.variantId}:${editTarget.slideNumber}`
    setSavedEdits((current) => ({ ...current, [key]: body.edit! }))
    setEditTarget((current) => current ? { ...current, mode: 'status' } : current)
    setEditStatusTarget({ variantId: editTarget.variantId, slideNumber: editTarget.slideNumber })
    // ENG-2010 — the open Library marks the card "Changing slide …" before any reload.
    window.dispatchEvent(new CustomEvent<SlideEditQueuedDetail>(SLIDE_EDIT_QUEUED_EVENT, {
      detail: { contentOutputId: contentId, slideNumber: editTarget.slideNumber },
    }))
    toast.success('Edit started. The slide is switched in when it is done; you can leave this page.')
  }

  const composeEdit = (variant: CarouselRenderVariant, slideNumber: number, url: string) => {
    const showing = stackedSource(variant.id, slideNumber)
    setEditTarget({
      variantId: showing?.id ?? variant.id,
      slideNumber,
      imageUrl: showing?.imageUrls[slideNumber - 1] ?? url,
      mode: 'compose',
    })
  }

  const openEdit = (variant: CarouselRenderVariant, slideNumber: number, url: string) => {
    const savedEdit = savedEditForVariant(variant.id, slideNumber)
    if (savedEdit) {
      setEditStatusTarget({ variantId: variant.id, slideNumber })
      const sourceVariant = allVariants.find((candidate) => candidate.id === savedEdit.source_variant_id)
      setEditTarget({
        variantId: savedEdit.source_variant_id,
        slideNumber,
        imageUrl: sourceVariant?.imageUrls[slideNumber - 1] ?? url,
        mode: 'status',
      })
      return
    }
    composeEdit(variant, slideNumber, url)
  }

  const dialog = editTarget ? (
    <SeedreamTargetedEditDialog
      open
      title={`Edit slide ${editTarget.slideNumber}`}
      wholeLabel="Whole slide"
      resultNote="When it is done, the edited slide goes into the carousel on its own. The earlier version is kept in the versions list."
      sourceUrl={editTarget.imageUrl}
      sourceAlt={`Source slide ${editTarget.slideNumber}`}
      job={(() => {
        if (editTarget.mode !== 'status') return null
        const savedEdit = savedEdits[`${editTarget.variantId}:${editTarget.slideNumber}`]
        if (!savedEdit) return null
        const resultVariant = savedEdit.result_variant_id
          ? allVariants.find((variant) => variant.id === savedEdit.result_variant_id)
          : null
        const apply = applyForEdit(savedEdit)
        return {
          id: savedEdit.id,
          status: savedEdit.status,
          instruction: savedEdit.instruction,
          selection: savedEdit.selection,
          protectedAreas: savedEdit.protected_areas,
          resultUrl: resultVariant?.imageUrls[editTarget.slideNumber - 1] ?? null,
          errorMessage: savedEdit.error_message,
          readyCopy: slideEditReadyCopy(apply, editTarget.slideNumber),
        }
      })()}
      onOpenChange={(open) => { if (!open) setEditTarget(null) }}
      onSubmit={queueEdit}
      onStartNew={() => setEditTarget((current) => {
        if (!current) return current
        const showing = stackedSource(current.variantId, current.slideNumber)
        return showing
          ? { variantId: showing.id, slideNumber: current.slideNumber, imageUrl: showing.imageUrls[current.slideNumber - 1] ?? current.imageUrl, mode: 'compose' }
          : { ...current, mode: 'compose' }
      })}
      onUseResult={(() => {
        if (editTarget.mode !== 'status') return undefined
        const savedEdit = savedEdits[`${editTarget.variantId}:${editTarget.slideNumber}`]
        const resultVariant = savedEdit?.result_variant_id
          ? allVariants.find((variant) => variant.id === savedEdit.result_variant_id)
          : null
        // ENG-2010 — an edit already switched in has nothing left to use.
        if (!resultVariant || applyForEdit(savedEdit ?? null)?.status === 'applied') return undefined
        return async () => {
          await onSelect(resultVariant)
          setEditTarget(null)
        }
      })()}
      resultActionLabel="Use edited carousel"
    />
  ) : null

  return {
    layerTarget,
    setLayerTarget,
    /** ENG-2237 — re-reads the carousel after an on-slide edit is saved or undone. */
    refreshCarousel: onEditReady,
    editStatusTarget,
    savedEditForVariant,
    applyForEdit,
    editRefreshErrors,
    refreshReadyEditCarousel,
    openEdit,
    composeEdit,
    dialog,
  }
}

type CarouselSeedreamEdits = ReturnType<typeof useCarouselSeedreamEdits>

/** ENG-2237 — a layer target that follows whichever version is showing (set by an on-slide save). */
const SHOWING_VERSION = 'showing'

function CarouselSlideSeedreamControls({
  contentId,
  variant,
  slideNumber,
  url,
  seedream,
  className,
}: {
  contentId: string
  variant: CarouselRenderVariant
  slideNumber: number
  url: string
  seedream: CarouselSeedreamEdits
  className?: string
}) {
  const savedEdit = seedream.savedEditForVariant(variant.id, slideNumber)
  const editActive = savedEdit ? ACTIVE_SEEDREAM_EDIT_STATUSES.has(savedEdit.status) : false
  const editBlocked = savedEdit ? BLOCKING_SEEDREAM_EDIT_STATUSES.has(savedEdit.status) : false
  const visibleEdit = seedream.editStatusTarget?.variantId === variant.id
    && seedream.editStatusTarget.slideNumber === slideNumber
    ? savedEdit
    : null
  const visibleEditCopy = visibleEdit ? seedreamEditStatusCopy(visibleEdit, seedream.applyForEdit(visibleEdit)) : null
  const visibleEditRefreshError = visibleEdit
    ? seedream.editRefreshErrors[seedreamEditSourceKey(visibleEdit)] ?? null
    : null
  // ENG-2237 — a painted slide opens the on-slide editor (its words and logo as movable layers) in place of the
  // read-only layer view; other renders, and deck-layout versions (words already set as layers), keep the layer view.
  const onSlideEditor = variant.method === 'ai_reference' && variant.renderMetadata?.layout !== 'deck'
  // After an on-slide save the editor follows the version SHOWING: the saved version replaces the one it opened on,
  // and an editor tied to one version id unmounted in the moment between the two (losing the saved view).
  const layerOpen = seedream.layerTarget?.slideNumber === slideNumber
    && (seedream.layerTarget.variantId === variant.id || (seedream.layerTarget.variantId === SHOWING_VERSION && variant.isSelected))
  const toggleLayers = () => seedream.setLayerTarget(layerOpen ? null : { variantId: variant.id, slideNumber })

  return (
    <div className={className}>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 type-micro"
          onClick={toggleLayers}
        >
          {onSlideEditor ? <Move className="mr-1 h-3 w-3" /> : <Layers3 className="mr-1 h-3 w-3" />}
          {onSlideEditor ? 'Edit on slide' : 'Layers'} · slide {slideNumber}
        </Button>
        {variant.method === 'ai_reference' && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 type-micro"
            onClick={() => seedream.openEdit(variant, slideNumber, url)}
          >
            {editActive ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Pencil className="mr-1 h-3 w-3" />}
            {savedEdit?.status === 'provider_unknown'
              ? 'Needs review'
              : editBlocked
                ? 'Editing'
                : savedEdit?.status === 'ready'
                  ? 'Edited'
                  : 'Edit'} · slide {slideNumber}
          </Button>
        )}
      </div>
      {layerOpen && onSlideEditor && (
        <SlideLayerEditor
          // Keyed by slide only: a save switches in a new version, and the editor stays open on it to show the result.
          key={`slide-layers-${slideNumber}`}
          contentId={contentId}
          variantId={variant.id}
          slideNumber={slideNumber}
          onSaved={async (saved) => {
            // Opened on the version showing: follow it to the saved one. Opened from the versions list on another
            // version: stay where it was opened, so its saved view (Keep / Undo) stays on screen.
            if (saved?.outcome.status === 'applied' && variant.isSelected) seedream.setLayerTarget({ variantId: SHOWING_VERSION, slideNumber })
            await seedream.refreshCarousel()
          }}
          onClose={() => seedream.setLayerTarget(null)}
        />
      )}
      {layerOpen && !onSlideEditor && (
        <div className="rounded-xl bg-stage p-2">
          <LayerDecompositionPanel
            key={`${variant.id}-${slideNumber}`}
            startEndpoint={`/api/content-feed/${contentId}/render-variants/${variant.id}/decompositions?slide=${slideNumber}`}
          />
        </div>
      )}
      {visibleEdit && visibleEditCopy && url && (
        <div className={`rounded-xl border p-3 type-body-xs ${
          visibleEditCopy.tone === 'success'
            ? 'border-success/30 bg-success/[0.08] text-success'
            : visibleEditCopy.tone === 'danger'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : visibleEditCopy.tone === 'warning'
                ? 'border-warning/30 bg-warning/[0.08] text-warning'
                : 'border-border bg-muted/40 text-foreground'
        }`}>
          <div className="flex items-start gap-2">
            {visibleEditCopy.tone === 'working' && <Loader2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 animate-spin" />}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{visibleEditCopy.title} · slide {slideNumber}</p>
              <p className="mt-0.5 opacity-80">{visibleEditCopy.message}</p>
              <p className="mt-1 truncate opacity-65">“{visibleEdit.instruction}”</p>
              {visibleEditRefreshError && (
                <p className="mt-1 type-micro text-warning">
                  {visibleEditRefreshError}
                </p>
              )}
            </div>
          </div>
          {visibleEdit.status === 'ready' && visibleEditRefreshError && (
            <Button
              size="sm"
              variant="outline"
              className="mt-2 h-7 bg-background type-micro"
              onClick={() => void seedream.refreshReadyEditCarousel(visibleEdit, { notifyOnSuccess: true })}
            >
              <RefreshCw className="mr-1 h-3 w-3" /> Refresh carousel
            </Button>
          )}
          {(visibleEdit.status === 'ready' || visibleEdit.status === 'failed' || visibleEdit.status === 'expired') && (
            <Button
              size="sm"
              variant="outline"
              className="mt-2 h-7 bg-background type-micro"
              onClick={() => seedream.composeEdit(variant, slideNumber, url)}
            >
              <Pencil className="mr-1 h-3 w-3" /> Create another edit
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function CarouselVariantComparison({
  contentId,
  variants,
  seedream,
  selectingVariant,
  onSelect,
  exportingVariant,
  preparingVariant,
  partialExportVariants,
  exportReasonCodes,
  exportSlideIssues,
  exportClassifications,
  exportPreparations,
  exportFontReports,
  onExport,
  onPrepareExport,
  exportEnabled = true,
}: {
  contentId: string
  variants: CarouselRenderVariant[]
  seedream: CarouselSeedreamEdits
  selectingVariant: string | null
  onSelect: (variant: CarouselRenderVariant) => Promise<void>
  exportingVariant: string | null
  preparingVariant: string | null
  partialExportVariants: Set<string>
  exportReasonCodes: Record<string, string[]>
  exportSlideIssues: Record<string, CarouselExportSlideIssues[]>
  exportClassifications: Record<string, 'checking' | 'layered' | 'partial' | 'unavailable'>
  exportPreparations: Record<string, {
    required: boolean; status: string; completedSlides: number; expectedSlides: number
  }>
  exportFontReports: Record<string, Array<{
    slide: number; role: string; detected: string; selected: string; match: boolean;
    requestedSizePx: number; exportSizePx: number; requestedSizePt: number; exportSizePt: number
  }>>
  onExport: (variant: CarouselRenderVariant, allowPartial?: boolean) => Promise<void>
  onPrepareExport: (variant: CarouselRenderVariant) => Promise<void>
  exportEnabled?: boolean
}) {
  // ENG-698: Seedream layers is the default way to prepare an AI-reference carousel for Canva;
  // the GPT Image 2.5 Flare five-step scan stays available as the alternative.
  const [canvaMethod, setCanvaMethod] = useState<'seedream' | 'gpt_image_2'>('seedream')
  return (
    <div className={`grid gap-4 ${variants.length > 1 ? 'md:grid-cols-2' : ''}`}>
      {variants.map((variant) => {
        const selectable = (variant.status === 'pass' || variant.status === 'needs_review')
          && variant.imageUrls.length > 0
        const exportClassification = exportClassifications[variant.id] ?? 'checking'
        const exportUnavailable = exportClassification === 'unavailable'
        const exportChecking = exportClassification === 'checking'
        const preparation = exportPreparations[variant.id]
        const preparationRequired = variant.method === 'ai_reference' && preparation?.required === true
        const preparationActive = preparingVariant === variant.id
          || ['queued', 'analysing', 'cleaning', 'reconstructing'].includes(preparation?.status ?? '')
        const fontMismatch = exportFontReports[variant.id]?.find((font) => !font.match)
        // Both methods run slide by slide in the same grid; only the preparation step differs.
        const seedreamCanva = Boolean(exportEnabled) && variant.isSelected && variant.method === 'ai_reference'
        // 'partial' also covers harmless notes (no logo, nudged text box); only warn when a slide
        // really has something baked into the picture.
        const slideIssues = exportSlideIssues[variant.id] ?? []
        const partialExport = partialExportVariants.has(variant.id) && slideIssues.length > 0
        const logoMissing = partialExportVariants.has(variant.id)
          && (exportReasonCodes[variant.id] ?? []).includes('workspace_logo_missing')
        const typographyMode = typeof variant.renderMetadata.typography_mode === 'string'
          ? variant.renderMetadata.typography_mode as CarouselTypographyMode
          : null
        const firstSlide = Array.isArray(variant.renderMetadata.slides)
          ? variant.renderMetadata.slides[0] as Record<string, unknown> | undefined
          : undefined
        const typographyResolution = firstSlide?.typography_resolution as CarouselTypographyResolution | undefined
        /**
         * ENG-454 — why a slide is missing, which the renderer has always stored and this panel has
         * never read. A variant used to show only the bare word "failed", so an operator could see
         * that something went wrong and never what. The commonest cause by far is the image provider
         * declining the subject, which is worth saying rather than leaving them to guess.
         */
        const slideErrorByPosition = new Map<number, string>(
          (Array.isArray(variant.renderMetadata.slides) ? variant.renderMetadata.slides : [])
            .map((slide) => slide as Record<string, unknown>)
            .filter((slide) => typeof slide.error === 'string' && typeof slide.position === 'number')
            .map((slide) => [
              slide.position as number,
              /safety system|moderation/i.test(slide.error as string)
                ? 'the image provider declined this subject'
                : /timeout|aborted/i.test(slide.error as string)
                  ? 'the image provider timed out'
                  : 'image generation failed',
            ]),
        )
        // ENG-820: the card's action belongs beside the status, at the top. Below a full grid of
        // slide images it sat a screen or more down, so the button that selects an attempt was out
        // of sight exactly when the operator had finished looking at the attempt.
        const variantAction = seedreamCanva ? null : variant.isSelected && exportEnabled ? (
          <div className="flex flex-col items-end gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-9 bg-background px-3 text-xs"
              disabled={exportingVariant !== null || preparingVariant !== null || exportChecking || (exportUnavailable && !preparationRequired)}
              aria-label={preparationRequired
                ? 'Prepare Canva export'
                : exportUnavailable
                ? 'Canva export unavailable'
                : partialExport
                  ? 'Download partially editable Canva export'
                  : 'Download Canva export'}
              onClick={() => preparationRequired
                ? onPrepareExport(variant)
                : onExport(variant, partialExportVariants.has(variant.id))}
            >
              {exportingVariant === variant.id || preparationActive
                ? <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                : <Download className="mr-1 h-3 w-3" />}
              {exportChecking
                ? 'Checking editability…'
                : preparationRequired
                  ? preparationActive
                    ? `Preparing Canva export ${preparation?.completedSlides ?? 0}/${preparation?.expectedSlides ?? variant.imageUrls.length}…`
                    : 'Prepare Canva export'
                : exportUnavailable
                  ? 'Canva export unavailable'
                  : partialExport
                    ? 'Download partial Canva export'
                    : 'Download Canva export'}
            </Button>
            {(!exportUnavailable || preparationRequired) && (
              <span className="text-right type-micro text-muted-foreground">
                PowerPoint file (.pptx) · import into Canva
              </span>
            )}
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="h-9 bg-background px-3 text-xs"
            disabled={!selectable || selectingVariant !== null}
            onClick={() => onSelect(variant)}
          >
            {selectingVariant === variant.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            Use this output
          </Button>
        )
        return (
          <section
            key={variant.id}
            className="overflow-hidden rounded-xl border border-border bg-background"
          >
            <div className="space-y-3 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  {variant.method === 'ai_reference'
                    ? <Sparkles aria-hidden className="h-4 w-4" />
                    : <Layers3 aria-hidden className="h-4 w-4" />}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    {variant.method === 'ai_reference' ? 'AI + selected references' : 'Layered — editable text'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {variant.method === 'ai_reference'
                      ? 'Whole-slide AI output; verify copy and brand fidelity.'
                      : variant.isSelected
                        ? 'Clean GPT Image 2.5 Flare background with drawn brand typography — exports to Canva as editable layers.'
                        : 'Clean GPT Image 2.5 Flare background with drawn brand typography — select it to export editable layers to Canva.'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 type-micro capitalize ${
                  variant.status === 'failed'
                    ? 'border-destructive/30 bg-destructive/10 text-destructive'
                    : variant.status === 'pass'
                      ? 'border-success/30 bg-success/[0.08] text-success'
                      : 'border-warning/30 bg-warning/[0.08] text-warning'
                }`}>
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
                  {variant.status.replace('_', ' ')}
                </span>
                {variantAction}
              </div>
            </div>
            {variant.method === 'ai_reference' && typographyResolution && (
              <div className={`rounded-md border px-2.5 py-2 type-body-xs ${
                typographyResolution.compatibility === 'forced' || typographyResolution.compatibility === 'poor'
                  ? 'border-warning/30 bg-warning/[0.08] text-warning'
                  : 'border-success/30 bg-success/[0.08] text-success'
              }`}>
                <div className="font-medium">
                  Typography: {typographyMode ? carouselTypographyModeLabel(typographyMode) : typographyResolution.mode}
                </div>
                <div>
                  Detected {typographyResolution.detected.familyCategory.replace('_', ' ')} · {typographyResolution.detected.sizePx}px · {typographyResolution.detected.weight}
                  {' → '}{typographyResolution.selected.family} {typographyResolution.selected.weight}
                </div>
                {typographyResolution.fallbackReason && <div>{typographyResolution.fallbackReason.replaceAll('_', ' ')}</div>}
              </div>
            )}
            {variant.isSelected && selectable && !seedreamCanva && (
              <div className="hidden flex-wrap items-center gap-2 lg:flex">
                {variant.imageUrls.map((url, index) => url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={`${variant.id}-thumb-${index}`}
                    src={url}
                    alt=""
                    aria-hidden
                    style={{ aspectRatio: variantCanvasAspect(variant.renderMetadata) }}
                    className="h-20 rounded-md border border-border object-cover"
                  />
                ) : (
                  <div
                    key={`${variant.id}-thumb-${index}`}
                    aria-hidden
                    style={{ aspectRatio: variantCanvasAspect(variant.renderMetadata) }}
                    className="h-20 rounded-md border border-dashed border-border bg-muted"
                  />
                ))}
                <span className="ml-2 text-xs text-muted-foreground">
                  {variant.imageUrls.filter(Boolean).length} slides · full size and editable under “Edit slides one by one” below
                </span>
              </div>
            )}
            {(!variant.isSelected || selectable) && (
              <div className={variant.isSelected
                ? 'space-y-2 lg:hidden'
                : `grid gap-4 ${variants.length > 1 ? '' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
                {variant.imageUrls.map((url, index) => {
                  const slideNumber = index + 1
                  return (
                    <div key={`${variant.id}-${index}`} data-carousel-slide={slideNumber} className="space-y-2">
                      {!variant.isSelected && (url ? (
                        <div className="space-y-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`${variant.method} slide ${slideNumber}`} className="w-full rounded-lg border border-border" />
                          <ContentImageDownloadButton
                            endpoint={imageDownloadEndpoint(contentId, 'carousel', {
                              position: slideNumber,
                              variantId: variant.id,
                            })}
                            label="Download image"
                            ariaLabel={`Download ${variant.method} image for slide ${slideNumber}`}
                          />
                        </div>
                      ) : (
                        <div style={{ aspectRatio: variantCanvasAspect(variant.renderMetadata) }} className="flex w-full items-center justify-center rounded-lg border border-dashed border-destructive/30 bg-destructive/10 px-3 text-center type-body-xs text-destructive">
                          Slide {slideNumber} didn’t render
                          {slideErrorByPosition.get(slideNumber) ? ` — ${slideErrorByPosition.get(slideNumber)}` : ''}
                        </div>
                      ))}
                      {variant.isSelected && url && (
                        <p className="type-micro uppercase text-muted-foreground">Slide {slideNumber}</p>
                      )}
                      {selectable && url && (
                        <CarouselSlideSeedreamControls
                          contentId={contentId}
                          variant={variant}
                          slideNumber={slideNumber}
                          url={url}
                          seedream={seedream}
                          className={variant.isSelected ? 'space-y-2 lg:hidden' : 'space-y-2'}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            </div>
            <div className="space-y-3 border-t border-border/60 bg-muted/30 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 type-micro text-muted-foreground">
              <span>Attempt {variant.attemptNumber}</span>
              {variant.model && (
                <>
                  <span aria-hidden>·</span>
                  <span>{isCarouselAiImageModel(variant.model) ? carouselAiImageModelLabel(variant.model) : variant.model}</span>
                </>
              )}
              {variant.isSelected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-success/[0.08] px-2 py-0.5 font-medium text-success">
                  <CheckCircle2 aria-hidden className="h-3 w-3" />
                  Selected output
                </span>
              )}
            </div>
            {seedreamCanva && (
              <CarouselSeedreamCanvaPanel
                contentId={contentId}
                variantId={variant.id}
                imageUrls={variant.imageUrls}
                method={canvaMethod}
                onMethodChange={setCanvaMethod}
                onEditSlide={(position, url) => seedream.openEdit(variant, position, url)}
              />
            )}
            {variant.isSelected && !seedreamCanva && (partialExport || logoMissing || fontMismatch || (exportUnavailable && !preparationRequired)) && (
              <div className="space-y-1.5">
                {partialExport && (
                  <PartialExportNotice slideIssues={slideIssues} slideCount={variant.imageUrls.length} />
                )}
                {logoMissing && (
                  <p className="type-micro text-muted-foreground">
                    No logo was added because this workspace doesn’t have one saved yet.
                  </p>
                )}
                {fontMismatch && (
                  <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2 type-micro text-warning">
                    <AlertTriangle aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span>
                      Font changed: detected {fontMismatch.detected} → exporting {fontMismatch.selected}
                      {fontMismatch.exportSizePx !== fontMismatch.requestedSizePx
                        ? ` · resized ${fontMismatch.requestedSizePx}px → ${fontMismatch.exportSizePx}px to fit`
                        : ` · ${fontMismatch.exportSizePx}px = ${fontMismatch.exportSizePt}pt in Canva`}
                    </span>
                  </div>
                )}
                {exportUnavailable && !preparationRequired && (
                  <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 type-micro text-destructive">
                    <AlertTriangle aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span>Required editable assets could not be reconstructed safely.</span>
                  </div>
                )}
              </div>
            )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────
 * ENG-370 — the attention panel.
 *
 * WHAT IT IS FOR. When a piece is held back, the reason is already stored in readable English —
 * the rule broken, the offending sentence quoted, the measure that was exceeded — and until now
 * the screen threw all of it away. The card showed one fixed sentence ("A member of the A47 team
 * has to clear it…") and the opened piece showed nothing. A badge that says "fetch a staff member"
 * cannot tell someone the fix is deleting one sentence.
 *
 * WHAT IT IS NOT. It is a DISPLAY over records that already exist. It runs no check, stores no
 * verdict, and widens nobody's authority: the only two things it can do are open the editor and
 * call the review endpoint the card buttons already call. Nothing it renders rejects or clears a
 * piece by itself.
 *
 * It follows this file's own carousel pattern deliberately (KTD2): a guidance map from machine
 * records to operator sentences, and a `<details>` that opens itself when there is something to
 * say — the same shape as `QA_REASON_GUIDANCE` + `CarouselQaDetails` below.
 * ─────────────────────────────────────────────────────────────────────────────────────────────*/

/** One unmet check, as the panel says it. */
interface AttentionLine {
  key: string
  /** The rule, in the publication's own words or in plain English. Never a code. */
  rule: string
  /** What was found. One sentence. */
  detail: string
  /**
   * The offending text itself — present ONLY when the record confirms it describes the body on
   * screen (KTD5). A quote from prose that has since been rewritten sends someone hunting for a
   * sentence that is not there, which is worse than no quote at all.
   */
  quote?: string
  /** Shown in a quote's place when the record cannot vouch for the current text. */
  changedSince?: boolean
  /** The ONE thing that resolves this line. */
  action: string
}

/** Requirements-record descriptors that describe the body currently on screen (KTD5). */
const REQUIREMENTS_DESCRIBES_SHIPPING = new Set(['original', 'repaired', 'guideline_repaired'])
/** ENG-371 descriptors that describe the body currently on screen (KTD5). */
const WRITING_RULE_DESCRIBES_SHIPPING = new Set(['shipping', 'guideline_repaired'])

/**
 * The ENG-326 structure checker's codes, in an operator's words (KTD6).
 *
 * ⚠ THREE SEPARATE SYSTEMS MEASURE LENGTH HERE and their wording must never be interchangeable:
 * this one counts the opening summary's shape and words per paragraph; the ENG-317 word band lives
 * inside the standing-rules record; ENG-371 counts words per sentence and sentences per paragraph.
 * One system's copy describing another's record would send an operator to edit the wrong thing.
 */
const REQUIREMENT_GUIDANCE: Record<string, (v: RequirementViolationLine) => { rule: string; detail: string }> = {
  opening_summary_missing: () => ({
    rule: 'Every article opens with a short summary.',
    detail: 'This one has no opening summary.',
  }),
  opening_summary_bullet_count: (v) => ({
    rule: `The opening summary is set at ${v.expected} bullet points.`,
    detail: `This one has ${v.actual}.`,
  }),
  opening_summary_bullet_words: (v) => ({
    rule: `Each opening-summary bullet stays under ${v.max} words.`,
    detail: `Bullet ${(v.index ?? 0) + 1} runs to ${v.actual} words.`,
  }),
  paragraph_words: (v) => ({
    rule: `Paragraphs stay under ${v.max} words.`,
    detail: `Paragraph ${(v.index ?? 0) + 1} runs to ${v.actual} words.`,
  }),
}

/** ENG-371's two counting rules, in an operator's words (KTD6). */
const WRITING_RULE_GUIDANCE: Record<string, (v: WritingRuleViolationLine) => { rule: string; detail: string }> = {
  sentence_length: (v) => ({
    rule: `Sentences stay under ${v.limit} words.`,
    detail: `One sentence runs to ${v.measured} words.`,
  }),
  paragraph_length: (v) => ({
    rule: `Paragraphs stay under ${v.limit} sentences.`,
    detail: `One paragraph runs to ${v.measured} sentences.`,
  }),
}

/**
 * Turn the stored records into the lines the panel shows.
 *
 * PURE, and ordered hardest-first: the two things that stop a piece publishing, then the two
 * advisory measurements, then the decision it is waiting on. An operator reading top-down meets the
 * thing that has to change before the thing that someone merely ought to look at.
 *
 * A check with no record contributes NO line. That is the whole of R7 in one rule: this function
 * cannot manufacture a finding, and it never says "passed" — silence is silence.
 */
function buildAttentionLines(
  detail: ContentDetail,
  canApprove: boolean,
  alsoShowingNotChecked: boolean,
): AttentionLine[] {
  const lines: AttentionLine[] = []
  // Per the standing constraint: approving clears the decision the piece is waiting on, NOT the
  // stored finding. The copy therefore offers approval as a judgement call, never as a fix, and
  // never promises the card's badge goes away.
  const orApprove = canApprove ? ', or approve it as OK' : ''

  // ─── 1. The publication's own standing rules ───
  const violations = detail.guidelineViolations ?? []
  if (detail.guidelineVerdict === 'violated') {
    for (const [index, violation] of violations.entries()) {
      lines.push({
        key: `guideline-${index}`,
        rule: violation.redLine,
        detail: violation.reason,
        action: `Edit that sentence${orApprove}.`,
      })
    }
    if (violations.length === 0) {
      // ─── A BLOCK WITH NOTHING NAMED — only reachable on a row from before 2026-08-22 ───
      //
      // Two things had to be true for this: the word band used to REFUSE (it now only warns, and
      // is rendered in its own advisory section below), and until ENG-385 the breach was never
      // written into the record. So a row reaching here is a legacy length block whose measure was
      // never stored — the count and the limit genuinely cannot be shown, and this line says so
      // rather than inventing a number.
      //
      // Its own wording, never the structure checker's or the cap counter's — three systems measure
      // length here and one's copy must never describe another's record (KTD6).
      lines.push({
        key: 'guideline-length',
        rule: 'This piece is outside the article length this publication set.',
        detail: 'It was measured and did not fit. The count and the limit were not saved alongside the result, so they are not shown here.',
        action: `Make it shorter or longer${orApprove}.`,
      })
    }
  } else if (detail.guidelineVerdict === 'stale_after_violation') {
    // The piece broke a rule and was edited afterwards. The RULE is still true; the reason quotes
    // prose that may no longer exist, so it is withheld (KTD5).
    const rules = violations.length > 0 ? violations : [{ redLine: 'One of this publication’s standing rules', reason: '', category: null }]
    for (const [index, violation] of rules.entries()) {
      lines.push({
        key: `guideline-stale-${index}`,
        rule: violation.redLine,
        detail: 'This piece broke this rule, and its text was edited afterwards. Nobody has read the new version against it.',
        changedSince: true,
        action: `Read it through once more${orApprove}.`,
      })
    }
  }

  // ─── 2. Sources ───
  if (detail.sourcesGateReason) {
    lines.push({
      key: 'sources',
      rule: 'A piece built from research has to carry its sources.',
      detail: detail.sourcesGateReason,
      action: 'Make this piece again from its story — editing the text cannot add sources that were never captured.',
    })
  }

  // ─── 2b. A piece written from the client's own idea (ENG-1528) ───
  //
  // No news research stands behind it, so every figure nothing backs is listed for the person who
  // approves it. Flagged, never removed: the client may well be right; nobody has checked yet.
  const ideaClaims = detail.ownCopyClaims
  if (ideaClaims?.status === 'unchecked') {
    lines.push({
      key: 'own-copy-idea-unchecked',
      rule: "This piece was written from the client's own idea, and its figures could not be checked.",
      detail: 'Nothing was measured, so nothing passed. This is not a pass.',
      action: 'Check every figure, date and name before it goes out.',
    })
  } else if (ideaClaims?.status === 'flagged' && (ideaClaims.claims ?? []).length > 0) {
    lines.push({
      key: 'own-copy-idea-claims',
      rule: "This piece was written from the client's own idea, with no news research behind it.",
      detail: `Not backed by a confirmed fact or a source: ${(ideaClaims.claims ?? []).join(', ')}.`,
      action: `Check each with the client, or take it out${orApprove}.`,
    })
  } else if (ideaClaims?.status === 'review') {
    lines.push({
      key: 'own-copy-idea-review',
      rule: "This piece was written from the client's own idea, with no news research behind it.",
      detail: 'No figure, name or claim stood out, but nothing in it has been checked against a source.',
      action: 'Read it through before it goes out.',
    })
  }

  // ─── 3. The publication's structure rules (ENG-326) ───
  const requirements = detail.requirementsCheck
  if (detail.requirementsStatus === 'unchecked') {
    lines.push({
      key: 'requirements-unchecked',
      rule: 'This publication’s writing rules could not be checked.',
      detail: 'The article’s text could not be read, so nothing was measured against it. This is not a pass.',
      action: 'Open it and read it through before it goes out.',
    })
  } else if (detail.requirementsStatus === 'repair_failed' && requirements) {
    const found = (requirements.remainingViolations?.length ? requirements.remainingViolations : requirements.initialViolations) ?? []
    const describesBody = REQUIREMENTS_DESCRIBES_SHIPPING.has(requirements.describesBody ?? '')
    for (const [index, violation] of found.entries()) {
      const guidance = REQUIREMENT_GUIDANCE[violation.code ?? '']
      if (!guidance) continue // An unknown code invents nothing — better a missing line than a wrong one.
      const { rule, detail: measured } = guidance(violation)
      lines.push({
        key: `requirements-${index}`,
        rule,
        detail: measured,
        changedSince: !describesBody,
        action: `Edit the piece to bring it inside the rule${orApprove}.`,
      })
    }
  }

  // ─── 4. Sentence and paragraph caps, and the source minimum (ENG-371) ───
  const writingRule = detail.writingRuleCheck
  if (detail.writingRuleStatus === 'unchecked') {
    lines.push({
      key: 'writing-rule-unchecked',
      rule: 'The sentence and paragraph counts could not be run on this piece.',
      detail: 'Nothing was measured, so nothing passed. This is not a pass.',
      action: 'Read it through before it goes out.',
    })
  } else if (detail.writingRuleStatus === 'flagged' && writingRule) {
    const describesBody = WRITING_RULE_DESCRIBES_SHIPPING.has(writingRule.describesBody ?? '')
    for (const [index, violation] of (writingRule.violations ?? []).entries()) {
      const guidance = WRITING_RULE_GUIDANCE[violation.rule ?? '']
      if (!guidance) continue
      const { rule, detail: measured } = guidance(violation)
      lines.push({
        key: `writing-rule-${index}`,
        rule,
        detail: measured,
        // The quote is the point of storing the text at all — an index alone is not findable.
        // It is shown only when the record vouches for the body on screen (KTD5).
        quote: describesBody ? violation.text : undefined,
        changedSince: !describesBody,
        action: `Shorten it${orApprove}.`,
      })
    }
    const { sourceCount, sourceMinimum } = writingRule
    if (typeof sourceCount === 'number' && typeof sourceMinimum === 'number' && sourceCount < sourceMinimum) {
      lines.push({
        key: 'writing-rule-sources',
        rule: `This publication asks for at least ${sourceMinimum} independent sources.`,
        detail: `This piece cites ${sourceCount}.`,
        action: `Make it again with wider research${orApprove}.`,
      })
    }
  }

  // ─── 5. The article's length against the band this publication confirmed (ENG-317) ───
  //
  // ADVISORY, and placed here deliberately. Until 2026-08-22 a band miss REFUSED the piece and this
  // read as a blocking reason at the top of the panel. It warns now: a 420-word piece against a
  // 400-word cap wants trimming, it is not a piece that must not go out. So it sits with the other
  // two measurements, below everything that genuinely holds publication up.
  //
  // Rendered off the STORED measure and never off the verdict — which is the whole point of the
  // move. Reading `guidelineVerdict === 'violated'` here would have made every one of these lines
  // vanish the moment length stopped blocking, silently un-warning the operator.
  for (const [index, line] of (detail.guidelineLengthViolations ?? []).entries()) {
    lines.push({
      key: `guideline-length-${index}`,
      rule: line.redLine,
      detail: line.reason,
      action: `Trim or extend it to fit${orApprove}.`,
    })
  }

  // ─── 6. The decision the piece is waiting on ───
  //
  // ⚠ ONLY when something else is already on the panel. Awaiting review is the NORMAL state of a
  // fresh draft — most of the live table sits in it — so letting it raise the panel on its own would
  // put an amber "needs attention" box on almost every piece in the feed. That is the failure this
  // component's own carousel-badge comment names: two operators reading two identical-looking
  // warnings learn that one of them can be ignored, and then ignore both.
  //
  // Nothing is lost by holding it back. The card already says "Review needed" and already carries
  // Approve and Reject. What this line adds is CONTEXT — "and it is still waiting on you" beneath
  // the reasons — which only means anything when there are reasons above it.
  if (detail.reviewStatus === 'pending_review' && (lines.length > 0 || alsoShowingNotChecked)) {
    lines.push({
      key: 'review',
      rule: 'This piece is waiting for a decision.',
      detail: 'Nobody has approved or rejected it yet.',
      action: canApprove
        ? 'Approve it, or reject it with a reason.'
        : 'An independent approver decides content on this workspace.',
    })
  }

  return lines
}

function AttentionPanel({
  detail,
  onEdit,
  onApproved,
  onRequestReject,
  waitReason,
  canReview = true,
  viewOnly = false,
}: {
  detail: ContentDetail
  onEdit: () => void
  onApproved: () => void
  onRequestReject?: (id: string) => void
  /**
   * ENG-859 — why Approve and Edit are not available yet (the article's pictures are still landing).
   * Said beside the controls, not only in a tooltip, which never fires on a touchscreen.
   */
  waitReason?: string
  canReview?: boolean
  viewOnly?: boolean
}) {
  const [approving, setApproving] = useState(false)

  // The panel offers the review flow the viewer ALREADY HOLDS — which means it mirrors the card's
  // own two rules rather than inventing a third (KTD3):
  //
  //  * #399 — the review endpoint 403s a regulated workspace by design, because an independent
  //    human approver decides there. Hide the buttons rather than let someone click into a dead 403.
  //  * A piece already approved, rejected or published is not awaiting a decision, so re-offering
  //    one is a button that does nothing legible. The card does not show it either.
  //
  // The action SENTENCES change with the buttons, so the panel never suggests a door that is not
  // there — "or approve it as OK" on a screen with no approve button is a worse answer than silence.
  const { canApprove, canReject } = reviewAffordances(detail)

  // R6 — "not checked" is not a finding, it is the absence of one, and it is only meaningful where
  // a check was expected. The predicate is shared with the feed card's chip so the two can never
  // disagree about the same piece. Computed BEFORE the lines because the review-hold line asks
  // whether the panel is showing anything else at all.
  const notChecked = guidelineCheckNeverRan({
    formatCategory: detail.formatCategory,
    createdAt: detail.createdAt,
    guidelineVerdict: detail.guidelineVerdict,
  })
  const lines = buildAttentionLines(detail, canApprove, notChecked)

  if (lines.length === 0 && !notChecked) return null

  async function approve() {
    setApproving(true)
    try {
      const res = await fetch(`/api/content-feed/${detail.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      })
      if (!res.ok) {
        toast.error((await res.json().catch(() => ({}))).error || 'Could not approve this piece')
        return
      }
      onApproved()
      // Deliberately does NOT promise the card's badge goes away: approving settles the decision
      // this piece was waiting on; it does not erase what the check found.
      toast.success(
        lines.length > 0 ? 'Approved. What the checks found stays noted on this piece.' : 'Approved.',
      )
    } catch {
      toast.error('Could not approve this piece')
    } finally {
      setApproving(false)
    }
  }

  return (
    <details
      className="rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs text-warning"
      open={lines.length > 0 || notChecked}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium">
        <span>What needs attention</span>
        {lines.length > 0 && (
          <span className="rounded-full border border-current/20 px-2 py-0.5 type-micro">
            {lines.length} {lines.length === 1 ? 'thing' : 'things'}
          </span>
        )}
      </summary>

      <div className="mt-3 space-y-2">
        {lines.map((line) => (
          <div key={line.key} className="rounded-lg bg-card/70 p-3">
            <p className="font-medium">{line.rule}</p>
            <p className="mt-0.5 leading-relaxed">{line.detail}</p>
            {line.quote && (
              <blockquote className="mt-2 border-l-2 border-current/30 pl-2 italic leading-relaxed">
                {line.quote}
              </blockquote>
            )}
            {line.changedSince && (
              <p className="mt-1 type-micro opacity-80">
                The text has changed since this was checked, so the exact wording is not shown.
              </p>
            )}
            <p className="mt-1.5 type-micro opacity-90">{line.action}</p>
          </div>
        ))}

        {notChecked && (
          // The same statement the card's dashed chip makes, for whoever arrived here without
          // seeing the card. An empty result and a clean result look identical unless one of them
          // says so out loud.
          <div className="rounded-lg border border-dashed border-current/40 p-3">
            <p className="font-medium">Not checked yet</p>
            <p className="mt-0.5 leading-relaxed">
              Nobody has checked this piece against the publication’s standing writing rules. It has
              neither passed nor failed them.
            </p>
            <p className="mt-1.5 type-micro opacity-90">Read it through before it goes out.</p>
          </div>
        )}

        {/* EXISTING verbs only (KTD3). Edit opens the editor already on this screen; approve and
            reject call the same review endpoint the feed card's buttons call. No new authority is
            created here, and rejecting hands off to the feed's existing reason dialog rather than
            growing a second one. */}
        {(canReview || !viewOnly) && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!viewOnly && (
          <Button
            size="sm"
            variant="outline"
            className="type-micro h-11 lg:h-7 px-3"
            onClick={onEdit}
            disabled={Boolean(waitReason)}
          >
            <Pencil className="mr-1 h-3 w-3" />
            Edit the piece
          </Button>
          )}
          {/*
            Hidden below `lg`: on a phone `PhoneDecisionBar` is the single decision surface (KTD5).
            Leaving these would put two Approve controls on one flagged article — one pinned, one
            scrolled away inside the body — with nothing saying which is real, and these are `h-7`
            (28px) against the 44px floor. The flags and the Edit control above stay: those are what
            AttentionPanel is FOR.
          */}
          <div className="contents max-lg:hidden">
          {canReview && canApprove && (
            <Button size="sm" className="type-micro h-7 px-3" disabled={approving || Boolean(waitReason)} onClick={approve}>
              {approving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
              Approve as OK
            </Button>
          )}
          {canReview && canReject && onRequestReject && (
            <Button
              size="sm"
              variant="outline"
              className="type-micro h-7 px-3"
              disabled={approving}
              onClick={() => onRequestReject(detail.id)}
            >
              Reject
            </Button>
          )}
          </div>
        </div>
        )}
        {waitReason && <p className="type-micro opacity-80">{waitReason}.</p>}
      </div>
    </details>
  )
}

function CarouselStyleContractNotice({ contract }: { contract: CarouselStyleContract }) {
  const tone = contract.warning
    ? 'border-warning/30 bg-warning/[0.08] text-warning'
    : 'border-success/30 bg-success/[0.08] text-success'
  const title = carouselStyleContractTitle(contract)

  return (
    <div className={`rounded-xl border p-3 text-xs ${tone}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium">{title}</p>
        <span className="rounded-full border border-current/20 px-2 py-0.5 type-micro">
          {contract.slideCount} slide{contract.slideCount === 1 ? '' : 's'}
        </span>
      </div>
      {contract.warning ? (
        <p className="mt-1 leading-relaxed">{contract.warning}</p>
      ) : contract.source === 'selected_style' ? (
        <p className="mt-1 leading-relaxed">
          The output count matches all {contract.selectedReferenceCount} selected reference positions.
        </p>
      ) : (
        <p className="mt-1 leading-relaxed">No selected carousel style constrained this output count.</p>
      )}
      <p className="mt-1 type-micro opacity-70">
        {contract.requestedSlideCountSource === 'operator_request'
          ? 'Count source: your request'
          : contract.source === 'selected_style'
            ? 'Count source: selected style (no slide count was requested)'
            : 'Count source: format default'}
      </p>
    </div>
  )
}

function qaTone(status: CarouselQaStatus): string {
  if (status === 'pass') return 'border-success/30 bg-success/[0.08] text-success'
  if (status === 'failed') return 'border-destructive/30 bg-destructive/10 text-destructive'
  if (status === 'needs_review') return 'border-warning/30 bg-warning/[0.08] text-warning'
  return 'border-border bg-muted text-muted-foreground'
}

function qaLabel(status: CarouselQaStatus): string {
  if (status === 'needs_review') return 'Needs review'
  return status.charAt(0).toUpperCase() + status.slice(1)
}

type CarouselQaFont = CarouselQaSnapshot['slides'][number]['fonts']['heading']

function fontRequestLabel(value: string | undefined): string {
  return value?.replaceAll('_', ' ') ?? 'Not detected'
}

function fontSourceLabel(font: CarouselQaFont): string {
  const source = font.source === 'system_catalog'
    ? 'system catalogue'
    : font.source === 'workspace_upload'
      ? 'workspace upload'
      : font.source === 'bundled'
        ? 'bundled font'
        : 'browser fallback'
  const selection = font.selectionSource === 'detector'
    ? 'automatic match'
    : font.selectionSource === 'manual'
      ? 'manual selection'
      : font.selectionSource === 'uploaded_match'
        ? 'uploaded match'
        : font.selectionSource === 'bundled_fallback'
          ? 'approved fallback'
          : null
  const filename = font.file?.split('/').at(-1)
  return [source, selection, filename].filter(Boolean).join(' · ')
}

function sourceLabel(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'Source image'
  }
}

const QA_REASON_GUIDANCE: Record<string, { label: string; detail: string }> = {
  provider_fallback: {
    label: 'Painted by the fallback model',
    detail: 'The chosen image model was unavailable for this slide, so its availability fallback painted it. The slide record names which model failed and which painted; check it matches its neighbours.',
  },
  copy_rewrite_failed: {
    label: 'Copy needs attention',
    detail: 'The copy could not be fitted into this reference layout without losing or overcrowding text.',
  },
  ai_fallback_used: {
    label: 'Illustrated fallback used',
    detail: 'No approved real photo matched this slide, so a non-photorealistic illustration was generated instead of a synthetic photograph.',
  },
  no_semantic_image_match: {
    label: 'No closely related photo found',
    detail: 'The available research images did not match this slide’s meaning closely enough.',
  },
  no_eligible_real_image: {
    label: 'No usable real photo found',
    detail: 'The researched images did not pass the requirements for use in this slide.',
  },
  legibility_panel_added: {
    label: 'Panel drawn behind the text',
    detail: 'The photo under this slot left no text colour readable, so the renderer drew a brand-coloured panel behind the words. Check it sits well on the picture.',
  },
  operator_accepted_unverified_photo: {
    label: 'Photo used on the operator\u2019s say-so',
    detail: 'The operator asked for real photos, so this source photo was placed although the check could not confirm it shows this exact event (or, with "show the real people", this person on a generic slide). Look at the photo against the slide\u2019s claim before approving.',
  },
  source_photo_watermarked: {
    label: 'Source photo carried a watermark',
    detail: 'A candidate photo for this slide had a publisher\u2019s masthead, logo or watermark printed on it, so it was not placed as found. An outlet\u2019s mark may be removed and the cleaned photo checked and used instead (a stock agency\u2019s never is); otherwise the slide took the next candidate or a generated picture. The record names the mark.',
  },
  person_drawn_from_photo: {
    label: 'Drawn from a real photo of the person',
    detail: 'This slide\u2019s style set is drawn, so the person it names was drawn in that style from a real photo of them (credited in the caption as an illustration based on that photo). It shipped as a clear drawing, so it is not held. It still carries the AI-image label. Check it looks like them if in doubt.',
  },
  photo_cleaned_by_ai: {
    label: 'Outlet\u2019s text removed from the photo',
    detail: 'This real photo carried an outlet\u2019s headline, logo or watermark. AI removed only that printed text, then a check compared it with the original: same photograph, same faces, nothing in the scene changed. The credit still names the outlet. Look at it against the original (source link) if in doubt.',
  },
  photo_upscaled_by_ai: {
    label: 'Small photo enlarged with AI',
    detail: 'This real photo was too small for the slide, so AI enlarged it to 2K, then a check compared it with the original: same photograph, same faces, nothing in the scene changed. Look at the face closely before approving.',
  },
  layout_has_no_picture: {
    label: 'No picture by design',
    detail: 'The selected reference slide for this position is a text card on a plain background, so no photo was tried and no picture was generated. Nothing to fix.',
  },
  text_blocks_overlap: {
    label: 'Two lines of text overlap',
    detail: 'Two text blocks on this slide overlap, and there was no room on the slide to move one clear of the other. Shorten one of them, or re-render, before approving.',
  },
  undrawable_script: {
    label: 'Words in a script we cannot draw',
    detail: 'This slide has words in a right-to-left script or letter the template cannot draw properly (Urdu and Arabic it can). Retry the slide so the image tool paints it, or change the words, before approving.',
  },
  illustrations_by_request: {
    label: 'Illustration by request',
    detail: 'The operator asked for illustrations only, so no photo was tried for this slide and a generated illustration was used. Nothing to fix; check the picture suits the slide\u2019s claim.',
  },
  no_real_photo_text_only: {
    label: 'Text-only: no suitable real photo',
    detail: 'The operator asked for no illustrations, and no real photo passed the checks for this slide, so it is text-only and no picture was generated. To add a picture, attach a photo for this slide or add sources that carry one, then re-render.',
  },
  web_photo_placed: {
    label: 'Web-found photo placed',
    detail: 'This photo came from the web photo search, not from a cited source. It is credited by publisher in the post caption ("Photo: outlet"), not on the slide. Check the picture matches the slide\u2019s claim and that the client is comfortable publishing a photo from that site.',
  },
  unverified_web_photo_admitted: {
    label: 'Web photo not fully verified',
    detail: 'The web-found photo on this slide passed the relevance check but the exact event, or the identity of a person on a general slide, could not be confirmed. Look at it against the slide\u2019s claim before approving.',
  },
  source_video_frame_unconfirmed: {
    label: 'Check the photo: still from the piece\u2019s own video',
    detail: 'This slide names a person and shows a still from the video this piece was made from. The person could not be confirmed in the frame (someone else is in it too, or no face could be read), so the piece will not post on its own until a person checks the photo and approves it.',
  },
  named_person_portrait: {
    label: 'Portrait, not a photo of the event',
    detail: 'This slide names a person and mentions an event, and no photo of that event was found. The photo is a portrait of the person, not a photo of the event, so the piece will not post on its own until a person approves it. Check it really is them, and that it suits the slide.',
  },
  named_person_page_portrait: {
    label: 'Check the photo: portrait found by its page',
    detail: 'This slide names a person, and the page this portrait came from names them, but nothing in the photo itself confirms who it is. The piece will not post on its own until a person checks it really is them, and that it suits the slide.',
  },
  page_portrait_second_site: {
    label: 'Confirmed by a second site\u2019s photo',
    detail: 'The portrait on this slide was found by its page\u2019s caption, and a photo from a second site, whose page names the same person, was judged the same face. Nobody recognised who it is from the photo itself, so it still waits for a person to check it really is them.',
  },
  person_named_by_short_name: {
    label: 'Check the photo: found under a shorter name',
    detail: 'This slide names a person, and the page this photo came from names them only by a shorter form of their name (for example without a middle or family name). The piece will not post on its own until a person checks it really is them.',
  },
  operator_supplied_photo: {
    label: 'Operator\u2019s own photo placed',
    detail: 'The operator attached this photo for the carousel and it was placed on the slide the matcher judged it suits. Nobody verified who or what is in it \u2014 check it is the right picture for this slide\u2019s claim, and that the client may publish it.',
  },
  source_order_fallback: {
    label: 'Photo taken in source order',
    detail: 'The photo matcher failed on this run and the operator asked for real photos, so the sources\u2019 photos were used in the order the research listed them, unmatched. Check each photo sits on the right slide.',
  },
  vision_matcher_unavailable: {
    label: 'Image matching was unavailable',
    detail: 'The visual matching step could not score the available images for this render.',
  },
  exact_person_photo_unavailable: {
    label: 'Named-person photo was refused',
    detail: 'A researched photo was available but could not be used because it did not show the named person, or identity could not be confirmed.',
  },
  exact_event_photo_unavailable: {
    label: 'Exact-event photo was refused',
    detail: 'A researched photo was available but could not be used because it did not show the specific event named on this slide.',
  },
  research_source_limit_exhausted: {
    label: 'Research image limit reached',
    detail: 'The image search reached its source limit before finding a suitable match.',
  },
  real_image_fetch_failed: {
    label: 'Real photo could not be loaded',
    detail: 'A selected source image could not be downloaded or rendered.',
  },
  rights_review_required: {
    label: 'Image rights need review',
    detail: 'Confirm that this source image is acceptable for publication before approval.',
  },
  ai_generation_failed: {
    label: 'Fallback image failed',
    detail: 'The AI fallback image could not be generated.',
  },
  generated_figure_refused: {
    label: 'Illustration refused — it drew a person',
    detail: 'The generated illustration showed a figure a reader could take for a person this story names (even a faceless silhouette can), and no redraw with objects and setting only passed where there was time for one, so no picture was used. The render record says what was drawn.',
  },
  generated_incidental_figure_kept: {
    label: 'Illustration keeps a background figure',
    detail: 'The generated illustration shows a figure that reads as no one in particular (an icon, a crowd, a distant worker), so it was kept. Check nobody could take it for a person the story names.',
  },
  generated_figure_redraw_failed: {
    label: 'Redraw without people failed',
    detail: 'The first illustration showed a figure a reader could take for a person this story names, and its redraw with objects and setting only failed or could not be checked, so no picture was used. The render record says why.',
  },
  deck_no_picture: {
    label: 'No picture behind the words',
    detail: 'No photo passed for this slide and no picture could be drawn in time, so its words sit on the brand colour. Retry the slide, or attach a photo for it, before approving.',
  },
  deck_words_cut: {
    label: 'Words cut to fit',
    detail: 'This slide\'s words were too long even with extra lines, so some were cut. Shorten them or retry the slide before approving.',
  },
  deck_headline_overflow: {
    label: 'Headline longer than its box',
    detail: 'This headline is too long for its box in the style\'s layout at this carousel\'s size, so it takes more lines at the same size as the other slides. Shorten it if you want it shorter.',
  },
  deck_body_overflow: {
    label: 'Long body text',
    detail: 'This slide\'s body is too long for its box in the style\'s layout, so it takes more lines at the same size as the other slides. Shorten it if it looks crowded.',
  },
  deck_headline_shortened: {
    label: 'Headline shortened to fit',
    detail: 'The headline was too long for its box in the style\'s layout, so it was rewritten once to fit. The post\'s saved copy keeps the original words. Check the shorter headline still says the same thing.',
  },
  deck_words_too_small: {
    label: 'Text below the readable size',
    detail: 'This slide\'s template could not fit its words at the carousel\'s size, so they are set smaller than 48 px (headline) or 28 px (body). Shorten them or change the slide before approving.',
  },
  // Older deck-layout versions (#2602) still carry this code.
  deck_fade_refused: {
    label: 'Fade could not make the words read',
    detail: 'The picture was too bright for the usual fade behind the words, so the slide uses the style\'s darker panel instead. Check the words read clearly.',
  },
  deck_words_low_contrast: {
    label: 'Words hard to read',
    detail: 'Some words on this slide are too close in colour to what is behind them, even after a darker panel was tried. Change the picture or the colours before approving.',
  },
  deck_size_unmatched: {
    label: 'Text size differs from the other slides',
    detail: 'The words would not fit this slide\'s template at the carousel\'s shared size, so they are set smaller (never below the readable minimum unless flagged). Shorten them if they look out of step.',
  },
  deck_text_over_template: {
    label: 'Text runs past its box',
    detail: 'Even at the smallest readable size the words needed more room than this slide\'s template gives them, so they run over part of the picture or panel. Check they read clearly, or shorten them.',
  },
  style_text_only_slide: {
    label: 'Text-only where the style shows a picture',
    detail: 'This slide had no story picture, and although its style-set slide carries a photograph or artwork, the painted slide came out as text on a plain field (or icons and a chart). Retry the slide, or attach a photo for it, before approving.',
  },
  painted_text_mismatch: {
    label: 'Painted words do not match the copy',
    detail: 'The words painted on this slide were checked against its copy: some came out misspelled or garbled, or a block of copy is missing. It was repainted once and is still wrong. Check the wording on the slide before approving.',
  },
  painted_unexpected_text: {
    label: 'Extra words painted on the slide',
    detail: 'The slide carries readable words that are not in its copy or the brand name — often a real company’s logo or a sign copied from the style set. Check nothing on it belongs to someone else before approving.',
  },
  word_check_unavailable: {
    label: 'Painted words not checked',
    detail: 'The check that reads the painted words back against the copy could not run, so this slide was kept unchecked. Read its wording before approving.',
  },
  painted_text_cut_at_edge: {
    label: 'Painted words cut off at the edge',
    detail: 'Some painted words run off the edge of the slide. Check nothing a reader needs is cut before approving.',
  },
  painted_text_outside_shape: {
    label: 'Painted words spill out of their box',
    detail: 'Some painted words run outside the panel or shape they sit in. Check they are still easy to read before approving.',
  },
  painted_person_without_source: {
    label: 'Photo-like person with no real photo behind it',
    detail: 'No real photo was supplied for this slide, yet it was painted as a photograph showing a person who could be taken for a real individual. Make sure it cannot pass for a real person or a real news photo before approving.',
  },
  photo_window_short: {
    label: 'Photo shorter than the style set\'s',
    detail: 'This slide\'s photo stops well short of where the style set\'s photo reaches: the copy was painted larger than the set\'s and took the space. It is repainted once when there is time and its words could be read; this one is still short. Check the slide still reads as a full photo before approving.',
  },
  ai_picture_named_subject: {
    label: 'AI picture of a named product or place',
    detail: 'No real photo was found for this slide, so its picture was made by AI in a photographic style, showing the real product, vehicle, building or place the slide names. It is not a real photo of it, and AI often gets logos and names slightly wrong. Check it looks right, including any logo or name on it, or use Find a photo or upload a real photo, before approving.',
  },
  brand_product_not_shown: {
    label: 'Product not shown',
    detail: 'This slide is about one of your products that none of your saved product photos shows, so it was painted with no product rather than a made-up one. Add a photo of that product in Brand Setup and redo the slide, or change its words, before approving.',
  },
  other_product_photo_dropped: {
    label: 'A found photo was left off',
    detail: 'The photo found for this slide showed another company\'s product, so it was not used. The slide has an AI picture instead. Check it looks right, or upload a photo, before approving.',
  },
  ai_person_likeness: {
    label: 'AI image of a real person',
    detail: 'No real photo was found of the person this slide (or your picture note) names, so AI made an image of them, photo-real in a photo carousel or drawn in the carousel\'s style in a drawn one, with a small "AI-generated image" label on the slide. The caption says some images are AI-generated. It will not post by itself until someone approves it. Check it really looks like them, is fair and respectful, and adds nothing the story does not say, or use Find a photo or upload a real photo instead.',
  },
  ai_image_label_failed: {
    label: 'AI label missing on a slide',
    detail: 'This slide shows an AI image of a real person, but its small "AI-generated image" label could not be added. Re-render the slide, or add the label yourself, before approving.',
  },
  ai_person_likeness_refused: {
    label: 'AI would not make the person',
    detail: 'No real photo was found of the person this slide (or your picture note) names, and the image model refused to make an image of them (a second model refused too, failed, or had no time), so the slide shows no person. Use Find a photo or upload a real photo if you want them on it.',
  },
  picture_person_undecided: {
    label: 'Picture shows a person',
    detail: 'The brief names someone and the picture shows a person (or could not be checked for one), but it carries no "AI-generated image" label and nothing confirmed who it is. Check who it shows before approving, or use Find a photo or upload a real photo instead.',
  },
  picture_note_person_unconfirmed: {
    label: 'Picture note names someone',
    detail: 'Your picture note for this slide names someone the app could not confirm is a real person, so the picture leaves people out to be safe. If you wanted that person shown, use Find a photo or upload a real photo, or ask again naming them in full.',
  },
  requested_person_sketch: {
    label: 'Drawing of a real person (asked for)',
    detail: 'You asked for the real people to be drawn, so this slide\'s picture may show the person it names as a hand-drawn sketch made by AI. Check it is clearly a drawing, looks fair and respectful, and adds nothing the story does not say, before approving.',
  },
  edited_person_sketched: {
    label: 'Edit drew a person as a sketch (asked for)',
    detail: 'The edit was asked for a sketch or drawing and drew a person, and it reads as clearly drawn, not as a photo. Check it is fair and respectful, and that it adds nothing the story does not say, before approving.',
  },
  edited_person_drawn: {
    label: 'Edit drew a person',
    detail: 'An image edit drew a person a reader could take for a real individual (or added a face the slide did not have). The edit tool cannot fetch real photos, so this is AI-drawn. Use Find a photo or upload a real photo instead, or make sure it cannot pass for a real person, before approving.',
  },
  edited_real_face_changed: {
    label: 'Edit changed a real person\'s face',
    detail: 'An image edit was aimed at (or moved) a person in a real photo, or asked to change their face (a smile, their age, a different person), so their face is no longer the original. To show a different person, use Find a photo or upload their real photo. Check the face before approving.',
  },
  edited_face_restored: {
    label: 'Real face kept as it was',
    detail: 'An image edit touched a slide with a real photo of a person. Their face was put back exactly as it was in the photo. Check it is still the right person, and that the face sits naturally, before approving.',
  },
  edited_person_unchecked: {
    label: 'Edited slide not checked for people',
    detail: 'This slide was edited with the image tool, and it could not be checked for a drawn real person afterwards. Make sure it shows no AI-drawn real person, and that a real photo\'s faces are unchanged, before approving.',
  },
  slide_layers_edit: {
    label: 'Slide edited by hand',
    detail: 'Someone moved, recoloured or hid words or the logo on this slide with Edit on slide. Check the slide reads well before approving.',
  },
  photo_window_moved: {
    label: 'Photo placed where the painter left room',
    detail: 'The painter laid this slide out differently from the style set and left the photo\'s space somewhere else, so the real photo went into that space instead of the slide falling back to a plain template. Check the slide still looks right before approving. To move the words or logo, use Edit on slide.',
  },
  artwork_repeats_cover_subject: {
    label: 'Picture repeats the cover\'s subject',
    detail: 'This slide was painted without a story picture, and its picture shows the same main subject as the cover (the same building, object or scene). Retry the slide for a picture of its own before approving.',
  },
  typeface_differs_from_cover: {
    label: 'Typeface differs from the cover',
    detail: 'This slide\'s lettering is in a different typeface from the cover\'s, and repainting it did not fix that. Retry the slide before approving.',
  },
  painted_type_too_small: {
    label: 'Headline smaller than the rest',
    detail: 'This slide\'s headline came out much smaller than its style sets it, or than the other slides\' headlines. It is repainted once when there is time; this one is still small. Retry the slide, or approve knowingly.',
  },
  cover_words_hard_to_read: {
    label: 'Cover words hard to read',
    detail: 'Some of the cover\'s words sit on a part of the picture almost the same colour as the letters (a dark headline over a dark part of the photo, or words over a busy photo), and they measured too faint to read on a phone. A template cover gets a solid panel behind its words once when there is time; this one still does not read. Retry the cover, or approve knowingly.',
  },
  logo_over_words: {
    label: 'Logo covers words',
    detail: 'The logo sits on some of this slide\'s words, and no clear place to move it to was found. Retry the slide, or approve knowingly.',
  },
  logo_over_product: {
    label: 'Logo on the product',
    detail: 'The logo sits on your product in this slide\'s picture, and no clear place to move it to was found. Retry the slide, or approve knowingly.',
  },
  slide_words_hard_to_read: {
    label: 'Words hard to read',
    detail: 'Some of this slide\'s words sit on a part of the picture almost the same colour as the letters (a dark line over a dark part of the photo), and they measured too faint to read on a phone. It is fixed once when there is time (a painted slide is repainted; a template slide gets a solid panel behind its words); this one still does not read. Retry the slide, or approve knowingly.',
  },
  artwork_off_copy: {
    label: 'Picture unrelated to the words',
    detail: 'This slide\'s picture has nothing to do with its words, and repainting it once did not change that. Retry the slide, or approve knowingly.',
  },
  artwork_repeats_other_slide: {
    label: 'Picture repeats another slide\'s',
    detail: 'This slide\'s picture shows the same main subject as another slide\'s (the same person, object or scene), and repainting it once did not change that. Retry the slide for a picture of its own before approving.',
  },
  painted_photoreal_people_or_signs: {
    label: 'Photo-like people or invented writing with no real photo behind it',
    detail: 'No real photo was supplied for this slide, and its painted picture looks like a real photograph showing people, or invented writing (a sign, caption, label or screen with words). On a painted-artwork slide, buildings, landmarks and logos count too. Such a slide is normally repainted or drawn text-only; this one could not be. Make sure it cannot pass for a real photo before approving.',
  },
  painted_photoreal_text_only: {
    label: 'Drawn text-only: the painting looked like a real photo',
    detail: 'This slide was painted as a picture that looked like a real photograph of people, real-world signs or buildings, with no real photo behind it. It was repainted once as an illustration (when there was time) and still looked real, so it was drawn text-only with your template. Attach a real photo for it, or retry it, before approving.',
  },
  painted_picture_unchecked: {
    label: 'Repainted picture not checked for a photo look',
    detail: 'This slide\'s first painting looked like a real photo, so it was repainted as an illustration. The repaint\'s words were checked and are right, but the check that tells artwork from a real-looking photo could not give an answer. Make sure the picture cannot pass for a real photo before approving.',
  },
  drawn_in_photo_carousel: {
    label: 'A drawing in a carousel of photos',
    detail: 'This slide was meant to have an AI photo-style picture like the rest of the carousel, but the picture failed its check for people, signs or places, so a simple drawing was made instead. It waits for your approval before it posts. Retry the slide or attach a real photo to keep one picture style, or approve it as it is.',
  },
  painted_artwork_reads_as_photo: {
    label: 'Artwork that looks like a real photo',
    detail: 'This slide\'s picture was meant to be painted artwork, not a photo (no real photo passed the photo checks), but it came out looking like a real photograph. Retry the slide, or attach a real photo for it, before approving.',
  },
  photo_style_unread_text_only: {
    label: 'Drawn text-only: the photo-style picture could not be checked',
    detail: 'This slide\'s AI photo-style picture could not be read by the check for people and invented writing, and no repaint was read clean, so it was drawn text-only with your template rather than shipped unchecked. Retry the slide or attach a photo before approving.',
  },
  photo_style_picture_illustrated: {
    label: 'Photo-style picture redrawn as an illustration',
    detail: 'The AI photo-style picture for this slide showed people or invented writing (a sign, caption or screen with words), or its check could not give an answer, so it was drawn as an illustration instead. Check the illustration suits the slide.',
  },
  photo_style_picture_refused: {
    label: 'Photo-style picture dropped',
    detail: 'The AI photo-style picture for this slide failed its check for people or invented writing (or could not be checked), and there was no time or no success drawing an illustration instead, so the slide has no picture. Retry the slide or attach a photo before approving.',
  },
  generated_figure_redrawn: {
    label: 'Illustration redrawn without people',
    detail: 'The first illustration showed a figure a reader could take for a person this story names, so it was redrawn once with objects and setting only, and the redraw passed the check. Check the picture suits the slide.',
  },
  content_picture_out_of_time: {
    label: 'No picture — too little time for it',
    detail: 'The render\'s time, shared across this deck\'s slides, left too little for this picture, so none was started and the slide was painted without one. The render record says how many seconds it had; fewer slides, or a render with more time, draws it.',
  },
  generated_figure_check_unavailable: {
    label: 'Illustration not checked for a person',
    detail: 'The check that refuses a human figure on a named-person slide could not run, so this generated illustration was used unchecked. Look at it before approving.',
  },
  typographic_fallback_used: {
    label: 'Text-only fallback used',
    detail: 'No usable picture reached this slide: no real photo matched, and no AI illustration was used (not configured, failed, or refused).',
  },
  heading_font_not_loaded: {
    label: 'Heading font was substituted',
    detail: 'The intended heading font did not load, so the browser used a fallback font.',
  },
  body_font_not_loaded: {
    label: 'Body font was substituted',
    detail: 'The intended body font did not load, so the browser used a fallback font.',
  },
  chosen_heading_font_unavailable: {
    label: 'Brand heading font was substituted',
    detail: 'The brand chose a heading font from A47\'s list, but it could not be loaded for this slide, so a stand-in font was used.',
  },
  chosen_body_font_unavailable: {
    label: 'Brand body font was substituted',
    detail: 'The brand chose a body font from A47\'s list, but it could not be loaded for this slide, so a stand-in font was used.',
  },
  headline_overflow: {
    label: 'Headline may overflow',
    detail: 'The headline exceeded its measured text area and should be checked visually.',
  },
  body_overflow: {
    label: 'Body copy may overflow',
    detail: 'The body copy exceeded its measured text area and should be checked visually.',
  },
  body_incomplete: {
    label: 'Body copy is incomplete',
    detail: 'The sentence ends mid-thought or on a dangling word. Rewrite it as complete prose before approval.',
  },
  quote_abridged_with_ellipsis: {
    label: 'Quotation abridged',
    detail: 'The headline is a quotation too long for this slot even at the smallest type the layout allows, so its opening words are shown with a visible ellipsis inside the quotation marks. Check the abridged quote still stands on its own, or pick a shorter passage.',
  },
  copy_did_not_fit: {
    label: 'Quotation kept whole over its box',
    detail: "This slide's quotation did not fit its box even at the smallest readable type. It was kept whole rather than cut or dropped, so check it reads well, or pick a shorter passage of the same quote.",
  },
  quote_kept_over_cap: {
    label: 'Quotation kept whole, over its cap',
    detail: 'The headline is a quotation longer than this slot allows. It was not cut, because a shortened quote changes what was said; it was set smaller instead. Check it reads well at that size, or pick a shorter passage of the same quote.',
  },
  headline_shortened_to_fit: {
    label: 'Headline shortened to fit',
    detail: 'The headline was longer than this template position allows, so it was cut to its first clause instead of dropping the slide. Check it still says what the story needs.',
  },
  body_shortened_to_fit: {
    label: 'Body shortened to fit',
    detail: 'The body was longer than this position allows, so only its leading complete sentences were kept. Check nothing essential was cut.',
  },
  figures_dropped_for_fit: {
    label: 'Some figures were dropped to fit',
    detail: 'The text carried more numbers than this position can hold, so the strongest were kept and the rest cut. The dropped figures are listed on the render record. Check the claim still stands.',
  },
  copy_fit_fallback_used: {
    label: 'Fallback copy used to fit',
    detail: 'The text did not fit this template position after two rewrites, so the slide was rendered with its own words set smaller, with a shorter headline or body of its own, or with the body left out when no whole sentence of it fits, instead of being dropped. Check it still says what the story needs.',
  },
  copy_fit_exhausted: {
    label: 'Copy could not fit safely',
    detail: 'Two constrained rewrites still could not satisfy this template position without clipping or losing meaning.',
  },
  required_copy_unrenderable: {
    label: 'Required copy was not rendered',
    detail: 'This slide was deliberately withheld because required text could not fit the selected reference layout.',
  },
  copy_fit_below_threshold: {
    label: 'Copy was scaled down',
    detail: 'The text had to be reduced beyond the preferred scale to fit the reference layout.',
  },
  secondary_body_shortened: {
    label: 'Second line of text was shortened',
    detail: 'A second block of text on this template slide was too long for its box, even at its smallest size, so it ends with "…". Shorten that text, or re-render, before approving.',
  },
  cover_headline_cut: {
    label: 'Cover headline was cut',
    detail: 'The cover was drawn with your template, and its headline did not fit even at the smallest readable size, so only part of it shows. Shorten the headline, or re-render, before approving.',
  },
  headline_over_other_content: {
    label: 'Headline runs over other content',
    detail: 'The headline on this template slide is longer than its box and runs over other words or the picture. There was no room to move it, and setting it small enough would have made it too small. Shorten the headline, or re-render, before approving.',
  },
  assigned_image_not_rendered: {
    label: 'Selected image did not render',
    detail: 'An image was assigned to this slide but did not appear in the final output.',
  },
  missing_rendered_slide: {
    label: 'Slide did not render',
    detail: 'This slide is missing from the rendered output.',
  },
}

/**
 * Codes a slide records for the record only, never a thing to review: listed under "Technical
 * details", not as a warning. `workspace_logo_omitted_by_style` — the slide's style-set slide shows no
 * publisher's mark, so the logo was left off it on purpose; `workspace_logo_stamped` — the exact logo
 * file was placed where the brand set it (ENG-803).
 */
const QA_INFORMATIONAL_REASONS: ReadonlySet<string> = new Set(['workspace_logo_omitted_by_style', 'workspace_logo_stamped'])

/**
 * ENG-2509 (production, Low Light `fe65de1b`: a cover flagged hard to read was approved — a whole-slide render's review
 * listed no slide codes, so nobody saw it) — words measured too faint on their picture, on the cover or another slide.
 */
const WORDS_HARD_TO_READ_ALERTS: ReadonlySet<string> = new Set(['cover_words_hard_to_read', 'slide_words_hard_to_read'])

/** ENG-2509 — said beside Approve when the selected render's words were measured hard to read. Null otherwise. */
export function wordsHardToReadWarning(reasonCodes: readonly string[] | undefined): string | null {
  const cover = reasonCodes?.includes('cover_words_hard_to_read') === true
  const slide = reasonCodes?.includes('slide_words_hard_to_read') === true
  if (!cover && !slide) return null
  const where = cover && slide ? 'the cover and another slide' : cover ? 'the cover' : 'one slide'
  return `Some words on ${where} are hard to read against the picture behind them. Look at ${cover && !slide ? 'it' : 'the slides'} before approving: retry the slide, or approve knowingly.`
}

function WordsHardToReadWarning({ reasonCodes }: { reasonCodes: readonly string[] | undefined }) {
  const warning = wordsHardToReadWarning(reasonCodes)
  if (!warning) return null
  return (
    <p role="status" className="rounded-xl border border-warning/30 bg-warning/[0.08] p-3 text-xs font-medium text-warning">
      {warning}
    </p>
  )
}

/** ENG-2231 — holds about a real person that a whole-slide render must still show (it lists no slides). */
const WHOLE_SLIDE_RENDER_ALERTS: ReadonlySet<string> = new Set([...PERSON_CHECK_CODES, AI_IMAGE_LABEL_FAILED_CODE, PICTURE_NOTE_PERSON_UNCONFIRMED_CODE, PICTURE_PERSON_UNDECIDED_CODE, AI_PERSON_LIKENESS_REFUSED_CODE])

function reasonGuidance(reason: string): { label: string; detail: string } {
  return QA_REASON_GUIDANCE[reason] ?? {
    label: reason.replaceAll('_', ' '),
    detail: 'Review this slide before approval.',
  }
}

function retryLabel(reasonCodes: string[]): string {
  const copyIssue = reasonCodes.some((reason) =>
    reason.includes('copy') ||
    reason.includes('overflow') ||
    reason.includes('incomplete') ||
    reason.includes('required') ||
    reason.includes('forbidden'),
  )
  const imageIssue = reasonCodes.some((reason) =>
    reason.includes('image') || reason.includes('semantic') || reason.includes('fallback'),
  )
  if (copyIssue && !imageIssue) return 'Retry copy fit'
  if (imageIssue && !copyIssue) return 'Try another image'
  return 'Retry slide'
}

function copyText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * ENG-890 review round 3, findings 3 and 7 — what the copy passes want a human to know, in words: a
 * meaning note the rewrites could not clear (the slide shipped anyway), and type set smaller on
 * purpose (information, not a fault).
 */
const COPY_MEANING_NOTE_TEXT: Record<string, string> = {
  headline_not_standalone: 'The cover headline may not make sense on its own.',
  headline_is_topic_keywords: 'The cover headline reads like a list of topic keywords.',
  headline_fragmented: 'The cover headline is a run of short fragments.',
  caveat_slide: 'This slide talks about what the sources do not say.',
  story_underfilled: 'This slide may say too little to stand on its own.',
  ending_without_takeaway: 'The story ends on a figure without saying what it means.',
  cover_overgeneralises: 'The cover may say more than the story (for example, every flight when only one route is affected).',
  quote_attribution_bare_name: 'A quote is credited to a name only, without saying who the person is.',
}

export function copyPolicyNotes(policy: Record<string, unknown>): string[] {
  const notes = Array.isArray(policy.meaning_notes)
    ? policy.meaning_notes.flatMap((code) => (typeof code === 'string' && COPY_MEANING_NOTE_TEXT[code] ? [COPY_MEANING_NOTE_TEXT[code]] : []))
    : []
  // PR #1254 review, finding 2 (round 2, finding 14) — figures cut to fit the slot, by the deck pass and
  // by the latest render, named for the reviewer.
  const droppedFigures = [...new Set([policy.dropped_figures, policy.render_dropped_figures]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .filter((figure): figure is string => typeof figure === 'string'))]
  if (droppedFigures.length > 0) {
    const more = droppedFigures.length > 4 ? ` +${droppedFigures.length - 4} more` : ''
    notes.push(`Figures cut to fit the slide: ${droppedFigures.slice(0, 4).join(', ')}${more}.`)
  }
  // ENG-988 — the deck pass narrowed the cover to what its slides say; the reviewer sees what it named.
  const coverScope = policy.cover_scope as { status?: unknown; gaps?: unknown } | undefined
  if (coverScope?.status === 'narrowed' && Array.isArray(coverScope.gaps)) {
    const gaps = coverScope.gaps.filter((gap): gap is string => typeof gap === 'string').slice(0, 3)
    if (gaps.length > 0) notes.push(`The cover was narrowed to match the story (${gaps.join(', ')}).`)
  }
  // ENG-918 — a sentence repeated from another slide, or filler: what was cut, and what stayed.
  const repeats = Array.isArray(policy.repeats)
    ? policy.repeats.filter((record): record is { kind?: unknown; action?: unknown; of?: { position?: unknown; field?: unknown } } => Boolean(record) && typeof record === 'object')
    : []
  const repeatedFrom = (record: { of?: { position?: unknown; field?: unknown } }) =>
    typeof record.of?.position === 'number'
      ? `${record.of.field === 'headline' ? 'the headline of ' : ''}slide ${record.of.position}`
      : 'another slide'
  for (const record of repeats) {
    if (record.action === 'removed') {
      notes.push(record.kind === 'filler' ? 'A filler sentence was cut from this slide.' : `A sentence repeated from ${repeatedFrom(record)} was cut from this slide.`)
    } else if (record.action === 'operator_repeat') {
      notes.push(`This slide repeats a line from ${repeatedFrom(record)}, as the operator's copy does.`)
    } else if (record.kind === 'repeat') {
      notes.push(`This slide repeats a sentence from ${repeatedFrom(record)}.`)
    }
  }
  if (policy.cover_set_smaller === true) notes.push('The cover headline was set in smaller type to keep it whole.')
  if (policy.operator_words_set_smaller === true) notes.push("The operator's own words were set in smaller type to keep them whole.")
  if (policy.operator_words_kept_over_box === true) notes.push("The operator's own words do not fit their box even at the smallest size; they were kept whole.")
  return [...new Set(notes)].slice(0, 6)
}

function CarouselCopyTrace({ slide }: { slide?: DetailSlide }) {
  if (!slide) return null
  const sourceHeadline = copyText(slide.source_content?.headline)
  const sourceBody = copyText(slide.source_content?.body)
  const fittedHeadline = copyText(slide.content?.headline)
  const fittedBody = copyText(slide.content?.body)
  const policy = slide.copy_policy ?? {}
  const headline = policy.headline && typeof policy.headline === 'object' && !Array.isArray(policy.headline)
    ? policy.headline as Record<string, unknown>
    : {}
  const body = policy.body && typeof policy.body === 'object' && !Array.isArray(policy.body)
    ? policy.body as Record<string, unknown>
    : {}
  const changed = sourceHeadline !== fittedHeadline || sourceBody !== fittedBody
  const hasContract = typeof headline.max_words === 'number' || typeof body.max_words === 'number'
  // ENG-890 — the operator's own line kept as written, with a figure, name or date the research
  // does not contain: the reviewer checks it before approving.
  // ENG-893 — every flagged claim is named or counted; a long list is never cut off silently.
  const unsupportedClaims = readClaimList(policy.operator_claim_unsupported)
  const notes = copyPolicyNotes(policy)
  if (!changed && !hasContract && unsupportedClaims.length === 0 && notes.length === 0) return null

  return (
    <details className="mt-3 rounded-md bg-muted/40 p-2 type-micro" open={unsupportedClaims.length > 0 || notes.length > 0}>
      <summary className="cursor-pointer font-medium">Copy source and template capacity</summary>
      {unsupportedClaims.length > 0 && (
 <p className="mt-2 font-medium text-warning ">
          The operator&apos;s own line says {nameClaims(unsupportedClaims, 8)}, which the research does not mention. Check it before approving.
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className="mt-2 text-muted-foreground">{note}</p>
      ))}
      {hasContract && (
        <p className="mt-2 text-muted-foreground">
          Headline {String(headline.presence ?? 'optional')} · {String(headline.min_words ?? 0)}–{String(headline.max_words ?? '—')} words;
          {' '}body {String(body.presence ?? 'optional')} · {String(body.min_words ?? 0)}–{String(body.max_words ?? '—')} words.
        </p>
      )}
      {changed && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <p className="font-medium text-muted-foreground">Original model copy</p>
            <p className="mt-1 whitespace-pre-wrap">{sourceHeadline || '(no headline)'}</p>
            <p className="mt-1 whitespace-pre-wrap">{sourceBody || '(no body)'}</p>
          </div>
          <div>
            <p className="font-medium text-muted-foreground">Fitted render copy</p>
            <p className="mt-1 whitespace-pre-wrap">{fittedHeadline || '(no headline)'}</p>
            <p className="mt-1 whitespace-pre-wrap">{fittedBody || '(no body)'}</p>
          </div>
        </div>
      )}
    </details>
  )
}

function CarouselQaDetails({
  qa,
  slides,
  retryingSlide,
  onRetrySlide,
}: {
  qa: CarouselQaSnapshot | CarouselQaSummary | null
  slides: DetailSlide[]
  retryingSlide: number | null
  onRetrySlide?: (position: number) => void
}) {
  // ENG-526 — `qa` is now either shape. `ai_reference` evidence parses only as the five-field
  // SUMMARY, which carries no `slides` and no `paletteStatus`; reading either off it threw
  // `Cannot read properties of undefined` and took the whole panel down for the 254 production
  // carousels that fix unblocked. `slides` is the discriminator because the full schema requires
  // it and the summary schema has no such key.
  const measured = qa && 'slides' in qa ? qa : null
  return (
    <details
      className="rounded-xl border border-border bg-card p-3 text-xs"
      open={qa?.status === 'needs_review' || qa?.status === 'failed'}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium">
        <span>Render details</span>
        <span className={`rounded-full border px-2 py-0.5 type-micro ${qaTone(qa?.status ?? 'unknown')}`}>
          {qaLabel(qa?.status ?? 'unknown')}
        </span>
      </summary>

      {!qa ? (
        <p className="mt-3 text-muted-foreground">
          No versioned QA snapshot is available for this older render. Render all slides to create one.
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="rounded-lg bg-muted/40 p-3">
            <p className="font-medium">
              {qa.status === 'needs_review'
                ? 'The carousel rendered, but some slides need a visual check before approval.'
                : qa.safeSummary}
            </p>
            {qa.status === 'needs_review' && (
              <p className="mt-1 type-micro text-muted-foreground">
                Inspect each flagged slide below. Retry it if the copy or image is unsuitable; if it looks correct,
                approve it here.
              </p>
            )}
            <p className="mt-1 type-micro text-muted-foreground">
              {qa.renderedCount}/{qa.expectedCount} slides
              {measured
                ? ` · palette ${measured.paletteStatus.replace('_', ' ')} · snapshot v${measured.version}`
                : ''}
            </p>
          </div>

          {!measured ? (
            <>
              {/* ENG-2231 — a whole-slide render has no per-slide list, so the person holds show here. */}
              {/* ENG-2509 — and words measured hard to read, which a whole-slide render's review never listed. */}
              {qa.reasonCodes.filter((reason) => WORDS_HARD_TO_READ_ALERTS.has(reason)).map((reason) => (
                <div key={reason} className="rounded-md bg-warning/[0.08] p-2 text-warning">
                  <p className="font-medium">{reasonGuidance(reason).label}</p>
                  <p className="mt-0.5 type-body-xs opacity-80">{reasonGuidance(reason).detail}</p>
                </div>
              ))}
              {qa.reasonCodes.filter((reason) => WHOLE_SLIDE_RENDER_ALERTS.has(reason)).map((reason) => (
                <div key={reason} className="rounded-md bg-warning/[0.08] p-2 text-warning">
                  <p className="font-medium">{reasonGuidance(reason).label}</p>
                  <p className="mt-0.5 type-body-xs opacity-80">{reasonGuidance(reason).detail}</p>
                  <p className="mt-0.5 type-body-xs opacity-80">Which slide: see &ldquo;Why each photo&rdquo;, or check each slide.</p>
                </div>
              ))}
              <p className="type-micro text-muted-foreground">
                This render draws each slide whole, so there are no per-slide measurements to show.
                Compare the slides against the reference and check the wording before approving.
              </p>
            </>
          ) : measured.slides.map((slide) => (
            <div key={slide.position} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">Slide {slide.position}</p>
                <span className={`rounded-full border px-2 py-0.5 type-micro ${qaTone(slide.status)}`}>
                  {qaLabel(slide.status)}
                </span>
              </div>

              <dl className="mt-2 grid grid-cols-[96px_1fr] gap-x-2 gap-y-1 type-micro">
                <dt className="text-muted-foreground">Style</dt>
                <dd>{slide.style.archetypeRole || slide.style.archetypeId || 'Unknown'}</dd>
                <dt className="text-muted-foreground">Image</dt>
                <dd>
                  {slide.asset.type || 'Unknown'}
                  {slide.asset.imageRegister ? ` · ${slide.asset.imageRegister}` : ''}
                  {slide.asset.candidateCount != null
                    ? ` · ${slide.asset.candidateCount} candidate${slide.asset.candidateCount === 1 ? '' : 's'}`
                    : ''}
                  {slide.asset.matchScore != null ? ` · score ${slide.asset.matchScore.toFixed(2)}` : ''}
                  {slide.asset.sourceUrl ? (
                    <> · <a className="underline" href={slide.asset.sourceUrl} target="_blank" rel="noreferrer">{sourceLabel(slide.asset.sourceUrl)}</a></>
                  ) : null}
                </dd>
                <dt className="text-muted-foreground">Heading font</dt>
                <dd>
                  {fontRequestLabel(slide.fonts.heading.requestedFamily)} → {slide.fonts.heading.resolvedFamily || 'browser fallback'}
                  {slide.fonts.heading.loaded ? ' · loaded' : ' · not loaded'}
                  <span className="block text-muted-foreground">{fontSourceLabel(slide.fonts.heading)}</span>
                </dd>
                <dt className="text-muted-foreground">Body font</dt>
                <dd>
                  {slide.fonts.body.resolvedFamily || 'browser fallback'}
                  {slide.fonts.body.loaded ? ' · loaded' : ' · not loaded'}
                  <span className="block text-muted-foreground">{fontSourceLabel(slide.fonts.body)}</span>
                </dd>
                <dt className="text-muted-foreground">Copy fit</dt>
                <dd>
                  {slide.copyFit.headlineLines} headline lines · {slide.copyFit.bodyLines} body lines
                  {slide.copyFit.fitScale != null ? ` · ${(slide.copyFit.fitScale * 100).toFixed(0)}% scale` : ''}
                  {slide.copyFit.rewriteAttempts ? ` · ${slide.copyFit.rewriteAttempts} rewrites` : ''}
                </dd>
              </dl>

              <CarouselCopyTrace slide={slides[slide.position - 1]} />

              {slide.reasonCodes.length > 0 && (
                <div className="mt-3 space-y-2">
                  {slide.reasonCodes.filter((reason) => !QA_INFORMATIONAL_REASONS.has(reason)).map((reason) => (
                    <div key={reason} className="rounded-md bg-warning/[0.08] p-2 text-warning">
                      <p className="font-medium">{reasonGuidance(reason).label}</p>
                      <p className="mt-0.5 type-body-xs opacity-80">{reasonGuidance(reason).detail}</p>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <details className="type-micro text-muted-foreground">
                      <summary className="cursor-pointer">Technical details</summary>
                      <p className="mt-1">{slide.reasonCodes.join(', ')}</p>
                    </details>
                    {onRetrySlide && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={retryingSlide !== null}
                      onClick={() => onRetrySlide(slide.position)}
                    >
                      {retryingSlide === slide.position ? (
                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1 h-3 w-3" />
                      )}
                      {retryLabel(slide.reasonCodes)}
                    </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </details>
  )
}
