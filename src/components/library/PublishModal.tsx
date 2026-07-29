'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { downloadAsZip, downloadFile, downloadText } from '@/lib/downloads'
import { useSocialConnections } from '@/hooks/use-social-connections'
import { fetchContentOutputPosts, indexPostsByPlatform } from '@/lib/social/content-output-posts'
import { extractBestText } from '@/lib/social/post-capabilities'
import { getPostablePlatforms } from '@/lib/social/posting-registry'
import { toast } from 'sonner'
import { Copy, Download } from 'lucide-react'
import { UnifiedPostModal } from '@/components/library/UnifiedPostModal'
import { WordPressPublishModal } from '@/components/library/WordPressPublishModal'
import { PlatformButton } from '@/components/library/PlatformButton'
import type { SocialPlatform, PostType } from '@/lib/social/posting-registry'
import type { ContentOutputDetails } from '@/types/content-output'
import { cleanupStalePosts } from '@/lib/social/cleanup-stale-posts'

type FormatCategory = 'video' | 'audio' | 'text' | 'graphic' | string

interface PublishModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  runId: string
  format: FormatCategory
  specName?: string | null
  articleTitle?: string | null
  articleSummary?: string | null
  articleCategory?: string | null
  /** The current content_output id for this run (used for posting + fetch details). */
  contentOutputId: string
}

type ActiveModal = { platform: SocialPlatform; postType: PostType } | null

