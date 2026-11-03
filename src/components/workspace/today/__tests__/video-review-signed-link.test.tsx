/**
 * ENG-691 / ENG-1039 — `ai_videos` is private, so each 15 s poll brings a freshly signed link. A new
 * `src` would restart a video the reviewer is watching, so the card keeps the first link for a
 * version and only takes a newer one when the version changes or the kept link stops loading.
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'

import { TodayVideoReview } from '../TodayVideoReview'

const REEL = {
  id: 'reel-1', status: 'ready' as const, error: null,
  videoUrl: 'https://s/object/sign/ai_videos/u/v.mp4?token=1', coverUrl: 'https://s/object/sign/ai_videos/u/c.png?token=1',
  headline: 'A rider stops to help a stranded driver.', caption: 'c', headlineNote: null, headlineOnVideo: true,
  account: '@lovindubai', platform: 'instagram' as const, sourcePostUrl: 'https://www.instagram.com/reel/aaa/',
  sourceSeconds: 62, windowStart: 10, windowEnd: 34, changing: null, changeError: null, version: 1, style: null,
}

function card(reel: typeof REEL) {
  return (
    <TodayVideoReview workspaceId="ws" reel={reel} plannedAt={new Date().toISOString()} approvedAt={null}
      slot="13:45" editable onAction={vi.fn(async () => ({ ok: true }))} />
  )
}

describe('the card keeps one signed link per video version', () => {
  it('a poll with a newly signed link for the same version does not change the video', () => {
    const view = render(card(REEL))
    const video = () => view.container.querySelector('video')!
    expect(video().getAttribute('src')).toBe(REEL.videoUrl)
    view.rerender(card({ ...REEL, videoUrl: 'https://s/object/sign/ai_videos/u/v.mp4?token=2', coverUrl: 'https://s/object/sign/ai_videos/u/c.png?token=2' }))
    expect(video().getAttribute('src')).toBe(REEL.videoUrl)
    expect(video().getAttribute('poster')).toBe(REEL.coverUrl)
  })

  it('a new version shows the new link', () => {
    const view = render(card(REEL))
    view.rerender(card({ ...REEL, version: 2, videoUrl: 'https://s/object/sign/ai_videos/u/v2.mp4?token=3' }))
    expect(view.container.querySelector('video')!.getAttribute('src')).toBe('https://s/object/sign/ai_videos/u/v2.mp4?token=3')
  })

  it('when the kept link stops loading (expired), it takes the newest one', () => {
    const view = render(card(REEL))
    view.rerender(card({ ...REEL, videoUrl: 'https://s/object/sign/ai_videos/u/v.mp4?token=fresh' }))
    fireEvent.error(view.container.querySelector('video')!)
    expect(view.container.querySelector('video')!.getAttribute('src')).toBe('https://s/object/sign/ai_videos/u/v.mp4?token=fresh')
  })
})

describe('ENG-1176 — a montage card', () => {
  it('says how many clips it was cut from and credits every creator with a link to their post', () => {
    const view = render(card({ ...REEL, windowStart: 0, windowEnd: 48, alsoFrom: [{ account: '@second', platform: 'x' as const, postUrl: 'https://x.com/second/status/1' }] } as typeof REEL))
    expect(view.getByTestId('video-montage').textContent).toContain('Cut from 2 clips of the same story (48 s)')
    expect(view.getByText(/Also credited: @second on X/)).toBeTruthy()
    expect(view.getByText('See their post').getAttribute('href')).toBe('https://x.com/second/status/1')
  })
})

describe('ENG-1624 — asking the creator for permission', () => {
  it('a montage offers an ask for every credited creator, and a card with no account offers none', () => {
    const view = render(card({ ...REEL, alsoFrom: [{ account: '@second', platform: 'x' as const, postUrl: 'https://x.com/second/status/1' }] } as typeof REEL))
    expect(view.getByRole('button', { name: 'Ask @lovindubai for permission' })).toBeTruthy()
    expect(view.getByRole('button', { name: 'Ask @second for permission' })).toBeTruthy()
    view.unmount()
    const empty = render(card({ ...REEL, account: '' }))
    expect(empty.queryByRole('button', { name: /for permission/ })).toBeNull()
  })

  it('a swapped video starts a fresh message to its own creator', () => {
    const view = render(card(REEL))
    fireEvent.click(view.getByRole('button', { name: 'Ask @lovindubai for permission' }))
    view.rerender(card({ ...REEL, account: '@georgebxckley', platform: 'tiktok' as unknown as 'instagram', sourcePostUrl: 'https://www.tiktok.com/@georgebxckley/video/1' }))
    fireEvent.click(view.getByRole('button', { name: 'Ask @georgebxckley for permission' }))
    const box = view.getByLabelText('Message to @georgebxckley') as HTMLTextAreaElement
    expect(box.value).toContain('Hi @georgebxckley!')
    expect(box.value).toContain('https://www.tiktok.com/@georgebxckley/video/1')
    expect(box.value).not.toContain('lovindubai')
  })
})

describe('ENG-1625 — the line under the headline', () => {
  it('shows the line, says when it is not on the video, and sends a new one', async () => {
    const onAction = vi.fn(async () => ({ ok: true }))
    const view = render(
      <TodayVideoReview workspaceId="ws" reel={{ ...REEL, contextLine: 'He pushed the car for ten minutes.', contextOnVideo: false } as typeof REEL} plannedAt={new Date().toISOString()} approvedAt={null}
        slot="13:45" editable onAction={onAction} />,
    )
    expect(view.getByTestId('video-context-line').textContent).toContain('Line under it (not on the video): He pushed the car for ten minutes.')
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Line under the headline'), { target: { value: 'He says nobody else stopped.' } })
    fireEvent.click(view.getByRole('button', { name: 'Make the video again' }))
    await waitFor(() => expect(onAction).toHaveBeenCalledWith({ action: 'changes', context: 'He says nobody else stopped.' }))
  })

  it('a card with no headline offers no line until a headline is written', () => {
    const view = render(card({ ...REEL, headline: null } as unknown as typeof REEL))
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    expect(view.queryByLabelText('Line under the headline')).toBeNull()
    fireEvent.change(view.getByLabelText('Headline'), { target: { value: 'A rider stops.' } })
    expect(view.getByLabelText('Line under the headline')).toBeTruthy()
  })
})

describe('ENG-1846 — one "Edit video" panel, one remake (Amna, 3 Nov)', () => {
  const reel = { ...REEL, contextLine: 'Old line.', contextOnVideo: true } as typeof REEL
  const make = (view: ReturnType<typeof render>) => view.getByRole('button', { name: 'Make the video again' }) as HTMLButtonElement

  it('the four separate edit buttons are one "Edit video" button, beside "Use a different video"', () => {
    const view = render(card(reel))
    for (const gone of ['Edit headline', 'Edit line under headline', 'Change trim', 'Change style']) {
      expect(view.queryByRole('button', { name: gone })).toBeNull()
    }
    expect(view.getByRole('button', { name: 'Edit video' })).toBeTruthy()
    expect(view.getByRole('button', { name: 'Use a different video' })).toBeTruthy()
  })

  it('the panel starts with the video\'s own words; nothing changed = nothing to send', () => {
    const view = render(card(reel))
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    expect((view.getByLabelText('Headline') as HTMLTextAreaElement).value).toBe(REEL.headline)
    expect((view.getByLabelText('Line under the headline') as HTMLTextAreaElement).value).toBe('Old line.')
    expect(view.getByTestId('edit-video-summary').textContent).toBe('Nothing changed yet.')
    expect(make(view).disabled).toBe(true)
  })

  it('headline AND line in one go: one request, with only what changed', async () => {
    const onAction = vi.fn(async () => ({ ok: true }))
    const view = render(<TodayVideoReview workspaceId="ws" reel={reel} plannedAt={new Date().toISOString()} approvedAt={null} slot="13:45" editable onAction={onAction} />)
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Headline'), { target: { value: 'Shoppers packed the souk.' } })
    fireEvent.change(view.getByLabelText('Line under the headline'), { target: { value: 'Sellers charged a 3% markup.' } })
    expect(view.getByTestId('edit-video-summary').textContent).toBe('2 changes: headline and line under the headline.')
    fireEvent.click(make(view))
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1))
    expect(onAction).toHaveBeenCalledWith({ action: 'changes', headline: 'Shoppers packed the souk.', context: 'Sellers charged a 3% markup.' })
  })

  it('an emptied headline cannot be sent', () => {
    const view = render(card(reel))
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Headline'), { target: { value: '   ' } })
    expect(view.getByTestId('edit-video-summary').textContent).toMatch(/Write a headline/)
    expect(make(view).disabled).toBe(true)
  })

  it('while a remake runs, the next edits can be written but not sent; once it is ready, they can be', () => {
    const view = render(card({ ...reel, status: 'queued', changing: 'changes' } as unknown as typeof REEL))
    expect(view.getByTestId('video-changing').textContent).toMatch(/Making the video with your changes/)
    expect((view.getByRole('button', { name: 'Use a different video' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Headline'), { target: { value: 'The next headline.' } })
    expect(view.getByTestId('edit-video-wait')).toBeTruthy()
    expect(make(view).disabled).toBe(true)
    // The remake finishes (a new version): the lined-up edit is still there and can be sent.
    view.rerender(card({ ...reel, version: 2 }))
    expect((view.getByLabelText('Headline') as HTMLTextAreaElement).value).toBe('The next headline.')
    expect(view.queryByTestId('edit-video-wait')).toBeNull()
    expect(make(view).disabled).toBe(false)
  })

  it('what was sent is cleared once it is made; anything written since is kept', async () => {
    const onAction = vi.fn(async () => ({ ok: true }))
    const props = { workspaceId: 'ws', plannedAt: new Date().toISOString(), approvedAt: null, slot: '13:45', editable: true, onAction }
    const view = render(<TodayVideoReview {...props} reel={reel} />)
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Headline'), { target: { value: 'Sent headline.' } })
    fireEvent.click(make(view))
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1))
    // Being made: the sent headline is not "waiting".
    view.rerender(<TodayVideoReview {...props} reel={{ ...reel, status: 'queued', changing: 'headline' } as unknown as typeof REEL} />)
    expect(view.getByRole('button', { name: 'Edit video' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Line under the headline'), { target: { value: 'A line written meanwhile.' } })
    expect(view.getByTestId('edit-video-summary').textContent).toBe('1 change: line under the headline.')
    // Made: the headline is now the video's own; the line written meanwhile is still waiting.
    view.rerender(<TodayVideoReview {...props} reel={{ ...reel, version: 2, headline: 'Sent headline.' }} />)
    expect((view.getByLabelText('Headline') as HTMLTextAreaElement).value).toBe('Sent headline.')
    expect(view.getByTestId('edit-video-summary').textContent).toBe('1 change: line under the headline.')
  })

  it('a remake that was refused brings the edits back, ready to fix and send again', async () => {
    const onAction = vi.fn(async () => ({ ok: true }))
    const props = { workspaceId: 'ws', plannedAt: new Date().toISOString(), approvedAt: null, slot: '13:45', editable: true, onAction }
    const view = render(<TodayVideoReview {...props} reel={reel} />)
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Line under the headline'), { target: { value: 'A line far too long for this style.' } })
    fireEvent.click(make(view))
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1))
    view.rerender(<TodayVideoReview {...props} reel={{ ...reel, changeError: 'That line does not fit under the headline. Try a shorter one. The previous video is kept.' } as unknown as typeof REEL} />)
    expect(view.getByRole('button', { name: 'Edit video (1 waiting)' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Edit video (1 waiting)' }))
    expect((view.getByLabelText('Line under the headline') as HTMLTextAreaElement).value).toBe('A line far too long for this style.')
  })

  it('a headline left off the video (its own words) offers no line, even with an old line stored', () => {
    const view = render(card({ ...reel, headlineOnVideo: false, headlineNote: 'No headline: the video shows its own words.' } as unknown as typeof REEL))
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    expect(view.queryByLabelText('Line under the headline')).toBeNull()
  })

  it('Cancel throws the edits away', () => {
    const view = render(card(reel))
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    fireEvent.change(view.getByLabelText('Headline'), { target: { value: 'Not this.' } })
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(view.getByRole('button', { name: 'Edit video' }))
    expect((view.getByLabelText('Headline') as HTMLTextAreaElement).value).toBe(REEL.headline)
  })
})
