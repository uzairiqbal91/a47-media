/**
 * A Studio tab left open showed "t is not iterable": a job-list answer whose body never fully
 * arrived was read as an empty object, and the refresh loop iterated its missing `jobs`.
 * A lost answer is its own outcome (the work may have been done), never an empty success or a
 * plain failure.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pressIdFor, StudioAnswerLost, studioApi } from '../api'

function reply(body: string | ReadableStream, status = 200, type = 'application/json') {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status, headers: { 'content-type': type } })))
}

describe('studioApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['a success cut off mid-answer', () => reply('{"jobs":[{"id":"a"')],
    ['a body stream that breaks', () => reply(new ReadableStream({ pull: (c) => c.error(new TypeError('network error')) }))],
    ['a connection that drops before any answer', () => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))],
    ['a gateway error page after the work may have started', () => reply('<html>504 Gateway Timeout</html>', 504, 'text/html')],
    ['a request that hangs until its timer runs out', () => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('signal timed out', 'TimeoutError')))],
  ])('reports %s as a lost answer, not an empty one or a failure', async (_label, arrange) => {
    arrange()
    await expect(studioApi.jobs({ scope: 'all' })).rejects.toBeInstanceOf(StudioAnswerLost)
  })

  it('passes the server’s own refusal through as a plain failure', async () => {
    reply('{"error":"Write a few words first, then Enhance."}', 400)
    const err = await studioApi.enhance({ prompt: 'a', options: {}, inputs: [] }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(StudioAnswerLost)
    expect((err as Error).message).toBe('Write a few words first, then Enhance.')
  })

  it('lets a cancel stay a cancel', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('The operation was aborted', 'AbortError')))
    await expect(studioApi.jobs({ scope: 'all' })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('hands a whole answer through untouched, and sends Generate’s press id', async () => {
    reply('{"jobs":[]}')
    await expect(studioApi.jobs({ scope: 'all' })).resolves.toEqual({ jobs: [] })

    reply('{"job":{"id":"j1"}}', 201)
    await studioApi.create({ prompt: 'a red kite', options: {}, inputs: [], clientRequestId: 'press-1' })
    const sent = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))
    expect(sent.clientRequestId).toBe('press-1')
  })
})

describe('pressIdFor', () => {
  const mint = () => 'fresh-id'

  it('reuses the id of a press no job has confirmed yet, when the same job is pressed again', () => {
    expect(pressIdFor({ key: 'kite|16:9', id: 'first-id' }, 'kite|16:9', mint)).toBe('first-id')
  })

  it('gives a changed draft, or a first press, its own new id', () => {
    expect(pressIdFor({ key: 'kite|16:9', id: 'first-id' }, 'kite|9:16', mint)).toBe('fresh-id')
    expect(pressIdFor(null, 'kite|16:9', mint)).toBe('fresh-id')
  })
})
