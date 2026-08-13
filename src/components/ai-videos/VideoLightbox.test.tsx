import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { VideoLightbox } from './VideoLightbox'

vi.mock('./useRefinementChat', () => ({
  useRefinementChat: () => ({ messages: [], isSending: false, sendMessage: vi.fn(), reset: vi.fn() }),
  RefinementChatMessages: () => null,
}))

vi.mock('./useReuploadStatus', () => ({
  useReuploadStatus: () => ({ reuploadStatus: null, retryReupload: vi.fn() }),
}))

describe('VideoLightbox billing metadata', () => {
  it('shows the generation final credit charge', () => {
    const video: AiVideoGeneration = {
      id: 'video-1',
      publisher_id: 'publisher-1',
      prompt: 'A concise prompt',
      model: 'seedance-2-5',
      options: {},
      status: 'completed',
      storage_path: 'videos/video-1.mp4',
      video_url: 'https://example.com/video.mp4',
      duration_sec: 10,
      credit_cost: 19,
      credits_refunded: false,
      storage_provider: 'tos',
      created_at: '2026-08-13T01:04:58.000Z',
      updated_at: '2026-08-13T01:05:58.000Z',
    }

    render(
      <VideoLightbox
        videos={[video]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onRetry={vi.fn()}
        onRefine={vi.fn()}
        onSubmitRefined={vi.fn()}
        availableSlots={1}
      />,
    )

    expect(screen.getByText('19 credits charged')).toBeInTheDocument()
  })

  it('labels a returned charge as refunded', () => {
    const video: AiVideoGeneration = {
      id: 'video-2',
      publisher_id: 'publisher-1',
      prompt: 'A concise prompt',
      model: 'seedance-2-5',
      options: {},
      status: 'failed',
      credit_cost: 19,
      credits_refunded: true,
      storage_provider: 'tos',
      created_at: '2026-08-13T01:04:58.000Z',
      updated_at: '2026-08-13T01:05:58.000Z',
    }

    render(
      <VideoLightbox
        videos={[video]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onRetry={vi.fn()}
        onRefine={vi.fn()}
        onSubmitRefined={vi.fn()}
        availableSlots={1}
      />,
    )

    expect(screen.getByText('19 credits refunded')).toBeInTheDocument()
  })
})
