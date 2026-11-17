'use client'

import { useEffect, useMemo, useState } from 'react'
import { readVariantCanvas } from '@/lib/content/variant-canvas'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Loader2, Globe, ExternalLink } from 'lucide-react'
import { PlatformButton } from '@/components/library/PlatformButton'
import { UnifiedPostModal } from '@/components/library/UnifiedPostModal'
import {
  ClaimCheckOverrideDialog,
  asOverridableRefusal,
  type ClaimCheckRefusal,
} from '@/components/workspace/ClaimCheckOverrideDialog'
import { imageCarouselSlides, xCarouselImageNote, type PostType, type SocialPlatform } from '@/lib/social/posting-registry'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'

/** The two-part acknowledgement the server requires (ENG-171 KTD7). */
type ClaimCheckAcknowledgement = { acknowledged: true; output_id: string; body_hash: string }

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
  wordpress: 'WordPress',
}

interface PublishOption {
  platform: SocialPlatform
  postType: PostType
  label: string
}

interface PublishDetail {
  title: string
  reviewStatus: string
  content: unknown
  carouselCopy: { caption?: string } | null
  /** Server-computed default caption (see /api/content-feed/[id]/detail). */
  defaultText: string
  /** ENG-845 — "Photo: outlet" lines publishing appends for the web-found photos on the slides. */
  photoCredits?: string[]
  publishOptions: PublishOption[]
  /** Slide pictures. Used to say when X will take only the first 4. */
  generatedImageUrls?: string[]
  /** ENG-708 — the renders behind the picture; the selected one's canvas says whether it is story-size. */
  renderVariants?: Array<{ isSelected?: boolean; renderMetadata?: Record<string, unknown> | null }>
  socialConnections: Array<{
    platform: string
    connected: boolean
    platform_username: string | null
  }>
  socialPosts: Array<{
    platform: string
    status: string
    url: string | null
    error_message: string | null
  }>
}

interface PublishDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  contentOutputId: string
  workspaceId: string
  onPublished: (reviewStatus?: 'published' | 'approved') => void
}

