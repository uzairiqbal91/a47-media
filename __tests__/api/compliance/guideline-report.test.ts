/**
 * §15 U10 — the counts route.
 *
 * Two properties are load-bearing and neither is about arithmetic (that is covered in
 * `guideline-compliance-report.test.ts`):
 *
 *   1. STAFF ONLY, and a non-staff caller gets a 404 rather than a 403 — the route reports across
 *      every client at once, so its very existence should not be enumerable.
 *   2. A FAILED CLEARANCE READ is an explicit flag, never inferred from an empty array. "No
 *      operator cleared anything" and "we could not read the clearances" are different facts, and
 *      the second one silently reported as the first is how a judge-error rate of zero gets
 *      believed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }))

import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { GET } from '@/app/api/compliance/guideline-report/route'

const getUser = vi.fn()

function service(opts: {
  isStaff?: boolean
  staffError?: boolean
  rows?: unknown[]
  rowsError?: boolean
  clearances?: unknown[]
  clearanceError?: boolean
}) {
  return {
    rpc: async () => ({
      data: opts.staffError ? null : opts.isStaff ?? true,
      error: opts.staffError ? { message: 'rpc down' } : null,
    }),
    from: (table: string) => {
      const isAudit = table === 'client_workspace_audit_log'
      const result = isAudit
        ? { data: opts.clearanceError ? null : opts.clearances ?? [], error: opts.clearanceError ? { message: 'down' } : null }
        : { data: opts.rowsError ? null : opts.rows ?? [], error: opts.rowsError ? { message: 'down' } : null }
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.gte = () => b
      b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve)
      return b
    },
  } as never
}

const req = (qs = '') => new NextRequest(`http://localhost/api/compliance/guideline-report${qs}`)

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

describe('access', () => {
  it('401 when unauthenticated', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await GET(req())).status).toBe(401)
  })

  it('404 — not 403 — for a non-staff caller, so the route is not enumerable', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({ isStaff: false }))
    expect((await GET(req())).status).toBe(404)
  })

  it('500 when the staff check itself fails — never a fall-through to the data', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({ staffError: true }))
    expect((await GET(req())).status).toBe(500)
  })

  it('400 on a malformed workspace_id, before any query', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({}))
    expect((await GET(req('?workspace_id=not-a-uuid'))).status).toBe(400)
  })
})

describe('the report', () => {
  it('defaults to the plan’s third-week window and carries the mute threshold with it', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({}))
    const data = await (await GET(req())).json()
    expect(data.windowDays).toBe(21)
    // A muted rule read without its threshold is a number nobody can check, and the threshold is an
    // env var that differs per environment.
    expect(typeof data.muteThreshold).toBe('number')
    expect(typeof data.muteMinBlocks).toBe('number')
  })

  it('clamps the window rather than trusting the query string', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({}))
    expect((await (await GET(req('?days=9999'))).json()).windowDays).toBe(90)
    expect((await (await GET(req('?days=-5'))).json()).windowDays).toBe(1)
    // `0` and an unparseable value both take the DEFAULT rather than clamping to 1: a zero-day
    // window is not a request anyone means, and answering it with "the last 86 milliseconds" would
    // report an empty fleet as a real measurement.
    expect((await (await GET(req('?days=0'))).json()).windowDays).toBe(21)
    expect((await (await GET(req('?days=nonsense'))).json()).windowDays).toBe(21)
  })

  it('500s on a verdict-read failure rather than reporting an empty fleet', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({ rowsError: true }))
    expect((await GET(req())).status).toBe(500)
  })

  it('flags a FAILED clearance read explicitly, and still returns the counts', async () => {
    // Without the flag, "we could not read the clearances" is indistinguishable from "nobody
    // cleared anything" — and the second reads as a judge-error rate of zero.
    vi.mocked(createServiceClient).mockResolvedValue(service({
      rows: [{ id: 'a', client_workspace_id: 'ws', created_at: '2026-08-17T00:00:00Z', guideline_verdict: 'compliant', guideline_check: null }],
      clearanceError: true,
    }))
    const res = await GET(req())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.clearanceReadFailed).toBe(true)
    expect(data.workspaces[0].compliant).toBe(1)
  })

  it('reports clearanceReadFailed=false when the read simply found nothing', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({ rows: [], clearances: [] }))
    expect((await (await GET(req())).json()).clearanceReadFailed).toBe(false)
  })

  it('reads the disposition off the audit row’s new_value, tolerating a missing one', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(service({
      rows: [{ id: 'a', client_workspace_id: 'ws', created_at: '2026-08-17T00:00:00Z', guideline_verdict: 'compliant', guideline_check: null }],
      clearances: [
        { client_workspace_id: 'ws', new_value: { disposition: 'judge_was_wrong' } },
        { client_workspace_id: 'ws', new_value: null },
      ],
    }))
    const data = await (await GET(req())).json()
    expect(data.workspaces[0].clearances).toBe(2)
    expect(data.workspaces[0].dispositions.judge_was_wrong).toBe(1)
  })
})
