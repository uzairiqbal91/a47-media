import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { MediaLibrary } from '../MediaLibrary'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

const today = new Date()
const earlier = new Date(today.getTime() - 86_400_000)
const IMAGE: MediaLibraryItem = { key: 'image:11111111-1111-4111-8111-111111111111', id: '11111111-1111-4111-8111-111111111111', type: 'image', title: 'Stone arch at dusk', prompt: 'A monumental stone arch at dusk', createdAt: today.toISOString(), status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/image.png', durationSeconds: null, model: 'gpt-image-2' }
const VIDEO: MediaLibraryItem = { key: 'video:22222222-2222-4222-8222-222222222222', id: '22222222-2222-4222-8222-222222222222', type: 'video', title: 'Ocean passage', prompt: 'A sea turtle swimming through a reef', createdAt: today.toISOString(), status: 'completed', refunded: false, isFavorite: true, mediaUrl: 'https://media.example/video.mp4', durationSeconds: 8, model: 'seedance-2-0', negativePrompt: 'text overlays', videoOptions: { ratio: '9:16', duration: 8, resolution: '1080p', firstFrameUrl: 'https://unsafe.example/frame.png' } }
const VOICE: MediaLibraryItem = { key: 'voice:33333333-3333-4333-8333-333333333333', id: '33333333-3333-4333-8333-333333333333', type: 'voice', title: 'Morning briefing', prompt: 'This is the morning briefing.', createdAt: earlier.toISOString(), status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/voice.mp3?signature=fresh', durationSeconds: 42, model: 'ilmu-tts-v2' }

function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }
function fetchMock() { return global.fetch as unknown as ReturnType<typeof vi.fn> }
function libraryResponse(items = [IMAGE, VIDEO, VOICE], nextCursor: string | null = null) { return { items, nextCursor } }

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  push.mockReset()
  sessionStorage.clear()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: vi.fn(() => false) })
  Object.defineProperty(Element.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() })
  Object.defineProperty(Element.prototype, 'releasePointerCapture', { configurable: true, value: vi.fn() })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('MediaLibrary', () => {
  it('routes Music reuse, rename, favourite, and deletion through the Music source', async () => {
    const user = userEvent.setup()
    const item: MediaLibraryItem = { ...VOICE, audioSourceKind: 'music', key: `voice:music:${VOICE.id}`,
      title: 'New light', prompt: 'Warm indie pop', musicTrackType: 'song', musicLength: 'full',
      musicLyricMode: 'provided', musicLyrics: '[Verse]\nNew light', musicLyricsLabel: 'Provided lyrics' }
    fetchMock().mockResolvedValue(response(libraryResponse([item])))
    render(<MediaLibrary />)
    await user.click(await screen.findByRole('button', { name: `Open voice: ${item.title}` }))
    await user.click(screen.getByRole('button', { name: 'Make another' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-audio?mode=music')
    expect(consumeCreationPrefill('music')).toEqual({ mode: 'music', brief: item.prompt, trackType: 'song', length: 'full', lyricMode: 'provided', providedLyrics: item.musicLyrics })
    await user.click(screen.getByRole('button', { name: 'Rename creation' }))
    const input = screen.getByRole('textbox', { name: 'Creation title' })
    await user.clear(input); await user.type(input, 'Renamed{Enter}')
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledWith(`/api/media-library/voice/${item.id}/metadata`, expect.objectContaining({ body: JSON.stringify({ displayName: 'Renamed', audioSourceKind: 'music' }) })))
    await user.click(screen.getByRole('button', { name: 'Favourite Renamed' }))
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledWith(`/api/media-library/voice/${item.id}/metadata`, expect.objectContaining({ body: JSON.stringify({ isFavorite: true, audioSourceKind: 'music' }) })))
    await user.click(screen.getByRole('button', { name: 'Delete creation' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(fetchMock()).toHaveBeenCalledWith(`/api/v1/music/${item.id}`, { method: 'DELETE' })
  })
  it.each([
    ['sound-scene', '/api/audio-scenes/', 'Edit scene', '/dashboard/ai-audio?mode=sound-scene'],
    ['voiceover', '/api/v1/ai-voice/', 'Edit script', '/dashboard/ai-audio?mode=voiceover'],
  ] as const)('routes %s metadata, reuse, and deletion to the right source', async (audioSourceKind, endpoint, action, destination) => {
    const user = userEvent.setup()
    const item = { ...VOICE, audioSourceKind, key: `voice:${audioSourceKind}:${VOICE.id}` }
    fetchMock().mockResolvedValue(response(libraryResponse([item])))
    render(<MediaLibrary />)
    await user.click(await screen.findByRole('button', { name: `Open voice: ${item.title}` }))
    await user.click(screen.getByRole('button', { name: action }))
    expect(push).toHaveBeenCalledWith(destination)
    expect(consumeCreationPrefill(audioSourceKind === 'sound-scene' ? 'sound-scene' : 'voice')).toEqual(audioSourceKind === 'sound-scene' ? { mode: 'sound-scene', prompt: item.prompt } : { mode: 'voice', script: item.prompt })
    await user.click(screen.getByRole('button', { name: 'Rename creation' }))
    const input = screen.getByRole('textbox', { name: 'Creation title' })
    await user.clear(input)
    await user.type(input, 'Renamed{Enter}')
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledWith(`/api/media-library/voice/${item.id}/metadata`, expect.objectContaining({ body: JSON.stringify({ displayName: 'Renamed', audioSourceKind }) })))
    await user.click(screen.getByRole('button', { name: 'Delete creation' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(fetchMock()).toHaveBeenCalledWith(`${endpoint}${item.id}`, { method: 'DELETE' })
  })
  it('uses Audio as the filter label while sending the voice query value', async () => {
    fetchMock().mockResolvedValue(response(libraryResponse()))
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.title)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledWith('/api/media-library?type=voice&favorite=false&query=&sort=newest', expect.anything()))
  })
  it('loads the normalized mixed-media endpoint once with default filters', async () => {
    fetchMock().mockResolvedValueOnce(response(libraryResponse()))
    render(<MediaLibrary />)
    expect(await screen.findByText('Stone arch at dusk')).toBeInTheDocument()
    expect(fetchMock()).toHaveBeenCalledWith('/api/media-library?type=all&favorite=false&query=&sort=newest', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows the selected library filter as a soft pill without underlines', async () => {
    fetchMock().mockResolvedValueOnce(response(libraryResponse()))
    render(<MediaLibrary />)
    await screen.findByText('Stone arch at dusk')

    const activeFilter = screen.getByRole('tab', { name: 'All' })
    const inactiveFilter = screen.getByRole('tab', { name: 'Images' })

    expect(activeFilter).toHaveClass('rounded-full', 'bg-primary/10', 'text-primary')
    expect(activeFilter).not.toHaveClass('border-b-2')
    expect(inactiveFilter).not.toHaveClass('border-b-2')
  })

  it('debounces search and keeps Favourites exclusive from media-type tabs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    fetchMock().mockResolvedValue(response(libraryResponse()))
    render(<MediaLibrary />)
    await screen.findByText('Stone arch at dusk')
    await user.type(screen.getByRole('searchbox', { name: 'Search creations' }), 'arch')
    expect(fetchMock()).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(250) })
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(2))
    expect(fetchMock().mock.calls[1][0]).toBe('/api/media-library?type=all&favorite=false&query=arch&sort=newest')
    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    expect(fetchMock().mock.calls[2][0]).toBe('/api/media-library?type=video&favorite=false&query=arch&sort=newest')
    await user.click(screen.getByRole('tab', { name: 'Favourites' }))
    expect(fetchMock().mock.calls[3][0]).toBe('/api/media-library?type=all&favorite=true&query=arch&sort=newest')
    expect(screen.getByRole('tab', { name: 'Videos' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'Favourites' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: 'Images' }))
    expect(fetchMock().mock.calls[4][0]).toBe('/api/media-library?type=image&favorite=false&query=arch&sort=newest')
    await user.click(screen.getByRole('combobox', { name: 'Sort library' }))
    fireEvent.click(screen.getByRole('option', { name: 'Oldest' }))
    expect(fetchMock().mock.calls[5][0]).toBe('/api/media-library?type=image&favorite=false&query=arch&sort=oldest')
  })

  it('aborts stale requests and never lets their response replace a newer filter result', async () => {
    const user = userEvent.setup()
    let resolveFirst!: (value: Response) => void
    fetchMock().mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFirst = resolve })).mockResolvedValueOnce(response(libraryResponse([{ ...VIDEO, title: 'Fresh video' }])))
    render(<MediaLibrary />)
    await waitFor(() => expect(fetchMock()).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('tab', { name: 'Videos' }))
    expect((fetchMock().mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true)
    expect(await screen.findByText('Fresh video')).toBeInTheDocument()
    await act(async () => { resolveFirst(response(libraryResponse([{ ...IMAGE, title: 'Stale image' }]))) })
    expect(screen.queryByText('Stale image')).not.toBeInTheDocument()
  })

  it('renders date groups in a uniform mixed-media grid with visual assets filling their tiles', async () => {
    fetchMock().mockResolvedValueOnce(response(libraryResponse()))
    render(<MediaLibrary />)
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Earlier' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open image: Stone arch at dusk' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open video: Ocean passage' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open voice: Morning briefing' })).toBeInTheDocument()
    expect(screen.queryByText('0:42')).not.toBeInTheDocument()
    const voiceCardMeta = screen.getByRole('button', { name: 'Open voice: Morning briefing' }).closest('article')
    expect(within(voiceCardMeta!).queryByText('Voice')).not.toBeInTheDocument()
    for (const grid of screen.getAllByLabelText('Library grid')) {
      expect(grid).toHaveClass('grid', 'grid-cols-2', 'sm:grid-cols-3', 'lg:grid-cols-4')
      expect(grid).not.toHaveClass('lg:grid-cols-5')
      expect(grid).not.toHaveClass('columns-2')
    }

    const imageCard = screen.getByRole('button', { name: 'Open image: Stone arch at dusk' }).closest('article')
    const videoCard = screen.getByRole('button', { name: 'Open video: Ocean passage' }).closest('article')
    const voiceCard = screen.getByRole('button', { name: 'Open voice: Morning briefing' }).closest('article')
    expect(imageCard).toHaveAttribute('data-presentation', 'visual-tile')
    expect(videoCard).toHaveAttribute('data-presentation', 'visual-tile')
    expect(voiceCard).toHaveAttribute('data-presentation', 'voice-tile')
    expect(within(imageCard!).getByText(IMAGE.title)).toHaveClass('sr-only')
    expect(screen.getByRole('button', { name: 'Open image: Stone arch at dusk' })).toHaveClass('aspect-[4/3]')
    expect(screen.getByRole('button', { name: 'Open video: Ocean passage' })).toHaveClass('aspect-[4/3]')
    expect(screen.getByRole('button', { name: 'Open voice: Morning briefing' })).toHaveClass('aspect-[4/3]')
    expect(within(imageCard!).getByRole('img')).toHaveClass('object-cover')
    const video = screen.getByRole('button', { name: 'Open video: Ocean passage' }).querySelector('video')
    expect(video).toHaveClass('object-cover')
    expect(video).not.toHaveAttribute('src')
    expect(video).toHaveAttribute('preload', 'none')
  })

  it('uses the creations loading animation for processing visual items', async () => {
    const processing = { ...IMAGE, status: 'processing', mediaUrl: null }
    fetchMock().mockResolvedValueOnce(response(libraryResponse([processing])))
    render(<MediaLibrary />)

    const card = (await screen.findAllByText('processing'))[0].closest('article')

    expect(card?.querySelector('button')).toHaveClass('generation-canvas')
    expect(card?.querySelectorAll('.generation-wave')).toHaveLength(3)
  })

  it('switches the library between grid and list layouts', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE, VIDEO])))
    render(<MediaLibrary />)

    await screen.findByText(IMAGE.title)
    const gridView = screen.getByRole('button', { name: 'Grid view' })
    const listView = screen.getByRole('button', { name: 'List view' })
    const library = screen.getByLabelText('Library grid')

    expect(gridView).toHaveAttribute('aria-pressed', 'true')
    expect(library).toHaveClass('grid-cols-2', 'lg:grid-cols-4')

    await user.click(listView)

    expect(listView).toHaveAttribute('aria-pressed', 'true')
    expect(gridView).toHaveAttribute('aria-pressed', 'false')
    expect(library).toHaveClass('grid-cols-1')
    expect(library).not.toHaveClass('lg:grid-cols-4')
  })

  it('centres the voice preview controls in its list thumbnail', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([VOICE])))
    render(<MediaLibrary />)

    await screen.findByText(VOICE.title)
    await user.click(screen.getByRole('button', { name: 'List view' }))

    expect(screen.getByRole('button', { name: `Open voice: ${VOICE.title}` })).toHaveClass('flex', 'items-center')
  })

  it('opens cards directly without exposing bulk selection controls', async () => {
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE])))
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.title)
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Open image: ${IMAGE.title}` })).toBeInTheDocument()
  })

  it('cancels a processing video without removing it or closing its preview', async () => {
    const user = userEvent.setup()
    const processing = { ...VIDEO, status: 'processing' as const, mediaUrl: null }
    fetchMock()
      .mockResolvedValueOnce(response(libraryResponse([processing])))
      .mockResolvedValueOnce(response({ status: 'cancelled' }))
      .mockResolvedValueOnce(response({ status: 'cancelled', credits_refunded: false }))
    render(<MediaLibrary />)

    await user.click(await screen.findByRole('button', { name: `Open video: ${VIDEO.title}` }))
    await user.click(screen.getByRole('button', { name: 'Cancel generation' }))

    await waitFor(() => expect(fetchMock()).toHaveBeenCalledWith(`/api/v1/ai-videos/${VIDEO.id}`, { method: 'DELETE' }))
    // ENG-1308: the row is re-read after the DELETE, because the cancel can succeed while the refund fails.
    await waitFor(() => expect(fetchMock()).toHaveBeenLastCalledWith(`/api/v1/ai-videos/${VIDEO.id}`))
    expect(await screen.findByText('Generation cancelled')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: VIDEO.title })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close video preview' }))
    expect(screen.getByRole('button', { name: `Open video: ${VIDEO.title}` })).toBeInTheDocument()
  })

  it('shows a useful fallback when a completed thumbnail cannot load', async () => {
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE, VIDEO])))
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.title)

    fireEvent.error(within(screen.getByRole('button', { name: `Open image: ${IMAGE.title}` })).getByRole('img'))
    fireEvent.error(screen.getByRole('button', { name: `Open video: ${VIDEO.title}` }).querySelector('video')!)

    expect(screen.getAllByText('Preview unavailable')).toHaveLength(2)
  })

  it('refines a library video with its supported original settings but no media URLs', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([VIDEO])))
    render(<MediaLibrary />)
    await user.click(await screen.findByRole('button', { name: `Open video: ${VIDEO.title}` }))
    await user.click(screen.getByRole('button', { name: 'Refine video' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: VIDEO.prompt, model: 'seedance-2-0', negativePrompt: 'text overlays', options: { ratio: '9:16', duration: 8, resolution: '1080p' } })
  })

  it('creates an image variation with the selected library image attached', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE])))
    render(<MediaLibrary />)

    await user.click(await screen.findByRole('button', { name: `Open image: ${IMAGE.title}` }))
    await user.click(screen.getByRole('button', { name: 'Create variation' }))

    expect(push).toHaveBeenCalledWith('/dashboard/ai-images')
    expect(consumeCreationPrefill('image')).toEqual({
      mode: 'image',
      prompt: IMAGE.prompt,
      sourceImageId: IMAGE.id,
    })
  })

  it('animates a library image with the selected image handed off as the source', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE])))
    render(<MediaLibrary />)

    await user.click(await screen.findByRole('button', { name: `Open image: ${IMAGE.title}` }))
    await user.click(screen.getByRole('button', { name: 'Animate in Video' }))

    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video',
      prompt: '',
      sourceImageId: IMAGE.id,
    })
    expect(IMAGE.prompt).not.toBe('')
  })

  it('optimistically toggles a favourite and restores it when metadata persistence fails', async () => {
    const user = userEvent.setup()
    let rejectSave!: (value: Response) => void
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE]))).mockImplementationOnce(() => new Promise<Response>((resolve) => { rejectSave = resolve }))
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.title)
    const favorite = screen.getByRole('button', { name: `Favourite ${IMAGE.title}` })
    expect(favorite).toHaveAttribute('aria-pressed', 'false')
    await user.click(favorite)
    expect(favorite).toHaveAttribute('aria-pressed', 'true')
    await act(async () => { rejectSave(response({ error: 'Save failed' }, 500)) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Save failed')
    expect(favorite).toHaveAttribute('aria-pressed', 'false')
    expect(fetchMock().mock.calls[1][0]).toBe(`/api/media-library/image/${IMAGE.id}/metadata`)
  })

  it('uses cursor load more and provides an actionable no-results state', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE], 'cursor-2'))).mockResolvedValueOnce(response(libraryResponse([VIDEO])))
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.title)
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText(VIDEO.title)).toBeInTheDocument()
    expect(fetchMock().mock.calls[1][0]).toBe('/api/media-library?type=all&favorite=false&query=&sort=newest&cursor=cursor-2')
  })

  it('keeps scanning empty favourite or search pages until a match appears', async () => {
    fetchMock()
      .mockResolvedValueOnce(response(libraryResponse([], 'cursor-2')))
      .mockResolvedValueOnce(response(libraryResponse([IMAGE])))
    render(<MediaLibrary />)
    expect(await screen.findByText(IMAGE.title)).toBeInTheDocument()
    expect(screen.queryByText('Your creations will appear here after you make something.')).not.toBeInTheDocument()
    expect(fetchMock()).toHaveBeenCalledTimes(2)
    expect(fetchMock().mock.calls[1][0]).toBe('/api/media-library?type=all&favorite=false&query=&sort=newest&cursor=cursor-2')
  })

  it('keeps Load more available when empty pages still have a cursor', async () => {
    fetchMock().mockImplementation(async (input: string) => {
      const url = String(input)
      const cursor = new URL(url, 'http://localhost').searchParams.get('cursor')
      const page = cursor ? Number(cursor.replace('cursor-', '')) : 1
      return response(libraryResponse([], `cursor-${page + 1}`))
    })
    render(<MediaLibrary />)
    expect(await screen.findByRole('button', { name: 'Load more' })).toBeInTheDocument()
    expect(screen.queryByText('Your creations will appear here after you make something.')).not.toBeInTheDocument()
    expect(fetchMock()).toHaveBeenCalledTimes(8)
  })

  it('routes an empty library to Create and retries API failures', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([])))
    render(<MediaLibrary />)
    expect(await screen.findByText('Your creations will appear here after you make something.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create something' }))
    expect(push).toHaveBeenCalledWith('/dashboard/create')
  })

  it('retries an initial API failure into a fresh masonry', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response({ error: 'Unavailable' }, 500)).mockResolvedValueOnce(response(libraryResponse([IMAGE])))
    render(<MediaLibrary />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable')
    expect(screen.queryByText(IMAGE.title)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(IMAGE.title)).toBeInTheDocument()
  })

  it('preserves page one when load more fails and retries its cursor inline', async () => {
    const user = userEvent.setup()
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE], 'cursor-2')))
      .mockResolvedValueOnce(response({ error: 'Next page unavailable' }, 500))
      .mockResolvedValueOnce(response(libraryResponse([VIDEO])))
    render(<MediaLibrary />)
    expect(await screen.findByText(IMAGE.title)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Next page unavailable')
    expect(screen.getByText(IMAGE.title)).toBeInTheDocument()
    expect(screen.queryByText(VIDEO.title)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry load more' }))
    expect(await screen.findByText(VIDEO.title)).toBeInTheDocument()
    expect(fetchMock().mock.calls[2][0]).toBe('/api/media-library?type=all&favorite=false&query=&sort=newest&cursor=cursor-2')
  })

  it('clears filtered no-results controls and refetches browse-all', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    fetchMock().mockResolvedValueOnce(response(libraryResponse([IMAGE])))
      .mockResolvedValueOnce(response(libraryResponse([])))
      .mockResolvedValueOnce(response(libraryResponse([VIDEO])))
    render(<MediaLibrary />)
    await screen.findByText(IMAGE.title)
    await user.type(screen.getByRole('searchbox', { name: 'Search creations' }), 'none')
    await act(async () => { vi.advanceTimersByTime(250) })
    expect(await screen.findByText('Try changing your search or filters.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('combobox', { name: 'Sort library' })).toHaveTextContent('Newest')
    expect(screen.getByRole('searchbox', { name: 'Search creations' })).toHaveValue('')
    expect(await screen.findByText(VIDEO.title)).toBeInTheDocument()
    expect(fetchMock().mock.calls.at(-1)?.[0]).toBe('/api/media-library?type=all&favorite=false&query=&sort=newest')
  })
})


it('routes a saved Library Recreate to original settings without importing the completed image or generating', async () => {
  render(<MediaLibrary newDirection initialItems={[IMAGE]} />)
  expect(screen.queryByRole('button', { name: `Recreate ${IMAGE.title}` })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: `Download ${IMAGE.title}` })).toHaveTextContent('Download')
  await userEvent.click(screen.getByRole('button', { name: `Open image: ${IMAGE.title}` }))
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Recreate' }))
  expect(push).toHaveBeenCalledWith(`/dashboard/ai-images?recreate=${IMAGE.id}`)
  expect(fetchMock()).not.toHaveBeenCalled()
  expect(consumeCreationPrefill('image')).toBeNull()
})
