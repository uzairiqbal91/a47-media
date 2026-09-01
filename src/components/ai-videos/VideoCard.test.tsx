import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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

describe('VideoCard thumbnail frame', () => {
  it('uses one fixed 16:9 preview frame in grid view and crops the preview to fit', () => {
    render(<VideoCard video={video} onClick={vi.fn()} view="grid" />)

    expect(screen.getByTestId('video-thumbnail')).toHaveClass('aspect-video', 'w-full', 'overflow-hidden')
    expect(screen.getByTestId('video-preview')).toHaveClass('h-full', 'w-full', 'object-cover')
  })

  it('uses a fixed thumbnail box in list view', () => {
    render(<VideoCard video={video} onClick={vi.fn()} view="list" />)

    expect(screen.getByTestId('video-thumbnail')).toHaveClass('h-24', 'w-40', 'shrink-0')
    expect(screen.getByTestId('video-preview')).toHaveClass('h-full', 'w-full', 'object-cover')
  })
})
