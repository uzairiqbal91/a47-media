'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, ImageIcon, RefreshCw, Video } from 'lucide-react'
import { ImageCard } from '@/components/ai-images/ImageCard'
import { VideoCard } from '@/components/ai-videos/VideoCard'
import { VoiceHistoryList } from '@/components/ai-voice/VoiceHistoryList'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'

type LibraryTab = 'images' | 'videos' | 'voice'
type LoadState<T> = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  data: T
  error?: string
}
type PaginatedLoadState<T> = LoadState<T[]> & {
  hasMore: boolean
  nextOffset: number
  loadingMore: boolean
  loadMoreError?: string
}

const VIDEO_PAGE_SIZE = 50

const endpoints = {
  images: '/api/media-library?type=images&offset=0',
  voice: '/api/media-library?type=voice&offset=0',
} as const

const tabDetails = {
  images: {
    label: 'Images',
    heading: 'Images',
    createLabel: 'Create image',
    createHref: '/dashboard/ai-images',
  },
  videos: {
    label: 'Videos',
    heading: 'Videos',
    createLabel: 'Create video',
    createHref: '/dashboard/ai-videos',
  },
  voice: {
    label: 'Voice',
    heading: 'Voice',
    createLabel: 'Create voice',
    createHref: '/dashboard/ai-voice',
  },
} as const

const voices: VoiceWithSample[] = AI_VOICE_MODELS[ILMU_TTS_MODEL].voices.map((voice) => ({
  ...voice,
  sampleUrl: null,
}))

type ActiveRequest = {
  id: number
  controller: AbortController
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

async function responseBody(response: Response): Promise<Record<string, unknown>> {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body.error === 'string' ? body.error : 'The library could not be loaded.'
    throw new Error(message)
  }
  return body
}

