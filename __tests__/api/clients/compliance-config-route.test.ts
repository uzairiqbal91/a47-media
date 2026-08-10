/**
 * Tests for `PUT /api/clients/[workspaceId]/compliance-config` (U10).
 *
 * The business logic — the hand-reconciled approver set, the revoke-before-insert ordering, the
 * partial-index/42P10 trap, and the self-grant rule — lives in
 * `__tests__/lib/clients/compliance-config.test.ts`.
 *
 * What is tested HERE is the route's own guards. Self-grant used to live in this route alone;
 * ENG-288 moved it into `saveComplianceConfig` (scoped to inserts, not the whole desired set)
 * so every caller gets it. Re-adding a whole-set check here recreates the Daman Markets lockout:
 * an already-active approver cannot save the form.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: vi.fn(),
  staffSessionErrorResponse: vi.fn(),
}))

vi.mock('@/lib/clients/compliance-config', async (importOriginal) => {
  // Keep the real APPROVER_ROLES + ComplianceConfigError — the route's zod schema validates
  // against the former, and its catch arm branches on the latter. Mocking those away would make
  // the test pass against a schema that does not exist.
  const actual = await importOriginal<typeof import('@/lib/clients/compliance-config')>()
  return {
    ...actual,
    loadComplianceConfig: vi.fn(),
    saveComplianceConfig: vi.fn(),
  }
})

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { ComplianceConfigError, saveComplianceConfig } from '@/lib/clients/compliance-config'
import { PUT } from '@/app/api/clients/[workspaceId]/compliance-config/route'

// Real v4 UUIDs — the version nibble (`4`) and the variant nibble (`8`) both matter.
// `22222222-2222-2222-2222-222222222222` LOOKS like a uuid and zod rejects it, so the body would
// fail schema validation and 400 before any guard ran. Every assertion below checks the MESSAGE,
// not just the status.
const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const STAFF = '22222222-2222-4222-8222-222222222222'
const COLLEAGUE = '33333333-3333-4333-8333-333333333333'

const getUser = vi.fn()
const sessionMock = vi.mocked(createStaffWorkspaceSession)
const saveMock = vi.mocked(saveComplianceConfig)

function req(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/clients/x/compliance-config', {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

const params = Promise.resolve({ workspaceId: WORKSPACE })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser },
  } as unknown as Awaited<ReturnType<typeof createClient>>)
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  sessionMock.mockResolvedValue({
    ok: true,
    client: {} as never,
    workspaceId: WORKSPACE,
  } as unknown as Awaited<ReturnType<typeof createStaffWorkspaceSession>>)
  vi.mocked(staffSessionErrorResponse).mockReturnValue(
    NextResponse.json({ error: 'denied' }, { status: 403 }),
  )
  saveMock.mockResolvedValue({} as never)
})

describe('PUT compliance-config — self-grant lives in saveComplianceConfig', () => {
  it('ALLOWS a request that includes the caller as an already-listed approver — the route must not whole-set refuse', async () => {
    // ENG-288 lockout fix. A whole-set `approvers.some(a => a.approverId === user.id)` check here
    // made every existing Daman approver unable to save the form. Insert-scoped refusal is the
    // shared function's job; this route must pass the body through.
    const res = await PUT(
      req({
        jurisdiction: 'UAE',
        approvers: [{ approverId: STAFF, role: 'compliance_officer' }],
      }),
      { params },
    )

    expect(res.status).toBe(200)
    expect(saveMock).toHaveBeenCalledTimes(1)
    expect(saveMock).toHaveBeenCalledWith(
      expect.anything(),
      WORKSPACE,
      expect.objectContaining({
        approvers: [{ approverId: STAFF, role: 'compliance_officer' }],
      }),
      STAFF,
    )
  })

  it('surfaces a fresh self-grant refusal from saveComplianceConfig (the real guard)', async () => {
    saveMock.mockRejectedValue(
      new ComplianceConfigError(
        'An approver cannot be granted by themselves. Ask another operator to grant this role — that separation is the point of the approver record.',
      ),
    )

    const res = await PUT(
      req({
        jurisdiction: 'UAE',
        approvers: [{ approverId: STAFF, role: 'compliance_officer' }],
      }),
      { params },
    )

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('cannot be granted by themselves'),
    })
  })

  it('ACCEPTS appointing a colleague', async () => {
    const res = await PUT(
      req({
        jurisdiction: 'UAE',
        approvers: [{ approverId: COLLEAGUE, role: 'compliance_officer' }],
      }),
      { params },
    )

    expect(res.status).toBe(200)
    expect(saveMock).toHaveBeenCalledTimes(1)
    // Executes as the human, never as an anonymous service identity — the audit attribution
    // depends on it.
    expect(saveMock).toHaveBeenCalledWith(expect.anything(), WORKSPACE, expect.anything(), STAFF)
  })
})

describe('PUT compliance-config — the other guards', () => {
  it('REFUSES a jurisdiction with no approver — that workspace could never publish anything', async () => {
    const res = await PUT(req({ jurisdiction: 'UAE', approvers: [] }), { params })

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining('at least one approver'),
    })
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('allows clearing the jurisdiction with no approvers — un-regulating is not the same as mis-configuring', async () => {
    const res = await PUT(req({ jurisdiction: null, approvers: [] }), { params })

    expect(res.status).toBe(200)
    expect(saveMock).toHaveBeenCalledTimes(1)
  })

  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await PUT(req({ approvers: [] }), { params })

    expect(res.status).toBe(401)
    expect(sessionMock).not.toHaveBeenCalled()
  })

  it('403s a non-staff caller — configuring a client as regulated is an AGENCY action', async () => {
    // NOT resolveWorkspaceActor: its owner arm would let a self-serve user declare their own
    // workspace regulated and appoint their own approvers, which is precisely the separation of
    // duties the whole gate exists to enforce.
    sessionMock.mockResolvedValue({ ok: false, reason: 'not_staff' } as never)

    const res = await PUT(
      req({ jurisdiction: 'UAE', approvers: [{ approverId: COLLEAGUE, role: 'mlro' }] }),
      { params },
    )

    expect(res.status).toBe(403)
    expect(saveMock).not.toHaveBeenCalled()
  })

  it('400s an unknown approver role rather than writing it', async () => {
    const res = await PUT(
      req({ jurisdiction: 'UAE', approvers: [{ approverId: COLLEAGUE, role: 'ceo' }] }),
      { params },
    )

    expect(res.status).toBe(400)
    expect(saveMock).not.toHaveBeenCalled()
  })
})
