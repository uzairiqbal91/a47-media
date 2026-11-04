/**
 * ENG-1032 — a reposted watch-list video on the morning card. It is the story itself: it has no news
 * source, and the card must neither call it unmakeable nor block its Keep, nor offer "Add a clip".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { TodayCard } from '../TodayCard'
import { WORKSPACE_ID, item, plan, view } from './today-fixtures'

vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => ({ isPhone: false, isResolved: true }),
  useIsPhoneViewport: () => false,
}))

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const videoPick = item({
  id: 'pick-video',
  position: 2,
  headline: 'Rider stops to help a stranded driver',
  reason: 'People share kindness on the road.',
  format: 'clip_reel',
  slide_count: null,
  sources: [],
  material: {
    story_from: 'watch_list',
    video: { post_url: 'https://www.instagram.com/reel/aaa/', account: '@lovindubai', platform: 'instagram', caption: 'A rider helps' },
    footage: { status: 'candidate', source_post_url: 'https://www.instagram.com/reel/aaa/', source_account: '@lovindubai', credit_line: null },
  } as never,
})

describe('a reposted video on the card', () => {
  it('before the video is made: says it is being made, never "no source", and keeps Keep available', async () => {
    const justPlanned = { ...videoPick, created_at: new Date().toISOString() }
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => view({ today: { plan: plan(), items: [justPlanned] } as never }) })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect(await screen.findByTestId('video-making')).toBeTruthy()
    expect(screen.queryByText(/There is no source to cite/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add a clip' })).toBeNull()
    const keep = screen.getAllByRole('button', { name: /^keep/i })[0] as HTMLButtonElement
    expect(keep.disabled).toBe(false)
  })
})

/* ───────────── ENG-1039: the finished video on the card ───────────── */

const READY_REEL = {
  id: 'reel-1', status: 'ready' as const, error: null, videoUrl: 'https://cdn/v1.mp4', coverUrl: 'https://cdn/c1.png',
  headline: 'A rider stops to help a stranded driver.', caption: 'c', headlineNote: null, headlineOnVideo: true, account: '@lovindubai', platform: 'instagram' as const,
  sourcePostUrl: 'https://www.instagram.com/reel/aaa/', sourceSeconds: 62, windowStart: 10, windowEnd: 34, changing: null, changeError: null, version: 1,
}

function serveWith(reel: Record<string, unknown> | null, itemOver: Record<string, unknown> = {}, writes: { url: string; body: unknown }[] = []) {
  const pick = { ...videoPick, ...itemOver }
  const payload = view({ today: { plan: plan(), items: [pick], ...(reel ? { reels: { 'pick-video': reel } } : {}) } as never })
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => payload }
    writes.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
    return { ok: true, status: 200, json: async () => ({ approved: true }) }
  })
  return writes
}

describe('the finished video on the card (ENG-1039)', () => {
  it('a headline that was left off the video is never called the headline on the video', async () => {
    serveWith({ ...READY_REEL, headlineOnVideo: false, headlineNote: 'No headline: faces or the video\'s own text fill every spot it could go.' })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect(await screen.findByText('Headline (not on the video):')).toBeTruthy()
    expect(screen.queryByText('Headline on the video:')).toBeNull()
  })

  it('a story whose video never started says so, instead of "making" forever', async () => {
    serveWith(null, { created_at: '2026-10-06T06:00:00.000Z' })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-not-made')).textContent).toMatch(/could not be started/)
  })

  it('shows the video, its headline, its trim and its credit, and Approve sends the approval', async () => {
    const writes = serveWith(READY_REEL)
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    const panel = await screen.findByTestId('video-review')
    expect(panel.querySelector('video')?.getAttribute('src')).toBe('https://cdn/v1.mp4')
    expect(screen.getByText(/A rider stops to help a stranded driver\./)).toBeTruthy()
    expect(screen.getByText(/Uses 0:10 to 0:34 \(24 s\) of a 1:02 clip/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Approve video' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0]).toEqual({ url: `/api/w/${WORKSPACE_ID}/today/items/pick-video/video`, body: { action: 'approve' } })
  })

  it('the trim nudges move one second a tap and send the new window', async () => {
    const writes = serveWith(READY_REEL)
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit video' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start one second earlier' }))
    fireEvent.click(screen.getByRole('button', { name: 'End one second later' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(writes.some((w) => /\/video$/.test(w.url))).toBe(true))
    expect(writes.find((w) => /\/video$/.test(w.url))!.body).toEqual({ action: 'changes', trim: { start: 9, end: 35 } })
  })

  it('an approved video says so and offers to take it back', async () => {
    serveWith(READY_REEL, { video_approved_at: '2026-10-06T08:00:00.000Z', slot_time: '13:45:00' })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-approved')).textContent).toMatch(/You approved this video\. It posts at 13:45/)
    expect(screen.getByRole('button', { name: 'Take back approval' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve video' })).toBeNull()
  })

  it('while a change is made, the previous video stays and Approve waits', async () => {
    serveWith({ ...READY_REEL, status: 'queued', changing: 'headline' })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-changing')).textContent).toMatch(/new headline/)
    expect((screen.getByRole('button', { name: 'Approve video' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a video still being made, or one that failed, says so plainly', async () => {
    serveWith({ ...READY_REEL, status: 'making', videoUrl: null })
    const first = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect(await screen.findByTestId('video-making')).toBeTruthy()
    first.unmount()
    serveWith({ ...READY_REEL, status: 'skipped', videoUrl: null, error: 'This clip has no sound, so it is not used.' })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-not-made')).textContent).toMatch(/no sound/)
    // Skipped on purpose: nothing to rescue.
    expect(screen.queryByRole('button', { name: 'Use a different video' })).toBeNull()
  })

  it('ENG-1698 — the generic reason is not repeated ("could not be made: The video could not be made.")', async () => {
    serveWith({ ...READY_REEL, status: 'failed', videoUrl: null, error: 'The video could not be made.' })
    const first = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-not-made')).textContent).toMatch(/^This video could not be made\. It will not post\./)
    first.unmount()
    serveWith({ ...READY_REEL, status: 'failed', videoUrl: null, error: 'The video timed out after 133 s and was stopped.' })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-not-made')).textContent).toMatch(/could not be made: The video timed out after 133 s and was stopped\. It will not post\./)
  })

  it('ENG-1148 — a FAILED video offers "Use a different video", with the upload, and sends a swap', async () => {
    const writes: { url: string; body: unknown }[] = []
    serveWith({ ...READY_REEL, status: 'failed', videoUrl: null, error: 'The video could not be downloaded because our Instagram reader has used up its monthly budget.' }, {}, writes)
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('video-not-made')).textContent).toMatch(/monthly budget/)
    fireEvent.click(screen.getByRole('button', { name: 'Use a different video' }))
    expect(screen.getByLabelText(/Upload the video file instead/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Link to a different Instagram or TikTok video/), { target: { value: 'https://www.instagram.com/reel/bbb/' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(writes.some((w) => /\/video$/.test(w.url))).toBe(true))
    expect(writes.find((w) => /\/video$/.test(w.url))!.body).toMatchObject({ action: 'swap', url: 'https://www.instagram.com/reel/bbb/' })
  })
})
