import { describe, it, expect, vi, beforeEach } from 'vitest'

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

import { monidHttpInput, monidRows, runMonidJson } from '@/lib/ingest/monid-run'

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.MONID_API_KEY
})

describe('monidRows', () => {
  it('unwraps items, data arrays, or a single object', () => {
    expect(monidRows(null)).toEqual([])
    expect(monidRows([{ a: 1 }])).toEqual([{ a: 1 }])
    expect(monidRows({ items: [{ a: 1 }] })).toEqual([{ a: 1 }])
    expect(monidRows({ data: [{ a: 1 }] })).toEqual([{ a: 1 }])
    expect(monidRows({ text: 'hi' })).toEqual([{ text: 'hi' }])
  })
})

describe('runMonidJson', () => {
  it('returns null when no key is set — never starts a run', async () => {
    expect(await runMonidJson({
      provider: 'tikhub',
      endpoint: '/x',
      input: { query: { tweet_id: '1' } },
      label: 'test',
    })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('starts a run, polls until COMPLETED, and returns output', async () => {
    process.env.MONID_API_KEY = 'test-key'
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'run-1' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'RUNNING' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'COMPLETED', output: { text: 'hi' } }),
      })
    const out = await runMonidJson({
      provider: 'apify',
      endpoint: '/x',
      input: { body: { url: 'https://example.com' } },
      waitMs: 20_000,
      label: 'test',
    })
    expect(out).toEqual({ text: 'hi' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('a FAILED poll is null, never a throw', async () => {
    process.env.MONID_API_KEY = 'test-key'
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'run-1' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'FAILED' }) })
    await expect(runMonidJson({
      provider: 'apify',
      endpoint: '/x',
      input: { body: {} },
      waitMs: 20_000,
      label: 'test',
    })).resolves.toBeNull()
  })

  it('ENG-1368: query and path go out as Monid\'s queryParams / pathParams, never inside the body', async () => {
    process.env.MONID_API_KEY = 'test-key'
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'run-1' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'COMPLETED', output: { ok: 1 } }) })
    await runMonidJson({
      provider: 'tikhub',
      endpoint: '/api/v1/tiktok/app/v3/fetch_one_video_by_share_url',
      input: { query: { share_url: 'https://m.tiktok.com/v/1.html' } },
      waitMs: 20_000,
      label: 'test',
    })
    const sent = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)
    expect(sent.input).toEqual({ queryParams: { share_url: 'https://m.tiktok.com/v/1.html' } })
    expect(monidHttpInput({ body: { a: 1 }, path: { id: 'x' }, query: {} })).toEqual({ body: { a: 1 }, pathParams: { id: 'x' } })
  })

  it('a COMPLETED run whose provider answered 4xx/5xx is null (MrScraper 403, TikHub 422)', async () => {
    process.env.MONID_API_KEY = 'test-key'
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'run-1' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'COMPLETED', providerResponse: { httpStatus: 422 }, output: { detail: 'bad' } }),
      })
    await expect(runMonidJson({ provider: 'tikhub', endpoint: '/x', input: { query: { a: '1' } }, waitMs: 20_000, label: 'test' })).resolves.toBeNull()
  })

  it('Monid\'s TIME_OUT status ends the poll as a miss', async () => {
    process.env.MONID_API_KEY = 'test-key'
    fetchMock
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'run-1' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'TIME_OUT' }) })
    await expect(runMonidJson({ provider: 'apify', endpoint: '/x', input: { body: { a: 1 } }, waitMs: 20_000, label: 'test' })).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
