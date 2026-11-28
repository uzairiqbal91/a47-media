import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const resolveShareLink = vi.fn()
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn(async () => ({})) }))
vi.mock('@/lib/share-links/resolve', () => ({ resolveShareLink: (...args: unknown[]) => resolveShareLink(...args) }))

import { GET } from './route'

const visit = (code: string, ip = '203.0.113.9') =>
  GET(new NextRequest(`https://stg.a47media.com/api/s/${code}`, { headers: { 'x-forwarded-for': ip } }), { params: Promise.resolve({ code }) })

describe('GET /api/s/[code]', () => {
  beforeEach(() => { resolveShareLink.mockReset() })

  it('returns the one item, never cached and not indexed', async () => {
    const item = { kind: 'video', title: 'Made with A47', allowDownload: false, durationSec: 8, fileUrl: 'https://x/sign/a', fileExpiresAt: 'z' }
    resolveShareLink.mockResolvedValue(item)
    const res = await visit('AAAAAAAAAAAAAAAAAAAAAA')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(item)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.headers.get('x-robots-tag')).toContain('noindex')
    expect(resolveShareLink).toHaveBeenCalledWith(expect.anything(), 'AAAAAAAAAAAAAAAAAAAAAA')
  })

  it('every refusal is the same 404', async () => {
    resolveShareLink.mockResolvedValue(null)
    const bodies = new Set<string>()
    for (const code of ['nope', 'AAAAAAAAAAAAAAAAAAAAAB', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']) {
      const res = await visit(code, '203.0.113.10')
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toContain('no-store')
      bodies.add(await res.text())
    }
    expect(bodies.size).toBe(1)
  })

  it('a database error is a 503, not "unavailable"', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    resolveShareLink.mockImplementation(async () => { throw new Error('down') })
    expect((await visit('AAAAAAAAAAAAAAAAAAAAAA', '203.0.113.11')).status).toBe(503)
    logged.mockRestore()
  })

  it('slows down one visitor making too many requests', async () => {
    resolveShareLink.mockResolvedValue(null)
    const statuses: number[] = []
    for (let i = 0; i < 61; i += 1) statuses.push((await visit('AAAAAAAAAAAAAAAAAAAAAA', '203.0.113.12')).status)
    expect(statuses.at(-1)).toBe(429)
  })
})
