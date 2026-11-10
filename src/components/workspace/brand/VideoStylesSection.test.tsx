import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { VideoStylesSection } from './VideoStylesSection'

const styles = {
  presets: [
    { id: 'cream_editorial', name: 'Cream editorial', format: 'carousel', styleId: null, isDefault: false, subtitles: true, preview: 'data:image/jpeg;base64,AA' },
    { id: 'evolving_carousel', name: 'Evolving AI carousel', format: 'carousel', styleId: null, isDefault: false, subtitles: true, preview: null },
    { id: 'evolving_reel', name: 'Evolving AI reel', format: 'reel', styleId: 's-1', isDefault: true, subtitles: true, preview: null },
    { id: 'a47_reel', name: 'A47 News reel', format: 'reel', styleId: null, isDefault: false, subtitles: true, preview: null },
  ],
  saved: [],
  defaults: { carousel: { name: 'Cream editorial', styleId: null, house: true }, reel: { name: 'Evolving AI reel', styleId: 's-1', house: false } },
}

afterEach(() => vi.unstubAllGlobals())

describe('VideoStylesSection', () => {
  it('says which look new carousels and reels use, and picks another', async () => {
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { ok: true } : styles), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<VideoStylesSection workspaceId="ws-1" canEdit />)
    expect(await screen.findByText(/the house look, until you pick one/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use for new reels' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(true))
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ action: 'use_preset', presetId: 'a47_reel' })
  })

  it('ENG-1332 — shows a client only the look in use for each kind, and no changes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(styles), { status: 200 })))
    render(<VideoStylesSection workspaceId="ws-1" canEdit={false} />)
    expect((await screen.findAllByText('Evolving AI reel')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Cream editorial').length).toBeGreaterThan(0)
    expect(screen.queryByText('A47 News reel')).toBeNull()
    expect(screen.queryByText('Evolving AI carousel')).toBeNull()
    expect(screen.queryByRole('button', { name: /Use for new/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Learn a look' })).toBeNull()
  })
})

describe('VideoStylesSection — a style learned from a picture', () => {
  it('waits for the person: Yes, save it confirms; Discard deletes', async () => {
    const withWaiting = { ...styles, saved: [{ id: 'l-1', name: 'Carousel from your picture', format: 'carousel', origin: 'template_image', isDefault: false, subtitles: true, preview: null, waiting: true, note: null }] }
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { ok: true } : withWaiting), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<VideoStylesSection workspaceId="ws-1" canEdit />)
    expect(await screen.findByText(/The grey box is where the video plays/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, save it' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(true))
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ action: 'confirm', styleId: 'l-1' })
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
  })
})

describe('VideoStylesSection — ENG-2018 a reel look is copied from ONE reel', () => {
  it('asks for one reel link, sends just that link, and still takes several carousel posts', async () => {
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { styleId: 'n-1' } : styles), { status: init?.method === 'POST' ? 202 : 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<VideoStylesSection workspaceId="ws-1" canEdit />)
    await screen.findAllByText('Evolving AI reel')
    fireEvent.click(screen.getAllByRole('button', { name: 'Learn a look' })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Or copy a look from a link' }))
    fireEvent.click(screen.getByRole('radio', { name: /Reels/ }))
    const field = screen.getByRole('textbox', { name: 'Example reel link' })
    expect(field.tagName).toBe('INPUT')
    expect(screen.getByText(/copied from this one reel/)).toBeTruthy()
    fireEvent.change(field, { target: { value: 'https://www.instagram.com/reel/A/' } })
    fireEvent.click(screen.getByRole('button', { name: 'Learn this look' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/video-styles/learn') && i?.method === 'POST')).toBe(true))
    const post = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/video-styles/learn'))!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ format: 'reel', links: ['https://www.instagram.com/reel/A/'] })

    fireEvent.click(screen.getByRole('button', { name: 'Or copy a look from a link' }))
    fireEvent.click(screen.getByRole('radio', { name: /Instagram carousels/ }))
    expect(screen.getByRole('textbox', { name: 'Example links' }).tagName).toBe('TEXTAREA')
  })

  it('says a reel style is read from the example reel', async () => {
    const reading = { ...styles, saved: [{ id: 'l-2', name: 'Reel from your example', format: 'reel', origin: 'learned', isDefault: false, subtitles: true, preview: null, learning: true }] }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(reading), { status: 200 })))
    render(<VideoStylesSection workspaceId="ws-1" canEdit />)
    expect(await screen.findByText('Reading your example reel…')).toBeTruthy()
  })
})
