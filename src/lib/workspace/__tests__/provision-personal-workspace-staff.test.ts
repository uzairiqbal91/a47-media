import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))

import { provisionPersonalWorkspace, STAFF_CHECK_UNAVAILABLE } from '../provision-personal-workspace'
import { BRAND_NEEDED } from '../brand-launch'

const USER = '11111111-1111-4111-8111-111111111111'

/** A client with no personal workspace yet, that records any insert. */
function client() {
  const inserts: unknown[] = []
  const chain: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'is', 'order', 'limit', 'in', 'neq']) chain[name] = () => chain
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.insert = (row: unknown) => { inserts.push(row); return chain }
  chain.single = async () => ({ data: null, error: { message: 'stop' } })
  return { client: { from: () => chain, rpc: vi.fn() } as unknown as SupabaseClient, inserts }
}

describe('ENG-2206 — a failed staff check never provisions a personal workspace', () => {
  it('refuses with staff_check_unavailable and creates nothing', async () => {
    const { client: c, inserts } = client()
    const result = await provisionPersonalWorkspace(USER, c, { isStaff: vi.fn(async () => null) })
    expect(result).toEqual({ ok: false, reason: STAFF_CHECK_UNAVAILABLE })
    expect(inserts).toEqual([])
  })

  it('staff are still told to make a brand, as before', async () => {
    const { client: c, inserts } = client()
    const result = await provisionPersonalWorkspace(USER, c, { isStaff: vi.fn(async () => true) })
    expect(result).toEqual({ ok: false, reason: BRAND_NEEDED })
    expect(inserts).toEqual([])
  })
})
