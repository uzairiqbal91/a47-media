import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ImageCard } from './ImageCard'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

const processingImage: AiImageGeneration = {
  id: 'processing-1',
  publisher_id: 'publisher-1',
  prompt: 'A newspaper illustration',
  size: '2K',
  status: 'processing',
  created_at: '2026-08-30T10:00:00.000Z',
  updated_at: '2026-08-30T10:00:00.000Z',
}

const completedImage: AiImageGeneration = {
  ...processingImage,
  id: 'completed-1',
  prompt: 'A portrait-oriented newspaper illustration',
  status: 'completed',
  image_url: 'https://media.example/portrait.png',
}

describe('ImageCard processing state', () => {
  it('keeps a processing slot visible with its elapsed generation time', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-30T10:01:05.000Z'))

    render(<ImageCard image={processingImage} onClick={() => undefined} />)

    expect(screen.getByText('Generating · 1m 5s')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('updates the elapsed generation time while the row is processing', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-30T10:01:05.000Z'))

    render(<ImageCard image={processingImage} onClick={() => undefined} />)
    expect(screen.getByText('Generating · 1m 5s')).toBeInTheDocument()

    act(() => vi.advanceTimersByTime(1_000))
    expect(screen.getByText('Generating · 1m 6s')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('shows the persisted failure reason instead of replacing the row with a toast', () => {
    render(
      <ImageCard
        image={{ ...processingImage, status: 'failed', error_message: 'Content policy rejected this request' }}
        onClick={() => undefined}
        onRetry={() => undefined}
      />,
    )

    expect(screen.getByText('Content policy rejected this request')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})

describe('ImageCard completed state', () => {
  it('fills the uniform gallery frame while keeping the full image available on click', () => {
    render(<ImageCard image={completedImage} onClick={() => undefined} />)

    const openButton = screen.getByRole('button', { name: `Open image: ${completedImage.prompt}` })
    expect(openButton.parentElement).toHaveClass('aspect-[4/3]')
    expect(screen.getByRole('img', { name: completedImage.prompt })).toHaveClass('h-full', 'object-cover')
  })
})