export function MediaLibrary() {
  const [activeTab, setActiveTab] = useState<LibraryTab>('images')
  const [images, setImages] = useState<PaginatedLoadState<AiImageGeneration>>({
    status: 'idle', data: [], hasMore: false, nextOffset: VIDEO_PAGE_SIZE, loadingMore: false,
  })
  const [videos, setVideos] = useState<PaginatedLoadState<AiVideoGeneration>>({
    status: 'idle', data: [], hasMore: false, nextOffset: VIDEO_PAGE_SIZE, loadingMore: false,
  })
  const [voice, setVoice] = useState<PaginatedLoadState<AiVoiceGeneration>>({
    status: 'idle', data: [], hasMore: false, nextOffset: VIDEO_PAGE_SIZE, loadingMore: false,
  })
  const [voiceVersion, setVoiceVersion] = useState(0)

  const imagesRef = useRef(images)
  const videosRef = useRef(videos)
  const voiceRef = useRef(voice)
  imagesRef.current = images
  videosRef.current = videos
  voiceRef.current = voice

  const requestSequence = useRef<Record<LibraryTab, number>>({ images: 0, videos: 0, voice: 0 })
  const activeRequests = useRef<Partial<Record<LibraryTab, ActiveRequest>>>({})

  const loadTab = useCallback(async (tab: LibraryTab) => {
    activeRequests.current[tab]?.controller.abort()

    if (tab === 'images') {
      const previous = imagesRef.current
      setImages({ ...previous, status: 'loading', loadingMore: false, loadMoreError: undefined })
    } else if (tab === 'videos') {
      const previous = videosRef.current
      setVideos({ ...previous, status: 'loading', loadingMore: false, loadMoreError: undefined })
    } else {
      const previous = voiceRef.current
      setVoice({ ...previous, status: 'loading', loadingMore: false, loadMoreError: undefined })
    }

    const controller = new AbortController()
    const id = ++requestSequence.current[tab]
    activeRequests.current[tab] = { id, controller }

    try {
      const endpoint = tab === 'videos' ? '/api/media-library?type=videos&offset=0' : endpoints[tab]
      const response = await fetch(endpoint, { signal: controller.signal })
      const body = await responseBody(response)
      if (requestSequence.current[tab] !== id) return

      if (tab === 'images') {
        if (!Array.isArray(body.images)) throw new Error('The image history response was invalid.')
        setImages({ status: 'ready', data: body.images as AiImageGeneration[], hasMore: body.hasMore === true, nextOffset: VIDEO_PAGE_SIZE, loadingMore: false })
      } else if (tab === 'videos') {
        if (!Array.isArray(body.videos)) throw new Error('The video history response was invalid.')
        setVideos({
          status: 'ready',
          data: body.videos as AiVideoGeneration[],
          hasMore: body.hasMore === true,
          nextOffset: VIDEO_PAGE_SIZE,
          loadingMore: false,
        })
      } else {
        if (!Array.isArray(body.generations)) throw new Error('The voice history response was invalid.')
        setVoice({ status: 'ready', data: body.generations as AiVoiceGeneration[], hasMore: body.hasMore === true, nextOffset: VIDEO_PAGE_SIZE, loadingMore: false })
        setVoiceVersion((version) => version + 1)
      }
    } catch (error) {
      if (requestSequence.current[tab] !== id || (error instanceof DOMException && error.name === 'AbortError')) return

      if (tab === 'images') {
        setImages((previous) => ({ ...previous, status: 'error', error: errorMessage(error, 'Images could not be loaded.') }))
      } else if (tab === 'videos') {
        setVideos((previous) => ({ ...previous, status: 'error', error: errorMessage(error, 'Videos could not be loaded.') }))
      } else {
        setVoice((previous) => ({ ...previous, status: 'error', error: errorMessage(error, 'Voice history could not be loaded.') }))
      }
    } finally {
      if (activeRequests.current[tab]?.id === id) delete activeRequests.current[tab]
    }
  }, [])

  const loadMore = useCallback(async (tab: LibraryTab) => {
    const current = tab === 'images' ? imagesRef.current : tab === 'videos' ? videosRef.current : voiceRef.current
    if (current.status !== 'ready' || !current.hasMore || current.loadingMore) return

    activeRequests.current[tab]?.controller.abort()
    const controller = new AbortController()
    const id = ++requestSequence.current[tab]
    activeRequests.current[tab] = { id, controller }
    if (tab === 'images') setImages((previous) => ({ ...previous, loadingMore: true, loadMoreError: undefined }))
    else if (tab === 'videos') setVideos((previous) => ({ ...previous, loadingMore: true, loadMoreError: undefined }))
    else setVoice((previous) => ({ ...previous, loadingMore: true, loadMoreError: undefined }))

    try {
      const response = await fetch(`/api/media-library?type=${tab}&offset=${current.nextOffset}`, { signal: controller.signal })
      const body = await responseBody(response)
      if (requestSequence.current[tab] !== id) return
      const key = tab === 'voice' ? 'generations' : tab
      const next = body[key]
      if (!Array.isArray(next)) throw new Error(`The ${tab} archive response was invalid.`)
      const append = <T extends { id: string }>(previous: PaginatedLoadState<T>, items: T[]): PaginatedLoadState<T> => {
        const existingIds = new Set(previous.data.map((item) => item.id))
        return { ...previous, data: [...previous.data, ...items.filter((item) => !existingIds.has(item.id))], hasMore: body.hasMore === true, nextOffset: current.nextOffset + VIDEO_PAGE_SIZE, loadingMore: false }
      }
      if (tab === 'images') setImages((previous) => append(previous, next as AiImageGeneration[]))
      else if (tab === 'videos') setVideos((previous) => append(previous, next as AiVideoGeneration[]))
      else setVoice((previous) => append(previous, next as AiVoiceGeneration[]))
    } catch (error) {
      if (requestSequence.current[tab] !== id || (error instanceof DOMException && error.name === 'AbortError')) return
      const patch = { loadingMore: false, loadMoreError: errorMessage(error, `More ${tab} could not be loaded.`) }
      if (tab === 'images') setImages((previous) => ({ ...previous, ...patch }))
      else if (tab === 'videos') setVideos((previous) => ({ ...previous, ...patch }))
      else setVoice((previous) => ({ ...previous, ...patch }))
    } finally {
      if (activeRequests.current[tab]?.id === id) delete activeRequests.current[tab]
    }
  }, [])

  useEffect(() => {
    const status = activeTab === 'images'
      ? imagesRef.current.status
      : activeTab === 'videos'
        ? videosRef.current.status
        : voiceRef.current.status
    if (status === 'idle') void loadTab(activeTab)
  }, [activeTab, loadTab])

  useEffect(() => () => {
    Object.values(activeRequests.current).forEach((request) => request?.controller.abort())
    activeRequests.current = {}
  }, [])

  const changeTab = (value: string) => {
    setActiveTab(value as LibraryTab)
  }

  return (
    <main className="mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Creative archive</p>
        <h1 className="font-display text-3xl font-semibold text-foreground lg:text-5xl">Creative archive</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Review your latest generated images, videos, and voiceovers.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={changeTab}>
        <TabsList className="h-auto w-full justify-start rounded-md border border-editorial-rule bg-card p-1 sm:w-auto">
          <TabsTrigger value="images" className="gap-2 rounded-sm">
            <ImageIcon className="h-4 w-4" aria-hidden="true" />
            Images
          </TabsTrigger>
          <TabsTrigger value="videos" className="gap-2 rounded-sm">
            <Video className="h-4 w-4" aria-hidden="true" />
            Videos
          </TabsTrigger>
          <TabsTrigger value="voice" className="gap-2 rounded-sm">
            <AudioLines className="h-4 w-4" aria-hidden="true" />
            Voice
          </TabsTrigger>
        </TabsList>

        <TabsContent value="images" className="mt-6">
          <TabHeader tab="images" onRefresh={() => void loadTab('images')} />
          <ImagesPanel state={images} onRetry={() => void loadTab('images')} onLoadMore={() => void loadMore('images')} />
        </TabsContent>
        <TabsContent value="videos" className="mt-6">
          <TabHeader tab="videos" onRefresh={() => void loadTab('videos')} />
          <VideosPanel state={videos} onRetry={() => void loadTab('videos')} onLoadMore={() => void loadMore('videos')} />
        </TabsContent>
        <TabsContent value="voice" className="mt-6">
          <TabHeader tab="voice" onRefresh={() => void loadTab('voice')} />
          <VoicePanel key={voiceVersion} state={voice} onRetry={() => void loadTab('voice')} onLoadMore={() => void loadMore('voice')} />
        </TabsContent>
      </Tabs>
    </main>
  )
}

