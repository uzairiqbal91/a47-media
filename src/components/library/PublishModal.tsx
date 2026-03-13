'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { downloadAsZip, downloadFile, downloadText } from '@/lib/downloads'
import { useSocialConnections } from '@/hooks/use-social-connections'
import { fetchContentOutputPosts, indexPostsByPlatform } from '@/lib/social/content-output-posts'
import { toast } from 'sonner'
import { Youtube, Facebook, Copy, Download, ExternalLink, Twitter, Instagram, Linkedin } from 'lucide-react'
import { YouTubePostModal } from '@/components/wizard/YouTubePostModal'
import { TikTokPostModal } from '@/components/wizard/TikTokPostModal'
import { FacebookPostModal } from '@/components/wizard/FacebookPostModal'
import { XPostModal } from '@/components/library/XPostModal'
import { InstagramPostModal } from '@/components/library/InstagramPostModal'
import { LinkedInPostModal } from '@/components/library/LinkedInPostModal'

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

interface ContentOutputDetails {
  id: string
  content: any
  carousel_structure: any | null
  carousel_copy: any | null
  generated_image_urls: string[] | null
  infographic_image: { image_url: string } | null
  hero_image: { status?: string; image_url?: string } | null
  audio_file: { file_url?: string; storage_path?: string; mime_type?: string } | null
  video_url: string | null
  video_status: 'processing' | 'completed' | 'failed' | null
}

