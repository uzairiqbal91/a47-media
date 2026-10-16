import { act, fireEvent, render, screen } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
  model: 'seedream',
  status: 'completed',
  image_url: 'https://media.example/portrait.png',
}

afterEach(() => {
  vi.useRealTimers()
})

describe('ImageCard processing state', () => {
  it('renders a stored preview and falls back to the original when the preview cannot load', () => {
    const { container } = render(<ImageCard image={{ ...completedImage, thumbnail_url: 'https://media.example/thumb.webp' }} onClick={() => undefined} />)
    const image = container.querySelector('img')!
    expect(image).toHaveAttribute('src', 'https://media.example/thumb.webp')
    fireEvent.error(image)
    expect(image).toHaveAttribute('src', completedImage.image_url)
  })

  it('hydrates without changing the initial elapsed generation time', async () => {
    const serverTime = new Date('2026-08-30T10:00:12.000Z')
    const clientTime = new Date('2026-08-30T10:00:23.000Z')
    vi.useFakeTimers()
    vi.setSystemTime(serverTime)

    const serverMarkup = renderToString(<ImageCard image={processingImage} onClick={() => undefined} />)
    const container = document.createElement('div')
    container.innerHTML = serverMarkup
    document.body.appendChild(container)

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.setSystemTime(clientTime)

    let root: ReturnType<typeof hydrateRoot> | undefined
    await act(async () => {
      root = hydrateRoot(container, <ImageCard image={processingImage} onClick={() => undefined} />)
    })

    expect(consoleError).not.toHaveBeenCalledWith(expect.stringContaining('Hydration failed'))
    expect(container).toHaveTextContent('Generating · 23s')

    await act(async () => root?.unmount())
    consoleError.mockRestore()
    container.remove()
  })

  it('keeps a processing slot visible with its elapsed generation time', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-30T10:01:05.000Z'))

    render(<ImageCard image={processingImage} onClick={() => undefined} />)

    expect(screen.getByText('Generating · 1m 5s')).toBeInTheDocument()
  })

  it('updates the elapsed generation time while the row is processing', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-30T10:01:05.000Z'))

    render(<ImageCard image={processingImage} onClick={() => undefined} />)
    expect(screen.getByText('Generating · 1m 5s')).toBeInTheDocument()

    act(() => vi.advanceTimersByTime(1_000))
    expect(screen.getByText('Generating · 1m 6s')).toBeInTheDocument()
  })

  it('announces generation progress from the thumbnail', () => {
    render(<ImageCard image={processingImage} onClick={() => undefined} />)

    const status = screen.getByRole('status', { name: 'Image generation in progress' })
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(screen.getByText(/Generating ·/)).toHaveAttribute('aria-hidden', 'true')
  })

  it('matches the completed thumbnail corner radius while generating', () => {
    render(<ImageCard image={processingImage} onClick={() => undefined} />)

    expect(screen.getByRole('status')).toHaveClass('rounded-xl')
  })

  it('shows decorative generation waves instead of a loading spinner', () => {
    render(<ImageCard image={processingImage} onClick={() => undefined} />)

    const status = screen.getByRole('status')
    expect(status.querySelectorAll('.generation-wave')).toHaveLength(3)
    expect(status.querySelector('svg')).not.toBeInTheDocument()
  })

  it('shows safe, actionable failure copy instead of the raw provider error', () => {
    render(
      <ImageCard
        image={{ ...processingImage, status: 'failed', error_message: 'Content policy rejected this request' }}
        onClick={() => undefined}
        onRetry={() => undefined}
      />,
    )

    expect(screen.getByText('Prompt blocked by safety checks')).toBeInTheDocument()
    expect(screen.queryByText('Content policy rejected this request')).not.toBeInTheDocument()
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

  it('does not overlay the image provider or model name', () => {
    render(<ImageCard image={completedImage} onClick={() => undefined} />)

    expect(screen.queryByText('Seedream')).not.toBeInTheDocument()
  })
})
