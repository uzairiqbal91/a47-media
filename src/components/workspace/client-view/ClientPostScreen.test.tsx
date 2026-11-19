import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { routerMockState, routerPush } from '../__tests__/fixtures/router-mock'

vi.mock('next/navigation', async () => (await import('../__tests__/fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const view = { canReview: true }
const refreshCounts = vi.fn()
vi.mock('./ClientViewProvider', () => ({
  useClientView: () => ({ workspaceId: 'ws-1', workspaceName: 'Pandan Lane', canReview: view.canReview, refreshCounts }),
}))

import { toast } from 'sonner'
import { ClientPostScreen, postMedia } from './ClientPostScreen'

const SLOT = new Date(2026, 9, 13, 9, 0).toISOString() // Tue 13 Oct, 9:00 local

function detail(over: Record<string, unknown> = {}) {
  return {
    id: 'piece-1',
    title: 'Cans are here',
    reviewStatus: 'pending_review',
    rejectionReason: null,
    content: { title: 'x' },
    regulated: false,
    defaultText: 'Cold brew, now in cans.',
    generatedImageUrls: [],
    heroImage: null,
    videoUrl: null,
    renderVariants: [
      { isSelected: true, imageUrls: ['a.png', 'b.png'], renderMetadata: { width: 1080, height: 1350 } },
    ],
    socialConnections: [{ platform: 'instagram', connected: true, platform_username: 'pandanlane' }],
    sources: [{ name: 'straitstimes.com', url: 'https://straitstimes.com/a', title: 'Cold brew boom' }],
    ...over,
  }
}

interface Route {
  detail?: { status: number; body: unknown }
  calendar?: { status: number; body: unknown }
  review?: { status: number; body: unknown }
  feedback?: { status: number; body: unknown }
}

const fetchMock = vi.fn()
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function routes(r: Route) {
  fetchMock.mockImplementation(async (input: string) => {
    if (input.includes('/detail')) return json(r.detail?.body ?? detail(), r.detail?.status ?? 200)
    if (input.includes('/calendar')) {
      return json(r.calendar?.body ?? { entries: [{ contentOutputId: 'piece-1', at: SLOT, status: 'awaiting' }] }, r.calendar?.status ?? 200)
    }
    if (input.includes('/review')) return json(r.review?.body ?? { contentOutput: {} }, r.review?.status ?? 200)
    if (input.includes('/feedback')) {
      return json(r.feedback?.body ?? { conversationId: null, running: false, messages: [] }, r.feedback?.status ?? 200)
    }
    return json({}, 404)
  })
}

function reviewCalls() {
  return fetchMock.mock.calls.filter(([url]) => String(url).includes('/review'))
}

beforeEach(() => {
  view.canReview = true
  routerMockState.reset('/w/ws-1/approvals/piece-1')
  fetchMock.mockReset()
  vi.mocked(toast.success).mockReset()
  vi.mocked(toast.error).mockReset()
  refreshCounts.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ClientPostScreen', () => {
  it('shows the post, its slot, where it goes and what it is based on', async () => {
    routes({})
    render(<ClientPostScreen pieceId="piece-1" />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Cans are here' })).toBeInTheDocument()
    expect(await screen.findByText('Tue 13 Oct, 9:00')).toBeInTheDocument()
    expect(screen.getByText('Instagram feed · @pandanlane')).toBeInTheDocument()
    const source = screen.getByRole('link', { name: /Cold brew boom/ })
    expect(source).toHaveAttribute('href', 'https://straitstimes.com/a')
    expect(source).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText('1/2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Awaiting your approval/ })).toHaveAttribute('href', '/w/ws-1/approvals')
    const where = screen.getByText('Where')
    const versions = screen.getByText(/Versions/)
    const when = screen.getByText('When')
    expect(where.compareDocumentPosition(versions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(versions.compareDocumentPosition(when) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Read-only caption in this PR (Fish): no Edit button.
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument()
  })

  it('starts the carousel at slide 1 when another version is opened', async () => {
    routes({
      detail: {
        status: 200,
        body: detail({
          renderVariants: [
            { id: 'v1', isSelected: false, imageUrls: ['old-1.png', 'old-2.png'], renderMetadata: { width: 1080, height: 1350 } },
            { id: 'v2', isSelected: true, imageUrls: ['new-1.png', 'new-2.png'], renderMetadata: { width: 1080, height: 1350 } },
          ],
          contentLog: [
            { version: 1, generatedAt: '2026-10-19T06:15:00.000Z', createdBy: 'Uzair', createdByKind: 'staff', rejection: null, changed: null, variantId: 'v1' },
            { version: 2, generatedAt: '2026-10-19T06:54:00.000Z', createdBy: 'Uzair', createdByKind: 'staff', rejection: null, changed: 'Redid slide 1.', variantId: 'v2', previousVersion: 1 },
          ],
        }),
      },
    })
    render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByRole('img', { name: 'Slide 1 of 2: Cans are here' })).toHaveAttribute('src', 'new-1.png')
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(screen.getByText('2/2')).toBeInTheDocument()

    const openV1 = screen.getAllByRole('link', { name: 'Open this version' }).find((link) => link.getAttribute('href')?.includes('variant=v1'))
    expect(openV1?.getAttribute('href')).toEqual(expect.stringContaining('variant=v1'))
    act(() => {
      routerPush(openV1!.getAttribute('href')!)
    })

    expect(await screen.findByRole('img', { name: 'Slide 1 of 2: Cans are here' })).toHaveAttribute('src', 'old-1.png')
    expect(screen.getByText('1/2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Previous slide' })).not.toBeInTheDocument()
  })

  it('degrades to "Not scheduled yet" when the calendar fails', async () => {
    routes({ calendar: { status: 500, body: { error: 'boom' } } })
    render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByText('Not scheduled yet')).toBeInTheDocument()
  })

  it('goes back to the calendar when opened from it', async () => {
    routerMockState.reset('/w/ws-1/approvals/piece-1')
    routerPush('/w/ws-1/approvals/piece-1?from=calendar')
    routes({})
    render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByRole('link', { name: /Calendar/ })).toHaveAttribute('href', '/w/ws-1/calendar')
  })

  it('approves: posts the action, refreshes the counts and goes back', async () => {
    routes({})
    render(<ClientPostScreen pieceId="piece-1" />)
    await screen.findByText('Tue 13 Oct, 9:00')
    routerPush.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/w/ws-1/approvals'))
    const [url, init] = reviewCalls()[0]
    expect(url).toBe('/api/content-feed/piece-1/review')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ action: 'approve' })
    expect(toast.success).toHaveBeenCalledWith('Approved. It posts Tue 13 Oct, 9:00.')
    expect(refreshCounts).toHaveBeenCalled()
  })

  it.each([
    [409, { error: 'x', code: 'pictures_pending' }, /pictures for this post are still being made/],
    [422, { error: 'x', code: 'carousel_qa_required' }, /slides are still being checked/],
    [403, { error: 'This is a regulated workspace — content must be approved through the compliance gate.' }, /compliance review/],
    [503, { error: 'access_check_unavailable' }, /Try again in a moment/],
    [404, { error: 'Content output not found' }, /couldn't find this post/],
  ])('a %i on approve shows plain copy and stays on the post', async (status, body, copy) => {
    routes({ review: { status, body } })
    render(<ClientPostScreen pieceId="piece-1" />)
    await screen.findByRole('heading', { level: 1 })
    routerPush.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(vi.mocked(toast.error).mock.calls[0][0]).toMatch(copy)
    expect(routerPush).not.toHaveBeenCalled()
    expect(refreshCounts).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
  })

  it('request changes is blocked until there is a comment, then sends a reject with the reason', async () => {
    routes({})
    render(<ClientPostScreen pieceId="piece-1" />)
    await screen.findByRole('heading', { level: 1 })
    routerPush.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
    expect(screen.getByRole('dialog', { name: 'What should change?' })).toBeInTheDocument()

    const send = screen.getByRole('button', { name: 'Send to your editor-in-chief' })
    fireEvent.click(send)
    expect(screen.getByRole('alert')).toHaveTextContent('Tell your editor-in-chief what to change. A few words is enough.')
    expect(reviewCalls()).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Too long' }))
    const field = screen.getByLabelText(/Your comment/)
    expect(field).toHaveValue('This is too long: ')
    fireEvent.click(send)
    expect(reviewCalls()).toHaveLength(0)

    fireEvent.change(field, { target: { value: 'This is too long: cut the last line' } })
    fireEvent.click(send)

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your editor-in-chief is reworking this' })).toBeInTheDocument())
    expect(routerPush).not.toHaveBeenCalled()
    expect(JSON.parse(reviewCalls()[0][1].body)).toEqual({
      action: 'reject',
      rejection_reason: 'This is too long: cut the last line',
    })
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/reworking it/))
    expect(refreshCounts).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Request changes' })).not.toBeInTheDocument()
  })

  it('shows the staff run as a view-only transcript, including a tool call', async () => {
    routes({
      detail: {
        status: 200,
        body: detail({
          reviewStatus: 'rejected',
          rejectionReason: 'Cut the last line',
          contentLog: [{
            version: 1,
            generatedAt: '2026-10-13T09:00:00.000Z',
            createdBy: 'The agent',
            createdByKind: 'agent',
            rejection: { issue: null, feedback: 'Cut the last line' },
            changed: null,
          }],
        }),
      },
      feedback: {
        status: 200,
        body: {
          conversationId: '11111111-1111-4111-8111-111111111111',
          running: false,
          messages: [
            { id: 'u1', role: 'user', messageType: 'text', content: 'Cut the last line', senderName: 'Uzair', isOwn: false },
            {
              id: 't1',
              role: 'agent',
              messageType: 'tool_call',
              content: 'research_topic: Done',
              metadata: { toolName: 'research_topic', toolCallId: 'c1', done: true },
            },
            { id: 'a1', role: 'agent', messageType: 'text', content: 'Updated the piece.' },
          ],
        },
      },
    })
    render(<ClientPostScreen pieceId="piece-1" />)
    const feedback = await screen.findByRole('region', { name: 'Your request' })
    expect(within(feedback).getByRole('heading', { name: 'Your request' })).toBeInTheDocument()
    expect(await within(feedback).findByText('Researching the topic')).toBeInTheDocument()
    expect(within(feedback).getByText('You')).toBeInTheDocument()
    expect(within(feedback).queryByText('Uzair')).not.toBeInTheDocument()
    expect(within(feedback).getByText('Updated the piece.')).toBeInTheDocument()
    expect(within(feedback).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(feedback).queryByRole('button', { name: /send/i })).not.toBeInTheDocument()
  })

  it('says the editor stopped the request when staff pressed Stop', async () => {
    routes({
      detail: { status: 200, body: detail({ reviewStatus: 'rejected', rejectionReason: 'Cut the last line' }) },
      feedback: {
        status: 200,
        body: {
          conversationId: '11111111-1111-4111-8111-111111111111',
          running: false,
          messages: [
            { id: 'a1', role: 'agent', messageType: 'text', content: 'You stopped this request, so I won\'t do any more on it.' },
          ],
        },
      },
    })
    render(<ClientPostScreen pieceId="piece-1" />)
    const feedback = await screen.findByRole('region', { name: 'Your request' })
    expect(await within(feedback).findByText('Your editor-in-chief stopped this request, so nothing more will be done on it.')).toBeInTheDocument()
    expect(within(feedback).queryByText(/You stopped this request/)).not.toBeInTheDocument()
  })

  it('a paid-render storyboard offers Request changes but not Approve', async () => {
    routes({ detail: { status: 200, body: detail({ content: { kind: 'agent_video_storyboard' } }) } })
    render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByRole('button', { name: 'Request changes' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  it.each([
    ['a regulated workspace', () => detail({ regulated: true })],
    ['an approved post', () => detail({ reviewStatus: 'approved' })],
  ])('offers no decision on %s', async (_label, make) => {
    routes({ detail: { status: 200, body: make() } })
    render(<ClientPostScreen pieceId="piece-1" />)
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Request changes' })).not.toBeInTheDocument()
  })

  it('offers no decision to someone who cannot review', async () => {
    view.canReview = false
    routes({})
    render(<ClientPostScreen pieceId="piece-1" />)
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Request changes' })).not.toBeInTheDocument()
  })

  it('shows who made each version and why a version was rejected', async () => {
    routes({
      detail: {
        status: 200,
        body: detail({
          contentLog: [
            {
              version: 1,
              generatedAt: '2026-10-13T09:00:00.000Z',
              createdBy: 'The agent',
              createdByKind: 'agent',
              rejection: { issue: 'Too long', feedback: 'Cut the last line' },
              changed: null,
              nextVersion: 2,
            },
            {
              version: 2,
              generatedAt: '2026-10-14T09:00:00.000Z',
              createdBy: 'Ada',
              createdByKind: 'staff',
              rejection: null,
              changed: 'Cut the last line.',
              previousVersion: 1,
            },
          ],
        }),
      },
    })
    render(<ClientPostScreen pieceId="piece-1" />)

    const items = await screen.findAllByRole('listitem')
    const logItems = items.filter((item) => item.closest('[aria-label="Content log"]'))
    expect(logItems).toHaveLength(2)
    expect(logItems[0]).toHaveTextContent('v1')
    expect(logItems[0]).toHaveTextContent('The agent')
    expect(logItems[0]).toHaveTextContent('Changes requested: Too long')
    expect(logItems[0]).toHaveTextContent('Feedback: Cut the last line')
    expect(logItems[1]).toHaveTextContent('v2')
    expect(logItems[1]).toHaveTextContent('Ada (staff)')
    expect(logItems[1]).toHaveTextContent('What changed: Cut the last line.')
    expect(logItems[1]).not.toHaveTextContent('Changes requested')
  })

  it('shows a post with changes requested as being reworked, quoting the request', async () => {
    routes({ detail: { status: 200, body: detail({ reviewStatus: 'rejected', rejectionReason: 'Show the can, not a glass' }) } })
    render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByRole('heading', { name: 'Your editor-in-chief is reworking this' })).toBeInTheDocument()
    expect(screen.getByText(/You asked: .Show the can, not a glass./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })

  it('says a missing post is not found, and offers a retry on other failures', async () => {
    routes({ detail: { status: 404, body: { error: 'Content not found' } } })
    const { unmount } = render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByText("We couldn't find this post")).toBeInTheDocument()
    unmount()

    routes({ detail: { status: 500, body: { error: 'boom' } } })
    render(<ClientPostScreen pieceId="piece-1" />)
    expect(await screen.findByText("We couldn't load this post")).toBeInTheDocument()
    routes({})
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Cans are here' })).toBeInTheDocument()
  })
})

describe('postMedia frame', () => {
  const slides = ['https://cdn.example/1.png', 'https://cdn.example/2.png']

  it('uses 1080 / 1350 when a multi-image piece saved no canvas, and 1080 / 1440 when the cut was 1440', () => {
    expect(postMedia({
      renderVariants: [],
      generatedImageUrls: slides,
      heroImage: null,
      content: { kind: 'video_carousel' },
    }).aspectRatio).toBe('1080 / 1350')
    expect(postMedia({
      renderVariants: [{ isSelected: true, imageUrls: slides, renderMetadata: { renderer: 'html_css', legacy: true } }],
      generatedImageUrls: slides,
      heroImage: null,
      content: { kind: 'video_carousel', carousel_frame_height: 1350 },
    }).aspectRatio).toBe('1080 / 1350')
    expect(postMedia({
      renderVariants: [{ isSelected: true, imageUrls: slides, renderMetadata: { renderer: 'html_css', legacy: true } }],
      generatedImageUrls: slides,
      heroImage: null,
      content: { kind: 'video_carousel', carousel_frame_height: 1440 },
    }).aspectRatio).toBe('1080 / 1440')
    expect(postMedia({
      renderVariants: [],
      generatedImageUrls: slides,
      heroImage: null,
      content: { carousel_frame_height: 1438 },
    }).aspectRatio).toBe('1080 / 1440')
  })

  it('keeps a saved variant canvas, and a single picture stays square', () => {
    expect(postMedia({
      renderVariants: [{ isSelected: true, imageUrls: slides, renderMetadata: { width: 1080, height: 1350 } }],
      generatedImageUrls: slides,
      heroImage: null,
      content: { carousel_frame_height: 1440 },
    }).aspectRatio).toBe('1080 / 1350')
    expect(postMedia({
      renderVariants: [{ isSelected: true, imageUrls: slides, renderMetadata: { width: 1080, height: 1440 } }],
      generatedImageUrls: [],
      heroImage: null,
    }).aspectRatio).toBe('1080 / 1440')
    expect(postMedia({
      renderVariants: [],
      generatedImageUrls: [slides[0]],
      heroImage: null,
      content: { carousel_frame_height: 1440 },
    }).aspectRatio).toBe('1 / 1')
  })
})
