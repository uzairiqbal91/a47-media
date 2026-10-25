/**
 * ENG-1271 (V7) — the review card of a style-matched video: the plan's pages, and a decision that
 * needs the person's "I've checked this" tick.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { StyledVideoReview } from './StyledVideoReview'

const plan = {
  format: 'carousel', stage: 'plan_ready', editable: true, error: null, subtitles: true, dropped: [{ story: 'Story three', reason: 'No dated source.' }],
  pages: [
    { index: 0, role: 'cover', kind: 'video', headline: 'The week', body: '', stat: null, sources: [], clip: null, moreClips: 0, useClipOfPage: 2, alternates: [], clipNote: null, swapNote: null, swapping: false, flags: { sensitive: false, fanUpload: false } },
    { index: 1, role: 'inside', kind: 'video', headline: 'Apple sets a launch', body: 'On 13 October.', stat: '13 OCT', sources: [{ name: '9to5mac.com', url: 'https://9to5mac.com/a', date: null }],
      clip: { account: '@DigitalTrends', platform: 'x', postUrl: 'https://x.com/d/status/1', shows: 'The invite', sourceKind: 'fan', startSeconds: 0, endSeconds: 12, previewUrl: null },
      moreClips: 0, useClipOfPage: null, alternates: [{ postUrl: 'https://x.com/e/status/2', account: '@verge', platform: 'x', caption: 'Apple event' }], clipNote: null, swapNote: null, swapping: false, flags: { sensitive: false, fanUpload: true },
      // ENG-1601 — what the research could not confirm: shown to the person approving, never posted.
      reviewNotes: ['The available report does not confirm the venue.'] },
    { index: 2, role: 'inside', kind: 'photo', headline: 'HSBC cuts', body: '', stat: null, sources: [], clip: null, moreClips: 0, useClipOfPage: null, alternates: [], clipNote: 'No recent video of this story turned up.', swapNote: null, swapping: false, flags: { sensitive: false, fanUpload: false } },
    { index: 3, role: 'end', kind: 'text', headline: 'Follow us', body: '', stat: null, sources: [], clip: null, moreClips: 0, useClipOfPage: null, alternates: [], clipNote: null, swapNote: null, swapping: false, flags: { sensitive: false, fanUpload: false } },
  ],
}

afterEach(() => vi.unstubAllGlobals())

describe('StyledVideoReview — the plan', () => {
  it('lists every page with its sources, credit and flags; approving needs the tick', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
      ? new Response(JSON.stringify({ ok: true, message: 'Approved.' }), { status: 202 })
      : new Response(JSON.stringify(plan), { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)
    const onApproved = vi.fn()
    render(<StyledVideoReview pieceId="p1" reviewStatus="draft" content={{ kind: 'styled_video', plan_status: 'awaiting_approval' }} canReview onApproved={onApproved} onPlanChanged={onApproved} />)

    expect(await screen.findByText('Apple sets a launch')).toBeTruthy()
    expect(screen.getByText('9to5mac.com')).toBeTruthy()
    expect(screen.getByText('@DigitalTrends')).toBeTruthy()
    // ENG-1624 — the team can ask the clip's creator for permission from the plan.
    expect(await screen.findByRole('button', { name: 'Ask @DigitalTrends for permission' })).toBeTruthy()
    expect(screen.getByText(/Fan upload: check who made it/)).toBeTruthy()
    expect(screen.getByText('No recent video of this story turned up.')).toBeTruthy()
    expect(screen.getByText('Shows the clip of page 2.')).toBeTruthy()
    expect(screen.getByText('The available report does not confirm the venue.', { exact: false })).toBeTruthy()
    expect(screen.getByText(/Check before approving \(not posted\):/)).toBeTruthy()
    expect(screen.getByText(/Story three/)).toBeTruthy()

    const approve = screen.getByRole('button', { name: /Approve plan/ }) as HTMLButtonElement
    expect(approve.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(approve.disabled).toBe(false)
    fireEvent.click(approve)
    await waitFor(() => expect(onApproved).toHaveBeenCalled())
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ action: 'approve', checked: true })
  })

  it('offers a page\'s alternates and sends the one picked', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
      ? new Response(JSON.stringify({ ok: true, message: 'Checking.' }), { status: 202 })
      : new Response(JSON.stringify(plan), { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)
    render(<StyledVideoReview pieceId="p1" reviewStatus="draft" content={{ kind: 'styled_video', plan_status: 'awaiting_approval' }} canReview onApproved={vi.fn()} onPlanChanged={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Swap clip (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use the clip from @verge' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ action: 'swap_clip', index: 1, postUrl: 'https://x.com/e/status/2' })
  })

  it('shows no decision to someone who may not review', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(plan), { status: 200 })))
    render(<StyledVideoReview pieceId="p1" reviewStatus="draft" content={{ kind: 'styled_video', plan_status: 'awaiting_approval' }} canReview={false} onApproved={vi.fn()} onPlanChanged={vi.fn()} />)
    await screen.findByText('Apple sets a launch')
    expect(screen.queryByRole('button', { name: /Approve plan/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Swap clip/ })).toBeNull()
  })
})

describe('StyledVideoReview — the finished video', () => {
  it('shows the pages and caption, and approves only with the tick', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const onApproved = vi.fn()
    render(<StyledVideoReview pieceId="p1" reviewStatus="pending_review" canReview onApproved={onApproved} onPlanChanged={vi.fn()}
      content={{ kind: 'styled_video', format: 'carousel', plan_status: 'made', text: 'Caption.\n\nSources: CNN.', pages: [{ kind: 'video', url: 'https://s/p1.mp4', seconds: 12, headline: 'Apple', credits: [{ name: '@DigitalTrends', platform: 'x' }] }, { kind: 'photo', url: 'https://s/p2.jpg', headline: 'HSBC' }] }} />)
    expect(screen.getByText(/Sources: CNN/)).toBeTruthy()
    expect(screen.getByText('Video: @DigitalTrends on X')).toBeTruthy()
    const approve = screen.getByRole('button', { name: 'Approve video' }) as HTMLButtonElement
    expect(approve.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(approve)
    await waitFor(() => expect(onApproved).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith('/api/content-feed/p1/review', expect.objectContaining({ body: JSON.stringify({ action: 'approve', checked: true }) }))
  })

  it('ENG-1633 — says whether the line under the headline went on the video', () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    const reel = (shown: boolean) => ({ kind: 'styled_video' as const, format: 'reel' as const, plan_status: 'made', pages: [{ kind: 'video' as const, url: 'https://s/p0.mp4', headline: 'Falcons on a flight', context: { line: 'A passenger flew with nine falcons.', shown } }] })
    const { unmount } = render(<StyledVideoReview pieceId="p1" reviewStatus="pending_review" canReview={false} onApproved={vi.fn()} onPlanChanged={vi.fn()} content={reel(true)} />)
    expect(screen.getByTestId('made-context-line').textContent).toBe('Under the headline: “A passenger flew with nine falcons.”')
    unmount()
    render(<StyledVideoReview pieceId="p1" reviewStatus="pending_review" canReview={false} onApproved={vi.fn()} onPlanChanged={vi.fn()} content={reel(false)} />)
    expect(screen.getByTestId('made-context-line').textContent).toMatch(/is not on the video/)
  })
})

describe('StyledVideoReview — changing the finished video', () => {
  it('offers Remove subtitles and a page\'s Edit words, and starts the change', async () => {
    const madePlan = { ...plan, stage: 'made', editable: false }
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'POST'
      ? new Response(JSON.stringify({ ok: true, message: 'Making your change.' }), { status: 202 })
      : new Response(JSON.stringify(madePlan), { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)
    const onChanged = vi.fn()
    render(<StyledVideoReview pieceId="p1" reviewStatus="approved" canReview onApproved={vi.fn()} onPlanChanged={onChanged}
      content={{ kind: 'styled_video', format: 'carousel', plan_status: 'made', pages: [{ kind: 'video', url: 'https://s/p0.mp4', headline: 'The week' }, { kind: 'video', url: 'https://s/p1.mp4', headline: 'Apple sets a launch' }, { kind: 'photo', url: 'https://s/p2.jpg', headline: 'HSBC cuts' }, { kind: 'text', url: 'https://s/p3.jpg', headline: 'Follow us' }] }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove subtitles' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ action: 'remove_subtitles' })
    expect(screen.getAllByRole('button', { name: 'Edit words' })).toHaveLength(4)
    expect(screen.getByRole('button', { name: 'Swap clip (1)' })).toBeTruthy()
  })

  it('a posted video cannot change', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(plan), { status: 200 })))
    render(<StyledVideoReview pieceId="p1" reviewStatus="published" canReview onApproved={vi.fn()} onPlanChanged={vi.fn()}
      content={{ kind: 'styled_video', format: 'reel', plan_status: 'made', pages: [{ kind: 'video', url: 'https://s/p0.mp4', headline: 'Reel' }] }} />)
    expect(screen.queryByRole('button', { name: 'Remove subtitles' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit words' })).toBeNull()
  })
})

describe('ENG-1624 — asking the clip creator from the plan', () => {
  const withClip = (clip: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    ...plan, ...extra,
    pages: plan.pages.map((p) => (p.index === 1 ? { ...p, clip: { ...p.clip, ...clip }, moreClips: 2 } : p)),
  })
  const show = (body: unknown) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))
    render(<StyledVideoReview pieceId="p1" reviewStatus="draft" content={{ kind: 'styled_video', plan_status: 'awaiting_approval' }} canReview onApproved={vi.fn()} onPlanChanged={vi.fn()} />)
  }

  it('says the other clips on the page need their creators asked too', async () => {
    show(withClip({}))
    fireEvent.click(await screen.findByRole('button', { name: 'Ask @DigitalTrends for permission' }))
    expect(screen.getByText(/also uses 2 more clips: ask those creators too/)).toBeTruthy()
  })

  it('an official account\'s post, or a plan built on the company\'s own post, offers no ask', async () => {
    show(withClip({ sourceKind: 'official' }))
    expect(await screen.findByText('Apple sets a launch')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /for permission/ })).toBeNull()
    cleanup()
    show(withClip({}, { ownPostSource: true }))
    expect(await screen.findByText('Apple sets a launch')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /for permission/ })).toBeNull()
  })
})

describe('ENG-1665 — what a clip is called', () => {
  it('"News outlet" only for a news handle; a chosen private creator\'s clip gets no kind label', async () => {
    const { sourceKindLabel } = await import('./StyledVideoReview')
    expect(sourceKindLabel({ account: '@eusimonahapciuc', sourceKind: 'news' })).toBeNull()
    expect(sourceKindLabel({ account: '@khaleejtimes', sourceKind: 'news' })).toBe('News outlet')
    expect(sourceKindLabel({ account: '@BBCNews', sourceKind: 'news' })).toBe('News outlet')
    expect(sourceKindLabel({ account: '@someone', sourceKind: 'fan' })).toBe('Fan upload')
    expect(sourceKindLabel({ account: '@videoclaw', sourceKind: 'official' })).toBe('Official account')
  })
})
