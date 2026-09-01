/**
 * ENG-404 U7 — GET /api/w/[workspaceId]/writer-inputs (R9, R10; KTD6).
 *
 * The load-bearing case is the PARITY one: the route's payload must deep-equal the resolver's
 * output. A route-local query here would be a second implementation of "what does the writer read",
 * free to disagree with the agent's answer — and a panel that disagrees with the agent about what
 * the agent reads is worse than having neither.
 *
 * The other one that matters is AE9: a piece with no record must come back as an explicit
 * not-recorded state, never as an empty input list that reads like "this piece used nothing".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: vi.fn(),
  staffSessionErrorResponse: vi.fn(),
}))
vi.mock('@/lib/agent/standing-writer-inputs', () => ({
  resolveStandingWriterInputs: vi.fn(),
  resolvePieceWriterInputs: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  resolveStandingWriterInputs,
  resolvePieceWriterInputs,
} from '@/lib/agent/standing-writer-inputs'
import { GET } from '@/app/api/w/[workspaceId]/writer-inputs/route'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const RUN = '22222222-2222-2222-2222-222222222222'
const getUser = vi.fn()

const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }
const req = (qs = '') =>
  new NextRequest(`http://localhost/api/w/${WS}/writer-inputs${qs}`)

const RESOLVER_OUTPUT = {
  workspaceId: WS,
  inputs: [
    {
      section: 'house_lens',
      label: 'House Lens',
      present: true,
      sourceTable: 'lens_versions',
      sourceId: 'lv-9',
      version: 4,
      savedAt: '2026-08-01T00:00:00Z',
      state: 'not_live',
      stateReason: 'A newer Master Lens draft (v5) is saved…',
    },
  ],
  lastGeneration: null,
  hasNotLiveInput: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: {} as never,
    workspaceId: WS,
  })
  vi.mocked(staffSessionErrorResponse).mockReturnValue(
    NextResponse.json({ error: 'denied' }, { status: 403 }),
  )
  vi.mocked(resolveStandingWriterInputs).mockResolvedValue(RESOLVER_OUTPUT as never)
})

describe('GET writer-inputs — workspace view', () => {
  it('payload deep-equals the resolver output (no route-local queries)', async () => {
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(RESOLVER_OUTPUT)
  })

  it('passes the VERIFIED session user, never a request field', async () => {
    await GET(req(), PARAMS)
    expect(resolveStandingWriterInputs).toHaveBeenCalledWith(expect.anything(), WS, USER)
  })

  it('a resolve failure is a 500, not an empty panel', async () => {
    // An empty list would read as "this client has no inputs" — the opposite of what happened.
    vi.mocked(resolveStandingWriterInputs).mockRejectedValue(new Error('assembly exploded'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('resolve_failed')
  })
})

describe('GET writer-inputs — per-piece view (R10 / AE9)', () => {
  it('returns the recorded manifest for a piece that has one', async () => {
    const record = {
      runId: RUN,
      contentOutputId: 'co-1',
      surface: 'pipeline_writer',
      recordedAt: '2026-08-02T00:00:00Z',
      entries: [{ section: 'house_lens', label: 'House Lens', present: true }],
    }
    vi.mocked(resolvePieceWriterInputs).mockResolvedValue({ outcome: 'found', record } as never)
    const res = await GET(req(`?runId=${RUN}`), PARAMS)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ recorded: true, record })
  })

  it('AE9 — a piece generated before the recorder shows an explicit not-recorded state', async () => {
    vi.mocked(resolvePieceWriterInputs).mockResolvedValue({
      outcome: 'absent',
      reason: 'pre_recorder',
    } as never)
    const res = await GET(req(`?runId=${RUN}`), PARAMS)
    expect(res.status).toBe(200)
    // Explicitly NOT an empty entries array — that would read as "this piece used nothing".
    expect(await res.json()).toEqual({ recorded: false, reason: 'pre_recorder' })
  })

  it("passes the resolver's reason through instead of always answering pre_recorder", async () => {
    // The route used to hardcode `pre_recorder` for every absence, telling an operator a piece
    // generated yesterday predated a feature that was already running when it was made.
    vi.mocked(resolvePieceWriterInputs).mockResolvedValue({
      outcome: 'absent',
      reason: 'recording_failed',
    } as never)
    const res = await GET(req(`?runId=${RUN}`), PARAMS)
    expect(await res.json()).toEqual({ recorded: false, reason: 'recording_failed' })
  })

  it('a FAILED read is a 500, not a not-recorded answer', async () => {
    // The lie AE9 exists to prevent: reporting a claim about the feature's history on the strength
    // of a query that errored.
    vi.mocked(resolvePieceWriterInputs).mockResolvedValue({
      outcome: 'read_failed',
      error: 'connection reset',
    } as never)
    const res = await GET(req(`?runId=${RUN}`), PARAMS)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('resolve_failed')
  })

  it('rejects a malformed run id rather than interpolating it', async () => {
    const res = await GET(req('?runId=not-a-uuid'), PARAMS)
    expect(res.status).toBe(400)
    expect(resolvePieceWriterInputs).not.toHaveBeenCalled()
  })
})

describe('GET writer-inputs — authorization (KTD6)', () => {
  it('a non-staff caller receives 403 and the resolver never runs', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({ ok: false, reason: 'not_staff' })
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(403)
    expect(resolveStandingWriterInputs).not.toHaveBeenCalled()
  })

  it('an unauthenticated caller receives 401', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(req(), PARAMS)
    expect(res.status).toBe(401)
    expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
  })
})
