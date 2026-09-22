/**
 * ENG-778 — the free length pre-check. Pure parse on the shape the watch page publishes, and a
 * fetch wrapper that never throws: an outage here must degrade to "length unknown", not block
 * every watch.
 */
import { describe, expect, it, vi } from 'vitest'

import { fetchYouTubeVideoInfo, parseYouTubeVideoInfo, youTubeVideoId } from '@/lib/ingest/youtube-metadata'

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

describe('youTubeVideoId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=HtSuA80QTyo', 'HtSuA80QTyo'],
    ['https://youtu.be/HtSuA80QTyo?t=5', 'HtSuA80QTyo'],
    ['https://www.youtube.com/shorts/VV_JW4iCni0', 'VV_JW4iCni0'],
    ['https://www.youtube.com/embed/abc123def45', 'abc123def45'],
    ['https://www.youtube.com/@mitocw', null],
    ['not a url', null],
  ])('%s → %s', (url, id) => {
    expect(youTubeVideoId(url)).toBe(id)
  })
})

const PLAYER_JSON = JSON.stringify({ playabilityStatus: { status: 'UNPLAYABLE' }, videoDetails: { videoId: 'nepKKz-MzFM', title: 'Lex #496', lengthSeconds: '15502' } })

describe('fetchYouTubeVideoInfo', () => {
  it('asks the player endpoint FIRST and reads lengthSeconds from it (the route that answers a datacenter address)', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('/youtubei/v1/player')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body)).videoId).toBe('nepKKz-MzFM')
      return new Response(PLAYER_JSON, { status: 200 })
    }) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://www.youtube.com/watch?v=nepKKz-MzFM', { fetchImpl })).resolves.toEqual({
      durationSeconds: 15502,
      title: 'Lex #496',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1) // the page was never needed
  })

  it('falls back to the watch page when the player endpoint gives nothing', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/youtubei/') ? new Response('{}', { status: 200 }) : new Response(PAGE, { status: 200 }),
    ) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://www.youtube.com/watch?v=HtSuA80QTyo', { fetchImpl })).resolves.toEqual({
      durationSeconds: 3202,
      title: 'Lecture 1: Algorithmic Thinking, Peak Finding & more',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('when YouTube refuses both length routes, oEmbed still supplies the title (length stays unknown)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/oembed')
        ? new Response(JSON.stringify({ title: 'Lecture 1: Algorithmic Thinking' }), { status: 200 })
        : new Response('stub', { status: 200 }),
    ) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://www.youtube.com/watch?v=HtSuA80QTyo', { fetchImpl })).resolves.toEqual({
      durationSeconds: null,
      title: 'Lecture 1: Algorithmic Thinking',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    warn.mockRestore()
  })

  it('fails OPEN and says so: both routes empty, a non-200, or a network error is null', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notOk = vi.fn(async () => new Response('nope', { status: 429 })) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://youtu.be/HtSuA80QTyo', { fetchImpl: notOk })).resolves.toBeNull()
    const empty = vi.fn(async () => new Response('<html></html>', { status: 200 })) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://youtu.be/HtSuA80QTyo', { fetchImpl: empty })).resolves.toBeNull()
    const boom = vi.fn(async () => { throw new Error('ECONNRESET') }) as unknown as typeof fetch
    await expect(fetchYouTubeVideoInfo('https://youtu.be/HtSuA80QTyo', { fetchImpl: boom })).resolves.toBeNull()
    expect(warn).toHaveBeenCalledTimes(3)
    expect(String(warn.mock.calls[0][0])).toMatch(/length unknown for HtSuA80QTyo/)
    warn.mockRestore()
  })
})