function TabHeader({ tab, onRefresh }: { tab: LibraryTab; onRefresh: () => void }) {
  const details = tabDetails[tab]
  return (
    <div className="mb-5 flex flex-col gap-3 border-b border-editorial-rule pb-5 sm:flex-row sm:items-center sm:justify-between">
      <h2 className="font-display text-2xl font-medium text-foreground">{details.heading}</h2>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onRefresh}
          aria-label={`Refresh ${details.label.toLowerCase()}`}
          className="inline-flex h-10 items-center gap-2 rounded-md border border-editorial-rule bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-editorial-ink/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh
        </button>
        <Link
          href={details.createHref}
          className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {details.createLabel}
        </Link>
      </div>
    </div>
  )
}

function LoadingState({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">Loading {label}…</span>
      <div className="h-40 animate-pulse rounded-md border border-editorial-rule bg-muted" />
      <div className="h-40 animate-pulse rounded-md border border-editorial-rule bg-muted" />
    </div>
  )
}

function ErrorState({ tab, message, onRetry }: { tab: LibraryTab; message?: string; onRetry: () => void }) {
  const label = tabDetails[tab].label.toLowerCase()
  return (
    <div role="alert" className="border border-destructive/20 bg-destructive/5 p-5">
      <p className="text-sm text-destructive">{message ?? `The ${label} could not be loaded.`}</p>
      <button
        type="button"
        onClick={onRetry}
        aria-label={`Retry ${label}`}
        className="mt-3 rounded-md border border-destructive/20 px-3 py-2 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Retry
      </button>
    </div>
  )
}

function EmptyState({ children }: { children: string }) {
  return (
    <div className="border border-editorial-rule bg-card px-5 py-16 text-center">
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  )
}

