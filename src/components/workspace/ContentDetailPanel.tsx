'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { ArrowLeft, Loader2, Pencil, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { RichText } from '@/components/content-display/RichText'
import { CopyArticleButton } from '@/components/content-display/CopyArticleButton'
import { DownloadDocxButton } from '@/components/content-display/DownloadDocxButton'
import { replaceArticleBody, resolveArticleBody } from '@/lib/content/article-body'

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
  carouselCopy: { slides?: DetailSlide[]; caption?: string } | null
  generatedImageUrls: string[]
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
              <DownloadDocxButton markdown={article.body} title={detail.title} />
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
}: {
  contentId: string
  slides: DetailSlide[]
  fallbackUrls: string[]
  caption?: string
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
  const [openIdx, setOpenIdx] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const [busyIdx, setBusyIdx] = useState<number | null>(null)

  async function regenerate(i: number) {
    setBusyIdx(i)
    try {
      const res = await fetch(`/api/content-feed/${contentId}/regenerate-slide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slideIndex: i, feedback: feedback.trim() || undefined }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.url) {
        setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, image: data.url } : it)))
        setOpenIdx(null)
        setFeedback('')
        toast.success(`Slide ${i + 1} regenerated`)
      } else {
        toast.error(data.error || 'Regeneration failed')
      }
    } catch {
      toast.error('Regeneration failed')
    } finally {
      setBusyIdx(null)
    }
  }

  return (
    <div className="space-y-6 max-w-[520px] mx-auto">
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
            {busyIdx === i && (
              <div className="absolute inset-0 rounded-xl bg-black/40 flex items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-white" />
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">Slide {i + 1}</span>
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-2.5"
              disabled={busyIdx !== null}
              onClick={() => {
                setOpenIdx(openIdx === i ? null : i)
                setFeedback('')
              }}
            >
              <RefreshCw className="h-3 w-3 mr-1" />
              Regenerate
            </Button>
          </div>

          {openIdx === i && (
            <div className="rounded-lg border border-black/10 bg-muted/40 p-2.5 space-y-2">
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Optional: what should change about this slide? (e.g. 'too dark', 'show a market, not a street')"
                rows={2}
                maxLength={500}
                className="w-full text-[13px] rounded-md border border-black/10 bg-background p-2 resize-none focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" className="text-[11px] h-7" onClick={() => setOpenIdx(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="text-[11px] h-7"
                  disabled={busyIdx !== null}
                  onClick={() => regenerate(i)}
                >
                  {busyIdx === i ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : null}
                  Regenerate slide
                </Button>
              </div>
            </div>
          )}
        </div>
      ))}

      {caption && (
        <div className="text-[13px] whitespace-pre-wrap text-foreground bg-muted/40 rounded-xl p-4">{caption}</div>
      )}
    </div>
  )
}
