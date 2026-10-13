// @vitest-environment node
/** How much of a slot each clip needs: what the hunt compares before watching (a late one waits for its own slot). */
import { describe, expect, it } from 'vitest'
import { YOUTUBE_WATCH_NEEDS_MS, watchNeedsMs } from '../chat-reel'
import { YOUTUBE_MOMENT_MIN_MS } from '@/lib/ingest/youtube-moment'

describe('watchNeedsMs', () => {
  it('a YouTube clip needs its paid download and watch; a long one its moment too; any other clip the watch', () => {
    expect(watchNeedsMs({ postUrl: 'https://www.youtube.com/shorts/klqwovZ_o18' })).toBe(YOUTUBE_WATCH_NEEDS_MS)
    expect(watchNeedsMs({ postUrl: 'https://www.youtube.com/watch?v=S6l3aRsecuE', long: true })).toBe(120_000 + YOUTUBE_MOMENT_MIN_MS)
    expect(watchNeedsMs({ postUrl: 'https://x.com/NASAKennedy/status/2110030827811737664' })).toBe(120_000)
    expect(watchNeedsMs({ postUrl: 'https://www.tiktok.com/@yahoofinance/video/1' })).toBe(120_000)
  })
})
