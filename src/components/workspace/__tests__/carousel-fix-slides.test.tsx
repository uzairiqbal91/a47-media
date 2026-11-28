/**
 * ENG-1849 — the "Fix slides" panel: several slides' words and pictures, one press, one repaint.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'

import { CarouselFixSlides, draftsAfterRemoval, slideFixes } from '../CarouselFixSlides'

vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn(async () => ({ ok: true, path: 'agent-chat-attachments/ws-1/photo.jpg', signedUrl: 'https://s/photo.jpg', name: 'photo.jpg', size: 10 })) }))

const SLIDES = [1, 2, 3, 4].map((position) => ({ position, headline: `Headline ${position}`, body: `Body ${position}.`, image: null }))
const HOLD = { slide_change_claim: { owner: 'fix-slides:1', expires_at: new Date(Date.now() + 5 * 60_000).toISOString() } }

let fetchMock: ReturnType<typeof vi.fn>
/** ENG-1936 step 6 — what GET …/video-stills answers (none unless a test sets them). */
let deckStills: Array<{ name: string; at: number; imageUrl: string; usedOn?: number[] }> = []
let noPicture: number[] = []
beforeEach(() => {
  deckStills = []
  noPicture = []
  fetchMock = vi.fn(async () => ({ ok: true, status: 202, json: async () => ({ painting: true, round: 'fix-slides:r1', slides: [2, 3] }) }))
  // The stills list is read on its own; `fetchMock` sees only the fixes sent.
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: unknown) => (String(url).endsWith('/video-stills') ? { ok: true, status: 200, json: async () => ({ stills: deckStills, noPicture }) } : (fetchMock as unknown as (u: string, i?: unknown) => unknown)(url, init))))
})
afterEach(() => vi.unstubAllGlobals())

function panel(over: Partial<Parameters<typeof CarouselFixSlides>[0]> = {}) {
  return <CarouselFixSlides contentId="piece-1" slides={SLIDES} selectedRenderMetadata={{}} selectedVariantId="v1" onRefresh={async () => undefined} defaultOpen {...over} />
}
const make = (view: ReturnType<typeof render>) => view.getByRole('button', { name: 'Paint these slides again' }) as HTMLButtonElement
const headline = (view: ReturnType<typeof render>, slide: number) => view.getByLabelText('Headline', { selector: `#fix-piece-1-${slide}-headline` }) as HTMLTextAreaElement

describe('slideFixes — only what differs from the slide as it is', () => {
  it('a changed headline, a body typed back to the same, a new picture', () => {
    expect(slideFixes(SLIDES, { 2: { headline: 'New', body: 'Body 2.' }, 3: { newPicture: true }, 4: { headline: 'Headline 4 ' } }))
      .toEqual([{ slide: 2, headline: 'New' }, { slide: 3, newPicture: true }])
  })
})

describe('ENG-1936 step 6 — a different still from the video', () => {
  it('slideFixes sends the chosen still as the slide\'s picture, never also a painted one', () => {
    expect(slideFixes(SLIDES, { 2: { still: 'still-725.jpg', newPicture: true } })).toEqual([{ slide: 2, still: 'still-725.jpg' }])
  })

  it('no stills for the deck: no still button', async () => {
    const view = render(panel())
    await waitFor(() => expect(view.getByTestId('fix-slides-summary')).toBeTruthy())
    expect(view.queryByTestId('fix-slide-2-choose-still')).toBeNull()
  })

  it('opens the video\'s stills for a slide; picking one sends it, alone, in the round', async () => {
    deckStills = [{ name: 'still-725.jpg', at: 725, imageUrl: 'https://s/725.jpg' }, { name: 'still-3723.jpg', at: 3723, imageUrl: 'https://s/3723.jpg' }]
    const view = render(panel())
    const open = await view.findByTestId('fix-slide-2-choose-still')
    fireEvent.click(open)
    fireEvent.click(view.getByRole('button', { name: 'Use the still at 1:02:03' }))
    expect(view.getByTestId('fix-slide-2-chosen').textContent).toBe('Chosen: still at 1:02:03')
    // The chosen still is shown as a picture beside the slide's own (Mobbin, 6 Nov).
    expect((view.getByAltText('The still at 1:02:03, chosen for slide 2') as HTMLImageElement).src).toBe('https://s/3723.jpg')
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('1 slide to fix: slide 2.')
    fireEvent.click(make(view))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ fixes: [{ slide: 2, still: 'still-3723.jpg' }] })
  })
})

describe('ENG-1936 step 6 — a slide whose design holds no picture', () => {
  it('is offered no still (staging, 6 Nov: slide 5\'s still could not be placed)', async () => {
    deckStills = [{ name: 'still-725.jpg', at: 725, imageUrl: 'https://s/725.jpg' }]
    noPicture = [4]
    const view = render(panel())
    await view.findByTestId('fix-slide-2-choose-still')
    expect(view.queryByTestId('fix-slide-4-choose-still')).toBeNull()
  })
})

