/**
 * ENG-1567 — the font picker (Fish's pick A2): one suggested font at a time per role, nothing saved
 * until "Save fonts", a pick saved as a suggestion, and anyone the finder refuses sent to the list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { FontPickerDialog } from '@/components/workspace/brand/FontPickerDialog'

const match = (fontId: string, family: string, closeness: string) => ({
  fontId, kind: 'catalog', family, category: 'sans', weight: 800, confidence: 0.8, closeness, previewUrl: `/p/${fontId}.png`,
})
const READY = {
  status: 'ready', error: null, updatedAt: '2026-10-28T13:10:00Z', picturesRead: 4,
  roles: {
    heading: {
      samples: [{ imageUrl: '/c/h.png', text: 'Rain is possible', from: { kind: 'instagram', label: 'post', postedAt: '2026-10-21T08:00:00Z' } }],
      matches: [match('f-mont', 'Montserrat', 'closest'), match('f-jak', 'Plus Jakarta Sans', 'similar'), match('f-arch', 'Archivo Black', 'loose')],
      current: { fontId: 'f-mont', kind: 'catalog', family: 'Montserrat', source: 'manual' },
    },
    body: null,
  },
}

let calls: Array<{ url: string; init?: RequestInit }>
function stub(suggestions: unknown, status = 200) {
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (url.endsWith('/fonts/suggestions')) return new Response(JSON.stringify(suggestions), { status })
    return new Response(JSON.stringify({ success: true }), { status: 200 })
  }))
}

describe('FontPickerDialog', () => {
  beforeEach(() => stub(READY))
  afterEach(() => vi.unstubAllGlobals())

  it('shows one font at a time and steps through the three', async () => {
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}} />)
    const heading = await screen.findByTestId('font-picker-heading')
    expect(within(heading).getByText('Montserrat', { selector: 'b' })).toBeTruthy()
    expect(within(heading).getByText('Closest · 1 of 3')).toBeTruthy()
    fireEvent.click(within(heading).getByRole('button', { name: 'Next font' }))
    expect(within(heading).getByText('Similar · 2 of 3')).toBeTruthy()
    fireEvent.click(within(heading).getByRole('button', { name: 'Archivo Black' }))
    expect(within(heading).getByText('Loose match · 3 of 3')).toBeTruthy()
    // No "exact" anywhere: the labels come from closeness.
    expect(screen.queryByText(/exact/i)).toBeNull()
    expect(screen.getByText("We couldn't read body text in your posts.")).toBeTruthy()
  })

  it('saves nothing until Save fonts, then saves the pick as a suggestion', async () => {
    const onSaved = vi.fn()
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={onSaved} onFullList={() => {}} />)
    const heading = await screen.findByTestId('font-picker-heading')
    expect((screen.getByTestId('font-picker-save') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(heading).getByRole('button', { name: 'Next font' }))
    fireEvent.click(within(heading).getByRole('button', { name: 'Use this font' }))
    expect(within(heading).getByTestId('font-picked')).toBeTruthy()
    expect(calls.filter((c) => c.init?.method === 'PUT')).toHaveLength(0)
    fireEvent.click(screen.getByTestId('font-picker-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const put = calls.find((c) => c.init?.method === 'PUT')!
    expect(put.url).toBe('/api/w/ws/brand-kit/fonts')
    expect(JSON.parse(String(put.init!.body))).toEqual({ role: 'heading', systemFontId: 'f-jak', fromSuggestion: true })
  })

  it("accepts the brand book's font through the brand book", async () => {
    render(
      <FontPickerDialog
        workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}}
        bookFonts={[{ readingId: 'r1', valueId: 'f0', role: 'heading', family: 'Fraunces', page: 12, fileUrl: '/book.pdf', usable: true }]}
      />,
    )
    const book = await screen.findByTestId('font-picker-heading-book')
    expect(within(book).getByRole('link', { name: 'Open page 12 of the brand book' }).getAttribute('href')).toBe('/book.pdf#page=12')
    fireEvent.click(within(book).getByRole('button', { name: 'Use Fraunces' }))
    fireEvent.click(screen.getByTestId('font-picker-save'))
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.init?.method === 'PATCH')!
    expect(patch.url).toBe('/api/w/ws/brand-kit/brand-book/r1/values/f0')
    expect(JSON.parse(String(patch.init!.body))).toEqual({ action: 'accept' })
  })

  it('offers to start when the finder has never run', async () => {
    stub({ status: 'none', error: null, updatedAt: null, picturesRead: 0, roles: { heading: null, body: null } })
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Find my fonts' }))
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'POST')).toBe(true))
  })

  it('sends anyone the finder refuses to the full list', async () => {
    stub({ error: 'Only A47 staff can find fonts.' }, 403)
    const onFullList = vi.fn()
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={onFullList} />)
    await waitFor(() => expect(onFullList).toHaveBeenCalledWith(true))
  })

  it('reads again while a run is going, and shows the matches once it is ready', async () => {
    const running = { status: 'running', error: null, updatedAt: null, picturesRead: 2, roles: { heading: null, body: null } }
    const answers = [running, READY]
    calls = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify(answers.shift() ?? READY), { status: 200 })
    }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}} />)
      expect(await screen.findByText('Reading your posts · 2 read')).toBeTruthy()
      await vi.advanceTimersByTimeAsync(3100)
      expect(await screen.findByTestId('font-picker-heading')).toBeTruthy()
      expect(calls.filter((c) => c.url.endsWith('/fonts/suggestions'))).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('treats a run already going (409) as started and reads it', async () => {
    const none = { status: 'none', error: null, updatedAt: null, picturesRead: 0, roles: { heading: null, body: null } }
    const answers: Array<[unknown, number]> = [[none, 200], [{ error: 'Already finding fonts.' }, 409], [READY, 200]]
    calls = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const [body, status] = answers.shift() ?? [READY, 200]
      return new Response(JSON.stringify(body), { status })
    }))
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Find my fonts' }))
    expect(await screen.findByTestId('font-picker-heading')).toBeTruthy()
  })

  it('refreshes the tile when the heading saved but the body did not', async () => {
    const both = { ...READY, roles: { heading: READY.roles.heading, body: { ...READY.roles.heading, current: null } } }
    calls = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.endsWith('/fonts/suggestions')) return new Response(JSON.stringify(both), { status: 200 })
      const role = JSON.parse(String(init!.body)).role
      return new Response(JSON.stringify(role === 'body' ? { error: 'The body font could not be saved' } : { success: true }), { status: role === 'body' ? 500 : 200 })
    }))
    const onSaved = vi.fn()
    const onOpenChange = vi.fn()
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={onOpenChange} onSaved={onSaved} onFullList={() => {}} />)
    fireEvent.click(within(await screen.findByTestId('font-picker-heading')).getByRole('button', { name: 'Use this font' }))
    fireEvent.click(within(screen.getByTestId('font-picker-body')).getByRole('button', { name: 'Use this font' }))
    fireEvent.click(screen.getByTestId('font-picker-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    // Still open, so the body can be tried again.
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('offers Try again when the connection drops, instead of loading for good', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}} />)
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('marks the picked font on its name while another one is shown', async () => {
    render(<FontPickerDialog workspaceId="ws" open onOpenChange={() => {}} onSaved={() => {}} onFullList={() => {}} />)
    const heading = await screen.findByTestId('font-picker-heading')
    fireEvent.click(within(heading).getByRole('button', { name: 'Use this font' }))
    fireEvent.click(within(heading).getByRole('button', { name: 'Next font' }))
    expect(within(heading).getByTestId('font-picked-chip-0')).toBeTruthy()
    expect(within(heading).queryByTestId('font-picked')).toBeNull()
  })
})