export function PublishModal({
  open,
  onOpenChange,
  runId,
  format,
  specName,
  articleTitle,
  articleSummary,
  articleCategory,
  contentOutputId,
}: PublishModalProps) {
  const { isConnected } = useSocialConnections()
  const [details, setDetails] = useState<ContentOutputDetails | null>(null)
  const [postsByPlatform, setPostsByPlatform] = useState<Record<string, { status?: string; url?: string | null; error_message?: string | null }>>({})
  const [isLoading, setIsLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [activeModal, setActiveModal] = useState<ActiveModal>(null)
  const [wordpressOpen, setWordpressOpen] = useState(false)

  const bestText = useMemo(() => extractBestText(details), [details])

  const youtubePosted = postsByPlatform.youtube?.status === 'completed'
  const tiktokPosted = postsByPlatform.tiktok?.status === 'completed'
  const facebookPosted = postsByPlatform.facebook?.status === 'completed'
  const xPosted = postsByPlatform.x?.status === 'completed'
  const instagramPosted = postsByPlatform.instagram?.status === 'completed'
  const linkedinPosted = postsByPlatform.linkedin?.status === 'completed'

  const registryEntries = useMemo(() => {
    if (!details) return []
    const raw = getPostablePlatforms(format, specName ?? '', details)

    // Limit to combinations supported by current modals/routes.
    return raw.filter((entry) => {
      switch (entry.platform) {
        case 'youtube':
          return entry.postType === 'video'
        case 'tiktok':
          return entry.postType === 'video'
        case 'facebook':
          return entry.postType === 'video'
        case 'x':
          return (
            entry.postType === 'video_tweet' ||
            entry.postType === 'text' ||
            entry.postType === 'image_tweet'
          )
        case 'instagram':
          return entry.postType === 'reel' || entry.postType === 'single_image' || entry.postType === 'carousel'
        case 'linkedin':
          return (
            entry.postType === 'text' ||
            entry.postType === 'single_image_li' ||
            entry.postType === 'multi_image_li'
          )
        case 'wordpress':
          return entry.postType === 'blog_post'
        default:
          return false
      }
    })
  }, [details, format, specName])

  const buttons = useMemo(
    () =>
      registryEntries.filter((entry) => {
        const platform = entry.platform
        // WordPress readiness is per-client site credentials, not a social
        // connection — always surface it (posted state renders on the button).
        if (platform === 'wordpress') return true
        const hasPost = !!postsByPlatform[platform]
        return isConnected(platform) || !hasPost
      }),
    [registryEntries, postsByPlatform, isConnected]
  )

  const handleOpenModal = (platform: SocialPlatform, postType: PostType) => {
    setActiveModal({ platform, postType })
  }

  const refresh = async (options?: { background?: boolean }) => {
    if (!contentOutputId) return
    if (!options?.background) {
      setIsLoading(true)
      setLoadError(null)
    }
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('content_outputs')
        .select('*')
        .eq('id', contentOutputId)
        .single()

      if (error) throw error
      setDetails(data as ContentOutputDetails)

      const posts = await fetchContentOutputPosts(contentOutputId)
      setPostsByPlatform(indexPostsByPlatform(posts))
    } catch (err) {
      console.error('[PublishModal] Failed to load content output:', err)
      setLoadError('Failed to load output. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (!open) return

    const supabase = createClient()
    void (async () => {
      try {
        await cleanupStalePosts(supabase)
      } catch (err) {
        console.error('[PublishModal] cleanupStalePosts failed:', err)
      }
      await refresh()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contentOutputId])

  // Auto-poll while any post is in 'uploading' state so the button
  // transitions from "Posting..." to "Posted" without manual refresh.
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const hasUploading = Object.values(postsByPlatform).some(p => p.status === 'uploading')

  useEffect(() => {
    if (pollRef.current) clearInterval(pollRef.current)
    if (!open || !hasUploading) return

    pollRef.current = setInterval(() => {
      void refresh({ background: true })
    }, 5000)

    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasUploading])

  const handleCopy = async () => {
    if (!bestText) return
    try {
      await navigator.clipboard.writeText(bestText)
      toast.success('Copied to clipboard')
    } catch {
      toast.error('Failed to copy')
    }
  }

  const handleDownload = async () => {
    if (!details) return
    try {
      const safeSlug = runId.slice(0, 8)

      if (details.infographic_image?.image_url) {
        // A graphic is no longer always a PNG: one too large for the storage bucket is stored as
        // JPEG instead (ENG-179 follow-up). Name the download after the file that actually exists —
        // a `.png` holding JPEG bytes is a file whose name lies to whoever the client sends it to.
        const url = details.infographic_image.image_url
        const ext = /\.(jpe?g)(?:$|\?)/i.test(url) ? 'jpg' : 'png'
        await downloadFile(url, `infographic-${safeSlug}.${ext}`)
        return
      }

      if (details.generated_image_urls && details.generated_image_urls.length > 0) {
        await downloadAsZip(details.generated_image_urls, `carousel-${safeSlug}.zip`)
        return
      }

      if (details.video_url) {
        await downloadFile(details.video_url, `video-${safeSlug}.mp4`)
        return
      }

      if (details.audio_file?.file_url) {
        await downloadFile(details.audio_file.file_url, `audio-${safeSlug}.mp3`)
        return
      }

      if (bestText) {
        downloadText(bestText, `content-${safeSlug}.txt`)
        return
      }

      toast.error('No downloadable output found')
    } catch (err) {
      console.error('[PublishModal] Download error:', err)
      toast.error('Download failed')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-xl font-bold">
            Publish
          </DialogTitle>
          <p className="text-sm text-muted-foreground font-sans">
            {articleTitle || 'Your generated output'} {specName ? `• ${specName}` : ''}
          </p>
        </DialogHeader>

        {isLoading && (
          <div className="py-10 flex items-center justify-center">
            <Spinner className="w-10 h-10 text-primary" />
          </div>
        )}

        {!isLoading && loadError && (
              <div className="py-4 space-y-3">
            <p className="text-sm text-destructive">{loadError}</p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  void refresh()
                }}
              >
                Try again
              </Button>
            </div>
          </div>
        )}

        {!isLoading && details && (
          <div className="space-y-6">
            {/* In-app posting */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground font-sans">
                In-app posting
              </h3>
              <p className="text-xs text-muted-foreground font-sans">
                Post your output to connected platforms. Available options depend on the format and generated content.
              </p>

                {buttons.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {buttons.map((entry) => {
                      const platform = entry.platform
                      const post = postsByPlatform[platform]
                      const posted =
                        platform === 'youtube'
                        ? youtubePosted
                        : platform === 'tiktok'
                          ? tiktokPosted
                          : platform === 'facebook'
                            ? facebookPosted
                            : platform === 'x'
                              ? xPosted
                              : platform === 'instagram'
                                ? instagramPosted
                                : platform === 'linkedin'
                                  ? linkedinPosted
                                  : !!post?.status && post.status === 'completed'

                    const isUploading = !posted && post?.status === 'uploading'
                    const isWordPress = platform === 'wordpress'

                    return (
                      <PlatformButton
                        key={platform}
                        platform={platform}
                        label={entry.label}
                        // WordPress uses site credentials (per-client connector), not
                        // an account-level social connection — always treat as ready.
                        connected={isWordPress ? true : isConnected(platform)}
                        posted={posted}
                        uploading={isUploading}
                        postUrl={post?.url}
                        onClick={() => {
                          if (isWordPress) {
                            setWordpressOpen(true)
                            return
                          }
                          handleOpenModal(entry.platform, entry.postType)
                        }}
                      />
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground font-sans">
                  This format does not support direct posting. Use Copy & Export to share your content manually.
                </p>
              )}

              <div className="flex items-center gap-2">
                <Link href="/dashboard/settings?tab=integrations" className="text-xs text-primary hover:text-primary/80 font-semibold font-sans">
                  Manage integrations
                </Link>
              </div>
            </section>

            {/* Copy & Export */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground font-sans">
                Copy & export
              </h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  onClick={handleCopy}
                  disabled={!bestText}
                  title={bestText ? 'Copy content' : 'No text available to copy'}
                >
                  <Copy className="w-4 h-4" />
                  Copy text
                </Button>
                <Button
                  variant="default"
                  className="justify-start gap-2"
                  onClick={handleDownload}
                >
                  <Download className="w-4 h-4" />
                  Download
                </Button>
              </div>
            </section>

            {/* Unified posting modal */}
            {details && activeModal && (
              <UnifiedPostModal
                open={true}
                onOpenChange={(isOpen) => {
                  if (!isOpen) setActiveModal(null)
                }}
                contentOutputId={details.id}
                platform={activeModal.platform}
                postType={activeModal.postType}
                defaultText={bestText || undefined}
                articleTitle={articleTitle || undefined}
                onPosted={() => refresh({ background: true })}
              />
            )}

            {/* WordPress publishing (per-client site credentials, not a social OAuth) */}
            {details && (
              <WordPressPublishModal
                open={wordpressOpen}
                onOpenChange={setWordpressOpen}
                contentOutputId={details.id}
                articleTitle={articleTitle || undefined}
                onPosted={() => refresh({ background: true })}
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