describe('ENG-1936 step 6 — one still, one slide', () => {
  it('a still another slide shows, or another fix chose, cannot be picked; it says which slide', async () => {
    deckStills = [{ name: 'still-725.jpg', at: 725, imageUrl: 'https://s/725.jpg' }, { name: 'still-2440.jpg', at: 2440, imageUrl: 'https://s/2440.jpg', usedOn: [4] }, { name: 'still-3723.jpg', at: 3723, imageUrl: 'https://s/3723.jpg' }]
    const view = render(panel())
    fireEvent.click(await view.findByTestId('fix-slide-2-choose-still'))
    const taken = view.getByRole('button', { name: 'The still at 40:40 is on slide 4' }) as HTMLButtonElement
    expect(taken.disabled).toBe(true)
    expect(taken.textContent).toContain('On slide 4')
    fireEvent.click(view.getByRole('button', { name: 'Use the still at 12:05' }))
    fireEvent.click(view.getByTestId('fix-slide-3-choose-still'))
    expect((view.getByRole('button', { name: 'The still at 12:05 is on slide 2' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('ENG-1849 — the "Fix slides" panel', () => {
  it('every slide starts with its own words; nothing changed = nothing to send', () => {
    const view = render(panel())
    expect(headline(view, 2).value).toBe('Headline 2')
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('Nothing changed yet.')
    expect(make(view).disabled).toBe(true)
  })

  it('new words on slide 2 and a new picture on slide 3: ONE request with only those', async () => {
    const view = render(panel())
    fireEvent.change(headline(view, 2), { target: { value: 'Prices rose again' } })
    fireEvent.click(view.getAllByLabelText('Find a new picture for this slide')[2])
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('2 slides to fix: slides 2 and 3.')
    fireEvent.click(make(view))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/content-feed/piece-1/fix-slides')
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ fixes: [{ slide: 2, headline: 'Prices rose again' }, { slide: 3, newPicture: true }] })
  })

  it('more than three slides cannot be sent in one round', () => {
    const view = render(panel())
    for (const slide of [1, 2, 3, 4]) fireEvent.change(headline(view, slide), { target: { value: `New ${slide}` } })
    expect(view.getByText(/Up to 3 slides at a time/)).toBeTruthy()
    expect(make(view).disabled).toBe(true)
  })

  it('a refusal before painting is shown and the words stay to fix', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ error: 'Nothing was painted. The slide\'s new headline is 9 words; this slide holds at most 6. Shorten it and try again.' }) })
    const view = render(panel())
    fireEvent.change(headline(view, 2), { target: { value: 'one two three four five six seven eight nine' } })
    fireEvent.click(make(view))
    expect((await view.findByRole('alert')).textContent).toMatch(/holds at most 6/)
    expect(headline(view, 2).value).toBe('one two three four five six seven eight nine')
  })

  it('while painting, more fixes can be written but not sent; once made, the sent words clear and the new ones stay', async () => {
    const view = render(panel())
    fireEvent.change(headline(view, 2), { target: { value: 'Prices rose again' } })
    fireEvent.click(make(view))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    // The render is held: painting.
    view.rerender(panel({ selectedRenderMetadata: HOLD }))
    expect(view.getByTestId('fix-slides-painting')).toBeTruthy()
    expect(headline(view, 2).value).toBe('Prices rose again')
    fireEvent.change(headline(view, 4), { target: { value: 'Written meanwhile' } })
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('1 slide to fix: slide 4.')
    expect(view.getByTestId('fix-slides-wait')).toBeTruthy()
    expect(make(view).disabled).toBe(true)
    // Made: a new render is selected and slide 2 carries its new words.
    const made = SLIDES.map((slide) => slide.position === 2 ? { ...slide, headline: 'Prices rose again' } : slide)
    // Another render selected meanwhile (not this round's repaint) is not "made".
    view.rerender(panel({ selectedVariantId: 'v9', selectedRenderMetadata: {} }))
    expect(headline(view, 2).value).toBe('Prices rose again')
    view.rerender(panel({ slides: made, selectedVariantId: 'v2', selectedRenderMetadata: { repaint_of: { variant_id: 'v1', positions: [2] } } }))
    expect(view.queryByTestId('fix-slides-painting')).toBeNull()
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('1 slide to fix: slide 4.')
    expect(headline(view, 4).value).toBe('Written meanwhile')
    expect(make(view).disabled).toBe(false)
  })

  it('a paint that failed brings its words back with the reason', async () => {
    const view = render(panel())
    fireEvent.change(headline(view, 3), { target: { value: 'Try this' } })
    fireEvent.click(make(view))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    // Another round's failure is not this one's.
    view.rerender(panel({ selectedRenderMetadata: { slide_fix_result: { status: 'failed', round: 'fix-slides:other', slides: [3], message: 'Not mine.', at: new Date().toISOString() } } }))
    expect(view.queryByText('Not mine.')).toBeNull()
    view.rerender(panel({ selectedRenderMetadata: { slide_fix_result: { status: 'failed', round: 'fix-slides:r1', slides: [3], message: 'Slide 3 could not be painted. Nothing was changed: the carousel you had is still selected.', at: new Date().toISOString() } } }))
    expect((await view.findByRole('alert')).textContent).toMatch(/Slide 3 could not be painted/)
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('1 slide to fix: slide 3.')
    expect(make(view).disabled).toBe(false)
  })

  it('an emptied headline or body cannot be sent: words can be changed, not removed', () => {
    const view = render(panel())
    fireEvent.change(view.getByLabelText('Words under it', { selector: '#fix-piece-1-2-body' }), { target: { value: '  ' } })
    expect(view.getByText(/can be changed, not left empty/)).toBeTruthy()
    expect(make(view).disabled).toBe(true)
  })

  it('an old failure from before this round is not shown', () => {
    const view = render(panel({ selectedRenderMetadata: { slide_fix_result: { status: 'failed', slides: [3], message: 'Old failure.', at: '2026-10-01T00:00:00.000Z' } } }))
    expect(view.queryByText('Old failure.')).toBeNull()
  })
})

describe('ENG-2038 — a picture note and the reviewer\'s own photo', () => {
  it('slideFixes: a note asks for a new picture and carries the note; an upload is the picture, alone', () => {
    expect(slideFixes(SLIDES, { 2: { pictureNote: '  aerial view of the island  ' } })).toEqual([{ slide: 2, newPicture: true, pictureNote: 'aerial view of the island' }])
    expect(slideFixes(SLIDES, { 3: { upload: { path: 'agent-chat-attachments/ws-1/a.jpg', previewUrl: 'https://s/a.jpg', name: 'a.jpg' }, newPicture: true, pictureNote: 'x' } }))
      .toEqual([{ slide: 3, upload: 'agent-chat-attachments/ws-1/a.jpg' }])
  })

  it('typing a note ticks the new picture and sends it', async () => {
    const view = render(panel())
    fireEvent.change(view.getByTestId('fix-slide-2-picture-note'), { target: { value: 'luxury villa by the sea' } })
    expect((view.getAllByLabelText('Find a new picture for this slide')[1] as HTMLInputElement).checked).toBe(true)
    fireEvent.click(make(view))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ fixes: [{ slide: 2, newPicture: true, pictureNote: 'luxury villa by the sea' }] })
  })

  it('attaching a photo uploads it to the workspace and sends its path', async () => {
    const view = render(panel({ workspaceId: 'ws-1' }))
    const input = view.getByTestId('fix-slide-3-attach').querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'photo.jpg', { type: 'image/jpeg' })] } })
    expect(await view.findByAltText('Your photo for slide 3')).toBeTruthy()
    fireEvent.click(make(view))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ fixes: [{ slide: 3, upload: 'agent-chat-attachments/ws-1/photo.jpg' }] })
  })

  it('no workspace: no attach button', () => {
    const view = render(panel())
    expect(view.queryByTestId('fix-slide-2-attach')).toBeNull()
  })
})

