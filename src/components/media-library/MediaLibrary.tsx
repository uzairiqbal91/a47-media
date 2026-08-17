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

const endpoints = {
  images: '/api/ai-images',
  videos: '/api/ai-videos?offset=0',
  voice: '/api/ai-voice',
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
  tab: LibraryTab
  controller: AbortController
  restore: () => void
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
  const [images, setImages] = useState<LoadState<AiImageGeneration[]>>({ status: 'idle', data: [] })
  const [videos, setVideos] = useState<LoadState<AiVideoGeneration[]>>({ status: 'idle', data: [] })
  const [voice, setVoice] = useState<LoadState<AiVoiceGeneration[]>>({ status: 'idle', data: [] })
  const [voiceVersion, setVoiceVersion] = useState(0)

  const imagesRef = useRef(images)
  const videosRef = useRef(videos)
  const voiceRef = useRef(voice)
  imagesRef.current = images
  videosRef.current = videos
  voiceRef.current = voice

  const requestSequence = useRef(0)
  const activeRequest = useRef<ActiveRequest | null>(null)

  const loadTab = useCallback(async (tab: LibraryTab) => {
    const currentRequest = activeRequest.current
    let restore: () => void

    if (currentRequest) {
      currentRequest.controller.abort()
      requestSequence.current += 1
      if (currentRequest.tab === tab) {
        restore = currentRequest.restore
      } else {
        currentRequest.restore()
        restore = () => {}
      }
      activeRequest.current = null
    } else {
      restore = () => {}
    }

    if (tab === 'images') {
      const previous = imagesRef.current
      if (!currentRequest || currentRequest.tab !== tab) restore = () => setImages(previous)
      setImages({ status: 'loading', data: previous.data })
    } else if (tab === 'videos') {
      const previous = videosRef.current
      if (!currentRequest || currentRequest.tab !== tab) restore = () => setVideos(previous)
      setVideos({ status: 'loading', data: previous.data })
    } else {
      const previous = voiceRef.current
      if (!currentRequest || currentRequest.tab !== tab) restore = () => setVoice(previous)
      setVoice({ status: 'loading', data: previous.data })
    }

    const controller = new AbortController()
    const id = ++requestSequence.current
    activeRequest.current = { id, tab, controller, restore }

    try {
      const response = await fetch(endpoints[tab], { signal: controller.signal })
      const body = await responseBody(response)
      if (requestSequence.current !== id) return

      if (tab === 'images') {
        if (!Array.isArray(body.images)) throw new Error('The image history response was invalid.')
        setImages({ status: 'ready', data: body.images as AiImageGeneration[] })
      } else if (tab === 'videos') {
        if (!Array.isArray(body.videos)) throw new Error('The video history response was invalid.')
        setVideos({ status: 'ready', data: body.videos as AiVideoGeneration[] })
      } else {
        if (!Array.isArray(body.generations)) throw new Error('The voice history response was invalid.')
        setVoice({ status: 'ready', data: body.generations as AiVoiceGeneration[] })
        setVoiceVersion((version) => version + 1)
      }
    } catch (error) {
      if (requestSequence.current !== id) return
      if (error instanceof DOMException && error.name === 'AbortError') {
        restore()
        return
      }

      if (tab === 'images') {
        setImages({ status: 'error', data: imagesRef.current.data, error: errorMessage(error, 'Images could not be loaded.') })
      } else if (tab === 'videos') {
        setVideos({ status: 'error', data: videosRef.current.data, error: errorMessage(error, 'Videos could not be loaded.') })
      } else {
        setVoice({ status: 'error', data: voiceRef.current.data, error: errorMessage(error, 'Voice history could not be loaded.') })
      }
    } finally {
      if (activeRequest.current?.id === id) activeRequest.current = null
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
    activeRequest.current?.controller.abort()
    activeRequest.current = null
    requestSequence.current += 1
  }, [])

  const changeTab = (value: string) => {
    const nextTab = value as LibraryTab
    const request = activeRequest.current
    if (request && request.tab !== nextTab) {
      request.controller.abort()
      request.restore()
      activeRequest.current = null
      requestSequence.current += 1
    }
    setActiveTab(nextTab)
  }

  return (
    <main className="mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Creative archive</p>
        <h1 className="font-display text-3xl font-semibold text-foreground lg:text-5xl">Library</h1>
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
          <ImagesPanel state={images} onRetry={() => void loadTab('images')} />
        </TabsContent>
        <TabsContent value="videos" className="mt-6">
          <TabHeader tab="videos" onRefresh={() => void loadTab('videos')} />
          <VideosPanel state={videos} onRetry={() => void loadTab('videos')} />
        </TabsContent>
        <TabsContent value="voice" className="mt-6">
          <TabHeader tab="voice" onRefresh={() => void loadTab('voice')} />
          <VoicePanel key={voiceVersion} state={voice} onRetry={() => void loadTab('voice')} />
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

function ImagesPanel({ state, onRetry }: { state: LoadState<AiImageGeneration[]>; onRetry: () => void }) {
  if (state.status === 'idle' || state.status === 'loading') return <LoadingState label="images" />
  if (state.status === 'error') return <ErrorState tab="images" message={state.error} onRetry={onRetry} />
  if (state.data.length === 0) return <EmptyState>No images yet.</EmptyState>

  return (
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
        </article>
      ))}
    </div>
  )
}

function VideosPanel({ state, onRetry }: { state: LoadState<AiVideoGeneration[]>; onRetry: () => void }) {
  if (state.status === 'idle' || state.status === 'loading') return <LoadingState label="videos" />
  if (state.status === 'error') return <ErrorState tab="videos" message={state.error} onRetry={onRetry} />
  if (state.data.length === 0) return <EmptyState>No videos yet.</EmptyState>

  return (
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
            <div className="mt-2 flex min-h-6 items-center justify-between gap-3">
              <MediaStatus status={video.status} />
              {active && (
                <Link href="/dashboard/ai-videos" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
                  Open Video
                </Link>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}

function VoicePanel({ state, onRetry }: { state: LoadState<AiVoiceGeneration[]>; onRetry: () => void }) {
  if (state.status === 'idle' || state.status === 'loading') return <LoadingState label="voice history" />
  if (state.status === 'error') return <ErrorState tab="voice" message={state.error} onRetry={onRetry} />
  if (state.data.length === 0) return <EmptyState>No voiceovers yet.</EmptyState>

  return <VoiceHistoryList generations={state.data} voices={voices} showHeading={false} />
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
