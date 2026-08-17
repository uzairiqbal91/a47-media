/**
 * ENG-303 U11 — the three media viewers at phone widths (R2, R11).
 *
 * `Test expectation`: stacking-versus-side-by-side and "fits the screen" are CSS-only
 * outcomes, unassertable under jsdom with `css: false` — the Verification Contract's
 * viewport sweep and device check cover them. What is assertable is that each viewer has
 * a named close control, and that the refinement panel and the video are siblings in a
 * container whose direction is width-driven rather than pinned to a row.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { VideoLightbox } from '@/components/ai-videos/VideoLightbox'
import { ImageLightbox } from '@/components/ai-images/ImageLightbox'
import { AvatarLightbox } from '@/components/ai-avatars/AvatarLightbox'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import type { AiAvatarGeneration } from '@/lib/ai/ai-avatar-models'

const video = {
  id: 'vid-1',
  status: 'completed',
  prompt: 'A newsroom at dawn',
  model: 'seedance-2-0',
  video_url: 'https://example.com/v.mp4',
  credit_cost: 10,
  credits_refunded: false,
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
  options: {},
} as unknown as AiVideoGeneration

const image = {
  id: 'img-1',
  status: 'completed',
  prompt: 'A newsroom at dawn',
  size: '2K',
  image_url: 'https://example.com/i.png',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
} as unknown as AiImageGeneration

const avatar = {
  id: 'av-1',
  status: 'completed',
  script: 'Good morning.',
  video_url: 'https://example.com/a.mp4',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
} as unknown as AiAvatarGeneration

describe('R11 — every viewer closes through a control with an accessible name', () => {
  it('the video viewer', () => {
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
      />
    )
    expect(screen.getByRole('button', { name: 'Close video viewer' })).toBeInTheDocument()
  })

  it('the image viewer', () => {
    render(
      <ImageLightbox
        images={[image]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onRetry={vi.fn()}
        onUseAsReference={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Close image viewer' })).toBeInTheDocument()
  })

  it('the avatar viewer', () => {
    render(
      <AvatarLightbox avatars={[avatar]} currentIndex={0} onClose={vi.fn()} onDelete={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: 'Close avatar viewer' })).toBeInTheDocument()
  })
})

describe('R11 — the video viewer\'s refinement panel has a column fallback', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/components/ai-videos/VideoLightbox.tsx'),
    'utf8'
  )

  it('makes the refining container width-driven rather than pinned to a row', () => {
    // Before ENG-303 this was a bare `flex-row`, next to a `w-[380px] shrink-0` panel:
    // at 390px that put the video itself past the right edge of the screen.
    expect(source).toContain('flex-col lg:flex-row')
    expect(source).not.toMatch(/isRefining \? 'flex-row/)
  })

  it('lets the 380px panel be full width below the desktop breakpoint', () => {
    expect(source).toContain('w-full lg:w-[380px]')
    expect(source).not.toMatch(/className="w-\[380px\] shrink-0/)
  })
})
