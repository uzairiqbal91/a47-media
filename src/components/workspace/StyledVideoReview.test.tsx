/**
 * ENG-1271 (V7) — the review card of a style-matched video: the plan's pages, and a decision that
 * needs the person's "I've checked this" tick.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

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

  it('ENG-2039 — a plan clip is labelled the original and opens big, whole, with sound, playing only the part used', async () => {
    const withPreview = { ...plan, pages: plan.pages.map((p) => (p.index === 1 ? { ...p, clip: { ...p.clip!, startSeconds: 3, endSeconds: 9, previewUrl: 'https://s/src.mp4' } } : p)) }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(withPreview), { status: 200 })))
    render(<StyledVideoReview pieceId="p1" reviewStatus="draft" content={{ kind: 'styled_video', plan_status: 'awaiting_approval' }} canReview onApproved={vi.fn()} onPlanChanged={vi.fn()} />)
    await screen.findByText('Apple sets a launch')
    // Page 1 borrows page 2's clip, so both rows show it.
    expect(screen.getAllByTestId('plan-original-clip-tag').map((t) => t.textContent)).toEqual(['Original clip', 'Original clip'])
    expect(screen.queryByTestId('tall-video-popup')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Watch the original clip from @DigitalTrends big' })[1])
    const popup = await screen.findByTestId('tall-video-popup')
    expect(popup.textContent).toContain('Original clip from @DigitalTrends')
    expect(popup.textContent).toContain('Your headline goes on after you approve.')
    const video = popup.querySelector('video')!
    expect(video.getAttribute('src')).toBe('https://s/src.mp4#t=3,9')
    expect(video.muted).toBe(false)
    expect(video.className).toContain('object-contain')
    expect(video.className).not.toContain('object-cover')
    // A drag of the bar that lets go beside the video does not close it; a click beside it does.
    fireEvent.pointerDown(video)
    fireEvent.click(popup)
    expect(screen.queryByTestId('tall-video-popup')).not.toBeNull()
    fireEvent.pointerDown(popup)
    fireEvent.click(popup)
    await waitFor(() => expect(screen.queryByTestId('tall-video-popup')).toBeNull())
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

  it('ENG-2039 — the finished reel opens big, whole and with sound', async () => {
    render(<StyledVideoReview pieceId="p1" reviewStatus="pending_review" canReview={false} onApproved={vi.fn()} onPlanChanged={vi.fn()}
      content={{ kind: 'styled_video', format: 'reel', plan_status: 'made', pages: [{ kind: 'video', url: 'https://s/reel.mp4', posterUrl: 'https://s/reel.jpg', headline: 'Falcons' }] }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Watch your reel big' }))
    const popup = await screen.findByTestId('tall-video-popup')
    expect(popup.textContent).toContain('Your reel')
    const video = popup.querySelector('video')!
    expect(video.getAttribute('src')).toBe('https://s/reel.mp4')
    expect(video.muted).toBe(false)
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
    // ENG-1848 — a change is a draft until "Make the video again".
    expect(screen.getByTestId('made-changes-summary').textContent).toBe('1 change: subtitles.')
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ action: 'made_changes', pages: [], removeSubtitles: true })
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

describe('ENG-1848 — several changes to a finished video, made in one remake', () => {
  const madePages = [{ kind: 'video' as const, url: 'https://s/p0.mp4', headline: 'The week' }, { kind: 'video' as const, url: 'https://s/p1.mp4', headline: 'Apple sets a launch' }, { kind: 'photo' as const, url: 'https://s/p2.jpg', headline: 'HSBC cuts' }, { kind: 'text' as const, url: 'https://s/p3.jpg', headline: 'Follow us' }]
  const content = (planStatus: string, warnings?: string[]) => ({ kind: 'styled_video' as const, format: 'carousel' as const, plan_status: planStatus, pages: madePages, ...(warnings ? { warnings } : {}) })
  type ServedPlan = typeof plan & { stage: string; editable: boolean }

  /** A server whose plan follows the changes it is sent (as the reel row does). */
  function server() {
    const state: { plan: ServedPlan; posts: Array<Record<string, unknown>>; refuse: string | null } = { plan: { ...plan, stage: 'made', editable: false }, posts: [], refuse: null }
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return new Response(JSON.stringify(state.plan), { status: 200 })
      const body = JSON.parse(String(init.body)) as { action: string; pages?: Array<{ index: number; headline?: string; body?: string }>; removeSubtitles?: boolean }
      if (state.refuse) return new Response(JSON.stringify({ error: state.refuse }), { status: 422 })
      state.posts.push(body)
      state.plan = {
        ...state.plan,
        stage: 'making',
        subtitles: body.removeSubtitles ? false : state.plan.subtitles,
        pages: state.plan.pages.map((p) => {
          const change = body.pages?.find((c) => c.index === p.index)
          return change ? { ...p, headline: change.headline ?? p.headline, body: change.body ?? p.body } : p
        }),
      }
      return new Response(JSON.stringify({ ok: true, message: 'Making your changes.' }), { status: 202 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return state
  }
  const card = (planStatus: string, onChanged = vi.fn(), warnings?: string[]) => (
    <StyledVideoReview pieceId="p1" reviewStatus="pending_review" canReview onApproved={vi.fn()} onPlanChanged={onChanged} content={content(planStatus, warnings)} />
  )
  const editPage = async (n: number, headline: string) => {
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit words' }))[n - 1])
    fireEvent.change(screen.getByLabelText(`Headline of page ${n}`), { target: { value: headline } })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  }

  it('no "Save and redraw" per page: two pages and the subtitles go in ONE request', async () => {
    const state = server()
    const onChanged = vi.fn()
    render(card('made', onChanged))
    await editPage(1, 'The week, sharper')
    await editPage(3, 'HSBC cuts 300 jobs')
    expect(screen.queryByRole('button', { name: 'Save and redraw' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove subtitles' }))
    expect(screen.getByTestId('made-changes-summary').textContent).toBe('3 changes: page 1, page 3 and subtitles.')
    expect(screen.getByTestId('page-1-changed')).toBeTruthy()
    // Approving waits until the changes are made or cancelled.
    expect((screen.getByRole('button', { name: 'Approve video' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(state.posts).toEqual([{ action: 'made_changes', pages: [{ index: 0, headline: 'The week, sharper', body: '' }, { index: 2, headline: 'HSBC cuts 300 jobs', body: '' }], removeSubtitles: true }])
    // What was sent is being made: nothing is waiting.
    await waitFor(() => expect(screen.queryByTestId('made-changes-summary')).toBeNull())
  })

  it('Cancel throws the changes away; a swap waits until no change is waiting', async () => {
    server()
    render(card('made'))
    await editPage(2, 'Apple, sharper')
    expect((screen.getByRole('button', { name: 'Swap clip (1)' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTestId('made-changes-summary')).toBeNull()
    expect((screen.getByRole('button', { name: 'Swap clip (1)' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('a refused batch keeps every change, to fix and send again', async () => {
    const state = server()
    state.refuse = 'Page 2: A headline fits 140 characters.'
    render(card('made'))
    await editPage(1, 'One')
    await editPage(3, 'Three')
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make the video again' })).toBeTruthy())
    expect(screen.getByTestId('made-changes-summary').textContent).toBe('2 changes: page 1 and page 3.')
  })

  it('while the change is made: the video stays, the next changes can be written but not sent; once made they can be', async () => {
    const state = server()
    const view = render(card('made'))
    await editPage(1, 'Sent headline')
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(state.posts).toHaveLength(1))
    view.rerender(card('remaking'))
    expect(screen.getByTestId('made-changing')).toBeTruthy()
    // No approval while it is being made.
    expect(screen.queryByRole('button', { name: 'Approve video' })).toBeNull()
    await editPage(3, 'Written meanwhile')
    expect(screen.getByTestId('made-changes-summary').textContent).toBe('1 change: page 3.')
    expect(screen.getByTestId('made-changes-wait')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Make the video again' }) as HTMLButtonElement).disabled).toBe(true)
    // Made: the sent change is done, the one written meanwhile is still waiting and can be sent.
    state.plan = { ...state.plan, stage: 'made' }
    view.rerender(card('made'))
    await waitFor(() => expect(screen.queryByTestId('made-changes-wait')).toBeNull())
    expect(screen.getByTestId('made-changes-summary').textContent).toBe('1 change: page 3.')
    expect((screen.getByRole('button', { name: 'Make the video again' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('a change that failed is put back: its changes come back to fix', async () => {
    const state = server()
    const view = render(card('made'))
    await editPage(1, 'Too long for the style')
    fireEvent.click(screen.getByRole('button', { name: 'Remove subtitles' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(state.posts).toHaveLength(1))
    view.rerender(card('remaking'))
    await waitFor(() => expect(screen.queryByTestId('made-changes-summary')).toBeNull())
    // The make step failed: the row and its plan are put back as they were.
    state.plan = { ...plan, stage: 'made', editable: false }
    view.rerender(card('made', vi.fn(), ['Your change could not be made.']))
    await waitFor(() => expect(screen.getByTestId('made-changes-summary').textContent).toBe('2 changes: page 1 and subtitles.'))
    expect(screen.getByText('Your change could not be made.')).toBeTruthy()
  })
  it('review — a headline the style shortened counts as made: no change is left waiting', async () => {
    const state = server()
    const view = render(card('made'))
    await editPage(1, 'A headline far too long for the style, which the maker shortens to fit')
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(state.posts).toHaveLength(1))
    view.rerender(card('remaking'))
    // Made, with the words the maker fitted to the style's space (not what was typed).
    state.plan = { ...state.plan, stage: 'made', pages: state.plan.pages.map((p) => (p.index === 0 ? { ...p, headline: 'A headline far too long' } : p)) }
    const reads = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length
    view.rerender(card('made'))
    // The card reads the made plan again, then settles.
    await waitFor(() => expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(reads))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(screen.queryByTestId('made-changes-summary')).toBeNull()
    expect((screen.getByRole('button', { name: 'Approve video' }) as HTMLButtonElement)).toBeTruthy()
  })

  it('review — "I\'ve checked this" is for the video on screen: a remake takes the tick away', async () => {
    const state = server()
    const view = render(card('made'))
    const tick = await screen.findByRole('checkbox', { name: /I've checked this/ })
    fireEvent.click(tick)
    expect((tick as HTMLInputElement).checked).toBe(true)
    await editPage(1, 'Sharper')
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(state.posts).toHaveLength(1))
    view.rerender(card('remaking'))
    state.plan = { ...state.plan, stage: 'made' }
    view.rerender(card('made'))
    await waitFor(() => expect(screen.queryByTestId('made-changes-summary')).toBeNull())
    expect((screen.getByRole('checkbox', { name: /I've checked this/ }) as HTMLInputElement).checked).toBe(false)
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
