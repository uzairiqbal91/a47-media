// @vitest-environment node
/**
 * ENG-1553 — who may make style sets: staff, and (Andre, 1 Dec 2026) every client owner, whoever pays
 * for the brand (their own usage, or A47 for an A47-paid brand). Workspace access stays
 * `created_by = actor OR is_staff(actor)`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { isStaffActor, resolveWorkspaceBilling, getMcCapabilities } = vi.hoisted(() => ({
  isStaffActor: vi.fn(),
  resolveWorkspaceBilling: vi.fn(),
  getMcCapabilities: vi.fn(),
}))

vi.mock('@/lib/workspace/mc-capabilities', () => ({ getMcCapabilities }))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => ({
  ...(await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  isStaffActor,
}))
vi.mock('@/lib/usage/workspace-payer', async (orig) => ({
  ...(await orig<typeof import('@/lib/usage/workspace-payer')>()),
  resolveWorkspaceBilling,
}))

import {
  STYLE_GENERATOR_OWNER_OR_STAFF,
  decideStyleGeneratorRole,
  styleActorStillAuthorised,
  styleGeneratorRole,
  styleGeneratorRoleForPage,
} from '@/lib/brand/style-generation-role'

const WS = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'

function service(row: { id: string; created_by: string } | null, error: { message: string } | null = null) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }),
    }),
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  isStaffActor.mockResolvedValue(false)
  resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'client' })
  getMcCapabilities.mockResolvedValue({ kind: 'none' })
})

describe('decideStyleGeneratorRole (pure)', () => {
  it('staff may, whatever the arm or payer', () => {
    expect(decideStyleGeneratorRole({ isStaff: true, via: 'staff', paidBy: 'a47' })).toEqual({ ok: true, role: 'staff' })
    expect(decideStyleGeneratorRole({ isStaff: true, via: 'owner', paidBy: null })).toEqual({ ok: true, role: 'staff' })
  })

  it('an owner may when the brand is billed to their own account', () => {
    expect(decideStyleGeneratorRole({ isStaff: false, via: 'owner', paidBy: 'client' })).toEqual({ ok: true, role: 'owner' })
  })

  it('an owner whose brand A47 pays for (a preview brand, A47 News) may too: A47 is charged', () => {
    expect(decideStyleGeneratorRole({ isStaff: false, via: 'owner', paidBy: 'a47' })).toEqual({ ok: true, role: 'owner' })
  })

  it('an owner whose payer is unknown is refused (fail closed, retryable)', () => {
    expect(decideStyleGeneratorRole({ isStaff: false, via: 'owner', paidBy: null })).toMatchObject({ ok: false, status: 503 })
  })

  it('an allowlisted reviewer is refused', () => {
    expect(decideStyleGeneratorRole({ isStaff: false, via: 'allowlist', paidBy: 'client' })).toEqual({ ok: false, status: 403, message: STYLE_GENERATOR_OWNER_OR_STAFF })
    expect(decideStyleGeneratorRole({ isStaff: false, via: 'allowlist', paidBy: 'a47' })).toEqual({ ok: false, status: 403, message: STYLE_GENERATOR_OWNER_OR_STAFF })
  })
})

describe('styleGeneratorRole', () => {
  it('reads staff first and never asks billing for staff', async () => {
    isStaffActor.mockResolvedValue(true)
    expect(await styleGeneratorRole(service(null), { workspaceId: WS, userId: OWNER, via: 'staff' })).toEqual({ ok: true, role: 'staff' })
    expect(resolveWorkspaceBilling).not.toHaveBeenCalled()
  })

  it('asks who pays for the owner, as the actor', async () => {
    expect(await styleGeneratorRole(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })).toEqual({ ok: true, role: 'owner' })
    expect(resolveWorkspaceBilling).toHaveBeenCalledWith(expect.anything(), { workspaceId: WS, actorUserId: OWNER })
  })

  it('lets in the owner of an A47-paid brand', async () => {
    resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'a47' })
    expect(await styleGeneratorRole(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })).toEqual({ ok: true, role: 'owner' })
  })

  it('refuses an allowlisted reviewer without asking who pays', async () => {
    const role = await styleGeneratorRole(service(null), { workspaceId: WS, userId: OTHER, via: 'allowlist' })
    expect(role).toEqual({ ok: false, status: 403, message: STYLE_GENERATOR_OWNER_OR_STAFF })
    expect(resolveWorkspaceBilling).not.toHaveBeenCalled()
  })

  it('a failed billing read is a refusal (503), not an opening', async () => {
    resolveWorkspaceBilling.mockRejectedValue(new Error('down'))
    const role = await styleGeneratorRole(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })
    expect(role).toMatchObject({ ok: false, status: 503 })
  })
})

describe('styleActorStillAuthorised (the workflow re-check before a side effect)', () => {
  it('passes the owner of a self-paid brand and staff', async () => {
    expect(await styleActorStillAuthorised(service({ id: WS, created_by: OWNER }), WS, OWNER)).toBe(true)
    isStaffActor.mockResolvedValue(true)
    expect(await styleActorStillAuthorised(service({ id: WS, created_by: OWNER }), WS, OTHER)).toBe(true)
  })

  it('refuses someone who is neither the owner nor staff', async () => {
    expect(await styleActorStillAuthorised(service({ id: WS, created_by: OWNER }), WS, OTHER)).toBe(false)
  })

  it('passes the owner of an A47-paid brand', async () => {
    resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'a47' })
    expect(await styleActorStillAuthorised(service({ id: WS, created_by: OWNER }), WS, OWNER)).toBe(true)
  })

  it('refuses the owner when their payer cannot be read', async () => {
    resolveWorkspaceBilling.mockRejectedValue(new Error('down'))
    expect(await styleActorStillAuthorised(service({ id: WS, created_by: OWNER }), WS, OWNER)).toBe(false)
  })

  it('refuses when the workspace is gone or cannot be read', async () => {
    expect(await styleActorStillAuthorised(service(null), WS, OWNER)).toBe(false)
    expect(await styleActorStillAuthorised(service(null, { message: 'x' }), WS, OWNER)).toBe(false)
  })
})

describe('styleGeneratorRoleForPage (the Styles tile and the generator page)', () => {
  it('opens for the paying owner and for staff', async () => {
    expect(await styleGeneratorRoleForPage(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })).toBe('owner')
    isStaffActor.mockResolvedValue(true)
    expect(await styleGeneratorRoleForPage(service(null), { workspaceId: WS, userId: OTHER, via: 'staff' })).toBe('staff')
  })

  it('stays shut for an external person or when their access cannot be read', async () => {
    getMcCapabilities.mockResolvedValue({ kind: 'external' })
    expect(await styleGeneratorRoleForPage(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })).toBeNull()
    getMcCapabilities.mockResolvedValue({ kind: 'unknown' })
    expect(await styleGeneratorRoleForPage(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })).toBeNull()
  })

  it('opens for an owner whose brand A47 pays for', async () => {
    resolveWorkspaceBilling.mockResolvedValue({ paidBy: 'a47' })
    expect(await styleGeneratorRoleForPage(service(null), { workspaceId: WS, userId: OWNER, via: 'owner' })).toBe('owner')
  })

  it('stays shut for an allowlisted reviewer', async () => {
    expect(await styleGeneratorRoleForPage(service(null), { workspaceId: WS, userId: OTHER, via: 'allowlist' })).toBeNull()
  })
})
