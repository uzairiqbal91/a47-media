import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { VideoLibraryGrid } from '../VideoLibraryGrid'
import type { VideoRecord } from '@/types/video'

const video: VideoRecord = {
  id: 'video-1',
  created_at: '2026-09-01T00:00:00.000Z',
  title: 'Generated video',
  video_url: 'https://example.test/video.mp4',
  thumbnail_url: null,
  status: 'completed',
  avatar: 'avatar-1',
  platform: 'heygen',
  news_id: null,
  user_id: 'publisher-1',
  heygen_video_id: null,
  aspect_ratio: '16:9',
  language: 'English',
  voice_id: null,
  script_text: null,
}

describe('VideoLibraryGrid', () => {
  it('does not offer social sharing when no account is connected', () => {
    render(
      <VideoLibraryGrid
        videos={[video]}
        onDelete={vi.fn()}
        openShareDropdown="video-1"
        setOpenShareDropdown={vi.fn()}
        onShareToPlatform={vi.fn()}
        isConnected={() => false}
      />
    )

    expect(screen.queryByRole('button', { name: 'Share video' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Go to Settings/i)).not.toBeInTheDocument()
  })
})
