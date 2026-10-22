/**
 * ENG-1503 — "Use a different video" offers the clips today's hunt watched (a still, the length, who
 * posted it, why it fit), fitting ones first, then the link and the upload. Two taps: open it, then
 * "Use this clip". The clip the video already uses is marked, not offered. The hunt note's passed-over
 * clips can be used for the day's one video story.
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor, within } from '@testing-library/react'

import { TodayVideoReview } from '../TodayVideoReview'
import { TodayVideoHuntNote } from '../TodayVideoHuntNote'
import type { TodayClip } from '@/lib/editorial/today-view'

const REEL = {
  id: 'reel-1', status: 'ready' as const, error: null,
  videoUrl: 'https://s/object/sign/ai_videos/u/v.mp4?token=1', coverUrl: null,
  headline: 'Night teams clean the metro.', caption: 'c', headlineNote: null, headlineOnVideo: true,
  account: '@timeoutdubai', platform: 'instagram' as const, sourcePostUrl: 'https://www.instagram.com/p/DetPO60tHRc/',
  sourceSeconds: 30, windowStart: 0, windowEnd: 20, changing: null, changeError: null, version: 1, style: null,
  candidateId: 'cand-1',
}
const CLIPS: TodayClip[] = [
  { candidateId: 'cand-1', account: '@timeoutdubai', platform: 'instagram', postUrl: 'https://www.instagram.com/p/DetPO60tHRc/', seconds: 8.6, thumbnailUrl: 'https://s/sign/t1.jpg', fits: true, reason: 'Strong fit.' },
  { candidateId: 'cand-2', account: '@lovindubai', platform: 'instagram', postUrl: 'https://www.instagram.com/p/DetZRFQEu67/', seconds: 46, thumbnailUrl: 'https://s/sign/t2.jpg', fits: true, reason: 'Good local angle.' },
  { candidateId: 'cand-3', account: 'gulfnews', platform: 'tiktok', postUrl: 'https://www.tiktok.com/@gulfnews/video/9', seconds: 49, thumbnailUrl: null, fits: false, reason: 'Forecast footage is low-engagement.' },
]

describe('ENG-1503 — the clip picker under "Use a different video"', () => {
  it('two taps: open the picker, then "Use this clip" asks for that clip by id only', async () => {
    const onAction = vi.fn(async () => ({ ok: true }))
    const view = render(
      <TodayVideoReview workspaceId="ws" reel={REEL} plannedAt={new Date().toISOString()} approvedAt={null}
        slot="13:45" editable clips={CLIPS} onAction={onAction} />,
    )
    fireEvent.click(view.getByRole('button', { name: 'Use a different video' }))
    const picker = view.getByRole('region', { name: 'Clips found today' })
    const tiles = within(picker).getAllByTestId('today-clip')
    expect(tiles).toHaveLength(3)
    // The clip in the video now is marked, not offered.
    expect(within(tiles[0]).getByText('In this video now')).toBeTruthy()
    expect(within(tiles[0]).queryByRole('button', { name: /Use this clip/ })).toBeNull()
    // The still, the length and who posted it.
    expect(tiles[1].querySelector('img')?.getAttribute('src')).toBe('https://s/sign/t2.jpg')
    expect(within(tiles[1]).getByText('0:46')).toBeTruthy()
    expect(within(tiles[1]).getByText('@lovindubai · Instagram')).toBeTruthy()
    // The one that did not fit sits behind its own summary, with its reason and no still.
    expect(within(picker).getByText('1 more that did not fit your brand')).toBeTruthy()
    expect(within(tiles[2]).getByText('No preview')).toBeTruthy()
    expect(within(tiles[2]).getByText('@gulfnews · TikTok')).toBeTruthy()
    fireEvent.click(within(tiles[1]).getByRole('button', { name: 'Use this clip from @lovindubai' }))
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ action: 'use_clip', candidateId: 'cand-2' }))
    // The link and the upload are still there below.
    expect(view.queryByRole('region', { name: 'Clips found today' })).toBeNull()
  })

  it('with no clips today, the form is the link and the upload, as before', () => {
    const view = render(
      <TodayVideoReview workspaceId="ws" reel={REEL} plannedAt={new Date().toISOString()} approvedAt={null}
        slot="13:45" editable onAction={vi.fn(async () => ({ ok: true }))} />,
    )
    fireEvent.click(view.getByRole('button', { name: 'Use a different video' }))
    expect(view.queryByRole('region', { name: 'Clips found today' })).toBeNull()
    expect(view.getByLabelText('Link to a different Instagram or TikTok video')).toBeTruthy()
  })
})

describe('ENG-1503 — "Use this for the reel" in the passed-over list', () => {
  const hunt = {
    done: true, watching: 0, chosen: 1, note: null,
    passed: [
      { account: '@lovindubai', postUrl: 'https://www.instagram.com/p/DetZRFQEu67/', reason: 'Good local angle.' },
      { account: '@nobody', postUrl: 'https://www.instagram.com/p/unwatched/', reason: 'Not watched.' },
    ],
    clips: CLIPS,
  }

  it('offers a watched clip for the day\'s one video story, and says when it is being made', async () => {
    const onUseForReel = vi.fn(async () => ({ ok: true }))
    const view = render(<TodayVideoHuntNote hunt={hunt} onUseForReel={onUseForReel} />)
    fireEvent.click(view.getByRole('button', { name: /Show the 2 trending videos passed over/ }))
    const buttons = view.getAllByRole('button', { name: 'Use this for the reel' })
    // Only the clip the hunt watched can be used; the unwatched one is just listed.
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    await waitFor(() => expect(onUseForReel).toHaveBeenCalledWith('cand-2'))
    expect(await view.findByText('Making the video from it.')).toBeTruthy()
  })

  it('offers nothing to use when there is no single video story to make it into', () => {
    const view = render(<TodayVideoHuntNote hunt={hunt} />)
    fireEvent.click(view.getByRole('button', { name: /Show the 2 trending videos passed over/ }))
    expect(view.queryByRole('button', { name: 'Use this for the reel' })).toBeNull()
  })
})
