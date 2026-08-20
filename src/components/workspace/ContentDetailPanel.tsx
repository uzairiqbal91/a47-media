'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { ArrowLeft, Download, Loader2, Pencil, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { RichText } from '@/components/content-display/RichText'
import { CopyArticleButton } from '@/components/content-display/CopyArticleButton'
import { DownloadDocxButton } from '@/components/content-display/DownloadDocxButton'
import { replaceArticleBody, resolveArticleBody } from '@/lib/content/article-body'
import type { CarouselQaSnapshot, CarouselQaStatus } from '@/lib/content/carousel-qa-snapshot'
import {
  carouselStyleContractTitle,
  readCarouselStyleContract,
  type CarouselStyleContract,
} from '@/lib/content/carousel-style-contract'
import type {
  CarouselRenderMethod,
  CarouselRenderVariant,
  StoredCarouselRenderMethod,
} from '@/lib/content/carousel-render-variants'
import {
  CAROUSEL_AI_IMAGE_MODEL_OPTIONS,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiImageModelLabel,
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
import { GrowingTextarea } from '@/components/ui/growing-textarea'

// The Tiptap/ProseMirror editor stack (~167KB gzip) is only reachable behind the Edit toggle, so
// code-split it out of the workspace bundle — it loads on first edit, not on every panel open.
// ssr:false must live in a client component (Next 16); mirrors StoryStudioWorkspace's canvas.
const TextArticleEditor = dynamic(
  () => import('@/components/content-display/TextArticleEditor').then((m) => m.TextArticleEditor),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[280px] items-center justify-center rounded-xl border border-black/10 bg-card">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    ),
  },
)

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
  rejectionReason: string | null
  content: unknown
  carouselCopy: { slides?: DetailSlide[]; caption?: string; style_contract?: unknown } | null
  carouselQa: CarouselQaSnapshot | null
  generatedImageUrls: string[]
  renderVariants: CarouselRenderVariant[]
  /** ENG-179: present from the moment the copy lands, so `image_url` — never the object — is what
   *  says a picture exists. `caption` (R9) is there first; `status`/`error` describe the render. */
  infographicImage: {
    image_url?: string
    status?: string
    caption?: string | null
    error?: string | null
  } | null
  heroImage: { image_url?: string; status?: string } | null
  audioFile: { file_url?: string; mime_type?: string } | null
  videoUrl: string | null
  videoStatus: string | null
}

/**
 * Inline content viewer — renders one piece wholesale inside the workspace feed (no navigation away).
 * Carousels render per-slide with a "Regenerate" control (optionally with feedback on what to fix).
 */
export function ContentDetailPanel({
  contentOutputId,
  onClose,
}: {
  contentOutputId: string
  onClose: () => void
}) {
  const [detail, setDetail] = useState<ContentDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Unsaved WYSIWYG edits in the detail body — guards the exit paths below.
  const [editDirty, setEditDirty] = useState(false)

  useEffect(() => setEditDirty(false), [contentOutputId])

  function handleClose() {
    if (editDirty && !window.confirm('Discard your unsaved edits?')) return
    onClose()
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(`/api/content-feed/${contentOutputId}/detail`)
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to load content')
        return res.json()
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

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-3 border-b border-black/10 flex-shrink-0">
        <button
          onClick={handleClose}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to feed
        </button>
        {detail && <span className="ml-2 font-display font-semibold text-sm truncate">{detail.title}</span>}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        {loading && (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        )}
        {error && !loading && <div className="text-sm text-destructive py-8 text-center">{error}</div>}
        {detail && !loading && (
          <DetailBody
            detail={detail}
            onEditDirtyChange={setEditDirty}
            onContentUpdated={(content) => setDetail((prev) => (prev ? { ...prev, content } : prev))}
          />
        )}
      </div>
    </div>
  )
}

