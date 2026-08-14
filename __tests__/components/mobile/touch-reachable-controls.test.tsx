/**
 * ENG-303 U5 / R3, R4 — every control whose only reveal was hover is reachable by touch.
 *
 * `Test expectation`: whether a control is *visually* revealed at one width and hidden at
 * another is a CSS-only outcome, unassertable under jsdom with `css: false`. The viewport
 * sweep and the device check cover that. What is assertable, and what actually broke for
 * the customer, is that the affordance exists in the DOM with an accessible name and is
 * not gated behind a hover the phone will never deliver.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { VideoCard } from '@/components/ai-videos/VideoCard'
import { ImageCard } from '@/components/ai-images/ImageCard'
import { AvatarHistoryList } from '@/components/ai-avatars/AvatarHistoryList'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import type { AiAvatarGeneration } from '@/lib/ai/ai-avatar-models'

const completedVideo = {
  id: 'vid-1',
  status: 'completed',
  prompt: 'A newsroom at dawn',
  model: 'seedance-2-0',
  video_url: 'https://example.com/v.mp4',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
  options: {},
} as unknown as AiVideoGeneration

const completedImage = {
  id: 'img-1',
  status: 'completed',
  prompt: 'A newsroom at dawn',
  model: 'seedream-5-0',
  image_url: 'https://example.com/i.png',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
} as unknown as AiImageGeneration

const completedAvatar = {
  id: 'av-1',
  status: 'completed',
  script: 'Good morning.',
  video_url: 'https://example.com/a.mp4',
  thumbnail_url: 'https://example.com/a.png',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
} as unknown as AiAvatarGeneration

describe('AE1 — the play affordance does not wait on a hover that never arrives', () => {
  it('renders the video card play control with an accessible name', () => {
    render(<VideoCard video={completedVideo} onClick={vi.fn()} />)

    const play = screen.getByRole('img', { name: 'Play video' })
    expect(play).toBeInTheDocument()
    // The reveal is `lg:`-prefixed now: unconditional below the desktop breakpoint,
    // reveal-on-hover above it. An unprefixed `opacity-0` would be the old bug.
    expect(play.className).not.toMatch(/(^|\s)opacity-0(\s|$)/)
    expect(play.className).toContain('lg:opacity-0')
  })

  it('renders the avatar card play control with an accessible name', () => {
    render(<AvatarHistoryList avatars={[completedAvatar]} onDelete={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Play avatar video' })).toBeEnabled()
  })

  it('labels the avatar play control as unavailable while the job is still running', () => {
    const pending = { ...completedAvatar, status: 'processing', video_url: null }
    render(<AvatarHistoryList avatars={[pending as unknown as AiAvatarGeneration]} onDelete={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Avatar video not ready' })).toBeDisabled()
  })
})

describe('R3 — image card actions carry accessible names and are not hover-gated', () => {
  it('exposes download, retry and delete by name', () => {
    render(
      <ImageCard image={completedImage} onClick={vi.fn()} onDelete={vi.fn()} onRetry={vi.fn()} />
    )

    expect(screen.getByRole('button', { name: 'Download image' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry with same prompt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
  })

  it('sizes each action to the touch-target rule below the desktop breakpoint (R4)', () => {
    render(
      <ImageCard image={completedImage} onClick={vi.fn()} onDelete={vi.fn()} onRetry={vi.fn()} />
    )

    for (const name of ['Download image', 'Retry with same prompt', 'Delete image']) {
      const button = screen.getByRole('button', { name })
      expect(button.className, name).toContain('min-h-[44px]')
      expect(button.className, name).toContain('min-w-[44px]')
      // …and hands the cursor-sized box back on desktop, so desktop is unchanged.
      expect(button.className, name).toContain('lg:min-h-0')
    }
  })
})

describe('R4 — the avatar delete control is thumb-sized on touch', () => {
  it('is 44px below `lg` and the original 28px above it', () => {
    render(<AvatarHistoryList avatars={[completedAvatar]} onDelete={vi.fn()} />)

    const del = screen.getByRole('button', { name: 'Delete avatar video' })
    expect(del.className).toContain('h-11')
    expect(del.className).toContain('lg:h-7')
  })
})

describe('the hover sweep left no control invisible at phone widths', () => {
  it('starts nothing at `opacity-0` unless the hiding itself is desktop-only', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')

    const files = [
      'src/components/ai-videos/VideoCard.tsx',
      'src/components/ai-images/ImageCard.tsx',
      'src/components/ai-images/ImagePromptBar.tsx',
      'src/components/ai-avatars/AvatarHistoryList.tsx',
    ]

    // The defect is the *base* state, not the hover: `opacity-0 group-hover:opacity-100`
    // is invisible forever on a phone. `opacity-80 group-hover:opacity-100` is a
    // deepening of something already on screen and is fine. So the guard is on
    // `opacity-0` — permitted only when `lg:`-prefixed, i.e. hidden on desktop only.
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      const bareHide = /(?<![\w:-])opacity-0(?![\w.])/.exec(source)
      expect(bareHide, `${file} still starts a control at opacity-0 on a phone`).toBeNull()
    }
  })
})
