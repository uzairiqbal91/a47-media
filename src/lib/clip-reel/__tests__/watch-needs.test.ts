// @vitest-environment node
/** How much of a slot each clip needs: what the hunt compares before watching (a late one waits for its own slot). */
import { describe, expect, it } from 'vitest'
import { YOUTUBE_WATCH_NEEDS_MS, clipLengthReason, watchNeedsMs } from '../chat-reel'
import { X_MOMENT_MIN_MS } from '@/lib/ingest/x-moment'
import { YOUTUBE_MOMENT_MIN_MS } from '@/lib/ingest/youtube-moment'
import { mayWaitForOwnSlot, waitingClips } from '../styled-video-planner'

describe('watchNeedsMs', () => {
  it('a YouTube clip needs its paid download and watch; a long one its moment too; any other clip the watch', () => {
    expect(watchNeedsMs({ postUrl: 'https://www.youtube.com/shorts/klqwovZ_o18' })).toBe(YOUTUBE_WATCH_NEEDS_MS)
    expect(watchNeedsMs({ postUrl: 'https://www.youtube.com/watch?v=S6l3aRsecuE', long: true })).toBe(120_000 + YOUTUBE_MOMENT_MIN_MS)
    expect(watchNeedsMs({ postUrl: 'https://x.com/NASAKennedy/status/2110030827811737664' })).toBe(120_000)
    expect(watchNeedsMs({ postUrl: 'https://www.tiktok.com/@yahoofinance/video/1' })).toBe(120_000)
  })

  it('ENG-1382 — a long pasted X video needs its moment too (speech, pick, parts) before the watch', () => {
    expect(watchNeedsMs({ postUrl: 'https://x.com/cb_doge/status/2110915288296575280', long: true })).toBe(120_000 + X_MOMENT_MIN_MS)
    expect(watchNeedsMs({ postUrl: 'https://x.com/cb_doge/status/2110915288296575280' })).toBe(120_000)
  })
})

describe('clipLengthReason (ENG-1382)', () => {
  it('names the real length and the limit (it said "too long or too short")', () => {
    expect(clipLengthReason(1277.4)).toBe('this video is 21 minutes long; only clips up to 5 minutes can be used.')
    expect(clipLengthReason(2)).toBe('this video is only 2 seconds long; clips must be at least 8 seconds.')
  })
})

describe('a clip reached too late waits for a slot of its own', () => {
  const x = (n: number) => ({ postUrl: `https://x.com/a/status/${n}`, platform: 'x' as const, account: `@a${n}`, caption: '' })
  const waiting = { postUrl: 'https://x.com/a/status/1', platform: 'x', account: '@a1', caption: '' }

  it('in the first slot any late clip waits; in its own slot the first is always watched and a later one waits again (staging, 14 Oct)', () => {
    expect(mayWaitForOwnSlot({}, 0)).toBe(true)
    expect(mayWaitForOwnSlot({}, 2)).toBe(true)
    expect(mayWaitForOwnSlot({ pendingLong: waiting }, 0)).toBe(false)
    expect(mayWaitForOwnSlot({ pendingLong: waiting }, 1)).toBe(true)
    expect(mayWaitForOwnSlot({ longTried: true }, 1)).toBe(false)
  })

  it('the clips still waiting replace the old list, so a clip already watched is never on it again', () => {
    expect(waitingClips([x(2), { ...x(3), long: true }])).toEqual({
      pendingLong: { postUrl: x(2).postUrl, platform: 'x', account: '@a2', caption: '' },
      pendingShort: true,
      pendingMore: [{ postUrl: x(3).postUrl, platform: 'x', account: '@a3', caption: '', long: true }],
    })
    const last = waitingClips([{ ...x(4), long: true }])
    expect(last).toEqual({ pendingLong: { postUrl: x(4).postUrl, platform: 'x', account: '@a4', caption: '' }, pendingShort: undefined, pendingMore: undefined })
    // Spread over a page that had more waiting, nothing old is left behind.
    expect({ pendingMore: [waiting], pendingShort: true, ...last }).toMatchObject({ pendingMore: undefined, pendingShort: undefined })
  })
})
