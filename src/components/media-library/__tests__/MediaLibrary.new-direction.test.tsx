import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { MediaLibrary } from '../MediaLibrary'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

const today = new Date().toISOString()
const IMAGE: MediaLibraryItem = { key: 'image:11111111-1111-4111-8111-111111111111', id: '11111111-1111-4111-8111-111111111111', type: 'image', title: 'Stone arch at dusk', prompt: 'A monumental stone arch at dusk', createdAt: today, status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/image.png', durationSeconds: null, model: 'gpt-image-2' }
const VOICE: MediaLibraryItem = { key: 'voice:33333333-3333-4333-8333-333333333333', id: '33333333-3333-4333-8333-333333333333', type: 'voice', title: 'Morning briefing', prompt: 'This is the morning briefing.', createdAt: today, status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/voice.wav?signature=fresh', durationSeconds: 42, model: 'qwen3-tts-flash', audioSourceKind: 'voiceover', voiceLabel: 'Maia' }

function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }
function fetchMock() { return global.fetch as unknown as ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  push.mockReset()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: vi.fn(() => false) })
  Object.defineProperty(Element.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() })
  Object.defineProperty(Element.prototype, 'releasePointerCapture', { configurable: true, value: vi.fn() })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('MediaLibrary · Creator New Direction', () => {
  it.each([true, false])('uses stored thumbnails only on cards, recovers to the original, and opens the original (newDirection=%s)', async (newDirection) => {
    const preview = 'https://media.example/thumb.webp'
    render(<MediaLibrary newDirection={newDirection} initialItems={[{ ...IMAGE, posterUrl: preview }]} />)
    const card = screen.getByRole('button', { name: `Open image: ${IMAGE.title}` })
    const image = (newDirection ? card.closest('article') : card)?.querySelector('img')!
    expect(image).toHaveAttribute('src', preview)
    fireEvent.error(image)
    expect(image).toHaveAttribute('src', IMAGE.mediaUrl)
    await userEvent.click(card)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByAltText(IMAGE.title)).toHaveAttribute('src', IMAGE.mediaUrl)
  })

  it('keeps the same requests behind the new filter chips', async () => {
    const user = userEvent.setup()
    fetchMock().mockImplementation(async () => response({ items: [IMAGE, VOICE], nextCursor: null }))
    render(<MediaLibrary newDirection />)

    expect(screen.getByRole('heading', { level: 1, name: 'Library' })).toBeInTheDocument()
    await screen.findByRole('button', { name: `Open image: ${IMAGE.title}` })
    expect(fetchMock()).toHaveBeenLastCalledWith('/api/media-library?type=all&favorite=false&query=&sort=newest', expect.anything())

    const types = screen.getByRole('tablist', { name: 'Media type' })
    await user.click(within(types).getByRole('tab', { name: 'Audio' }))
    await waitFor(() => expect(fetchMock()).toHaveBeenLastCalledWith('/api/media-library?type=voice&favorite=false&query=&sort=newest', expect.anything()))
    expect(within(types).getByRole('tab', { name: 'Audio' })).toHaveAttribute('aria-selected', 'true')
  })

  it('lists rows with a separate favourite button, and opens audio in the A47 preview', async () => {
    const user = userEvent.setup()
    fetchMock().mockImplementation(async (url: string) => url.startsWith('/api/media-library?')
      ? response({ items: [IMAGE, VOICE], nextCursor: null })
      : response({ metadata: { isFavorite: true } }))
    render(<MediaLibrary newDirection />)
    await screen.findByRole('list', { name: 'Library grid' })

    await user.click(screen.getByRole('radio', { name: 'List view' }))
    const list = screen.getByRole('list', { name: 'Library list' })
    const favourite = within(list).getByRole('button', { name: `Favourite ${VOICE.title}` })
    await user.click(favourite)
    expect(fetchMock()).toHaveBeenCalledWith(`/api/media-library/voice/${VOICE.id}/metadata`, expect.objectContaining({ method: 'PATCH' }))
    expect(favourite).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(list).getByRole('button', { name: `Open voice: ${VOICE.title}` }))
    const dialog = await screen.findByRole('dialog', { name: VOICE.title })
    expect(within(dialog).getByRole('button', { name: 'Edit script' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Download WAV' })).toBeInTheDocument()
  })
})
