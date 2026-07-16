/**
 * O4 — `POST /api/workspaces` starts a client in onboarding.
 *
 * DoD #1: Add Client creates a row with `onboarding_status='onboarding'`. The column defaults to
 * 'onboarding', but the route sets it explicitly — the intent is load-bearing (it's what the O6
 * hard gate keys off), so this test pins it to the insert payload.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

import { createClient } from '@/lib/supabase/server'
import { POST } from '@/app/api/workspaces/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const getUser = vi.fn()
const rpc = vi.fn()
const insert = vi.fn()
const insertSingle = vi.fn()

function req(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/workspaces', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  insertSingle.mockResolvedValue({
    data: { id: 'w1', name: 'Acme', slug: 'acme', onboarding_status: 'onboarding' },
    error: null,
  })
  insert.mockReturnValue({ select: () => ({ single: insertSingle }) })
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  rpc.mockResolvedValue({ data: true, error: null })
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser }, rpc, from: () => ({ insert }) }) as never,
  )
})

describe('POST /api/workspaces — onboarding lifecycle (O4)', () => {
  it('inserts a client with onboarding_status = onboarding', async () => {
    const res = await POST(req({ name: 'Acme' }))
    expect(res.status).toBe(201)
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Acme',
        created_by: STAFF,
        onboarding_status: 'onboarding',
      }),
    )
  })

  it('name-only create works (slug auto-generated), still onboarding', async () => {
    const res = await POST(req({ name: 'Berita KS' }))
    expect(res.status).toBe(201)
    const payload = insert.mock.calls[0][0] as Record<string, unknown>
    expect(payload.slug).toBe('berita-ks')
    expect(payload.onboarding_status).toBe('onboarding')
  })
})
