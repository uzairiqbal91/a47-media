import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { VideoHistoryList } from './VideoHistoryList'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

const failedVideo = {
  id: 'failed-video',
  publisher_id: 'publisher-1',
  prompt: 'A failed video that should stay visible',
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

  it('keeps failed generations visible and opens the shared preview', async () => {
    const user = userEvent.setup()
    render(<VideoHistoryList videos={[failedVideo]} onDelete={vi.fn()} onPrefill={vi.fn()} onUpdateMetadata={vi.fn()} onCreate={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: `Open video: ${failedVideo.prompt}` }))
    expect(screen.getByRole('dialog', { name: failedVideo.prompt })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
