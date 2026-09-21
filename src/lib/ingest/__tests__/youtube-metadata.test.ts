/**
 * ENG-778 — the free length pre-check. Pure parse on the shape the watch page publishes, and a
 * fetch wrapper that never throws: an outage here must degrade to "length unknown", not block
 * every watch.
 */
import { describe, expect, it, vi } from 'vitest'

import { fetchYouTubeVideoInfo, parseYouTubeVideoInfo } from '@/lib/ingest/youtube-metadata'

const PAGE = `<html><head><meta name="title" content="Lecture 1: Algorithmic Thinking, Peak Finding &amp; more"></head>
<body><script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"HtSuA80QTyo","title":"Lecture 1","lengthSeconds":"3202","channelId":"x"}};</script></body></html>`

describe('parseYouTubeVideoInfo', () => {
  it('reads lengthSeconds and the meta title', () => {
    expect(parseYouTubeVideoInfo(PAGE)).toEqual({ durationSeconds: 3202, title: 'Lecture 1: Algorithmic Thinking, Peak Finding & more' })
  })
  it('a page without the player response is "unknown", never zero', () => {
    expect(parseYouTubeVideoInfo('<html>consent wall</html>')).toEqual({ durationSeconds: null, title: null })
    expect(parseYouTubeVideoInfo('"lengthSeconds":"0"')).toEqual({ durationSeconds: null, title: null })
  })
})

describe('fetchYouTubeVideoInfo', () => {
  it('returns the parsed info on a 200', async () => {
    const fetchImpl = vi.fn(async () => new Response(PAGE, { status: 200 })) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://www.youtube.com/watch?v=HtSuA80QTyo', { fetchImpl })).resolves.toEqual({
      durationSeconds: 3202,
      title: 'Lecture 1: Algorithmic Thinking, Peak Finding & more',
    })
  })
  it('fails OPEN: a non-200, an empty page, or a network error is null', async () => {
    const notOk = vi.fn(async () => new Response('nope', { status: 429 })) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://youtu.be/x', { fetchImpl: notOk })).resolves.toBeNull()
    const empty = vi.fn(async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://youtu.be/x', { fetchImpl: empty })).resolves.toBeNull()
    const boom = vi.fn(async () => { throw new Error('ECONNRESET') }) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://youtu.be/x', { fetchImpl: boom })).resolves.toBeNull()
  })
})