function extractBestText(content: any): string {
  if (!content) return ''
  if (typeof content === 'string') return content
  if (typeof content?.body === 'string') return content.body
  if (typeof content?.text === 'string') return content.text
  if (Array.isArray(content?.sections)) {
    return content.sections.map((s: any) => [s.heading, s.body].filter(Boolean).join('\n')).filter(Boolean).join('\n\n')
  }
  return JSON.stringify(content, null, 2)
}

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.88-2.88 2.89 2.89 0 012.88-2.88c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.3a6.34 6.34 0 0010.86 4.46 6.3 6.3 0 001.86-4.49V8.74a8.18 8.18 0 004.72 1.5V6.79a4.84 4.84 0 01-1-.1z" />
    </svg>
  )
}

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

  const [showYouTubeModal, setShowYouTubeModal] = useState(false)
  const [showTikTokModal, setShowTikTokModal] = useState(false)
  const [showFacebookModal, setShowFacebookModal] = useState(false)
  const [showXModal, setShowXModal] = useState(false)
  const [showInstagramModal, setShowInstagramModal] = useState(false)
  const [showLinkedInModal, setShowLinkedInModal] = useState(false)

  const isVideoFormat = (format || '').toLowerCase() === 'video'

  const videoReady = isVideoFormat && details?.video_status === 'completed' && !!details.video_url
  const youtubePosted = postsByPlatform.youtube?.status === 'completed'
  const tiktokPosted = postsByPlatform.tiktok?.status === 'completed'
  const facebookPosted = postsByPlatform.facebook?.status === 'completed'
  const xPosted = postsByPlatform.x?.status === 'completed'
  const instagramPosted = postsByPlatform.instagram?.status === 'completed'
  const linkedinPosted = postsByPlatform.linkedin?.status === 'completed'

  const bestText = useMemo(() => extractBestText(details?.content), [details?.content])

  const refresh = async () => {
    if (!contentOutputId) return
    setIsLoading(true)
    setLoadError(null)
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
    void refresh()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contentOutputId])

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
        await downloadFile(details.infographic_image.image_url, `infographic-${safeSlug}.png`)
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
          <DialogTitle className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold">
            Publish
          </DialogTitle>
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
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
              <Button variant="outline" onClick={refresh}>
                Try again
              </Button>
              <Link href={`/dashboard/history/${runId}`} className="inline-flex">
                <Button variant="outline">
                  <ExternalLink className="w-4 h-4" />
                  Open details
                </Button>
              </Link>
            </div>
          </div>
        )}

        {!isLoading && details && (
          <div className="space-y-6">
            {/* In-app posting */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
                In-app posting
              </h3>
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                {videoReady
                  ? 'Post your generated video to connected platforms (YouTube, TikTok, Facebook, X, Instagram).'
                  : bestText
                    ? 'Video posting requires a video output. LinkedIn supports text-only posts.'
                    : 'Direct posting requires either a video output (most platforms) or text (LinkedIn).'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  disabled={!videoReady || !isConnected('youtube') || !!youtubePosted}
                  onClick={() => setShowYouTubeModal(true)}
                  title={
                    youtubePosted
                      ? 'Already posted to YouTube'
                      : !videoReady
                        ? 'Generate a video output to enable posting'
                        : !isConnected('youtube')
                          ? 'Connect YouTube in Settings > Integrations'
                          : 'Post to YouTube'
                  }
                >
                  <Youtube className="w-4 h-4 text-[#FF0000]" />
                  {youtubePosted ? 'Posted' : 'YouTube'}
                </Button>

                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  disabled={!videoReady || !isConnected('tiktok') || !!tiktokPosted}
                  onClick={() => setShowTikTokModal(true)}
                  title={
                    tiktokPosted
                      ? 'Already posted to TikTok'
                      : !videoReady
                        ? 'Generate a video output to enable posting'
                        : !isConnected('tiktok')
                          ? 'Connect TikTok in Settings > Integrations'
                          : 'Post to TikTok'
                  }
                >
                  <TikTokIcon className="w-4 h-4" />
                  {tiktokPosted ? 'Posted' : 'TikTok'}
                </Button>

                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  disabled={!videoReady || !isConnected('facebook') || !!facebookPosted}
                  onClick={() => setShowFacebookModal(true)}
                  title={
                    facebookPosted
                      ? 'Already posted to Facebook'
                      : !videoReady
                        ? 'Generate a video output to enable posting'
                        : !isConnected('facebook')
                          ? 'Connect Facebook in Settings > Integrations'
                          : 'Post to Facebook'
                  }
                >
                  <Facebook className="w-4 h-4 text-[#1877F2]" />
                  {facebookPosted ? 'Posted' : 'Facebook'}
                </Button>

                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  disabled={!videoReady || !isConnected('x') || !!xPosted}
                  onClick={() => setShowXModal(true)}
                  title={
                    xPosted
                      ? 'Already posted to X'
                      : !videoReady
                        ? 'Generate a video output to enable posting'
                        : !isConnected('x')
                          ? 'Connect X in Settings > Integrations'
                          : 'Post to X'
                  }
                >
                  <Twitter className="w-4 h-4" />
                  {xPosted ? 'Posted' : 'X'}
                </Button>

                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  disabled={!videoReady || !isConnected('instagram') || !!instagramPosted}
                  onClick={() => setShowInstagramModal(true)}
                  title={
                    instagramPosted
                      ? 'Already published to Instagram'
                      : !videoReady
                        ? 'Generate a video output to enable publishing'
                        : !isConnected('instagram')
                          ? 'Connect Instagram in Settings > Integrations'
                          : 'Publish to Instagram'
                  }
                >
                  <Instagram className="w-4 h-4 text-[#E4405F]" />
                  {instagramPosted ? 'Posted' : 'Instagram'}
                </Button>

                <Button
                  variant="outline"
                  className="justify-start gap-2"
                  disabled={!bestText || !isConnected('linkedin') || !!linkedinPosted}
                  onClick={() => setShowLinkedInModal(true)}
                  title={
                    linkedinPosted
                      ? 'Already posted to LinkedIn'
                      : !bestText
                        ? 'No text available to post'
                        : !isConnected('linkedin')
                          ? 'Connect LinkedIn in Settings > Integrations'
                          : 'Post to LinkedIn'
                  }
                >
                  <Linkedin className="w-4 h-4 text-[#0A66C2]" />
                  {linkedinPosted ? 'Posted' : 'LinkedIn'}
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Link href="/dashboard/settings?tab=integrations" className="text-xs text-primary hover:text-primary/80 font-semibold font-['Montserrat',sans-serif]">
                  Manage integrations
                </Link>
                <span className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">•</span>
                <Link href={`/dashboard/history/${runId}`} className="text-xs text-primary hover:text-primary/80 font-semibold font-['Montserrat',sans-serif]">
                  Open details
                </Link>
              </div>
            </section>

            {/* Copy & Export */}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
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

            {/* Posting modals */}
            {videoReady && details.video_url && (
              <>
                <YouTubePostModal
                  open={showYouTubeModal}
                  onOpenChange={setShowYouTubeModal}
                  wizardData={undefined}
                  videoUrl={details.video_url}
                  contentOutputId={details.id}
                  videoTitle={articleTitle || undefined}
                  summary={articleSummary || undefined}
                  category={articleCategory || undefined}
                  onPosted={refresh}
                />
                <TikTokPostModal
                  open={showTikTokModal}
                  onOpenChange={setShowTikTokModal}
                  videoUrl={details.video_url}
                  contentOutputId={details.id}
                  videoTitle={articleTitle || undefined}
                  onPosted={refresh}
                />
                <FacebookPostModal
                  open={showFacebookModal}
                  onOpenChange={setShowFacebookModal}
                  wizardData={undefined}
                  videoUrl={details.video_url}
                  contentOutputId={details.id}
                  videoTitle={articleTitle || undefined}
                  summary={articleSummary || undefined}
                  category={articleCategory || undefined}
                  onPosted={refresh}
                />
                <XPostModal
                  open={showXModal}
                  onOpenChange={setShowXModal}
                  contentOutputId={details.id}
                  defaultText={articleTitle ? `${articleTitle}\n\nProduced with A47 Media Workbench` : undefined}
                  onPosted={refresh}
                />
                <InstagramPostModal
                  open={showInstagramModal}
                  onOpenChange={setShowInstagramModal}
                  contentOutputId={details.id}
                  defaultCaption={articleTitle ? `${articleTitle}\n\nProduced with A47 Media Workbench` : undefined}
                  onPosted={refresh}
                />
              </>
            )}

            {/* LinkedIn (text-only) */}
            {details && (
              <LinkedInPostModal
                open={showLinkedInModal}
                onOpenChange={setShowLinkedInModal}
                contentOutputId={details.id}
                defaultText={bestText}
                onPosted={refresh}
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
