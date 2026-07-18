/**
 * U14 — the ack/resolve route: staff-gated, attribution on resolve, 400 on junk actions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'staff-1' }
let isStaff: boolean | null = true
const updates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown> }> = []
let updatedRow: Record<string, unknown> | null = { id: 'alert-1', status: 'acked' }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  createServiceClient: async () => ({
    rpc: async () => ({ data: isStaff, error: null }),
    from: () => {
      const state = { vals: null as Record<string, unknown> | null, filters: {} as Record<string, unknown> }
      const b: Record<string, unknown> = {}
      b.update = (vals: Record<string, unknown>) => { state.vals = vals; return b }
      b.eq = (col: string, val: unknown) => { state.filters[col] = val; return b }
      b.select = () => b
      b.maybeSingle = async () => {
        updates.push({ vals: state.vals!, filters: state.filters })
        return { data: updatedRow, error: null }
      }
      return b
    },
  }),
}))

import { PATCH } from './route'

const ctx = { params: Promise.resolve({ id: 'alert-1' }) }
const req = (body: unknown) => ({ json: async () => body }) as never

beforeEach(() => {
  currentUser = { id: 'staff-1' }
  isStaff = true
  updates.length = 0
  updatedRow = { id: 'alert-1', status: 'acked' }
})

describe('PATCH ops-alerts/[id]', () => {
  it('401 unauthenticated', async () => {
    currentUser = null
    expect((await PATCH(req({ action: 'ack' }), ctx)).status).toBe(401)
  })

  it('403 for non-staff — the loader and the mutation agree about who may enter', async () => {
    isStaff = false
    expect((await PATCH(req({ action: 'ack' }), ctx)).status).toBe(403)
    expect(updates).toHaveLength(0)
  })

  it('400 on an unknown action', async () => {
    expect((await PATCH(req({ action: 'delete' }), ctx)).status).toBe(400)
  })

  it('ack flips open → acked without resolution attribution', async () => {
    const res = await PATCH(req({ action: 'ack' }), ctx)
    expect(res.status).toBe(200)
    expect(updates[0].vals).toEqual({ status: 'acked' })
    expect(updates[0].filters.id).toBe('alert-1')
  })

  it('resolve stamps resolved_by + resolved_at', async () => {
    updatedRow = { id: 'alert-1', status: 'resolved' }
    const res = await PATCH(req({ action: 'resolve' }), ctx)
    expect(res.status).toBe(200)
    expect(updates[0].vals).toMatchObject({ status: 'resolved', resolved_by: 'staff-1' })
    expect(updates[0].vals.resolved_at).toBeTruthy()
  })

  it('404 when the alert does not exist', async () => {
    updatedRow = null
    expect((await PATCH(req({ action: 'ack' }), ctx)).status).toBe(404)
  })
})