export function PublishDialog({
  open,
  onOpenChange,
  contentOutputId,
  workspaceId,
  onPublished,
}: PublishDialogProps) {
  const [detail, setDetail] = useState<PublishDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [activeSocial, setActiveSocial] = useState<PublishOption | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [wpPublishing, setWpPublishing] = useState(false)
  const [wpResult, setWpResult] = useState<{ url: string | null; status: string } | null>(null)
  const [internalAction, setInternalAction] = useState<'publish' | 'unpublish' | null>(null)
  /**
   * ENG-171 U7 — the pending claim-check refusal, if one is awaiting an operator decision.
   *
   * `surface` is carried alongside the refusal because the two publish buttons acknowledge DIFFERENT
   * bodies (WordPress ships the fully reconstructed article; the internal dry run judges
   * `resolveArticleBody`'s result) and therefore different hashes. Confirming with the wrong one
   * would be refused by the server — correct, but confusing — so the surface is remembered rather
   * than guessed at confirm time.
   */
  const [claimRefusal, setClaimRefusal] = useState<
    (ClaimCheckRefusal & { surface: 'wordpress' | 'internal' }) | null
  >(null)

  const loadDetail = async (background = false) => {
    if (!background) setLoading(true)
    try {
      const res = await fetch(`/api/content-feed/${contentOutputId}/detail`)
      const data = keepSignedLinks(await res.json().catch(() => ({})))
      if (!res.ok) throw new Error(data.error || 'Could not load publishing options')
      setDetail(data as PublishDetail)
    } catch (error) {
      if (!background) {
        toast.error(error instanceof Error ? error.message : 'Could not load publishing options')
      }
    } finally {
      if (!background) setLoading(false)
    }
  }

  useEffect(() => {
    if (open) void loadDetail()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contentOutputId])

  // ENG-588 — the preview's picture links last an hour: read the piece again before they die.
  useSignedLinkRefresh(open ? detail : null, () => loadDetail(true))

  const connections = useMemo(
    () => new Set((detail?.socialConnections ?? []).filter((c) => c.connected).map((c) => c.platform)),
    [detail],
  )
  const posts = useMemo(
    () =>
      Object.fromEntries((detail?.socialPosts ?? []).map((post) => [post.platform, post])),
    [detail],
  )
  const socialOptions = (detail?.publishOptions ?? []).filter(
    (option) => option.platform !== 'wordpress',
  )
  // ENG-708 — a story-size (9:16) Graphic is right for Stories and Reels covers; a feed post on
  // Instagram, Facebook or LinkedIn crops it to their own frame. Say so here, where the operator
  // is choosing the destination — a note, never a block: the operator decides.
  const storySizeNote = useMemo(() => {
    const selected = (detail?.renderVariants ?? []).find((variant) => variant.isSelected) ?? detail?.renderVariants?.[0]
    if (!selected) return null
    const canvas = readVariantCanvas(selected.renderMetadata)
    if (canvas.height / canvas.width < 1.7) return null
    const feedPlatforms = socialOptions
      .filter((option) => ['instagram', 'facebook', 'linkedin'].includes(option.platform))
      .map((option) => PLATFORM_LABELS[option.platform])
    if (feedPlatforms.length === 0) return null
    return `This picture is story-size (9:16). ${feedPlatforms.join(', ')} feed posts crop it to their own frame — it is made for Stories and Reels covers. Post it anyway if that is what you want.`
  }, [detail, socialOptions])
  const xImageNote = useMemo(() => {
    if (!socialOptions.some((option) => option.platform === 'x' && option.postType === 'image_tweet')) return null
    return xCarouselImageNote(detail?.generatedImageUrls?.length ?? 0)
  }, [detail, socialOptions])
  // Server-computed by `composerDefaultText`: a video we made opens with the caption it posts with,
  // creator credits included (ENG-1214); blog, newsletter and thread shapes pre-fill exactly as
  // they do in the Library composer instead of silently coming back empty.
  const defaultText = detail?.defaultText ?? ''
  const completedDestinations = (detail?.socialPosts ?? [])
    .filter((post) => post.status === 'completed' && post.platform !== 'wordpress')
    .map((post) => PLATFORM_LABELS[post.platform as SocialPlatform] ?? post.platform)
  const isMarkedPublished = detail?.reviewStatus === 'published'
  const hasUploadingPost = (detail?.socialPosts ?? []).some((post) => post.status === 'uploading')

  useEffect(() => {
    if (!open || !hasUploadingPost) return
    const interval = setInterval(() => void loadDetail(true), 5000)
    return () => clearInterval(interval)
    // `loadDetail` intentionally stays out: it is recreated on render, while the polling condition
    // is the server-owned uploading state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasUploadingPost, contentOutputId])

  const handleWordPressPublish = async (override?: ClaimCheckAcknowledgement) => {
    setWpPublishing(true)
    try {
      const res = await fetch('/api/social/wordpress/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentOutputId, ...(override ? { claim_check_override: override } : {}) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        // Only offer the confirmation on a FIRST refusal. If an acknowledged request is refused
        // again, the acknowledgement was stale or malformed — re-prompting on the same hash would
        // loop, so the message is surfaced and the operator starts over.
        const refusal = override ? null : asOverridableRefusal(data)
        if (refusal) {
          setClaimRefusal({ ...refusal, surface: 'wordpress' })
          return
        }
        toast.error(data.error || 'Could not publish to WordPress')
        return
      }
      setClaimRefusal(null)
      setWpResult({ url: data.url ?? null, status: data.status ?? 'draft' })
      toast.success(data.status === 'publish' ? 'Published to WordPress' : 'Saved as WordPress draft')
      if (typeof data.warning === 'string') toast.warning(data.warning)
      void loadDetail(true)
    } catch {
      toast.error('Could not publish to WordPress')
    } finally {
      setWpPublishing(false)
    }
  }

  const handleMarkPublished = async (override?: ClaimCheckAcknowledgement) => {
    setSubmitting(true)
    try {
      const res = await fetch(`/api/content-feed/${contentOutputId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm_internal_only: true,
          ...(override ? { claim_check_override: override } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const refusal = override ? null : asOverridableRefusal(data)
        if (refusal) {
          setClaimRefusal({ ...refusal, surface: 'internal' })
          return
        }
        toast.error(data.error || 'Could not mark this published')
        return
      }
      setClaimRefusal(null)
      toast.success(data.message || 'Marked as published')
      onOpenChange(false)
      onPublished()
    } catch {
      toast.error('Could not mark this published')
    } finally {
      setSubmitting(false)
    }
  }

  const handleUndoPublishedMark = async () => {
    setSubmitting(true)
    try {
      const res = await fetch(`/api/content-feed/${contentOutputId}/publish`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm_internal_only: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not undo the published mark')
        return
      }
      toast.success(data.message || 'Returned to Approved')
      onOpenChange(false)
      onPublished('approved')
    } catch {
      toast.error('Could not undo the published mark')
    } finally {
      setSubmitting(false)
    }
  }

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setWpResult(null)
      setActiveSocial(null)
      setInternalAction(null)
      // A pending refusal must not survive the dialog closing: re-opening later and finding a
      // "publish anyway?" prompt for a body you have since edited is the stale-approval shape the
      // hash exists to refuse, and it should never get as far as the server.
      setClaimRefusal(null)
    }
    onOpenChange(next)
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="theme-creator theme-a47 sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="text-lg">Publish</DialogTitle>
            <DialogDescription className="type-label-sm">
              Only destinations supported by this output&apos;s format are shown. Social posts use
              the accounts connected for this client.
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              <div className="space-y-2 mt-2">
                <Label className="type-label-sm">Post now</Label>
                {storySizeNote && (
                  <p role="note" className="rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2 text-xs text-warning">
                    {storySizeNote}
                  </p>
                )}
                {xImageNote && (
                  <p role="note" className="rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2 text-xs text-warning">
                    {xImageNote}
                  </p>
                )}
                {socialOptions.length > 0 ? (
                  <div className="grid grid-cols-2 gap-2">
                    {socialOptions.map((option) => {
                      const post = posts[option.platform]
                      return (
                        <PlatformButton
                          key={option.platform}
                          platform={option.platform}
                          label={option.label}
                          connected={connections.has(option.platform)}
                          posted={post?.status === 'completed'}
                          uploading={post?.status === 'uploading'}
                          postUrl={post?.url}
                          connectionHint={`Connect ${PLATFORM_LABELS[option.platform]} in this client's Connectors tab`}
                          onClick={() => setActiveSocial(option)}
                        />
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    This output has no social-ready media or text.
                  </p>
                )}
                <Link
                  href={`/w/${workspaceId}/connectors`}
                  className="inline-block text-xs font-medium text-primary hover:underline"
                >
                  Manage this client&apos;s social connections
                </Link>
              </div>

              {(detail?.publishOptions ?? []).some((option) => option.platform === 'wordpress') && (
                <div className="space-y-2 mt-2 pt-3 border-t border-border">
                  <Label className="type-label-sm">WordPress</Label>
                  {wpResult ? (
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-success/30 bg-success/[0.08] type-label-sm">
                      <span className="text-success font-medium">
                        {wpResult.status === 'publish' ? 'Published live' : 'Draft created'}
                      </span>
                      {wpResult.url && (
                        <a
                          href={wpResult.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          View <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <button
                      onClick={() => void handleWordPressPublish()}
                      disabled={wpPublishing}
                      className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-border hover:border-[#21759B]/50 type-label-sm transition-colors disabled:opacity-60"
                    >
                      {wpPublishing ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#21759B]" />
                      ) : (
                        <Globe className="h-4 w-4 text-[#21759B]" />
                      )}
                      {wpPublishing ? 'Publishing to WordPress…' : 'Publish to connected WordPress site'}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {/* ENG-1498 — this was the filled orange button, so it read as THE publish action and
              Asad's 20 Oct post "published" without ever reaching Instagram. Posting is the
              destination buttons above; this only records something posted outside the Workbench. */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
            {!isMarkedPublished && (
              <p className="type-micro text-muted-foreground">
                To post, pick a destination above.
              </p>
            )}
            <div className="ml-auto flex gap-2">
              <Button variant="outline" onClick={() => handleOpenChange(false)} className="type-label-sm">
                Cancel
              </Button>
              <Button
                variant="outline"
                onClick={() => setInternalAction(isMarkedPublished ? 'unpublish' : 'publish')}
                disabled={submitting || loading || !detail}
                className="type-label-sm"
              >
                {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                {isMarkedPublished ? 'Undo Published Mark' : 'Mark as posted elsewhere (doesn’t post)'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={internalAction !== null}
        onOpenChange={(next) => !next && !submitting && setInternalAction(null)}
      >
        <DialogContent className="theme-creator theme-a47 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg">
              {internalAction === 'unpublish' ? 'Undo the Workbench mark?' : 'Mark as posted elsewhere?'}
            </DialogTitle>
            <DialogDescription className="space-y-2 pt-1">
              {internalAction === 'unpublish' ? (
                <>
                  <span className="block">This returns the item to Approved in the Workbench.</span>
                  <span className="block font-medium text-foreground">
                    It does not remove anything from social media or WordPress.
                  </span>
                </>
              ) : completedDestinations.length === 0 ? (
                <>
                  <span className="block">No social connector has published this item.</span>
                  <span className="block font-medium text-foreground">
                    This only changes its Workbench status. It will not post anywhere.
                  </span>
                </>
              ) : (
                <>
                  <span className="block">This only changes the Workbench status.</span>
                  <span className="block font-medium text-foreground">
                    Existing posts on {completedDestinations.join(', ')} will stay live.
                  </span>
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setInternalAction(null)} disabled={submitting}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const action = internalAction
                setInternalAction(null)
                if (action === 'unpublish') void handleUndoPublishedMark()
                else void handleMarkPublished()
              }}
              disabled={submitting}
            >
              {internalAction === 'unpublish' ? 'Return to Approved' : 'Confirm Workbench Mark'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ClaimCheckOverrideDialog
        refusal={claimRefusal}
        destination={
          claimRefusal?.surface === 'wordpress'
            ? "this client's live WordPress site"
            : 'the Workbench (internal record only — nothing is posted anywhere)'
        }
        onCancel={() => setClaimRefusal(null)}
        onConfirm={async (ack) => {
          const surface = claimRefusal?.surface
          setClaimRefusal(null)
          if (surface === 'wordpress') await handleWordPressPublish(ack)
          else await handleMarkPublished(ack)
        }}
      />

      {activeSocial && (
        <UnifiedPostModal
          open
          onOpenChange={(next) => {
            if (!next) setActiveSocial(null)
          }}
          contentOutputId={contentOutputId}
          platform={activeSocial.platform}
          postType={activeSocial.postType}
          defaultText={defaultText}
          photoCredits={detail?.photoCredits ?? []}
          mediaNote={activeSocial.platform === 'x' && activeSocial.postType === 'image_tweet' ? xImageNote : null}
          slides={imageCarouselSlides(detail?.content, detail?.generatedImageUrls)}
          articleTitle={detail?.title}
          workspaceId={workspaceId}
          onPosted={() => void loadDetail(true)}
        />
      )}
    </>
  )
}
