import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))

const readOperatorUrl = vi.fn()

vi.mock('@/lib/ai/read-operator-url', () => ({
  readOperatorUrl: (...args: unknown[]) => readOperatorUrl(...args),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-hero-brief' } } }) },
  }),
}))

import { POST } from './route'

function post(url: string) {
  return POST(new NextRequest('http://localhost/api/ai-videos/product-hero-brief', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  }))
}

describe('product hero brief route', () => {
  beforeEach(() => {
    readOperatorUrl.mockReset()
    readOperatorUrl.mockResolvedValue({
      ok: true,
      source: { candidate: { title: 'Rush soap' }, excerpt: 'A plain soap bar for the sink.' },
    })
  })

  it('refuses a social page before any read', async () => {
    for (const url of ['https://x.com/nasa/status/1', 'https://twitter.com/nasa/status/1', 'https://www.threads.net/@nasa/post/1']) {
      const response = await post(url)
      expect(response.status).toBe(422)
      await expect(response.json()).resolves.toEqual({ error: 'This page could not be opened.' })
    }
    expect(readOperatorUrl).not.toHaveBeenCalled()
  })

  it('blocks the ninth read in a minute', async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await post('https://shop.example/soap')
      expect(response.status).not.toBe(429)
    }
    const blocked = await post('https://shop.example/soap')
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    expect(readOperatorUrl).toHaveBeenCalledTimes(8)
  })
})
