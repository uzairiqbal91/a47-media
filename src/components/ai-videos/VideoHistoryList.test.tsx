import { act, fireEvent, render, screen } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { VideoHistoryList } from './VideoHistoryList'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

const failedVideo = {
  id: 'failed-video',
  publisher_id: 'publisher-1',
  prompt: 'A failed video that should stay hidden',
  model: 'seedance-1.5-pro',
  status: 'failed',
  options: {},
  created_at: '2026-08-31T00:00:00.000Z',
  updated_at: '2026-08-31T00:00:00.000Z',
} as AiVideoGeneration

const finishedVideo: AiVideoGeneration = {
  id: 'finished-video',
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

const listProps = {
  onDelete: vi.fn(),
  onPrefill: vi.fn(),
  onUpdateMetadata: vi.fn(),
  onCreate: vi.fn(),
}

describe('VideoHistoryList empty state', () => {
  it('uses the shared empty state with a creation action', () => {
    const onCreate = vi.fn()
    render(<VideoHistoryList videos={[]} onDelete={vi.fn()} onPrefill={vi.fn()} onUpdateMetadata={vi.fn()} onCreate={onCreate} />)
    screen.getByRole('button', { name: 'Create something' }).click()
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('does not render failed generations in creations', () => {
    render(<VideoHistoryList videos={[failedVideo]} onDelete={vi.fn()} onPrefill={vi.fn()} onUpdateMetadata={vi.fn()} onCreate={vi.fn()} />)

    expect(screen.queryByRole('button', { name: `Open video: ${failedVideo.prompt}` })).not.toBeInTheDocument()
    expect(screen.getByText('Your creations will appear here after you make something.')).toBeInTheDocument()
  })
})

describe('VideoHistoryList unplayable preview', () => {
  it('shows Preview unavailable in the gallery when a finished video fails to load', () => {
    render(<VideoHistoryList videos={[finishedVideo]} {...listProps} />)

    fireEvent.error(screen.getByTestId('video-preview'))

    expect(screen.queryByTestId('video-preview')).not.toBeInTheDocument()
    expect(screen.getByText('Preview unavailable')).toBeVisible()
    expect(screen.getByRole('button', { name: `Open video: ${finishedVideo.prompt}` })).toBeVisible()
  })

  it('shows Preview unavailable in the gallery when the video already failed before the page finished loading', async () => {
    const markup = renderToString(<VideoHistoryList videos={[finishedVideo]} {...listProps} />)
    const host = document.createElement('div')
    host.innerHTML = markup
    document.body.appendChild(host)

    const preview = host.querySelector('[data-testid="video-preview"]')
    if (!(preview instanceof HTMLVideoElement)) throw new Error('gallery render did not include a video preview')
    preview.muted = true
    Object.defineProperty(preview, 'error', { configurable: true, get: () => ({ code: 4 }) })

    let root: Root | undefined
    try {
      await act(async () => {
        root = hydrateRoot(host, <VideoHistoryList videos={[finishedVideo]} {...listProps} />)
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
