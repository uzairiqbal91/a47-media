/**
 * Route-boundary tests for
 * `POST /api/clients/[workspaceId]/master-lens/[lensId]/client-confirmation` (U9b · R35).
 *
 * Helper behaviour lives in `__tests__/lib/clients/lens-client-confirmation.test.ts`; the database
 * guard is proved against a real Postgres in `__tests__/integration/lens-definitive-guard.test.ts`.
 * What is covered HERE is the contract only this boundary owns: the documented status codes, the
 * validation branches, and — most importantly — that every attribution field is derived server-side
 * and that a caller supplying those fields in the body cannot influence what is written.
 *
 * The route shipped with none of this. The sibling promotion route was caught in review missing its
 * ownership check, and its tests were written after; this file is that lesson applied up front.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/lens-client-confirmation', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/clients/lens-client-confirmation')
  >('@/lib/clients/lens-client-confirmation')
  return { ...actual, recordClientConfirmation: vi.fn() }
})

import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { recordClientConfirmation } from '@/lib/clients/lens-client-confirmation'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/[lensId]/client-confirmation/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

const CONFIRMATION = {
  versionId: VERSION,
  versionNumber: 2,
  confirmedAt: '2026-08-06T00:00:00Z',
  confirmedByName: 'Dana',
  recordedByName: 'Andre',
  note: null,
  supersededByNewerVersion: false,
}

/** A session client whose only job here is the `publishers` display-name lookup. */
function makeSessionClient(publisher: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: () => Promise.resolve({ data: publisher, error: null }) }),
      }),
    }),
  }
}

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/clients/x/master-lens/y/client-confirmation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ workspaceId: WS, lensId: LENS }) },
  )
}

const VALID = { confirmed_by_name: 'Dana', version_id: VERSION }

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    client: makeSessionClient({ display_name: 'Andre', name: 'andre' }),
    workspace: { id: WS },
  } as never)
  vi.mocked(createServiceClient).mockResolvedValue({} as never)
  vi.mocked(recordClientConfirmation).mockResolvedValue({
    status: 'ok',
    confirmation: CONFIRMATION,
  } as never)
})

describe('auth and staff gating', () => {
  it('401 when there is no signed-in user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await post(VALID)
    expect(res.status).toBe(401)
    expect(recordClientConfirmation).not.toHaveBeenCalled()
  })

  it('403 when the caller is not staff', async () => {
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'not_staff',
    } as never)
    const res = await post(VALID)
    expect(res.status).toBe(403)
    expect(recordClientConfirmation).not.toHaveBeenCalled()
  })
})

describe('body validation', () => {
  it('400 when confirmed_by_name is missing', async () => {
    const res = await post({ version_id: VERSION })
    expect(res.status).toBe(400)
    expect(recordClientConfirmation).not.toHaveBeenCalled()
  })

  it('400 when confirmed_by_name is whitespace only', async () => {
    const res = await post({ confirmed_by_name: '   ', version_id: VERSION })
    expect(res.status).toBe(400)
  })

  it('400 when confirmed_by_name exceeds the column budget', async () => {
    const res = await post({ confirmed_by_name: 'x'.repeat(121), version_id: VERSION })
    expect(res.status).toBe(400)
    expect(recordClientConfirmation).not.toHaveBeenCalled()
  })

  it('400 when version_id is missing or not a string', async () => {
    expect((await post({ confirmed_by_name: 'Dana' })).status).toBe(400)
    expect((await post({ confirmed_by_name: 'Dana', version_id: 42 })).status).toBe(400)
  })

  it('400 when the note exceeds its budget', async () => {
    const res = await post({ ...VALID, note: 'x'.repeat(1001) })
    expect(res.status).toBe(400)
  })

  it('400 on an unparseable body', async () => {
    const res = await post('not json')
    expect(res.status).toBe(400)
  })

  it('trims the name and normalises an empty note to null', async () => {
    await post({ confirmed_by_name: '  Dana  ', version_id: VERSION, note: '   ' })
    expect(recordClientConfirmation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ confirmedByName: 'Dana', note: null }),
    )
  })
})

describe('attribution is server-derived', () => {
  it('ignores confirmation fields supplied in the request body', async () => {
    // The whole sec-new-01 point: an operator must not be able to backdate a confirmation or
    // attribute the recording to somebody else.
    await post({
      ...VALID,
      client_confirmed_at: '1999-01-01T00:00:00Z',
      client_confirmation_recorded_by: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      recorded_by_name: 'Someone Else',
    })

    const args = vi.mocked(recordClientConfirmation).mock.calls[0][1]
    expect(args.recordedByUserId).toBe(STAFF)
    expect(args.recordedByName).toBe('Andre')
    expect(args).not.toHaveProperty('client_confirmed_at')
    expect(JSON.stringify(args)).not.toContain('1999-01-01')
    expect(JSON.stringify(args)).not.toContain('Someone Else')
  })

  it('passes the workspace and lens from the URL, never from the body', async () => {
    await post({ ...VALID, workspaceId: 'attacker-ws', lensId: 'attacker-lens' })
    const args = vi.mocked(recordClientConfirmation).mock.calls[0][1]
    expect(args.workspaceId).toBe(WS)
    expect(args.lensId).toBe(LENS)
  })

  it('falls back through display_name -> name -> null for the recorder', async () => {
    for (const [publisher, expected] of [
      [{ display_name: 'Andre', name: 'andre' }, 'Andre'],
      [{ display_name: null, name: 'andre' }, 'andre'],
      [null, null],
    ] as const) {
      vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
        ok: true,
        client: makeSessionClient(publisher as Record<string, unknown> | null),
        workspace: { id: WS },
      } as never)
      await post(VALID)
      const args = vi.mocked(recordClientConfirmation).mock.calls.at(-1)![1]
      expect(args.recordedByName).toBe(expected)
    }
  })
})

describe('helper status mapping', () => {
  it('403 with a code for a lens that is not this workspace’s master lens', async () => {
    vi.mocked(recordClientConfirmation).mockResolvedValue({
      status: 'lens_workspace_mismatch',
    } as never)
    const res = await post(VALID)
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'lens_workspace_mismatch' })
  })

  it('404 when the version is not on that lens', async () => {
    vi.mocked(recordClientConfirmation).mockResolvedValue({ status: 'not_found' } as never)
    const res = await post(VALID)
    expect(res.status).toBe(404)
  })

  it('200 returns the confirmation the helper produced', async () => {
    const res = await post(VALID)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ confirmation: CONFIRMATION })
  })
})