function DetailBody({
  detail,
  onEditDirtyChange,
  onContentUpdated,
}: {
  detail: ContentDetail
  onEditDirtyChange: (dirty: boolean) => void
  onContentUpdated: (content: unknown) => void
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

  // Carousel / graphic — per-slide, with a regenerate control on each slide.
  const isCarousel = slides.length > 0 || detail.generatedImageUrls.length > 0
  if (isCarousel) {
    return (
      <CarouselDetail
        contentId={detail.id}
        slides={slides}
        fallbackUrls={detail.generatedImageUrls}
        caption={caption}
        qaSnapshot={detail.carouselQa}
        styleContract={readCarouselStyleContract(detail.carouselCopy?.style_contract)}
        renderVariants={detail.renderVariants ?? []}
      />
    )
  }

  // GRAPHIC. The row exists before its picture does (ENG-179), so this branch is entered on the
  // presence of the `infographic_image` jsonb and then decides what to SHOW — the finished image, a
  // queued placeholder, or a failure. Keying it on `image_url` instead would drop a queued graphic
  // through to the text branch below, which would render `"INFOGRAPHIC_FORMAT"` as raw JSON.
  if (detail.infographicImage) {
    const graphic = detail.infographicImage
    const graphicCaption = graphic.caption?.trim()
    return (
      <div className="max-w-[520px] mx-auto space-y-3">
        {graphic.image_url ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={graphic.image_url} alt={detail.title} className="w-full rounded-xl border border-black/10" />
        ) : graphic.status === 'failed' ? (
          <div className="w-full rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-[13px] text-destructive">
            The image didn’t render{graphic.error ? ` — ${graphic.error}` : ''}. The copy below is saved; you
            can retry the image from this piece’s card in the feed.
          </div>
        ) : (
          <div className="w-full aspect-[4/5] rounded-xl border border-black/10 bg-muted flex flex-col items-center justify-center gap-2 text-[13px] text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
            Image queued — it will appear here when it is rendered.
          </div>
        )}
        {/* R9: the caption is the piece's other half — it exists before the picture and is what
            actually gets posted beside it. A legacy graphic has none and renders as it always did. */}
        {graphicCaption && (
          <div className="text-[13px] whitespace-pre-wrap text-foreground bg-muted/40 rounded-xl p-4">
            {graphicCaption}
          </div>
        )}
      </div>
    )
  }

  if (detail.videoUrl) {
    return (
      <div className="max-w-[520px] mx-auto">
        <video src={detail.videoUrl} controls className="w-full rounded-xl border border-black/10" />
      </div>
    )
  }

  // Text article — markdown body rendered as rich text (ENG-32; every text surface routes
  // through RichText). resolveArticleBody is the same resolver the edit-text write path uses,
  // so what is displayed here is exactly the field an edit targets.
  const article = resolveArticleBody(detail.content)
  return (
    <div className="max-w-[640px] mx-auto space-y-3">
      {detail.heroImage?.image_url && (
        // Hero photo — a watermarked source photo (#hero-from-source) or the AI fallback.
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={detail.heroImage.image_url}
          alt={detail.title}
          className="w-full rounded-xl border border-black/10"
        />
      )}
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
            <div className="flex items-center gap-4 border-b border-black/10 pb-2">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground transition-colors"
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
              />
            </div>
            <RichText className="text-[14px]">{article.body}</RichText>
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

function CarouselDetail({
  contentId,
  slides,
  fallbackUrls,
  caption,
  qaSnapshot,
  styleContract,
  renderVariants,
}: {
  contentId: string
  slides: DetailSlide[]
  fallbackUrls: string[]
  caption?: string
  qaSnapshot: CarouselQaSnapshot | null
  styleContract: CarouselStyleContract | null
  renderVariants: CarouselRenderVariant[]
}) {
  // Slides are the source of truth (they carry copy + the aligned image_url). Fall back to the flat
  // generated_image_urls for older content that predates per-slide alignment.
  const initial =
    slides.length > 0
      ? slides.map((s, i) => ({
          image: (s.content?.image_url as string) || fallbackUrls[i] || '',
          headline: (s.content?.headline as string) || '',
        }))
      : fallbackUrls.map((u) => ({ image: u, headline: '' }))

  const [items, setItems] = useState(initial)
  const [renderingAll, setRenderingAll] = useState(false)
  const [retryingSlide, setRetryingSlide] = useState<number | null>(null)
  const [openIdx, setOpenIdx] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const [qa, setQa] = useState(qaSnapshot)
  const [method, setMethod] = useState<CarouselRenderMethod>(DEFAULT_CAROUSEL_RENDER_METHOD)
  const [imageModel, setImageModel] = useState<CarouselAiImageModel>(DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL)
  const [referenceMode, setReferenceMode] = useState<CarouselAiReferenceMode>('raw')
  const [typographyMode, setTypographyMode] = useState<CarouselTypographyMode>(DEFAULT_CAROUSEL_TYPOGRAPHY_MODE)
  const [variants, setVariants] = useState(renderVariants)
  const [exportingVariant, setExportingVariant] = useState<string | null>(null)
  const [preparingVariant, setPreparingVariant] = useState<string | null>(null)
  const [partialExportVariants, setPartialExportVariants] = useState<Set<string>>(() => new Set())
  const [exportReasonCodes, setExportReasonCodes] = useState<Record<string, string[]>>({})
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
          if (classification === 'partial') {
            setPartialExportVariants((current) => new Set(current).add(variant.id))
          }
          toast.success(status === 'ready' ? 'Editable PPTX is ready' : 'Partially editable PPTX is ready for review')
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
        toast.success('Canva-ready PPTX download started')
        return
      }
      const data = await response.json().catch(() => ({}))
      if (typeof data.downloadUrl !== 'string' || data.downloadUrl.length === 0) {
        throw new Error('Canva export download link could not be prepared')
      }
      const filename = typeof data.filename === 'string' && data.filename.length > 0
        ? data.filename
        : 'carousel-canva-editable.pptx'
      const anchor = document.createElement('a')
      anchor.href = data.downloadUrl
      anchor.download = filename
      anchor.click()
      toast.success('Canva-ready PPTX download started')
    } catch (exportError) {
      toast.error(exportError instanceof Error ? exportError.message : 'Canva export failed')
    } finally {
      setExportingVariant(null)
    }
  }
  const [selectingVariant, setSelectingVariant] = useState<string | null>(null)

  useEffect(() => {
    setItems(initial)
    setQa(qaSnapshot)
    setVariants(renderVariants)
    // The content identity is the reset boundary; `initial` is intentionally derived per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId])

  async function renderAll() {
    setRenderingAll(true)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/render-carousel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, imageModel, typographyMode, referenceMode }),
      })
      const data = await res.json().catch(() => ({}))
      if (Array.isArray(data.variants)) {
        setVariants(data.variants as CarouselRenderVariant[])
        const selected = (data.variants as CarouselRenderVariant[]).find((variant) => variant.isSelected)
        if (selected) {
          setItems((prev) => prev.map((it, index) => ({ ...it, image: selected.imageUrls[index] || it.image })))
        }
      }
      if (res.ok && Array.isArray(data.imageUrls)) {
        if (data.qaSnapshot && typeof data.qaSnapshot === 'object') {
          setQa(data.qaSnapshot as CarouselQaSnapshot)
        }
        toast.success(method === 'compare'
          ? 'Both carousel versions rendered for comparison'
          : `${data.imageUrls.length} ${method === 'ai_reference' ? 'AI-reference' : 'HTML/CSS'} slides rendered`)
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
        setQa(variant.qaSnapshot as unknown as CarouselQaSnapshot)
      } else if (variant.method === 'ai_reference') {
        setQa(null)
      }
      toast.success(`${variant.method === 'ai_reference' ? 'AI-reference' : 'HTML/CSS'} output selected`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Output could not be selected')
    } finally {
      setSelectingVariant(null)
    }
  }

  const latestVariants = (['html_css', 'ai_reference'] as StoredCarouselRenderMethod[])
    .map((candidateMethod) => variants.find((variant) => variant.method === candidateMethod))
    .filter((variant): variant is CarouselRenderVariant => Boolean(variant))
  const selectedMethod = variants.find((variant) => variant.isSelected)?.method ?? DEFAULT_CAROUSEL_RENDER_METHOD

  async function retrySlide(position: number, retryFeedback?: string) {
    setRetryingSlide(position)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/regenerate-slide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slideIndex: position - 1,
          feedback: retryFeedback?.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(data.imageUrls)) {
        setItems((prev) => prev.map((it, index) => ({ ...it, image: data.imageUrls[index] || it.image })))
        if (data.qaSnapshot && typeof data.qaSnapshot === 'object') {
          setQa(data.qaSnapshot as CarouselQaSnapshot)
        }
        setOpenIdx(null)
        setFeedback('')
        toast.success(`Slide ${position} refreshed`)
      } else {
        toast.error(data.error || `Slide ${position} could not be refreshed`)
      }
    } catch {
      toast.error(`Slide ${position} could not be refreshed`)
    } finally {
      setRetryingSlide(null)
    }
  }

  return (
    <div className="mx-auto max-w-[1080px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-muted/30 p-3">
        <div>
          <p className="text-[13px] font-medium">Carousel render method</p>
          <p className="text-[11px] text-muted-foreground">AI whole-slide uses the selected style and article image directly with GPT Image 2. Layered remains available for immediately editable text.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <select
            aria-label="Carousel render method"
            value={method}
            onChange={(event) => setMethod(event.target.value as CarouselRenderMethod)}
            disabled={renderingAll}
            className="h-8 rounded-md border border-black/10 bg-background px-2 text-[12px]"
          >
            <option value="ai_reference">AI whole-slide — GPT Image 2 (default)</option>
            <option value="html_css">Layered — GPT Image 2 + editable text</option>
            <option value="compare">Compare both</option>
          </select>
          {method !== 'html_css' && (
            <>
              <select
                aria-label="Carousel reference guidance"
                value={referenceMode}
                onChange={(event) => setReferenceMode(event.target.value as CarouselAiReferenceMode)}
                disabled={renderingAll}
                className="h-8 rounded-md border border-black/10 bg-background px-2 text-[12px]"
              >
                <option value="raw">Raw references — no layout scan</option>
                <option value="structured">Structured — use detected layout</option>
              </select>
              {referenceMode === 'structured' && (
                <select
                  aria-label="Carousel typography source"
                  value={typographyMode}
                  onChange={(event) => setTypographyMode(event.target.value as CarouselTypographyMode)}
                  disabled={renderingAll}
                  className="h-8 rounded-md border border-black/10 bg-background px-2 text-[12px]"
                >
                  <option value="adapt_brand_to_reference">Adapt brand fonts to reference</option>
                  <option value="force_brand">Use brand fonts</option>
                  <option value="match_reference">Match reference typography</option>
                </select>
              )}
              <select
                aria-label="Carousel image model"
                value={imageModel}
                onChange={(event) => setImageModel(event.target.value as CarouselAiImageModel)}
                disabled={renderingAll}
                className="h-8 rounded-md border border-black/10 bg-background px-2 text-[12px]"
              >
                {CAROUSEL_AI_IMAGE_MODEL_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </>
          )}
          <Button size="sm" variant="outline" disabled={renderingAll} onClick={renderAll}>
            {renderingAll ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
            {method === 'compare' ? 'Render both' : 'Render'}
          </Button>
        </div>
      </div>
      {method !== 'html_css' && (
        <div className="-mt-4 space-y-0.5 text-right text-[10px] text-muted-foreground">
          <p>{referenceMode === 'raw'
              ? 'Raw mode uses the selected image as visual evidence and does not require its Gemini/OCR layout scan.'
              : `${carouselTypographyModeLabel(typographyMode)} · the resolved choice is stored with this attempt.`}</p>
          <p>{imageModel === 'auto'
              ? 'Automatic uses GPT Image 2 → Nano Banana Pro → Seedream 5.0.'
              : `${carouselAiImageModelLabel(imageModel)} only — no silent provider fallback.`}</p>
        </div>
      )}
      {latestVariants.length > 0 && (
        <CarouselVariantComparison
          variants={latestVariants}
          selectingVariant={selectingVariant}
          onSelect={selectVariant}
          exportingVariant={exportingVariant}
          preparingVariant={preparingVariant}
          partialExportVariants={partialExportVariants}
          exportReasonCodes={exportReasonCodes}
          exportClassifications={exportClassifications}
          exportPreparations={exportPreparations}
          exportFontReports={exportFontReports}
          onExport={downloadCanvaPptx}
          onPrepareExport={prepareCanvaPptx}
        />
      )}
      {styleContract && (
        <CarouselStyleContractNotice contract={styleContract} />
      )}
      <CarouselQaDetails qa={qa} slides={slides} retryingSlide={retryingSlide} onRetrySlide={retrySlide} />
      <div className="mx-auto max-w-[520px] space-y-6">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Selected output · {selectedMethod === 'ai_reference' ? 'AI + references' : 'HTML/CSS'}
        </p>
        {items.map((it, i) => (
          <div key={i} className="space-y-2">
          <div className="relative">
            {it.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={it.image} alt={`Slide ${i + 1}`} className="w-full rounded-xl border border-black/10" />
            ) : (
              <div className="w-full aspect-[4/5] rounded-xl border border-black/10 bg-muted flex items-center justify-center text-xs text-muted-foreground">
                Slide {i + 1} — no image
              </div>
            )}
            {retryingSlide === i + 1 && (
              <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/40">
                <Loader2 className="h-6 w-6 animate-spin text-white" />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">Slide {i + 1}</span>
            {selectedMethod === 'html_css' && <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-[11px]"
              disabled={retryingSlide !== null}
              onClick={() => {
                setOpenIdx(openIdx === i ? null : i)
                setFeedback('')
              }}
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              Regenerate
            </Button>}
          </div>

          {openIdx === i && (
            <div className="space-y-2 rounded-lg border border-black/10 bg-muted/40 p-2.5">
              <GrowingTextarea
                value={feedback}
                onChange={(event) => setFeedback(event.target.value)}
                placeholder="Optional: what should change about this slide?"
                minRows={2}
                maxRows={10}
                expandLabel="Edit slide feedback"
                wrapperClassName="w-full"
                maxLength={500}
                className="w-full rounded-md border border-black/10 bg-background p-2 text-[13px] focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setOpenIdx(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={retryingSlide !== null}
                  onClick={() => retrySlide(i + 1, feedback)}
                >
                  {retryingSlide === i + 1 ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                  Regenerate slide
                </Button>
              </div>
            </div>
          )}
          </div>
        ))}

        {caption && (
          <div className="rounded-xl bg-muted/40 p-4 text-[13px] text-foreground whitespace-pre-wrap">{caption}</div>
        )}
      </div>
    </div>
  )
}

function partialExportHint(reasonCodes: string[]): string {
  if (reasonCodes.length > 0 && reasonCodes.every((reason) => reason === 'workspace_logo_missing')) {
    return 'No workspace logo to place; other layers stay editable.'
  }
  return 'Flattened artwork remains; editable overlays are separate.'
}

function CarouselVariantComparison({
  variants,
  selectingVariant,
  onSelect,
  exportingVariant,
  preparingVariant,
  partialExportVariants,
  exportReasonCodes,
  exportClassifications,
  exportPreparations,
  exportFontReports,
  onExport,
  onPrepareExport,
}: {
  variants: CarouselRenderVariant[]
  selectingVariant: string | null
  onSelect: (variant: CarouselRenderVariant) => Promise<void>
  exportingVariant: string | null
  preparingVariant: string | null
  partialExportVariants: Set<string>
  exportReasonCodes: Record<string, string[]>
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
}) {
  return (
    <div className={`grid gap-4 ${variants.length > 1 ? 'md:grid-cols-2' : 'mx-auto max-w-[520px]'}`}>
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
        const typographyMode = typeof variant.renderMetadata.typography_mode === 'string'
          ? variant.renderMetadata.typography_mode as CarouselTypographyMode
          : null
        const firstSlide = Array.isArray(variant.renderMetadata.slides)
          ? variant.renderMetadata.slides[0] as Record<string, unknown> | undefined
          : undefined
        const typographyResolution = firstSlide?.typography_resolution as CarouselTypographyResolution | undefined
        return (
          <section key={variant.id} className="space-y-3 rounded-xl border border-black/10 bg-background p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium">
                  {variant.method === 'ai_reference' ? 'AI + selected references' : 'Layered — editable text'}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {variant.method === 'ai_reference'
                    ? 'Whole-slide AI output; verify copy and brand fidelity.'
                    : 'Clean GPT Image 2 background with drawn brand typography — exports to Canva as editable layers.'}
                </p>
              </div>
              <span className={`rounded-full border px-2 py-0.5 text-[10px] ${
                variant.status === 'failed'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : variant.status === 'pass'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-700'
              }`}>
                {variant.status.replace('_', ' ')}
              </span>
            </div>
            {variant.method === 'ai_reference' && typographyResolution && (
              <div className={`rounded-md border px-2.5 py-2 text-[10px] leading-relaxed ${
                typographyResolution.compatibility === 'forced' || typographyResolution.compatibility === 'poor'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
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
            <div className="space-y-2">
              {variant.imageUrls.map((url, index) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={`${variant.id}-${index}`} src={url} alt={`${variant.method} slide ${index + 1}`} className="w-full rounded-lg border border-black/10" />
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-muted-foreground">
                Attempt {variant.attemptNumber}{variant.model ? ` · ${variant.model}` : ''}
              </span>
              {variant.isSelected ? (
                <div className="flex flex-col items-end gap-1.5">
                  <span className="text-[11px] font-medium text-emerald-700">Selected output</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    disabled={exportingVariant !== null || preparingVariant !== null || exportChecking || (exportUnavailable && !preparationRequired)}
                    aria-label={preparationRequired
                      ? 'Prepare editable PPTX'
                      : exportUnavailable
                      ? 'PPTX export unavailable'
                      : partialExportVariants.has(variant.id)
                        ? 'Download partially editable PPTX'
                        : 'Download Canva-ready PPTX'}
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
                          ? `Preparing ${preparation?.completedSlides ?? 0}/${preparation?.expectedSlides ?? variant.imageUrls.length}…`
                          : 'Prepare editable PPTX'
                      : exportUnavailable
                        ? 'PPTX unavailable'
                        : partialExportVariants.has(variant.id)
                          ? 'Download partial PPTX'
                          : 'Canva-ready PPTX'}
                  </Button>
                  {partialExportVariants.has(variant.id) && (
                    <span className="max-w-[210px] text-right text-[10px] leading-tight text-amber-700">
                      {partialExportHint(exportReasonCodes[variant.id] ?? [])}
                    </span>
                  )}
                  {fontMismatch && (
                    <span className="max-w-[260px] text-right text-[10px] leading-tight text-amber-700">
                      Font changed: detected {fontMismatch.detected} → exporting {fontMismatch.selected}
                      {fontMismatch.exportSizePx !== fontMismatch.requestedSizePx
                        ? ` · resized ${fontMismatch.requestedSizePx}px → ${fontMismatch.exportSizePx}px to fit`
                        : ` · ${fontMismatch.exportSizePx}px = ${fontMismatch.exportSizePt}pt in Canva`}
                    </span>
                  )}
                  {exportUnavailable && !preparationRequired && (
                    <span className="max-w-[210px] text-right text-[10px] leading-tight text-red-700">
                      Required editable assets could not be reconstructed safely.
                    </span>
                  )}
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  disabled={!selectable || selectingVariant !== null}
                  onClick={() => onSelect(variant)}
                >
                  {selectingVariant === variant.id && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                  Use this output
                </Button>
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function CarouselStyleContractNotice({ contract }: { contract: CarouselStyleContract }) {
  const tone = contract.warning
    ? 'border-amber-300 bg-amber-50 text-amber-950'
    : 'border-emerald-200 bg-emerald-50 text-emerald-950'
  const title = carouselStyleContractTitle(contract)

  return (
    <div className={`rounded-xl border p-3 text-[12px] ${tone}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium">{title}</p>
        <span className="rounded-full border border-current/20 px-2 py-0.5 text-[10px]">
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
      <p className="mt-1 text-[10px] opacity-70">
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
  if (status === 'pass') return 'border-emerald-300 bg-emerald-50 text-emerald-800'
  if (status === 'failed') return 'border-red-300 bg-red-50 text-red-800'
  if (status === 'needs_review') return 'border-amber-300 bg-amber-50 text-amber-800'
  return 'border-black/10 bg-muted text-muted-foreground'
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
  copy_rewrite_failed: {
    label: 'Copy needs attention',
    detail: 'The copy could not be fitted into this reference layout without losing or overcrowding text.',
  },
  ai_fallback_used: {
    label: 'AI image used',
    detail: 'No approved real photo was available for this slide, so a text-free AI fallback was used.',
  },
  no_semantic_image_match: {
    label: 'No closely related photo found',
    detail: 'The available research images did not match this slide’s meaning closely enough.',
  },
  no_eligible_real_image: {
    label: 'No usable real photo found',
    detail: 'The researched images did not pass the requirements for use in this slide.',
  },
  vision_matcher_unavailable: {
    label: 'Image matching was unavailable',
    detail: 'The visual matching step could not score the available images for this render.',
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
  typographic_fallback_used: {
    label: 'Text-only fallback used',
    detail: 'Neither a suitable real image nor an AI fallback was available for this slide.',
  },
  heading_font_not_loaded: {
    label: 'Heading font was substituted',
    detail: 'The intended heading font did not load, so the browser used a fallback font.',
  },
  body_font_not_loaded: {
    label: 'Body font was substituted',
    detail: 'The intended body font did not load, so the browser used a fallback font.',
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
  assigned_image_not_rendered: {
    label: 'Selected image did not render',
    detail: 'An image was assigned to this slide but did not appear in the final output.',
  },
  missing_rendered_slide: {
    label: 'Slide did not render',
    detail: 'This slide is missing from the rendered output.',
  },
}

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
  if (!changed && !hasContract) return null

  return (
    <details className="mt-3 rounded-md bg-muted/40 p-2 text-[10px]">
      <summary className="cursor-pointer font-medium">Copy source and template capacity</summary>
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
  qa: CarouselQaSnapshot | null
  slides: DetailSlide[]
  retryingSlide: number | null
  onRetrySlide: (position: number) => void
}) {
  return (
    <details
      className="rounded-xl border border-black/10 bg-card p-3 text-[12px]"
      open={qa?.status === 'needs_review' || qa?.status === 'failed'}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium">
        <span>Render details</span>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] ${qaTone(qa?.status ?? 'unknown')}`}>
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
              <p className="mt-1 text-[11px] text-muted-foreground">
                Inspect each flagged slide below. Retry it if the copy or image is unsuitable; if it looks correct,
                return to the feed and approve the content there.
              </p>
            )}
            <p className="mt-1 text-[11px] text-muted-foreground">
              {qa.renderedCount}/{qa.expectedCount} slides · palette {qa.paletteStatus.replace('_', ' ')} · snapshot v{qa.version}
            </p>
          </div>

          {qa.slides.map((slide) => (
            <div key={slide.position} className="rounded-lg border border-black/10 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">Slide {slide.position}</p>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] ${qaTone(slide.status)}`}>
                  {qaLabel(slide.status)}
                </span>
              </div>

              <dl className="mt-2 grid grid-cols-[96px_1fr] gap-x-2 gap-y-1 text-[11px]">
                <dt className="text-muted-foreground">Style</dt>
                <dd>{slide.style.archetypeRole || slide.style.archetypeId || 'Unknown'}</dd>
                <dt className="text-muted-foreground">Image</dt>
                <dd>
                  {slide.asset.type || 'Unknown'}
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
                  {slide.reasonCodes.map((reason) => (
                    <div key={reason} className="rounded-md bg-amber-50 p-2 text-amber-950">
                      <p className="font-medium">{reasonGuidance(reason).label}</p>
                      <p className="mt-0.5 text-[10px] leading-relaxed opacity-80">{reasonGuidance(reason).detail}</p>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <details className="text-[10px] text-muted-foreground">
                      <summary className="cursor-pointer">Technical details</summary>
                      <p className="mt-1">{slide.reasonCodes.join(', ')}</p>
                    </details>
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
