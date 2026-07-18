/**
 * U14 — the ack/resolve route: staff-gated, attribution on resolve, 400 on junk actions, and (review
 * F7) status preconditions — ack only moves open→acked, resolve only open|acked→resolved; anything
 * else answers 409 with the row's current status instead of rewriting history.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'staff-1' }
let isStaff: boolean | null = true
/** The row's CURRENT status — the mock applies the route's preconditions against it. */
let rowStatus: string | null = 'open'
const updates: Array<{ vals: Record<string, unknown>; filters: Record<string, unknown>; inFilter?: unknown[] }> = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  createServiceClient: async () => ({
    rpc: async () => ({ data: isStaff, error: null }),
    from: () => {
      const state = {
        op: 'select',
        vals: null as Record<string, unknown> | null,
        filters: {} as Record<string, unknown>,
        inFilter: undefined as unknown[] | undefined,
      }
      const b: Record<string, unknown> = {}
      b.update = (vals: Record<string, unknown>) => { state.op = 'update'; state.vals = vals; return b }
      b.eq = (col: string, val: unknown) => { state.filters[col] = val; return b }
      b.in = (_col: string, vals: unknown[]) => { state.inFilter = vals; return b }
      b.select = () => b
      b.maybeSingle = async () => {
        if (state.op === 'update') {
          updates.push({ vals: state.vals!, filters: state.filters, inFilter: state.inFilter })
          if (rowStatus === null) return { data: null, error: null } // row gone
          // Apply the preconditions faithfully.
          const statusOk =
            state.inFilter !== undefined ? state.inFilter.includes(rowStatus) : state.filters.status === rowStatus
          return { data: statusOk ? { id: state.filters.id, status: (state.vals as { status: string }).status } : null, error: null }
        }
        // the zero-match re-fetch
        return { data: rowStatus === null ? null : { id: state.filters.id, status: rowStatus }, error: null }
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
  rowStatus = 'open'
  updates.length = 0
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

  it('ack flips open → acked, gated on status=open, and coherently nulls resolution fields', async () => {
    const res = await PATCH(req({ action: 'ack' }), ctx)
    expect(res.status).toBe(200)
    expect(updates[0].vals).toEqual({ status: 'acked', resolved_by: null, resolved_at: null })
    expect(updates[0].filters).toMatchObject({ id: 'alert-1', status: 'open' })
  })

  it('resolve stamps resolved_by + resolved_at, gated on open|acked', async () => {
    rowStatus = 'acked'
    const res = await PATCH(req({ action: 'resolve' }), ctx)
    expect(res.status).toBe(200)
    expect(updates[0].vals).toMatchObject({ status: 'resolved', resolved_by: 'staff-1' })
    expect(updates[0].vals.resolved_at).toBeTruthy()
    expect(updates[0].inFilter).toEqual(['open', 'acked'])
  })

  it('review F7: ack on a RESOLVED alert → 409 with the current status (never un-resolves)', async () => {
    rowStatus = 'resolved'
    const res = await PATCH(req({ action: 'ack' }), ctx)
    expect(res.status).toBe(409)
    const body = await (res as Response).json()
    expect(body.status).toBe('resolved')
  })

  it('review F7: resolve on an already-RESOLVED alert → 409 (no double resolution attribution)', async () => {
    rowStatus = 'resolved'
    expect((await PATCH(req({ action: 'resolve' }), ctx)).status).toBe(409)
  })

  it('review F7: ack on an ACKED alert → 409, not a silent rewrite', async () => {
    rowStatus = 'acked'
    expect((await PATCH(req({ action: 'ack' }), ctx)).status).toBe(409)
  })

  it('404 when the alert does not exist', async () => {
    rowStatus = null
    expect((await PATCH(req({ action: 'ack' }), ctx)).status).toBe(404)
  })
})
