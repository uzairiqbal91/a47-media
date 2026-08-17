'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { VideoCreateTab } from './VideoCreateTab'
import { VideoLibraryGrid } from './VideoLibraryGrid'
import { VideoWizardModal } from './VideoWizardModal'
import { UnifiedPostModal } from '@/components/library/UnifiedPostModal'
import { createClient } from '@/lib/supabase/client'
import { useSocialConnections } from '@/hooks/use-social-connections'
import { cn } from '@/lib/utils/cn'
import type { VideoRecord } from '@/types/video'
import { GrowingTextarea } from '@/components/ui/growing-textarea'

interface Article {
  news_id: number
  title: string
  summary: string | null
  category: string | null
  date: string | null
  created_at: string
  trending_velocity: string | null
  image_scrape_url: string | null
  'Geo region': string | null
  source_type: string | null
  publisher_id: string | null
}

interface VideoStudioProps {
  articles: Article[]
  videos: VideoRecord[]
}

interface YoutubeForm {
  title: string
  description: string
  privacy: string
  tags: string
}

interface PendingYoutubeVideo {
  video_s3_url: string
  title: string
  id: string
}

export function VideoStudio({ articles, videos }: VideoStudioProps) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const initialTab = searchParams.get('tab') === 'library' ? 'library' : 'create'

  const [activeTab, setActiveTab] = useState(initialTab)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null)

  // ── Use the social connections hook as the single source of truth ─────────
  const { isConnected, loading: checkingToken } = useSocialConnections()
  const hasYoutubeToken = isConnected('youtube')

  const [showYoutubeModal, setShowYoutubeModal] = useState(false)
  const [youtubeUploadVideo, setYoutubeUploadVideo] = useState<PendingYoutubeVideo | null>(null)
  const [youtubeForm, setYoutubeForm] = useState<YoutubeForm>({
    title: '',
    description: '',
    privacy: 'private',
    tags: '',
  })
  const [youtubeModalPhase, setYoutubeModalPhase] = useState<
    | { phase: 'form' }
    | { phase: 'uploading' }
    | { phase: 'success' }
    | { phase: 'error'; message: string }
  >({ phase: 'form' })
  const [openShareDropdown, setOpenShareDropdown] = useState<string | null>(null)
  const [showTiktokModal, setShowTiktokModal] = useState(false)
  const [tiktokUploadVideo, setTiktokUploadVideo] = useState<VideoRecord | null>(null)
  const pollAbortRef = useRef<AbortController | null>(null)

  const selectedArticle = articles.find((a) => String(a.news_id) === selectedArticleId)

  // ── Abort polling on unmount ─────────────────────────────────────────────
  useEffect(() => {
    return () => {
      pollAbortRef.current?.abort()
    }
  }, [])

  // ── Close share dropdown when clicking outside ───────────────────────────
  useEffect(() => {
    const handleClickOutside = () => setOpenShareDropdown(null)
    if (openShareDropdown) {
      document.addEventListener('click', handleClickOutside)
      return () => document.removeEventListener('click', handleClickOutside)
    }
  }, [openShareDropdown])

  // ── Handle YouTube OAuth redirect back ───────────────────────────────────
  useEffect(() => {
    const code = searchParams.get('code')
    const state = searchParams.get('state')
    if (!code) return

    const exchangeToken = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      const response = await fetch('/api/youtube/access-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, state }),
      })

      if (response.ok) {
        window.history.replaceState({}, '', '/dashboard/video?tab=library')
        setActiveTab('library')

        const pendingRaw = sessionStorage.getItem('youtube_pending_video')
        if (pendingRaw) {
          const pendingVideo: PendingYoutubeVideo = JSON.parse(pendingRaw)
          sessionStorage.removeItem('youtube_pending_video')
          setYoutubeForm({
            title: pendingVideo.title || '',
            description: '',
            privacy: 'private',
            tags: '',
          })
          setYoutubeUploadVideo(pendingVideo)
          setShowYoutubeModal(true)
        }
      } else {
        alert('YouTube auth failed. Try again.')
      }
    }

    exchangeToken()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Handlers ─────────────────────────────────────────────────────────────
  const handleGenerateVideo = (articleId: string) => {
    setSelectedArticleId(articleId)
    setWizardOpen(true)
  }

  const handleCloseWizard = () => {
    setWizardOpen(false)
    setSelectedArticleId(null)
  }

  const handleVideoSaved = useCallback(() => {
    router.refresh()
    setActiveTab('library')
  }, [router])

  const handleDeleteVideo = useCallback(
    async (id: string) => {
      const res = await fetch('/api/videos', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      if (res.ok) router.refresh()
    },
    [router],
  )

const handleShareToYoutube = async (video: VideoRecord) => {
    setOpenShareDropdown(null)

    // ✅ Use hook state directly — no redundant API call
    if (hasYoutubeToken) {
      setYoutubeForm({
        title: video.title || '',
        description: '',
        privacy: 'private',
        tags: '',
      })
      setYoutubeUploadVideo({
        video_s3_url: video.video_url,
        title: video.title,
        id: video.id,
      })
      setShowYoutubeModal(true)
    } else {
      sessionStorage.setItem(
        'youtube_pending_video',
        JSON.stringify({
          video_s3_url: video.video_url,
          title: video.title,
          id: video.id,
        }),
      )
      const confirm = window.confirm(
        'You need to connect your YouTube account first. Go to Settings → Integrations?'
      )
      if (confirm) window.location.href = '/dashboard/settings?tab=integrations'
    }
  }

  const handleYoutubeUpload = async () => {
    if (!youtubeUploadVideo || !youtubeForm.title) return

    // Cancel any previous polling loop
    pollAbortRef.current?.abort()
    const abortController = new AbortController()
    pollAbortRef.current = abortController

    setYoutubeModalPhase({ phase: 'uploading' })

    try {
      const res = await fetch('/api/youtube/post-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          content_output_id: youtubeUploadVideo.id,
          title: youtubeForm.title,
          description: youtubeForm.description,
          privacy: youtubeForm.privacy,
          tags: youtubeForm.tags
            .split(',')
            .map((t: string) => t.trim())
            .filter(Boolean),
        }),
      })

      if (!res.ok) {
        const err = await res.json()
        setYoutubeModalPhase({ phase: 'error', message: err.error || 'Upload failed' })
        return
      }

      // Poll for actual upload completion (runs in after())
      const contentOutputId = youtubeUploadVideo.id
      const POLL_INTERVAL_MS = 5000
      const MAX_POLL_TIME_MS = 180000 // 3 min
      const MAX_CONSECUTIVE_FAILURES = 5
      const startTime = Date.now()
      const supabase = createClient()
      let consecutiveFailures = 0

      while (Date.now() - startTime < MAX_POLL_TIME_MS) {
        if (abortController.signal.aborted) return
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
        if (abortController.signal.aborted) return

        try {
          const { data } = await supabase
            .from('content_output_posts')
            .select('status, url, error_message')
            .eq('content_output_id', contentOutputId)
            .eq('platform', 'youtube')
            .maybeSingle()

          consecutiveFailures = 0 // Reset on success

          if (data?.status === 'completed') {
            setYoutubeModalPhase({ phase: 'success' })
            return
          }
          if (data?.status === 'failed') {
            setYoutubeModalPhase({
              phase: 'error',
              message: data.error_message || 'Upload failed on YouTube. Please try again.',
            })
            return
          }
          // Still 'uploading' — continue polling
        } catch (pollErr) {
          consecutiveFailures++
          console.warn('[YouTube Poll] Query failed:', pollErr)
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            setYoutubeModalPhase({
              phase: 'error',
              message: 'Unable to check upload status. The upload may still be processing — check your YouTube Studio.',
            })
            return
          }
        }
      }

      // Timeout — but upload may still be running
      setYoutubeModalPhase({
        phase: 'error',
        message: 'Upload is taking longer than expected. Check your YouTube Studio for status.',
      })
    } catch {
      setYoutubeModalPhase({ phase: 'error', message: 'Network error. Please try again.' })
    }
  }

  const handleCloseYoutubeModal = () => {
    pollAbortRef.current?.abort()
    pollAbortRef.current = null
    setShowYoutubeModal(false)
    setYoutubeUploadVideo(null)
    setYoutubeModalPhase({ phase: 'form' })
    setYoutubeForm({ title: '', description: '', privacy: 'private', tags: '' })
  }

  return (
    <>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground mb-1">
            Video Studio
          </h1>
          <p className="text-sm text-muted-foreground">
            Create AI avatar videos from your news articles
          </p>
        </div>

        {!checkingToken && (
          hasYoutubeToken ? (
            <div className="flex items-center gap-2 px-4 py-2 bg-green-50 border border-green-200 rounded-xl">
              <svg className="w-4 h-4 text-[#FF0000]" viewBox="0 0 24 24" fill="currentColor">
                <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
              </svg>
              <span className="text-sm font-semibold text-green-700">YouTube Connected</span>
              <svg className="w-4 h-4 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>
          ) : (
            <button
              onClick={async () => {
                const res = await fetch('/api/youtube')
                const data = await res.json()
                if (data.auth_url) window.location.href = data.auth_url
              }}
              className="flex items-center gap-2 px-4 py-2 bg-[#FF0000] hover:bg-[#CC0000] text-white rounded-xl font-semibold text-sm transition-colors shadow-sm"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
              </svg>
              Connect YouTube
            </button>
          )
        )}
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-2 w-full max-w-sm">
          <TabsTrigger
            value="create"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Create
          </TabsTrigger>
          <TabsTrigger
            value="library"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            My Videos
            <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px]">
              {videos.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="create">
          <VideoCreateTab articles={articles} onGenerateVideo={handleGenerateVideo} />
        </TabsContent>

        <TabsContent value="library">
          <VideoLibraryGrid
            videos={videos}
            onDelete={handleDeleteVideo}
            openShareDropdown={openShareDropdown}
            setOpenShareDropdown={setOpenShareDropdown}
            onShareToPlatform={(video, platform) => {
              if (platform === 'youtube') {
                handleShareToYoutube(video)
              } else if (platform === 'tiktok') {
                setTiktokUploadVideo(video)
                setShowTiktokModal(true)
              }
            }}
            isConnected={isConnected}
          />
        </TabsContent>
      </Tabs>

      {/* Wizard Modal */}
      <VideoWizardModal
        open={wizardOpen}
        onClose={handleCloseWizard}
        articleId={selectedArticleId}
        articleTitle={selectedArticle?.title || ''}
        articleSummary={selectedArticle?.summary || ''}
        articleImage={selectedArticle?.image_scrape_url || ''}
        onVideoSaved={handleVideoSaved}
      />

      {/* YouTube Upload Modal */}
      {showYoutubeModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-card rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden">

            <div className="p-6 border-b flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-[#FF0000]/10 rounded-xl flex items-center justify-center">
                  <svg className="w-6 h-6 text-[#FF0000]" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                  </svg>
                </div>
                <div>
                  <h2 className="text-lg font-bold text-foreground">Post to YouTube</h2>
                  <p className="text-sm text-muted-foreground">Fill in your video details</p>
                </div>
              </div>
              <button
                onClick={handleCloseYoutubeModal}
                className="p-2 hover:bg-muted rounded-lg transition-colors"
              >
                <svg className="w-5 h-5 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-6 space-y-4">
              {youtubeModalPhase.phase === 'success' ? (
                <div className="flex flex-col items-center py-8 text-center">
                  <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mb-4">
                    <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                  <h3 className="text-lg font-bold text-foreground mb-2">Upload complete!</h3>
                  <p className="text-sm text-muted-foreground">
                    Your video has been uploaded to YouTube. It may take a few minutes to process and appear on your channel.
                  </p>
                  <button
                    onClick={handleCloseYoutubeModal}
                    className="mt-6 px-6 py-2.5 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90 transition-colors"
                  >
                    Done
                  </button>
                </div>
              ) : youtubeModalPhase.phase === 'error' ? (
                <div className="flex flex-col items-center py-8 text-center">
                  <div className="w-16 h-16 bg-destructive/10 rounded-full flex items-center justify-center mb-4">
                    <svg className="w-8 h-8 text-destructive" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </div>
                  <h3 className="text-lg font-bold text-foreground mb-2">Upload failed</h3>
                  <p className="text-sm text-muted-foreground mb-6">
                    {youtubeModalPhase.message}
                  </p>
                  <div className="flex gap-3 w-full">
                    <button
                      onClick={handleCloseYoutubeModal}
                      className="flex-1 px-5 py-2.5 text-foreground hover:bg-muted rounded-xl font-medium transition-colors border"
                    >
                      Close
                    </button>
                    <button
                      onClick={() => setYoutubeModalPhase({ phase: 'form' })}
                      className="flex-1 px-5 py-2.5 bg-primary text-white rounded-xl font-semibold hover:bg-primary/90 transition-colors"
                    >
                      Try Again
                    </button>
                  </div>
                </div>
              ) : youtubeModalPhase.phase === 'uploading' ? (
                <div className="flex flex-col items-center py-8 text-center">
                  <div className="w-16 h-16 bg-[#FF0000]/5 rounded-full flex items-center justify-center mb-4">
                    <div className="animate-spin rounded-full h-8 w-8 border-2 border-[#FF0000]/20 border-t-[#FF0000]" />
                  </div>
                  <h3 className="text-lg font-bold text-foreground mb-2">Uploading to YouTube...</h3>
                  <p className="text-sm text-muted-foreground">
                    This may take a few minutes. You can close this dialog — the upload will continue in the background.
                  </p>
                  <button
                    onClick={handleCloseYoutubeModal}
                    className="mt-6 px-5 py-2.5 text-foreground hover:bg-muted rounded-xl font-medium transition-colors border"
                  >
                    Close
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1.5">Title *</label>
                    <input
                      type="text"
                      value={youtubeForm.title}
                      onChange={(e) => setYoutubeForm((prev) => ({ ...prev, title: e.target.value }))}
                      placeholder="Enter video title"
                      className="w-full border-2 border-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1.5">Description</label>
                    <GrowingTextarea
                      value={youtubeForm.description}
                      onChange={(e) => setYoutubeForm((prev) => ({ ...prev, description: e.target.value }))}
                      placeholder="Enter video description"
                      minRows={3}
                      maxRows={14}
                      expandLabel="Edit description"
                      wrapperClassName="w-full"
                      className="w-full border-2 border-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1.5">Privacy</label>
                    <select
                      value={youtubeForm.privacy}
                      onChange={(e) => setYoutubeForm((prev) => ({ ...prev, privacy: e.target.value }))}
                      className="w-full border-2 border-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="private">Private</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="public">Public</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-foreground mb-1.5">
                      Tags
                      <span className="ml-2 text-muted-foreground font-normal text-xs">comma-separated</span>
                    </label>
                    <input
                      type="text"
                      value={youtubeForm.tags}
                      onChange={(e) => setYoutubeForm((prev) => ({ ...prev, tags: e.target.value }))}
                      placeholder="news, ai, technology"
                      className="w-full border-2 border-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                </>
              )}
            </div>

            {youtubeModalPhase.phase === 'form' && (
              <div className="p-6 border-t flex justify-end gap-3">
                <button
                  onClick={handleCloseYoutubeModal}
                  className="px-5 py-2.5 text-foreground hover:bg-muted rounded-xl font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleYoutubeUpload}
                  disabled={!youtubeForm.title}
                  className={cn(
                    'px-6 py-2.5 rounded-xl font-semibold transition-colors flex items-center gap-2',
                    youtubeForm.title
                      ? 'bg-[#FF0000] text-white hover:bg-[#CC0000]'
                      : 'bg-muted text-muted-foreground cursor-not-allowed',
                  )}
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                  </svg>
                  Post to YouTube
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TikTok Upload Modal */}
      {tiktokUploadVideo && (
        <UnifiedPostModal
          open={showTiktokModal}
          onOpenChange={(open) => {
            setShowTiktokModal(open)
            if (!open) setTiktokUploadVideo(null)
          }}
          contentOutputId={tiktokUploadVideo.id}
          platform="tiktok"
          postType="video"
          articleTitle={tiktokUploadVideo.title}
          onPosted={() => {
            setShowTiktokModal(false)
            setTiktokUploadVideo(null)
          }}
        />
      )}
    </>
  )
}
