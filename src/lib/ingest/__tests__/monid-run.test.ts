import { describe, it, expect, vi, beforeEach } from 'vitest'

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

import { monidRows, runMonidJson } from '@/lib/ingest/monid-run'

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
})
