import { render, screen } from '@testing-library/react'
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