function ImagesPanel({ state, onRetry, onLoadMore }: { state: PaginatedLoadState<AiImageGeneration>; onRetry: () => void; onLoadMore: () => void }) {
  if (state.status === 'idle' || state.status === 'loading') return <LoadingState label="images" />
  if (state.status === 'error') return <ErrorState tab="images" message={state.error} onRetry={onRetry} />
  if (state.data.length === 0) return <EmptyState>No images yet.</EmptyState>

  return (
    <div>
    <div data-testid="library-image-grid" className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {state.data.map((image) => (
        <article key={image.id}>
          <ImageCard
            image={image}
            presentation="library"
            onClick={() => {
              if (image.image_url) window.open(image.image_url, '_blank', 'noopener,noreferrer')
            }}
          />
          <p className="mt-2 line-clamp-2 text-xs text-foreground">{image.prompt}</p>
          <MediaStatus status={image.status} />
          {image.sourceLabel && <p className="mt-1 text-xs text-muted-foreground">{image.sourceLabel}</p>}
        </article>
      ))}
    </div>
    <LoadMoreControl tab="images" state={state} onLoadMore={onLoadMore} />
    </div>
  )
}

function VideosPanel({
  state,
  onRetry,
  onLoadMore,
}: {
  state: PaginatedLoadState<AiVideoGeneration>
  onRetry: () => void
  onLoadMore: () => void
}) {
  if (state.status === 'idle' || state.status === 'loading') return <LoadingState label="videos" />
  if (state.status === 'error') return <ErrorState tab="videos" message={state.error} onRetry={onRetry} />
  if (state.data.length === 0) return <EmptyState>No videos yet.</EmptyState>

  return (
    <div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {state.data.map((video) => {
        const active = video.status === 'pending' || video.status === 'processing' || video.status === 'downloading'
        return (
          <article key={video.id}>
            <VideoCard
              video={video}
              onClick={() => {
                if (video.status === 'completed' && video.video_url) {
                  window.open(video.video_url, '_blank', 'noopener,noreferrer')
                } else {
                  window.location.assign('/dashboard/ai-videos')
                }
              }}
            />
            <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
              <div>
                <MediaStatus status={video.status} />
                {video.sourceLabel && <p className="text-xs text-muted-foreground">{video.sourceLabel}</p>}
              </div>
              {video.status === 'completed' && video.video_url ? (
                <a
                  href={video.video_url}
                  download
                  aria-label="Download video"
                  className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  Download
                </a>
              ) : active && (
                <Link href="/dashboard/ai-videos" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
                  Open Video
                </Link>
              )}
            </div>
          </article>
        )
        })}
      </div>
      <LoadMoreControl tab="videos" state={state} onLoadMore={onLoadMore} />
    </div>
  )
}

function VoicePanel({ state, onRetry, onLoadMore }: { state: PaginatedLoadState<AiVoiceGeneration>; onRetry: () => void; onLoadMore: () => void }) {
  if (state.status === 'idle' || state.status === 'loading') return <LoadingState label="voice history" />
  if (state.status === 'error') return <ErrorState tab="voice" message={state.error} onRetry={onRetry} />
  if (state.data.length === 0) return <EmptyState>No voiceovers yet.</EmptyState>

  return <div><VoiceHistoryList generations={state.data} voices={voices} showHeading={false} /><LoadMoreControl tab="voice" state={state} onLoadMore={onLoadMore} /></div>
}

function LoadMoreControl({ tab, state, onLoadMore }: { tab: LibraryTab; state: PaginatedLoadState<unknown>; onLoadMore: () => void }) {
  if (!state.hasMore && !state.loadMoreError) return null
  return <>
    {state.loadMoreError && <p role="alert" className="mt-4 text-sm text-destructive">{state.loadMoreError}</p>}
    {state.hasMore && <button type="button" onClick={onLoadMore} disabled={state.loadingMore} className="mt-5 min-h-11 rounded-md border border-editorial-rule bg-card px-4 text-sm font-medium text-foreground transition-colors hover:border-editorial-ink/40 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {state.loadingMore ? `Loading more ${tab}…` : `Load more ${tab}`}
    </button>}
  </>
}

function MediaStatus({ status }: { status: string }) {
  const label = status === 'pending' || status === 'processing' || status === 'downloading'
    ? 'Processing'
    : status === 'failed'
      ? 'Failed'
      : null
  if (!label) return null
  return <p className="mt-2 text-xs font-medium text-muted-foreground">{label}</p>
}
