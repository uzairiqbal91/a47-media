import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { StaffCompletedGeneration } from '@/lib/dashboard/showcase-manual-promote'

vi.mock('@/app/dashboard/showcase-review/actions', () => ({
  promoteToShowcaseAction: vi.fn(),
  queueForShowcaseReviewAction: vi.fn(),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import { ShowcaseStaffPromoteSection } from '../ShowcaseStaffPromoteSection'

const generation: StaffCompletedGeneration = {
  id: 'gen-1',
  model: 'seedance-2-5',
  prompt: 'Casting tape of the person in @Image 1.',
  videoUrl: 'https://media.example/casting.mp4',
  rawVideoUrl: null,
  duration: 6,
  aspectRatio: 'adaptive',
  resolution: '480p',
  generateAudio: false,
  referenceImageUrl: null,
  referenceImageUrls: [],
  createdAt: '2026-10-16T08:00:00.000Z',
}

function renderCard(gen: StaffCompletedGeneration = generation) {
  const view = render(<ShowcaseStaffPromoteSection generations={[gen]} />)
  const video = view.container.querySelector('video') as HTMLVideoElement
  return { ...view, video }
}

function loadMetadata(video: HTMLVideoElement, width: number, height: number) {
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: width })
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: height })
  fireEvent.loadedMetadata(video)
}

describe('ShowcaseStaffPromoteSection · From Your Generations (ENG-1350)', () => {
  it('shows the whole video instead of cropping it into a 16:9 box', () => {
    const { video } = renderCard()
    expect(video.className).toContain('object-contain')
    expect(video.className).not.toContain('object-cover')
    expect(video.parentElement?.className).not.toContain('aspect-video')
  })

  it('labels the real shape once the video loads, not "adaptive"', () => {
    const { video } = renderCard()
    expect(screen.getByText('6s · sound off')).toBeInTheDocument()

    loadMetadata(video, 480, 854)

    expect(screen.getByText('6s · 9:16 · sound off')).toBeInTheDocument()
  })

  it('keeps a saved ratio until the video loads, and never invents 16:9', () => {
    renderCard({ ...generation, aspectRatio: '4:5' })
    expect(screen.getByText('6s · 4:5 · sound off')).toBeInTheDocument()

    renderCard({ ...generation, id: 'gen-2', aspectRatio: null })
    expect(screen.queryByText(/16:9/)).not.toBeInTheDocument()
  })
})
