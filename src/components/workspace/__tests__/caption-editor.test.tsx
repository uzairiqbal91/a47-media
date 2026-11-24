/**
 * ENG-2325 — editing a carousel's caption on the piece view: who sees it, Save, "Save and approve" on a
 * desktop and on a phone, warnings, limits, the lines added at posting, and a caption changed meanwhile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'

import { ContentDetailPanel } from '../ContentDetailPanel'
import { setPhone } from './fixtures/viewport'

vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))
configure({ asyncUtilTimeout: 5000 })

type Json = Record<string, unknown>
const calls: Array<{ url: string; method: string; body: Json | null }> = []
let detail: Json
let saveResponse: { status: number; body: Json }
let rules: Json

function payload(over: Json = {}): Json {
  return {
    id: 'co-1', title: 'A carousel', summary: '', formatName: 'Carousel', formatCategory: 'carousel',
    reviewStatus: 'pending_review', rejectionReason: null, content: 'CAROUSEL_FORMAT',
    carouselCopy: { caption: 'Old caption.', slides: [{ content: { headline: 'One' } }] },
    carouselQa: null, generatedImageUrls: [], renderVariants: [], heroImage: null, audioFile: null,
    videoUrl: null, videoStatus: null, publishOptions: [], socialConnections: [], socialPosts: [],
    createdAt: '2026-11-24T09:00:00Z', guidelineVerdict: null,
    ...over,
  }
}

function mount(over: Json = {}, props: Json = {}) {
  detail = payload(over)
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) as Json : null })
    if (url.endsWith('/detail')) return new Response(JSON.stringify(detail), { status: 200 })
    if (url.endsWith('/caption') && method === 'POST') return new Response(JSON.stringify(saveResponse.body), { status: saveResponse.status })
    if (url.endsWith('/caption')) return new Response(JSON.stringify({ rules }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  }))
  return render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} {...props} />)
}

const posted = (suffix: string) => calls.filter((call) => call.method === 'POST' && call.url.endsWith(suffix))
const editButton = () => screen.queryByRole('button', { name: 'Edit caption' })

async function openEditor() {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit caption' }))
  return screen.getByRole('textbox', { name: 'Caption' })
}

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  rules = { bans: [], wordsToAvoid: [] }
  saveResponse = { status: 200, body: { caption: 'New caption.', reviewStatus: 'pending_review', disclaimerKept: false } }
  setPhone(false)
})
afterEach(() => {
  setPhone(false)
  vi.unstubAllGlobals()
})

describe('who sees Edit', () => {
  it.each(['draft', 'pending_review', 'approved'])('staff, on a %s piece; the old "when you publish" line is gone', async (reviewStatus) => {
    mount({ reviewStatus })
    expect(await screen.findByText('Old caption.')).toBeInTheDocument()
    expect(editButton()).toBeInTheDocument()
    expect(screen.queryByText('You can edit this caption when you publish.')).toBeNull()
  })

  it.each([
    ['an invited client', {}, { viewOnly: true }],
    ['someone who cannot review', {}, { canReview: false }],
    ['a published piece', { reviewStatus: 'published' }, {}],
    ['a rejected piece', { reviewStatus: 'rejected' }, {}],
    ['a posted piece', { reviewStatus: 'approved', socialPosts: [{ status: 'completed' }] }, {}],
    ['a regulated piece whose post failed', { reviewStatus: 'approved', regulated: true, compliancePieceStatus: 'publish_failed', socialPosts: [{ status: 'failed' }] }, {}],
    ['a piece being posted', { reviewStatus: 'approved', socialPosts: [{ status: 'uploading' }] }, {}],
  ])('not for %s', async (_who, over, props) => {
    mount(over as Json, props as Json)
    expect(await screen.findByText('Old caption.')).toBeInTheDocument()
    expect(editButton()).toBeNull()
  })

  it('a post that failed does not lock it; a piece with no caption can get one', async () => {
    mount({ reviewStatus: 'approved', socialPosts: [{ status: 'failed' }], carouselCopy: { slides: [{ content: { headline: 'One' } }] } })
    expect(await screen.findByText('No caption yet.')).toBeInTheDocument()
    expect(await openEditor()).toHaveValue('')
  })
})

describe('editing', () => {
  it('saves over the caption it opened with, shows it, and keeps the piece approved', async () => {
    saveResponse.body.reviewStatus = 'approved'
    const onReviewChanged = vi.fn()
    mount({ reviewStatus: 'approved' }, { onReviewChanged })
    const box = await openEditor()
    expect(box).toHaveValue('Old caption.')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.change(box, { target: { value: 'New caption.' } })
    expect(screen.getByText('12 / 2,200 characters · 0 / 30 hashtags')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Caption' })).toBeNull())
    expect(screen.getByText('New caption.')).toBeInTheDocument()
    expect(posted('/caption')).toEqual([expect.objectContaining({ url: '/api/content-feed/co-1/caption', body: { caption: 'New caption.', baseCaption: 'Old caption.' } })])
    expect(onReviewChanged).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Caption saved.')
    expect(posted('/review')).toEqual([])
  })

  it('Cancel saves nothing and forgets the edit', async () => {
    mount()
    fireEvent.change(await openEditor(), { target: { value: 'Unwanted.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Old caption.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(await openEditor()).toHaveValue('Old caption.')
    expect(posted('/caption')).toEqual([])
  })

  it('shows the lines added at posting locked, outside the text', async () => {
    mount({ photoCredits: ['Photo: hapakenya.com', 'Some images are AI-generated.'] })
    const box = await openEditor()
    expect(box).toHaveValue('Old caption.')
    expect(screen.getByText('Added when it posts')).toBeInTheDocument()
    expect(screen.getByTestId('caption-photo-credits').textContent).toBe('Photo: hapakenya.com\nSome images are AI-generated.')
    fireEvent.change(box, { target: { value: 'x'.repeat(2180) } })
    expect(screen.getByText(/With the lines added when it posts this is/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('warns with the brand rules and never blocks; blocks what Instagram refuses', async () => {
    rules = { bans: ['exclamation_marks'], wordsToAvoid: ['Guaranteed'] }
    mount()
    const box = await openEditor()
    fireEvent.change(box, { target: { value: 'Guaranteed!' } })
    const list = await screen.findByRole('list', { name: 'Brand rules' })
    expect(within(list).getByText("This brand's lessons say no exclamation marks in captions.")).toBeInTheDocument()
    expect(within(list).getByText('This brand avoids "Guaranteed".')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

    fireEvent.change(box, { target: { value: 'x'.repeat(2201) } })
    expect(screen.getByRole('alert')).toHaveTextContent("1 characters over Instagram's 2,200")
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.change(box, { target: { value: Array.from({ length: 31 }, (_, i) => `#tag${i}x`).join(' ') } })
    expect(screen.getByRole('alert')).toHaveTextContent('31 hashtags')
    fireEvent.change(box, { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('a caption changed meanwhile: says so, keeps the typed words, and offers the saved ones', async () => {
    saveResponse = { status: 409, body: { error: 'The caption changed since you opened it. Nothing was saved.', code: 'caption_changed', caption: 'Their caption.' } }
    mount()
    const box = await openEditor()
    fireEvent.change(box, { target: { value: 'Mine.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The caption changed since you opened it. Nothing was saved.')).toBeInTheDocument()
    expect(box).toHaveValue('Mine.')
    expect(screen.getByText('Their caption.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start from this one' }))
    expect(box).toHaveValue('Their caption.')
    saveResponse = { status: 200, body: { caption: 'Their caption, better.', reviewStatus: 'pending_review' } }
    fireEvent.change(box, { target: { value: 'Their caption, better.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posted('/caption')).toHaveLength(2))
    expect(posted('/caption')[1]!.body).toEqual({ caption: 'Their caption, better.', baseCaption: 'Their caption.' })
  })

  it('a regulated client: the piece goes back to review, here and in the feed, and the kept disclaimer is said', async () => {
    saveResponse.body = { caption: 'New caption.\nCapital at risk.', reviewStatus: 'draft', disclaimerKept: true }
    const onReviewChanged = vi.fn()
    mount({ reviewStatus: 'approved', regulated: true }, { onReviewChanged })
    fireEvent.change(await openEditor(), { target: { value: 'New caption.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onReviewChanged).toHaveBeenCalledWith('co-1', 'draft'))
    expect(toast.message).toHaveBeenCalledWith('The required disclaimer was kept in the caption.')
    expect(toast.message).toHaveBeenCalledWith('This client’s posts go back to review after an edit.')
  })

  it('a figure the sources do not hold is said, never blocks the save, and the piece stays approved', async () => {
    saveResponse.body = { caption: 'New caption.', reviewStatus: 'approved', unbackedNumbers: ['91%'] }
    const onReviewChanged = vi.fn()
    mount({ reviewStatus: 'approved' }, { onReviewChanged })
    fireEvent.change(await openEditor(), { target: { value: 'New caption.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(toast.message).toHaveBeenCalledWith('Not in its sources: "91%". The daily routine will not post the piece until a person approves it with that.'))
    expect(screen.queryByRole('textbox', { name: 'Caption' })).toBeNull()
    expect(onReviewChanged).not.toHaveBeenCalled()
  })

  it('leaving with an unsaved caption asks first', async () => {
    const onClose = vi.fn()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mount({}, { onClose })
    fireEvent.change(await openEditor(), { target: { value: 'Unsaved.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back to feed' }))
    expect(confirm).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    confirm.mockRestore()
  })
})

describe('a draft is never lost silently', () => {
  const painting = { renderRun: { inFlight: true, rowAgeMs: 60_000 } }

  async function poll() {
    const before = calls.filter((call) => call.url.endsWith('/detail')).length
    for (let step = 0; step < 6 && calls.filter((call) => call.url.endsWith('/detail')).length === before; step += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    }
    expect(calls.filter((call) => call.url.endsWith('/detail')).length).toBeGreaterThan(before)
  }

  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }) })
  afterEach(() => { vi.useRealTimers() })

  it('the panel refreshing while slides are painted keeps the typed words, and the caption they were typed over', async () => {
    mount(painting)
    const box = await openEditor()
    fireEvent.change(box, { target: { value: 'Half typed' } })
    detail = payload({ ...painting, carouselCopy: { caption: 'Someone else saved this.', slides: [{ content: { headline: 'Painted' } }] } })
    await poll()
    expect(screen.getByRole('textbox', { name: 'Caption' })).toHaveValue('Half typed')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posted('/caption')).toHaveLength(1))
    expect(posted('/caption')[0]!.body).toEqual({ caption: 'Half typed', baseCaption: 'Old caption.' })
  })

  it.each([['published', {}], ['rejected', {}], ['approved', { socialPosts: [{ status: 'uploading' }] }]] as const)('the piece became uneditable (%s): the typed words stay to copy, and there is nothing to save', async (reviewStatus, over) => {
    mount(painting)
    fireEvent.change(await openEditor(), { target: { value: 'Half typed' } })
    detail = payload({ ...painting, ...over, reviewStatus })
    await poll()
    const kept = await screen.findByRole('textbox', { name: /can no longer be edited/ })
    expect(kept).toHaveValue('Half typed')
    expect(kept).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save and approve' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it.each([['desktop', false], ['phone', true]] as const)('Reject asks first, as Back does (%s)', async (_name, phone) => {
    setPhone(phone)
    const onRequestReject = vi.fn()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mount({}, { onRequestReject })
    fireEvent.change(await openEditor(), { target: { value: 'Half typed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(confirm).toHaveBeenCalledWith('Discard your unsaved edits?')
    expect(onRequestReject).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(onRequestReject).toHaveBeenCalledWith('co-1')
    confirm.mockRestore()
  })

  it.each([['desktop', false], ['phone', true]] as const)('the compliance link asks first (%s)', async (_name, phone) => {
    setPhone(phone)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mount({ regulated: true })
    fireEvent.change(await openEditor(), { target: { value: 'Half typed' } })
    expect(fireEvent.click(screen.getByRole('link', { name: 'Open compliance approvals' }))).toBe(false)
    expect(confirm).toHaveBeenCalledWith('Discard your unsaved edits?')
    confirm.mockRestore()
  })
})

describe.each([['desktop', false], ['phone', true]] as const)('Save and approve (%s)', (_name, phone) => {
  beforeEach(() => setPhone(phone))

  it('reads Approve until the caption is edited, then saves first and approves after', async () => {
    const onReviewChanged = vi.fn()
    mount({}, { onReviewChanged })
    const box = await openEditor()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'New caption.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and approve' }))
    await waitFor(() => expect(onReviewChanged).toHaveBeenCalledWith('co-1', 'approved'))
    const order = calls.filter((call) => call.method === 'POST').map((call) => call.url)
    expect(order).toEqual(['/api/content-feed/co-1/caption', '/api/content-feed/co-1/review'])
    expect(screen.getByText('New caption.')).toBeInTheDocument()
  })

  it('a failed save approves nothing and says why', async () => {
    saveResponse = { status: 409, body: { error: 'The caption changed since you opened it. Nothing was saved.', code: 'caption_changed', caption: 'Theirs.' } }
    const onReviewChanged = vi.fn()
    mount({}, { onReviewChanged })
    fireEvent.change(await openEditor(), { target: { value: 'New caption.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and approve' }))
    await waitFor(() => expect(posted('/caption')).toHaveLength(1))
    if (phone) expect((await screen.findAllByText('The caption changed since you opened it. Nothing was saved.')).length).toBeGreaterThan(1)
    else await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The caption changed since you opened it. Nothing was saved.'))
    expect(posted('/review')).toEqual([])
    expect(onReviewChanged).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Caption' })).toHaveValue('New caption.')
  })

  it('a retried save that had landed (same words already saved) goes on to approve', async () => {
    // The server's answer for a save whose first answer was lost: the words are saved.
    saveResponse = { status: 200, body: { caption: 'New caption.', reviewStatus: 'pending_review', disclaimerKept: false } }
    mount()
    fireEvent.change(await openEditor(), { target: { value: 'New caption.' } })
    const failing = globalThis.fetch as unknown as ReturnType<typeof vi.fn>
    const answer = failing.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
    failing.mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => { await answer(input, init); throw new TypeError('network') })
    fireEvent.click(screen.getByRole('button', { name: 'Save and approve' }))
    await waitFor(() => expect(screen.getAllByText(/Could not save the caption/).length).toBeGreaterThan(0))
    expect(posted('/review')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Save and approve' }))
    await waitFor(() => expect(posted('/review')).toHaveLength(1))
    expect(posted('/caption').map((call) => call.body)).toEqual([
      { caption: 'New caption.', baseCaption: 'Old caption.' },
      { caption: 'New caption.', baseCaption: 'Old caption.' },
    ])
  })

  it('pressed twice, or Save pressed with it: one save, one approval', async () => {
    mount()
    fireEvent.change(await openEditor(), { target: { value: 'New caption.' } })
    const approve = screen.getByRole('button', { name: 'Save and approve' })
    const save = screen.getByRole('button', { name: 'Save' })
    for (const button of [save, save, approve, approve]) fireEvent.click(button)
    await waitFor(() => expect(posted('/review')).not.toHaveLength(0))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Caption' })).toBeNull())
    expect(posted('/caption')).toHaveLength(1)
    expect(posted('/review')).toHaveLength(1)
  })

  it('a caption Instagram would refuse is never sent, and nothing is approved', async () => {
    mount()
    fireEvent.change(await openEditor(), { target: { value: 'x'.repeat(2201) } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and approve' }))
    await waitFor(() => expect(screen.getAllByText(/1 characters over Instagram/).length).toBeGreaterThan(0))
    expect(calls.filter((call) => call.method === 'POST')).toEqual([])
  })
})
