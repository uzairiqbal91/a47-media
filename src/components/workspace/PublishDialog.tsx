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
import type { PostType, SocialPlatform } from '@/lib/social/posting-registry'

interface PublishOption {
  platform: SocialPlatform
  postType: PostType
  label: string
}

interface PublishDetail {
  title: string
  content: unknown
  carouselCopy: { caption?: string } | null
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

function extractDefaultText(detail: PublishDetail | null): string {
  if (!detail) return ''
  if (detail.carouselCopy?.caption) return detail.carouselCopy.caption
  const outer = detail.content
  if (!outer || typeof outer !== 'object') return typeof outer === 'string' ? outer : ''
  const record = outer as Record<string, unknown>
  const inner =
    record.content && typeof record.content === 'object'
      ? (record.content as Record<string, unknown>)
      : record
  for (const key of ['full_text', 'body', 'text', 'linkedin_post', 'blog_post']) {
    if (typeof inner[key] === 'string') return inner[key] as string
  }
  return ''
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
  const defaultText = extractDefaultText(detail)

  const handleWordPressPublish = async () => {
    setWpPublishing(true)
    try {
      const res = await fetch('/api/social/wordpress/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentOutputId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not publish to WordPress')
        return
      }
      setWpResult({ url: data.url ?? null, status: data.status ?? 'draft' })
      toast.success(data.status === 'publish' ? 'Published to WordPress' : 'Saved as WordPress draft')
      void loadDetail(true)
    } catch {
      toast.error('Could not publish to WordPress')
    } finally {
      setWpPublishing(false)
    }
  }

  const handleMarkPublished = async () => {
    setSubmitting(true)
    try {
      const res = await fetch(`/api/content-feed/${contentOutputId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platforms: Object.keys(posts) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not mark this published')
        return
      }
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
                      onClick={handleWordPressPublish}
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
            <Button onClick={handleMarkPublished} disabled={submitting} className="text-[13px]">
              {submitting && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Mark as Published
            </Button>
          </div>
        </DialogContent>
      </Dialog>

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
