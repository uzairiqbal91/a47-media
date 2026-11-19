'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, Check, ChevronLeft, ExternalLink, Info, Loader2, PencilLine, RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { approvalStartsPaidRender, isStyledVideoContent } from '@/lib/content/agent-media-kinds'
import { versionPageLinks } from '@/lib/content/content-log'
import { variantCanvasAspect, variantCanvasIsStored } from '@/lib/content/variant-canvas'
import { CAROUSEL_3_4_RENDER_HEIGHT, CAROUSEL_RENDER_HEIGHT, CAROUSEL_RENDER_WIDTH, snapCarouselFrameHeight } from '@/lib/content/carousel-render-contract'
import { reviewAffordances } from '@/components/workspace/review-affordances'
import { cn } from '@/lib/utils'
import { ClientPageTitle } from './ClientPageTitle'
import { ContentLog } from './ContentLog'
import { FeedbackTranscript } from './FeedbackTranscript'
import type { ContentLogEntry } from '@/lib/content/content-log'
import { useClientView } from './ClientViewProvider'
import { InstagramPreview } from './InstagramPreview'
import { RequestChangesForm } from './RequestChangesForm'
import { fetchCalendarEntries, formatSlot, slotFor } from './post-slot'
import { reviewOutcome, type ReviewAction } from './review-outcome'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'

/** The fields of `GET /api/content-feed/[id]/detail` this screen reads. */
interface PostDetail {
  id: string
  title: string
  reviewStatus: string
  rejectionReason: string | null
  content: unknown
  regulated: boolean
  defaultText: string | null
  generatedImageUrls: string[]
  heroImage: { status?: string; image_url?: string } | null
  videoUrl: string | null
  renderVariants: Array<{ id?: string; isSelected: boolean; imageUrls: string[]; renderMetadata: Record<string, unknown> | null }>
  socialConnections: Array<{ platform: string; connected: boolean; platform_username: string | null }>
  sources: Array<{ name: string; url: string; title?: string }>
  /** ENG-1256 — versions of this piece, oldest first. Absent on an older server: the screen shows none. */
  contentLog?: ContentLogEntry[]
  /** ENG-1215 — a video carousel whose carousel is still waiting: approving it approves both. */
  videoCarouselApprovesCarousel?: boolean
  /** ENG-1179 — its carousel changed or was rejected since: approving it is refused. */
  videoCarouselStale?: string | null
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; notFound: boolean }
  | { status: 'ready'; detail: PostDetail }

function usableUrls(urls: unknown): string[] {
  return Array.isArray(urls) ? urls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0) : []
}

/** The pictures that ship, the selected variant first (what the publish route posts), then the legacy column. */
export function postMedia(
  detail: Pick<PostDetail, 'renderVariants' | 'generatedImageUrls' | 'heroImage'> & { content?: unknown },
  variantId?: string | null,
): {
  images: string[]
  aspectRatio: string
} {
  const variants = detail.renderVariants ?? []
  const named = variantId ? variants.find((variant) => variant.id === variantId) : null
  const selected = named ?? variants.find((variant) => variant.isSelected)
  const fromVariant = usableUrls(selected?.imageUrls)
  if (fromVariant.length > 0) {
    return { images: fromVariant, aspectRatio: multiImageAspect(selected?.renderMetadata, detail.content, fromVariant.length) }
  }
  const generated = usableUrls(detail.generatedImageUrls)
  if (generated.length > 0) return { images: generated, aspectRatio: multiImageAspect(null, detail.content, generated.length) }
  const hero = detail.heroImage
  if (hero?.status === 'completed' && typeof hero.image_url === 'string' && hero.image_url) {
    return { images: [hero.image_url], aspectRatio: '1 / 1' }
  }
  return { images: [], aspectRatio: '1 / 1' }
}

/**
 * A multi-image piece with a saved canvas uses that canvas. With no saved size, the frame is
 * 1080/1350 unless the piece recorded a cut that snaps to 1440 (a stored 3:4 video carousel).
 * A video carousel saved before that cut existed has the height filled in by the detail route,
 * from its carousel's selected variant or from the first slide. One picture stays square.
 */
