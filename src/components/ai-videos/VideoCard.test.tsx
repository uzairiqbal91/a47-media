import { act, fireEvent, render, screen } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VideoCard } from './VideoCard'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

const video: AiVideoGeneration = {
  id: 'video-1',
  publisher_id: 'publisher-1',
  prompt: 'A newsroom at sunrise',
  model: 'seedance-2-0',
  status: 'completed',
  video_url: 'https://media.example/video.mp4',
  options: { duration: 5, resolution: '720p', ratio: '16:9' },
  credit_cost: 5,
  credits_refunded: false,
  storage_provider: 'tos',
  created_at: '2026-08-30T10:00:00.000Z',
  updated_at: '2026-08-30T10:00:00.000Z',
}

const processingVideo: AiVideoGeneration = {
  ...video,
  id: 'video-processing-1',
  status: 'processing',
  queue_position: 2,
}

afterEach(() => {
  vi.useRealTimers()
})

describe('VideoCard thumbnail frame', () => {
  it('uses one fixed 16:9 preview frame in grid view and crops the preview to fit', () => {
    render(<VideoCard video={video} onClick={vi.fn()} view="grid" />)

    expect(screen.getByTestId('video-thumbnail')).toHaveClass('aspect-video', 'w-full', 'overflow-hidden')
    expect(screen.getByTestId('video-preview')).toHaveClass('h-full', 'w-full', 'object-cover')
  })

  it('renders only the video thumbnail without visible metadata', () => {
    render(<VideoCard video={video} onClick={vi.fn()} view="grid" />)

    expect(screen.getByRole('button').children).toHaveLength(1)
    expect(screen.queryByText(video.prompt)).not.toBeInTheDocument()
    expect(screen.queryByText('720p')).not.toBeInTheDocument()
    expect(screen.queryByText('16:9')).not.toBeInTheDocument()
    expect(screen.queryByText('5s')).not.toBeInTheDocument()
  })

  it('uses a fixed thumbnail box in list view', () => {
    render(<VideoCard video={video} onClick={vi.fn()} view="list" />)

    expect(screen.getByTestId('video-thumbnail')).toHaveClass('h-24', 'w-40', 'shrink-0')
    expect(screen.getByTestId('video-preview')).toHaveClass('h-full', 'w-full', 'object-cover')
    expect(screen.getByText(video.prompt)).toBeVisible()
    expect(screen.getByText('Seedance 2.0')).toBeVisible()
    expect(screen.getByText(/5s · 720p · 16:9/)).toBeVisible()
    expect(screen.getByText('Aug 30, 2026')).toBeVisible()
  })
})

describe('VideoCard unplayable preview', () => {
  it('shows Preview unavailable instead of a black frame when the video fails to load', () => {
    const onClick = vi.fn()
    render(<VideoCard video={video} onClick={onClick} view="grid" />)

    fireEvent.error(screen.getByTestId('video-preview'))

    expect(screen.queryByTestId('video-preview')).not.toBeInTheDocument()
    expect(screen.getByText('Preview unavailable')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: `Open video: ${video.prompt}` }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('keeps the list details beside the fallback in list view', () => {
    render(<VideoCard video={video} onClick={vi.fn()} view="list" />)

    fireEvent.error(screen.getByTestId('video-preview'))

    expect(screen.getByText('Preview unavailable')).toBeVisible()
    expect(screen.getByText(video.prompt)).toBeVisible()
  })

  it('shows Preview unavailable when a server-rendered video already failed before the page finished loading', async () => {
    const markup = renderToString(<VideoCard video={video} onClick={vi.fn()} view="grid" />)
    const host = document.createElement('div')
    host.innerHTML = markup
    document.body.appendChild(host)

    const preview = host.querySelector('[data-testid="video-preview"]')
    if (!(preview instanceof HTMLVideoElement)) throw new Error('server render did not include a video preview')
    // jsdom does not reflect the muted attribute onto the property, which would be a hydration mismatch.
    preview.muted = true
    // The browser already fired error while the page was still loading, so there is no event left to hear.
    Object.defineProperty(preview, 'error', { configurable: true, get: () => ({ code: 4 }) })

    let root: Root | undefined
    try {
      await act(async () => {
        root = hydrateRoot(host, <VideoCard video={video} onClick={vi.fn()} view="grid" />)
      })

      expect(screen.queryByTestId('video-preview')).not.toBeInTheDocument()
      expect(screen.getByText('Preview unavailable')).toBeVisible()
    } finally {
      await act(async () => {
        root?.unmount()
      })
      host.remove()
    }
  })
})

describe('VideoCard processing state', () => {
  it('uses the shared wave animation for a processing thumbnail', () => {
    render(<VideoCard video={processingVideo} onClick={vi.fn()} view="grid" />)

    const thumbnail = screen.getByTestId('video-thumbnail')
    expect(thumbnail.querySelectorAll('.generation-wave')).toHaveLength(3)
    expect(thumbnail).not.toHaveClass('animate-pulse')
    expect(thumbnail.querySelector('svg')).not.toBeInTheDocument()
  })

  it('keeps queue position and elapsed time visible for a pending generation', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-30T10:01:05.000Z'))

    render(
      <VideoCard
        video={{ ...processingVideo, status: 'pending' }}
        onClick={vi.fn()}
        view="grid"
      />,
    )

    expect(screen.getByText('Position 2')).toBeInTheDocument()
    expect(screen.getByText('1m 5s')).toBeInTheDocument()
  })

  it('exposes a stable video generation status while hiding decorative details', () => {
    render(<VideoCard video={processingVideo} onClick={vi.fn()} view="grid" />)

    const status = screen.getByRole('status', { name: 'Video generation in progress' })
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status.querySelector('.generation-wave')?.parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('Generating').parentElement).toHaveAttribute('aria-hidden', 'true')
  })

  it('says it is still working, not failed, while we confirm an unanswered submit (ENG-1335)', () => {
    render(
      <VideoCard
        video={{
          ...processingVideo,
          options: { submitIndeterminate: { provider: 'byteplus', at: '2026-08-30T10:00:00.000Z', accountIndex: 0, reason: 'timeout' } },
        }}
        onClick={vi.fn()}
        view="grid"
      />,
    )

    expect(screen.getByRole('status', { name: 'Still working on your video' })).toBeInTheDocument()
    expect(screen.getByText('Still working on your video')).toBeInTheDocument()
    expect(screen.queryByText('Generating')).not.toBeInTheDocument()
  })
})
