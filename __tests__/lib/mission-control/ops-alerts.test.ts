/**
 * U14 (R16) — the ops-alerts loader: staff-gated, open-first ordering, honest per-status caps with
 * true totals, and a pre-DDL missing table degrading to an empty panel (never a crashed page).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { listOpsAlerts } from '@/lib/mission-control/ops-alerts'

const STAFF = 'staff-1'

function alertRow(id: string, status: string, lastSeen: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    kind: 'refund_failure',
    dedupe_key: `gen-${id}`,
    message: `alert ${id}`,
    context: {},
    occurrence_count: 1,
    first_seen_at: '2026-07-19T00:00:00Z',
    last_seen_at: lastSeen,
    status,
    resolved_by: null,
    resolved_at: null,
    ...extra,
  }
}

/** Faithful double: filters by .eq, orders by .order, count = pre-limit matching set. */
function makeClient(rows: Array<Record<string, unknown>>, opts: { isStaff?: boolean | null; tableMissing?: boolean } = {}) {
  const from = (name: string) => {
    let matched = name === 'ops_alerts' ? [...rows] : []
    let limit: number | null = null
    let orderCol: string | null = null
    let ascending = true
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = (col: string, val: unknown) => {
      matched = matched.filter((r) => r[col] === val)
      return builder
    }
    builder.order = (col: string, o?: { ascending?: boolean }) => {
      orderCol = col
      ascending = o?.ascending ?? true
      return builder
    }
    builder.limit = (n: number) => {
      limit = n
      return builder
    }
    builder.then = (resolve: (v: unknown) => unknown) => {
      if (opts.tableMissing) {
        return Promise.resolve({ data: null, count: null, error: { message: 'relation "public.ops_alerts" does not exist' } }).then(resolve)
      }
      if (orderCol) {
        matched.sort((a, b) => String(a[orderCol!]).localeCompare(String(b[orderCol!])) * (ascending ? 1 : -1))
      }
      const count = matched.length
      const data = limit === null ? matched : matched.slice(0, limit)
      return Promise.resolve({ data, count, error: null }).then(resolve)
    }
    return builder
  }

  return {
    from,
    rpc: vi.fn(async (fn: string) => (fn === 'is_staff' ? { data: opts.isStaff ?? true, error: null } : { data: null, error: null })),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('listOpsAlerts', () => {
  it('non-staff → empty list, and the table is never even queried meaningfully', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([alertRow('a', 'open', '2026-07-19T01:00:00Z')], { isStaff: false }) as never)
    const res = await listOpsAlerts('someone')
    expect(res.alerts).toHaveLength(0)
    expect(res.totals).toEqual({ open: 0, acked: 0, resolved: 0 })
  })

  it('orders open-first, newest last_seen_at first within each status, and reports true totals', async () => {
    const rows = [
      alertRow('r1', 'resolved', '2026-07-19T05:00:00Z'),
      alertRow('o-old', 'open', '2026-07-19T01:00:00Z'),
      alertRow('o-new', 'open', '2026-07-19T03:00:00Z'),
      alertRow('a1', 'acked', '2026-07-19T02:00:00Z'),
    ]
    vi.mocked(createServiceClient).mockResolvedValue(makeClient(rows) as never)
    const res = await listOpsAlerts(STAFF)
    expect(res.alerts.map((a) => a.id)).toEqual(['o-new', 'o-old', 'a1', 'r1'])
    expect(res.totals).toEqual({ open: 2, acked: 1, resolved: 1 })
  })

  it('missing table (pre-DDL) → empty panel, no throw, and flagged PARTIAL', async () => {
    // ENG-436: the empty list was always right; the silence was not. The launchpad hides the whole
    // Platform alerts fold at zero, so without this flag a read failure and a healthy platform are
    // the same screen — and the reassuring one is the wrong default during an incident.
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([], { tableMissing: true }) as never)
    const res = await listOpsAlerts(STAFF)
    expect(res.alerts).toHaveLength(0)
    expect(res.partial).toBe(true)
  })

  it('reports partial: false when the read succeeded but there is genuinely nothing', async () => {
    // A true zero. The fold is allowed to disappear for this one.
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([]) as never)
    const res = await listOpsAlerts(STAFF)
    expect(res).toMatchObject({ alerts: [], partial: false })
  })

  it('reports partial: false for a non-staff caller', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([], { isStaff: false }) as never)
    expect(await listOpsAlerts('outsider')).toMatchObject({ partial: false })
  })

  it('caps each status at 50 while the totals stay honest', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => alertRow(`o${String(i).padStart(2, '0')}`, 'open', `2026-07-19T0${i % 9}:00:00Z`))
    vi.mocked(createServiceClient).mockResolvedValue(makeClient(rows) as never)
    const res = await listOpsAlerts(STAFF)
    expect(res.alerts).toHaveLength(50)
    expect(res.totals.open).toBe(60)
  })
})