function multiImageAspect(
  metadata: Record<string, unknown> | null | undefined,
  content: unknown,
  imageCount: number,
): string {
  if (imageCount <= 1) return '1 / 1'
  if (variantCanvasIsStored(metadata)) return variantCanvasAspect(metadata)
  const stored = content && typeof content === 'object'
    ? (content as { carousel_frame_height?: unknown }).carousel_frame_height
    : null
  if (typeof stored === 'number' && Number.isInteger(stored) && snapCarouselFrameHeight(stored) === CAROUSEL_3_4_RENDER_HEIGHT) {
    return `${CAROUSEL_RENDER_WIDTH} / ${CAROUSEL_3_4_RENDER_HEIGHT}`
  }
  return `${CAROUSEL_RENDER_WIDTH} / ${CAROUSEL_RENDER_HEIGHT}`
}

const PLATFORM_NAMES: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  x: 'X',
  linkedin: 'LinkedIn',
}

export function ClientPostScreen({ pieceId }: { pieceId: string }) {
  const { workspaceId, workspaceName, canReview, refreshCounts } = useClientView()
  const router = useRouter()
  const searchParams = useSearchParams()
  const fromCalendar = searchParams.get('from') === 'calendar'
  const backHref = fromCalendar ? `/w/${workspaceId}/calendar` : `/w/${workspaceId}/approvals`
  const backLabel = fromCalendar ? 'Calendar' : 'Awaiting your approval'

  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [slot, setSlot] = useState<string | null>(null)
  const [busy, setBusy] = useState<ReviewAction | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  /** Set when the server refuses Approve as review-only (a paid render): hide the button from then on. */
  const [approveRefused, setApproveRefused] = useState(false)
  const [feedbackTick, setFeedbackTick] = useState(0)

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/detail`)
      if (!res.ok) {
        setState({ status: 'error', notFound: res.status === 404 || res.status === 403 })
        return
      }
      const detail = keepSignedLinks(await res.json()) as PostDetail
      setState({ status: 'ready', detail })
    } catch {
      setState({ status: 'error', notFound: false })
    }
  }, [pieceId])

  const refreshSettled = useCallback(async () => {
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/detail`)
      if (!res.ok) return
      const detail = keepSignedLinks(await res.json()) as PostDetail
      setState({ status: 'ready', detail })
    } catch {
      // The run finished. The page they already have stays until the next visit.
    }
  }, [pieceId])

  useEffect(() => {
    void load()
  }, [load])

  // ENG-588 — the post's picture links last an hour: read it again, quietly, before they die.
  useSignedLinkRefresh(state.status === 'ready' ? state.detail : null, refreshSettled)

  useEffect(() => {
    let cancelled = false
    void fetchCalendarEntries(workspaceId).then((entries) => {
      if (!cancelled) setSlot(slotFor(entries, pieceId))
    })
    return () => {
      cancelled = true
    }
  }, [workspaceId, pieceId])

  const slotLabel = slot ? formatSlot(slot) : ''

  const submit = async (action: ReviewAction, rejectionReason?: string) => {
    setBusy(action)
    setFormError(null)
    let status = 0
    let body: unknown = null
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'approve' ? { action } : { action, rejection_reason: rejectionReason }),
      })
      status = res.status
      body = await res.json().catch(() => null)
    } catch {
      status = 0
    }
    const outcome = reviewOutcome(action, status, body, slotLabel || null)
    if (outcome.ok && action === 'reject') {
      toast.success(outcome.message)
      refreshCounts()
      setBusy(null)
      setRequesting(false)
      setFeedbackTick((tick) => tick + 1)
      setState((prev) => prev.status === 'ready'
        ? {
            status: 'ready',
            detail: {
              ...prev.detail,
              reviewStatus: 'rejected',
              rejectionReason: rejectionReason ?? prev.detail.rejectionReason,
            },
          }
        : prev)
      return
    }
    if (outcome.ok) {
      toast.success(outcome.message)
      refreshCounts()
      router.push(backHref)
      return
    }
    setBusy(null)
    if (outcome.kind === 'paid_render') setApproveRefused(true)
    if (action === 'reject' && outcome.kind === 'comment_required') {
      setFormError(outcome.message)
      return
    }
    toast.error(outcome.message)
  }

  const backLink = (
    <Link
      href={backHref}
      className="-ml-1.5 mb-4 inline-flex min-h-11 items-center gap-1 rounded-control px-1.5 font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ChevronLeft className="size-5" aria-hidden />
      {backLabel}
    </Link>
  )

  if (state.status === 'loading') {
    return (
      <div>
        {backLink}
        <div aria-busy="true" aria-label="Loading the post">
          <Skeleton className="mb-6 h-10 w-3/5" />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-8">
            <Skeleton className="h-[440px] w-full" />
            <Skeleton className="h-60 w-full" />
          </div>
        </div>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div>
        {backLink}
        <div role="alert" className="flex items-start gap-3 rounded-card bg-destructive/10 px-4 py-3.5 text-foreground">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
          <div className="min-w-0">
            {state.notFound ? (
              <>
                <b className="block font-semibold">We couldn&apos;t find this post</b>
                It may have been removed, or it belongs to another workspace.
              </>
            ) : (
              <>
                <b className="block font-semibold">We couldn&apos;t load this post</b>
                Check your connection and try again. Nothing was approved or posted.
                <div className="mt-3">
                  <Button variant="outline" onClick={() => void load()} className="h-11 rounded-control border-input">
                    <RotateCw aria-hidden /> Try again
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    )
  }

  const { detail } = state
  const variantParam = searchParams.get('variant')
  const { images, aspectRatio } = postMedia(detail, variantParam)
  const versionHrefs = versionPageLinks(detail.contentLog ?? [], detail.renderVariants ?? [], (variantId) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set('variant', variantId)
    return `/w/${workspaceId}/approvals/${pieceId}?${params.toString()}`
  })
  const instagram = detail.socialConnections?.find((c) => c.platform === 'instagram' && c.connected)
  const otherConnection = detail.socialConnections?.find((c) => c.connected && c.platform_username)
  const username = instagram?.platform_username ?? null
  const caption = detail.defaultText ?? ''
  const source = detail.sources?.[0]
  const changesRequested = detail.reviewStatus === 'rejected'
  const approved = detail.reviewStatus === 'approved'
  const published = detail.reviewStatus === 'published'

  const affordances = reviewAffordances({ reviewStatus: detail.reviewStatus, regulated: detail.regulated })
  const paidRender = approvalStartsPaidRender(detail.content)
  // A client decides only a piece sent to them (pending_review), on a workspace they may review,
  // outside the compliance gate. `canReject` is exactly "pending_review and not regulated".
  const decidable = canReview && affordances.canReject
  // ENG-1271 — a style-matched video is approved only by the team, on its review card.
  const showApprove = decidable && affordances.canApprove && !paidRender && !approveRefused && !isStyledVideoContent(detail.content)
  const showReject = decidable

  const latestVersion = detail.contentLog?.[detail.contentLog.length - 1]
  const whereLine = instagram
    ? `Instagram feed${username ? ` · @${username}` : ''}`
    : otherConnection
      ? `${PLATFORM_NAMES[otherConnection.platform] ?? otherConnection.platform} · @${otherConnection.platform_username}`
      : null

  const preview = (
    <InstagramPreview
      key={variantParam ?? 'current'}
      username={username}
      displayName={workspaceName}
      images={images}
      videoUrl={detail.videoUrl}
      aspectRatio={aspectRatio}
      caption={caption}
      title={detail.title}
      faded={changesRequested}
    />
  )

  return (
    <div>
      {backLink}
      <ClientPageTitle>{detail.title}</ClientPageTitle>
      {!changesRequested && latestVersion && latestVersion.version > 1 ? (
        <p className="mb-4 text-foreground">
          This is version {latestVersion.version}.{latestVersion.changed ? ` ${latestVersion.changed}` : ''}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-x-8">
        <div className="flex flex-col items-center gap-3.5 self-start rounded-card md:bg-muted md:px-5 md:pb-7 md:pt-5">
          <p className="type-eyebrow text-muted-foreground max-md:hidden">
            {changesRequested
              ? 'The version you saw'
              : published
                ? 'As it looks on Instagram'
                : 'As it will look on Instagram'}
          </p>
          {preview}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {changesRequested ? (
            <>
              <section className="rounded-card border border-border bg-card p-5">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted" aria-hidden>
                    <PencilLine className="size-[18px]" />
                  </span>
                  <h2 className="font-heading type-body-lg text-foreground">
                    Your editor-in-chief is reworking this
                  </h2>
                </div>
                <p className="mt-3 text-muted-foreground">
                  You&apos;ll see the new version here.{slotLabel ? ` It keeps its slot: ${slotLabel}.` : ''}
                </p>
                <FeedbackTranscript
                  pieceId={pieceId}
                  refreshToken={feedbackTick}
                  asked={detail.rejectionReason}
                  forceVisible
                  forClient
                  onSettled={() => void refreshSettled()}
                  className="mt-4"
                />
              </section>
            </>
          ) : (
            <section className="rounded-card border border-border bg-card p-5" aria-labelledby="client-caption-h">
              <h2 id="client-caption-h" className="text-base font-semibold text-foreground">
                Caption
              </h2>
              {caption ? (
                <p className="mt-2 whitespace-pre-line type-body-md text-foreground">{caption}</p>
              ) : (
                <p className="mt-2 type-body-md text-muted-foreground">This post has no caption yet.</p>
              )}
            </section>
          )}

          <section className="rounded-card border border-border bg-card p-5" aria-label="Post details">
            <dl className="type-body-md">
              <dt className="type-label-sm text-muted-foreground">Where</dt>
              <dd className="mt-0.5">
                {whereLine ?? (
                  <>
                    Instagram, once it&apos;s connected.{' '}
                    <Link
                      href={`/w/${workspaceId}/channels`}
                      className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Connect it
                    </Link>
                  </>
                )}
              </dd>
              <ContentLog entries={detail.contentLog ?? []} embedded links={versionHrefs} />
              <dt className="mt-3.5 type-label-sm text-muted-foreground">When</dt>
              <dd className="mt-0.5">{slotLabel || 'Not scheduled yet'}</dd>
              {source ? (
                <>
                  <dt className="mt-3.5 type-label-sm text-muted-foreground">Based on</dt>
                  <dd className="mt-0.5">
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-start gap-1.5 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span>{source.title || source.name}</span>
                      <ExternalLink className="mt-1 size-[15px] shrink-0" aria-hidden />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                    {source.title && source.name ? (
                      <span className="mt-0.5 block type-label-sm text-muted-foreground">{source.name}</span>
                    ) : null}
                  </dd>
                </>
              ) : null}
            </dl>
          </section>

          {detail.regulated && !changesRequested && !approved && !published ? (
            <p className="flex items-start gap-2.5 rounded-card bg-muted px-3.5 py-3 text-sm text-foreground" role="note">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              Posts here are approved through A47&apos;s compliance review, so there is nothing to decide on this page.
            </p>
          ) : null}

          {showApprove && detail.videoCarouselStale ? (
            <p className="flex items-start gap-2.5 rounded-card bg-muted px-3.5 py-3 text-sm text-foreground" role="note">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {detail.videoCarouselStale}
            </p>
          ) : showApprove && detail.videoCarouselApprovesCarousel ? (
            <p className="flex items-start gap-2.5 rounded-card bg-muted px-3.5 py-3 text-sm text-foreground" role="note">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              Approving this also approves the carousel it was made from.
            </p>
          ) : null}

          {approved ? (
            <section className="rounded-card border border-border bg-card p-5">
              <p className="flex items-center gap-2 font-medium text-foreground">
                <Check className="size-[18px] text-primary" aria-hidden /> Approved
              </p>
              <p className="mt-1 text-muted-foreground">
                {slotLabel ? `It posts ${slotLabel}. ` : ''}Nothing else is needed from you.
              </p>
            </section>
          ) : null}

          {showReject && requesting ? (
            <RequestChangesForm
              submitting={busy === 'reject'}
              error={formError}
              onCancel={() => {
                setRequesting(false)
                setFormError(null)
              }}
              onSubmit={(reason) => void submit('reject', reason)}
            />
          ) : null}

          {showReject && !requesting ? (
            <section
              aria-label="Your decision"
              className={cn(
                'rounded-card border border-border bg-card p-5',
                // Sits flush on top of the shell's fixed tab bar, which the scroll region runs underneath.
                'max-md:sticky above-mobile-nav-flush max-md:z-30 max-md:-mx-4 max-md:rounded-none max-md:border-x-0 max-md:border-b-0 max-md:px-4 max-md:pb-3 max-md:pt-3',
              )}
            >
              <div className="flex gap-3 max-md:flex-nowrap">
                {showApprove ? (
                  <Button
                    onClick={() => void submit('approve')}
                    disabled={busy !== null}
                    className="h-11 flex-1 rounded-control type-body-md md:flex-none"
                  >
                    {busy === 'approve' ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
                    Approve
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  onClick={() => setRequesting(true)}
                  disabled={busy !== null}
                  className="h-11 flex-1 rounded-control border-input type-body-md md:flex-none"
                >
                  <PencilLine aria-hidden />
                  Request changes
                </Button>
              </div>
              {showApprove ? (
                <p className="mt-3.5 text-sm text-muted-foreground max-md:hidden">
                  {slotLabel ? `Approving schedules it for ${slotLabel}. ` : ''}Nothing posts without your approval.
                </p>
              ) : (
                <p className="mt-3.5 text-sm text-muted-foreground max-md:hidden">
                  Approving this video starts making it, so A47 approves it for you. You can still request changes.
                </p>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}