describe('ENG-2040 — remove a slide, and a note for the whole post', () => {
  it('the cover has no remove button; the others do', () => {
    const view = render(panel())
    expect(view.queryByTestId('fix-slide-1-remove')).toBeNull()
    expect(view.getByTestId('fix-slide-2-remove')).toBeTruthy()
  })

  it('removing sends only the removal, not counted as a repaint, and keeps two slides', async () => {
    fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ removed: [3], slideCount: 3 }) }))
    const view = render(panel())
    fireEvent.change(headline(view, 3), { target: { value: 'Changed' } })
    fireEvent.click(view.getByTestId('fix-slide-3-remove'))
    fireEvent.click(view.getByTestId('fix-slide-2-remove'))
    // Two removed of four: two are left, so no further slide can be removed.
    expect(view.queryByTestId('fix-slide-4-remove')).toBeNull()
    expect(view.getByTestId('fix-slides-summary').textContent).toBe('2 slides to remove: slides 2 and 3.')
    fireEvent.click(view.getByRole('button', { name: 'Remove these slides' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ fixes: [{ slide: 2, remove: true }, { slide: 3, remove: true }] })
  })

  it('draftsAfterRemoval renumbers the drafts and drops the removed', () => {
    expect(draftsAfterRemoval({ 2: { remove: true }, 3: { headline: 'a' }, 4: { newPicture: true } }, [2])).toEqual({ 2: { headline: 'a' }, 3: { newPicture: true } })
  })

  it('a note for the whole post is sent on its own', async () => {
    fetchMock = vi.fn(async () => ({ ok: true, status: 202, json: async () => ({ started: true }) }))
    const view = render(panel())
    fireEvent.change(view.getByLabelText('Note for the whole post'), { target: { value: 'Make it shorter' } })
    fireEvent.click(view.getByRole('button', { name: 'Send note' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/content-feed/piece-1/whole-note')
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ note: 'Make it shorter' })
    expect(await view.findByText(/being fixed from your note/)).toBeTruthy()
  })
})

describe('ENG-2447 — a one-tap swap to a runner-up photo', () => {
  it('slideFixes sends the swap as the slide\'s picture, never also a painted one', () => {
    expect(slideFixes(SLIDES, { 2: { swapTo: 'visual-search-image-4', newPicture: true } })).toEqual([{ slide: 2, swapTo: 'visual-search-image-4' }])
  })
})
