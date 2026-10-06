/**
 * ENG-1032 — a reposted watch-list video on the morning card. It is the story itself: it has no news
 * source, and the card must neither call it unmakeable nor block its Keep, nor offer "Add a clip".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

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
  it('says what it is, links the original, and keeps Keep available', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => view({ today: { plan: plan(), items: [videoPick] } as never }) })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect(await screen.findByText(/A trending video from @lovindubai on Instagram/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'See the original post' }).getAttribute('href')).toBe('https://www.instagram.com/reel/aaa/')
    expect(screen.queryByText(/There is no source to cite/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add a clip' })).toBeNull()
    const keep = screen.getAllByRole('button', { name: /^keep/i })[0] as HTMLButtonElement
    expect(keep.disabled).toBe(false)
  })
})
