import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaLibrary } from '../MediaLibrary'

const IMAGE = {
  id: 'image-1',
  publisher_id: 'publisher-1',
  prompt: 'A rust-coloured newsroom desk',
  size: '1:1',
  model: 'gpt-image-2',
  quality: 'medium',
  status: 'completed',
  image_url: 'https://example.com/image.png',
  created_at: '2026-08-17T08:00:00.000Z',
  updated_at: '2026-08-17T08:01:00.000Z',
}

const VIDEO = {
  id: 'video-1',
  publisher_id: 'publisher-1',
  prompt: 'A printing press in motion',
  model: 'seedance-2-0',
  options: {},
  status: 'completed',
  video_url: 'https://example.com/video.mp4',
  storage_provider: 'tos',
  created_at: '2026-08-17T08:00:00.000Z',
  updated_at: '2026-08-17T08:01:00.000Z',
}

const VOICE = {
  id: 'voice-1',
  model: 'ilmu-tts-v2',
  voice_id: 'voice_1',
  input_text: 'This is the morning briefing.',
  word_count: 5,
  credits_charged: 1,
  credits_refunded: false,
  status: 'completed',
  storage_path: 'publisher-1/voice-1.mp3',
  duration_sec: 4,
  error_code: null,
  error_message: null,
  created_at: '2026-08-17T08:00:00.000Z',
  completed_at: '2026-08-17T08:01:00.000Z',
  audioUrl: 'https://example.com/signed-voice.mp3?token=fresh',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function fetchMock() {
  return global.fetch as unknown as ReturnType<typeof vi.fn>
}

function mockJsonOnce(body: unknown, status = 200) {
  fetchMock().mockResolvedValueOnce(jsonResponse(body, status))
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MediaLibrary', () => {
  it('loads only images on the initial tab', async () => {
    mockJsonOnce({ images: [{ ...IMAGE, sourceLabel: 'Story Studio' }], hasMore: false })

    render(<MediaLibrary />)

    expect(await screen.findByText(IMAGE.prompt)).toBeInTheDocument()
    expect(fetchMock()).toHaveBeenCalledTimes(1)
    expect(fetchMock().mock.calls[0][0]).toBe('/api/media-library?type=images&offset=0')
    expect(screen.getByText('Story Studio')).toBeInTheDocument()
  })

  it('renders completed and failed images in the consistent Library grid', async () => {
    const processingImage = { ...IMAGE, id: 'image-processing', status: 'processing', image_url: null }
    const failedImage = {
      ...IMAGE,
      id: 'image-failed',
      status: 'failed',
      image_url: null,
      error_message: 'Storage upload failed',
    }
    mockJsonOnce({ images: [IMAGE, processingImage, failedImage] })

    render(<MediaLibrary />)

    const grid = await screen.findByTestId('library-image-grid')
    expect(grid).toHaveClass('grid', 'grid-cols-1', 'sm:grid-cols-2', 'lg:grid-cols-3')
    for (const frame of screen.getAllByTestId('library-image-frame')) {
      expect(frame).toHaveClass('aspect-[4/3]')
    }
    expect(screen.getByRole('button', { name: `Open image: ${IMAGE.prompt}` })).toHaveClass('h-full')
    expect(screen.getByRole('img', { name: IMAGE.prompt })).toHaveClass('h-full', 'object-cover')
  })

  it('loads videos once when selected and reuses the cached images', async () => {
    const user = userEvent.setup()
    mockJsonOnce({ images: [IMAGE] })
    mockJsonOnce({ videos: [VIDEO], hasMore: false })
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.prompt)

    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    expect(await screen.findByText(VIDEO.prompt)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Images' }))
    expect(await screen.findByText(IMAGE.prompt)).toBeInTheDocument()

    expect(fetchMock().mock.calls.map(([url]) => url)).toEqual([
      '/api/media-library?type=images&offset=0',
      '/api/media-library?type=videos&offset=0',
    ])
  })

  it('refreshes only the active tab', async () => {
    const user = userEvent.setup()
    mockJsonOnce({ images: [IMAGE] })
    mockJsonOnce({ videos: [VIDEO], hasMore: false })
    mockJsonOnce({ videos: [], hasMore: false })
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.prompt)
    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    await screen.findByText(VIDEO.prompt)

    await user.click(screen.getByRole('button', { name: 'Refresh videos' }))
    expect(await screen.findByText('No videos yet.')).toBeInTheDocument()

    expect(fetchMock().mock.calls.map(([url]) => url)).toEqual([
      '/api/media-library?type=images&offset=0',
      '/api/media-library?type=videos&offset=0',
      '/api/media-library?type=videos&offset=0',
    ])
  })

  it('shows a retryable error instead of the empty state', async () => {
    const user = userEvent.setup()
    mockJsonOnce({ error: 'History unavailable' }, 500)
    mockJsonOnce({ images: [] })
    render(<MediaLibrary />)

    expect(await screen.findByRole('alert')).toHaveTextContent('History unavailable')
    expect(screen.queryByText('No images yet.')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry images' }))
    expect(await screen.findByText('No images yet.')).toBeInTheDocument()
  })

  it('shows the matching creation link for an empty tab', async () => {
    mockJsonOnce({ images: [] })
    render(<MediaLibrary />)

    const link = await screen.findByRole('link', { name: 'Create image' })
    expect(link).toHaveAttribute('href', '/dashboard/ai-images')
    expect(screen.getByText('No images yet.')).toBeInTheDocument()
  })

  it('renders the signed voice URL returned by the voice API', async () => {
    const user = userEvent.setup()
    mockJsonOnce({ images: [] })
    mockJsonOnce({ generations: [VOICE] })
    render(<MediaLibrary />)
    await screen.findByText('No images yet.')

    await user.click(screen.getByRole('tab', { name: 'Voice' }))
    await screen.findByText(VOICE.input_text)

    const player = document.querySelector('audio')
    expect(player).toHaveAttribute('src', VOICE.audioUrl)
    expect(player).toHaveAttribute('preload', 'none')
    expect(fetchMock().mock.calls[1][0]).toBe('/api/media-library?type=voice&offset=0')
  })

  it('labels non-terminal media truthfully and routes active videos to the studio', async () => {
    const user = userEvent.setup()
    const processingImage = { ...IMAGE, id: 'image-processing', status: 'processing', image_url: null }
    const failedImage = {
      ...IMAGE,
      id: 'image-failed',
      status: 'failed',
      image_url: null,
      error_message: 'Provider rejected the image',
    }
    const processingVideo = {
      ...VIDEO,
      id: 'video-processing',
      status: 'processing',
      video_url: null,
    }
    const cancelledVideo = {
      ...VIDEO,
      id: 'video-cancelled',
      status: 'cancelled',
      video_url: null,
    }
    mockJsonOnce({ images: [processingImage, failedImage] })
    mockJsonOnce({ videos: [processingVideo, cancelledVideo], hasMore: false })
    render(<MediaLibrary />)

    expect(await screen.findByText('Processing')).toBeInTheDocument()
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    expect(await screen.findByText('Processing')).toBeInTheDocument()
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'Open Video' })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/dashboard/ai-videos')
  })

  it('opens a completed video from its keyboard-operable card', async () => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    mockJsonOnce({ images: [] })
    mockJsonOnce({ videos: [VIDEO], hasMore: false })
    render(<MediaLibrary />)
    await screen.findByText('No images yet.')

    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    const card = await screen.findByRole('button', { name: `Open video: ${VIDEO.prompt}` })
    card.focus()
    await user.keyboard('{Enter}')

    expect(open).toHaveBeenCalledWith(VIDEO.video_url, '_blank', 'noopener,noreferrer')
  })

  it('downloads completed videos and loads later video pages', async () => {
    const user = userEvent.setup()
    const laterVideo = { ...VIDEO, id: 'video-2', prompt: 'A later video' }
    mockJsonOnce({ images: [] })
    mockJsonOnce({ videos: [VIDEO], hasMore: true })
    mockJsonOnce({ videos: [laterVideo], hasMore: false })
    render(<MediaLibrary />)
    await screen.findByText('No images yet.')

    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    expect(await screen.findByText(VIDEO.prompt)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download video' })).toHaveAttribute('href', VIDEO.video_url)

    await user.click(screen.getByRole('button', { name: 'Load more videos' }))
    expect(await screen.findByText(laterVideo.prompt)).toBeInTheDocument()
    expect(fetchMock().mock.calls.map(([url]) => url)).toEqual([
      '/api/media-library?type=images&offset=0',
      '/api/media-library?type=videos&offset=0',
      '/api/media-library?type=videos&offset=50',
    ])
  })

  it('opens a completed image and reveals Download for keyboard users', async () => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    mockJsonOnce({ images: [IMAGE] })
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.prompt)

    const card = screen.getByRole('button', { name: `Open image: ${IMAGE.prompt}` })
    card.focus()
    await user.keyboard('{Enter}')
    expect(open).toHaveBeenCalledWith(IMAGE.image_url, '_blank', 'noopener,noreferrer')

    const download = screen.getByRole('button', { name: 'Download image' })
    await user.tab()
    expect(download).toHaveFocus()
    expect(download.parentElement).toHaveClass('lg:group-focus-within:opacity-100')
    expect(download).toHaveClass('focus-visible:ring-2')
  })

  it('keeps retired tools and Create out of tab and card labels', async () => {
    mockJsonOnce({ images: [IMAGE] })
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.prompt)

    const forbidden = /Avatar|Story Studio|Reels|Create/i
    expect(within(screen.getByRole('tablist')).queryByText(forbidden)).not.toBeInTheDocument()
    for (const card of screen.getAllByRole('article')) {
      expect(card).not.toHaveTextContent(forbidden)
    }
  })

  it('does not let an older request overwrite a newer refresh', async () => {
    const user = userEvent.setup()
    let resolveFirst!: (response: Response) => void
    let resolveSecond!: (response: Response) => void
    fetchMock()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveSecond = resolve }))

    render(<MediaLibrary />)
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: 'Refresh images' }))
    expect(fetchMock()).toHaveBeenCalledTimes(2)

    const firstInit = fetchMock().mock.calls[0][1] as RequestInit
    expect(firstInit.signal?.aborted).toBe(true)

    await act(async () => {
      resolveSecond(jsonResponse({ images: [{ ...IMAGE, id: 'fresh', prompt: 'Fresh result' }] }))
    })
    expect(await screen.findByText('Fresh result')).toBeInTheDocument()

    await act(async () => {
      resolveFirst(jsonResponse({ images: [{ ...IMAGE, id: 'stale', prompt: 'Stale result' }] }))
    })
    expect(screen.getByText('Fresh result')).toBeInTheDocument()
    expect(screen.queryByText('Stale result')).not.toBeInTheDocument()
  })
})
