'use client'

import { useEffect, useMemo, useState } from 'react'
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
  type ClaimCheckRefusal,
} from '@/components/workspace/ClaimCheckOverrideDialog'
import type { PostType, SocialPlatform } from '@/lib/social/posting-registry'

/** The two-part acknowledgement the server requires (ENG-171 KTD7). */
type ClaimCheckAcknowledgement = { acknowledged: true; output_id: string; body_hash: string }

interface PublishOption {
  platform: SocialPlatform
  postType: PostType
  label: string
}

interface PublishDetail {
  title: string
  content: unknown
  carouselCopy: { caption?: string } | null
  /** Server-computed default caption (see /api/content-feed/[id]/detail). */
  defaultText: string
  publishOptions: PublishOption[]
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
  onPublished: () => void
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
      const data = await res.json().catch(() => ({}))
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
  // Server-computed via the canonical extractBestText helper, so blog,
  // newsletter and thread shapes pre-fill here exactly as they do in the
  // Library composer instead of silently coming back empty.
  const defaultText = detail?.defaultText ?? ''

  /**
   * ENG-171 U7 — read a claim-check refusal off a 422 and decide whether to offer the override.
   *
   * `overridable` comes from the SERVER, never from inspecting the message: a judge outage and a
   * completed adverse verdict both arrive as a refused publish, and only the second may be waved
   * through (KTD8). Anything missing the hash is treated as non-overridable, so a partial or older
   * response degrades to today's hard stop rather than to a confirmation with nothing behind it.
   */
  const asOverridableRefusal = (data: Record<string, unknown>): ClaimCheckRefusal | null => {
    if (data.code !== 'claim_check_failed' || data.overridable !== true) return null
    if (typeof data.body_hash !== 'string' || typeof data.output_id !== 'string') return null
    return {
      reason: typeof data.error === 'string' ? data.error : 'This piece failed the publish-time claim check.',
      outputId: data.output_id,
      bodyHash: data.body_hash,
    }
  }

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
          platforms: Object.keys(posts),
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

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setWpResult(null)
      setActiveSocial(null)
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
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="font-display text-lg">Publish</DialogTitle>
            <DialogDescription className="text-[13px]">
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
                <Label className="text-[13px] font-medium">Social destinations</Label>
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
                <div className="space-y-2 mt-2 pt-3 border-t border-black/10">
                  <Label className="text-[13px] font-medium">WordPress</Label>
                  {wpResult ? (
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-[13px]">
                      <span className="text-emerald-700 font-medium">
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
                      className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-black/10 hover:border-[#21759B]/50 text-[13px] font-medium transition-all disabled:opacity-60"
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

          <div className="flex justify-end gap-2 pt-3">
            <Button variant="outline" onClick={() => handleOpenChange(false)} className="text-[13px]">
              Cancel
            </Button>
            <Button onClick={() => void handleMarkPublished()} disabled={submitting} className="text-[13px]">
              {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Mark as Published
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
          articleTitle={detail?.title}
          workspaceId={workspaceId}
          onPosted={() => void loadDetail(true)}
        />
      )}
    </>
  )
}
