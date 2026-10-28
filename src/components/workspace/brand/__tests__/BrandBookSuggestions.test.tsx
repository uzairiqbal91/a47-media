/**
 * ENG-1566 — brand book suggestions on the Identity tiles (Fish's pick C): the book's colours placed
 * in the brand's five slots, one decision at a time through ENG-1551's route, and nothing shown to
 * anyone the route refuses.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within, fireEvent, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/knowledge/upload-shelf-file', () => ({ uploadShelfFile: vi.fn() }))

import { BrandBookRow, ColoursSuggestion, FontsSuggestion, LogoRules, bookFontsOf, slotColours, useBrandBook } from '@/components/workspace/brand/BrandBookSuggestions'
import type { BrandBookValue } from '@/lib/brand/brand-book'

const open = { state: 'open' as const, at: null }
const colour = (id: string, name: string, hex: string, role: 'primary' | 'secondary' | 'accent' | 'neutral'): BrandBookValue => ({
  id, kind: 'colour', page: role === 'primary' ? 9 : 10, reliability: 'read', decision: open,
  colour: { name, hex, rgb: null, cmyk: null, pantone: null, role, read: 'printed', appliedAs: null },
})
// A47 Media's own brand book, as ENG-1551 read it on staging (28 Oct).
const A47 = [
  colour('c0', 'Coral', '#D35152', 'primary'), colour('c1', 'Charcoal', '#242424', 'primary'), colour('c2', 'White', '#FFFFFF', 'primary'),
  colour('c3', 'Cream', '#FDEED8', 'secondary'), colour('c4', 'Yellow', '#FFE8A3', 'secondary'), colour('c5', 'Teal', '#37505C', 'secondary'), colour('c6', 'Rust', '#973126', 'secondary'),
]
const FONTS: BrandBookValue[] = [
  { id: 'f0', kind: 'font', page: 12, reliability: 'read', decision: open, font: { family: 'Fraunces', weights: ['600'], role: 'heading', match: { fontId: 'f-fr', kind: 'catalog', family: 'Fraunces' } } },
  { id: 'f1', kind: 'font', page: 12, reliability: 'read', decision: open, font: { family: 'Brand Grotesk', weights: ['400'], role: 'body', match: null } },
]
const LOGO: BrandBookValue[] = [
  { id: 'l0', kind: 'logo_clear_space', page: 6, reliability: 'suggested', decision: open, text: 'Half the M on every side.' },
  { id: 't0', kind: 'tone', page: 18, reliability: 'read', decision: open, text: 'Specifics over adjectives.' },
]
const view = (values: BrandBookValue[]) => ({
  status: 'ready', readingId: 'r1', error: null, updatedAt: '2026-10-28T13:55:00Z',
  document: { knowledgeItemId: 'k1', title: 'A47 Media Brand Guidelines.pdf', pageCount: 22, fileUrl: '/book.pdf' }, values,
})

let patches: Array<{ url: string; body: unknown }>
function stub(get: unknown, status = 200) {
  patches = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') { patches.push({ url, body: JSON.parse(String(init.body)) }); return new Response('{}', { status: 200 }) }
    return new Response(JSON.stringify(get), { status })
  }))
}

function Harness({ children }: { children: (book: ReturnType<typeof useBrandBook>) => React.ReactNode }) {
  const book = useBrandBook('ws', true)
  return <>{children(book)}</>
}

describe('slotColours', () => {
  it("places A47's seven colours in the five slots", () => {
    expect(slotColours(A47)).toEqual({ background: 'c2', text: 'c1', primary: 'c0', secondary: 'c3', accent: 'c4' })
  })

  it('keeps a dark brand colour out of the text slot', () => {
    const slots = slotColours([colour('a', 'Navy', '#0B2545', 'primary'), colour('b', 'Sky', '#8DA9C4', 'secondary')])
    expect(slots).toEqual({ primary: 'a', secondary: 'b' })
  })
})

describe('brand book suggestions', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('applies the five slots, ignores the rest, one decision at a time', async () => {
    stub(view(A47))
    render(<Harness>{(book) => <ColoursSuggestion book={book} />}</Harness>)
    const box = await screen.findByTestId('colours-suggestion')
    expect(within(box).getByText('Also in the book')).toBeTruthy()
    fireEvent.click(within(box).getByRole('button', { name: 'Use these 5' }))
    await waitFor(() => expect(patches).toHaveLength(7))
    expect(patches.slice(0, 5).map((p) => p.body)).toEqual([
      { action: 'accept', colourRole: 'primary' }, { action: 'accept', colourRole: 'secondary' }, { action: 'accept', colourRole: 'accent' },
      { action: 'accept', colourRole: 'background' }, { action: 'accept', colourRole: 'text' },
    ])
    expect(patches[0]!.url).toBe('/api/w/ws/brand-kit/brand-book/r1/values/c0')
    expect(patches.slice(5).map((p) => p.body)).toEqual([{ action: 'ignore' }, { action: 'ignore' }])
  })

  it("uses only the book's fonts we have, and says which we don't", async () => {
    stub(view(FONTS))
    const onApplied = vi.fn()
    render(<Harness>{(book) => <FontsSuggestion book={book} onApplied={onApplied} />}</Harness>)
    const box = await screen.findByTestId('fonts-suggestion')
    expect(within(box).getByText(/Not in our fonts/)).toBeTruthy()
    fireEvent.click(within(box).getByRole('button', { name: 'Use' }))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    expect(patches.map((p) => p.url)).toEqual(['/api/w/ws/brand-kit/brand-book/r1/values/f0'])
  })

  it('offers only matched heading and body fonts to the font picker', () => {
    expect(bookFontsOf(view(FONTS) as never)).toEqual([
      { readingId: 'r1', valueId: 'f0', role: 'heading', family: 'Fraunces', page: 12, fileUrl: '/book.pdf', usable: true },
      { readingId: 'r1', valueId: 'f1', role: 'body', family: 'Brand Grotesk', page: 12, fileUrl: '/book.pdf', usable: false },
    ])
  })

  it('shows logo rules with their page, never tone, and counts what is left to check', async () => {
    stub(view(LOGO))
    render(<Harness>{(book) => <><BrandBookRow workspaceId="ws" book={book} /><LogoRules book={book} /></>}</Harness>)
    const box = await screen.findByTestId('logo-suggestion')
    expect(within(box).getByText('Suggested')).toBeTruthy()
    expect(within(box).getByRole('link', { name: 'Open page 6 of the brand book' }).getAttribute('href')).toBe('/book.pdf#page=6')
    expect(screen.queryByText('Specifics over adjectives.')).toBeNull()
    expect(screen.getByTestId('brand-book-to-check').textContent).toBe('1 to check')
  })

  it('fills the five slots when a book read during the visit turns ready', async () => {
    const answers = [{ ...view([]), status: 'running' }, view(A47)]
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(answers.shift() ?? view(A47)), { status: 200 })))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let seen: ReturnType<typeof useBrandBook> | null = null
      render(<Harness>{(book) => { seen = book; return <ColoursSuggestion book={book} /> }}</Harness>)
      await waitFor(() => expect(seen!.view?.status).toBe('running'))
      await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
      await waitFor(() => expect(seen!.view?.status).toBe('ready'))
      expect(within(screen.getByTestId('colours-suggestion')).getByRole('button', { name: /Use these/ }).textContent).toBe('Use these 5')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a dropped connection on a decision does not lock the buttons', async () => {
    stub(view(FONTS))
    const get = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (init?.method === 'PATCH') throw new TypeError('Failed to fetch')
      return get(url as string, init)
    })
    let seen: ReturnType<typeof useBrandBook> | null = null
    render(<Harness>{(book) => { seen = book; return <FontsSuggestion book={book} onApplied={() => {}} /> }}</Harness>)
    fireEvent.click(await screen.findByRole('button', { name: 'Use' }))
    await waitFor(() => expect(seen!.busy).toBe(false))
    expect((screen.getByRole('button', { name: 'Use' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps showing a reading in progress when one check drops, and checks again', async () => {
    const running = { ...view([]), status: 'running' }
    let gets = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      gets += 1
      if (gets === 2) throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify(gets >= 3 ? view(LOGO) : running), { status: 200 })
    }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let seen: ReturnType<typeof useBrandBook> | null = null
      render(<Harness>{(book) => { seen = book; return null }}</Harness>)
      await waitFor(() => expect(seen!.view?.status).toBe('running'))
      await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
      expect(seen!.view?.status).toBe('running')
      await act(async () => { await vi.advanceTimersByTimeAsync(3100) })
      await waitFor(() => expect(seen!.view?.status).toBe('ready'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows nothing to anyone the route refuses', async () => {
    stub({ error: 'Only A47 staff can read brand books.' }, 403)
    const { container } = render(<Harness>{(book) => <BrandBookRow workspaceId="ws" book={book} />}</Harness>)
    // Wait until the refusal itself was handled (its answer read), not merely sent.
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await act(async () => { await vi.mocked(fetch).mock.results[0]!.value })
    expect(container.textContent).toBe('')
  })
})
