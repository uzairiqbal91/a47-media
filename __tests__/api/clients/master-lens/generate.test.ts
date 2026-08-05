/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/master-lens/generate` (U7).
 *
 * Helper behaviour is covered in `__tests__/lib/clients/master-lens-generator.test.ts`.
 *
 * What is covered HERE is U9a's auto-promotion gate. Promotion takes a workspace live AND moves the
 * writer agent's autonomous-publishing anchor, so WHICH workspaces get promoted automatically is a
 * safety property, and it lives in exactly one line of this route.
 *
 * It needs a route-level test because the previous revision's gate was wrong in a way no unit test
 * could see: it asked `workspaceHasCurrentDefinitiveMasterVersion(...)` AFTER
 * `generateMasterLensForClient` had already cleared `is_current` on every prior version and inserted
 * the new one non-Definitive, so `is_definitive AND is_current` matched nothing for any workspace.
 * The condition was unsatisfiable, every re-generate re-promoted, and the defect was only visible by
 * reading the route together with the persistence layer.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/master-lens-generator', () => ({
  generateMasterLensForClient: vi.fn(),
}))
vi.mock('@/lib/clients/master-lens-definitive', async () => {
  const actual = await vi.importActual<typeof import('@/lib/clients/master-lens-definitive')>(
    '@/lib/clients/master-lens-definitive',
  )
  return { ...actual, markMasterDefinitive: vi.fn() }
})
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn().mockResolvedValue(undefined) }))
// Run the locked body inline. The lock is not the subject here, and stubbing the RPC round-trip
// would only test the mock.
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 1,
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'
import { markMasterDefinitive } from '@/lib/clients/master-lens-definitive'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/generate/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

function sessionClient() {
  // The route reads `client_workspace_interviews` for the sample count and may UPDATE
  // `client_workspaces` to auto-assign an AM. Neither is the subject; both just have to resolve.
  return {
    from: vi.fn().mockImplementation(() => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      b.order = () => b
      b.limit = () => b
      b.update = () => b
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
      b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(r)
      return b
    }),
  }
}

/** Wires a staff session whose workspace row carries `onboarding_status`. */
function arrange(onboardingStatus: string | null, opts: { amUserId?: string | null } = {}) {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: sessionClient() as never,
    workspace: {
      id: WS,
      name: 'Test Client',
      am_user_id: opts.amUserId ?? STAFF,
      editorial_owner_name: null,
      interview_date: null,
      primary_beats: [],
      next_refresh_due: null,
      onboarding_status: onboardingStatus,
    } as never,
  } as never)
}

function req() {
  return new NextRequest('http://localhost/api/clients/x/master-lens/generate', { method: 'POST' })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(generateMasterLensForClient).mockResolvedValue({
    status: 'ok',
    lensId: LENS,
    versionId: VERSION,
    versionNumber: 2,
    jsonPayload: {},
    masterLensMd: '# md',
  } as never)
  vi.mocked(markMasterDefinitive).mockResolvedValue({
    status: 'ok',
    definitiveVersionId: VERSION,
    definitiveAt: '2026-08-05T00:00:00Z',
    amName: 'Andre',
    unlock: 'unlocked',
  })
})

describe('U9a — auto-promotion is scoped to workspaces that are not live yet', () => {
  it('auto-promotes a workspace that is still onboarding', async () => {
    arrange('onboarding')

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    expect(vi.mocked(markMasterDefinitive)).toHaveBeenCalledTimes(1)
    await expect(res.json()).resolves.toMatchObject({ unlock: 'unlocked' })
  })

  it('does NOT auto-promote a workspace that is already live', async () => {
    // The regression this gate exists to prevent. Promotion moves the writer agent's autonomous
    // publishing anchor; for a live client that is an explicit operator decision, made through the
    // /definitive route's confirm dialog — not a side effect of clicking Re-generate.
    arrange('onboarded')

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
    await expect(res.json()).resolves.toMatchObject({ unlock: 'not_applicable' })
  })

  it('treats an unrecognised lifecycle value as NOT live, and promotes', async () => {
    // `isWorkspaceUnlocked` fails closed. For this gate "closed" means "still onboarding", so an
    // unexpected value auto-promotes rather than silently leaving a client stranded and locked.
    arrange('something-else')

    await POST(req(), PARAMS)

    expect(vi.mocked(markMasterDefinitive)).toHaveBeenCalledTimes(1)
  })

  it('reports unlock:"failed" — not a benign skip — when the promotion throws', async () => {
    // `promotion` stays undefined on this path, so without the explicit throw flag the 201 would
    // carry `not_applicable`: the same value it uses for "already live".
    arrange('onboarding')
    vi.mocked(markMasterDefinitive).mockRejectedValue(new Error('rpc exploded'))

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    await expect(res.json()).resolves.toMatchObject({ unlock: 'failed' })
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
  })

  it('raises an ops alert when the promotion returns a non-promoting status', async () => {
    arrange('onboarding')
    vi.mocked(markMasterDefinitive).mockResolvedValue({ status: 'no_am', unlock: 'not_applicable' })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(201)
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reportOpsAlert).mock.calls[0][1]).toMatchObject({
      kind: 'workspace_unlock_failure',
      dedupeKey: WS,
    })
  })
})

describe('POST /api/clients/[workspaceId]/master-lens/generate', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when Sample Lens is missing')
  it.todo('400 when Q&A Lens is missing')
  it.todo('500 on AI error')
  it.todo(
    '422 with validation_error envelope when AI output lacks required structural components (B3 / api-010)',
  )
  it.todo('declares maxDuration = 300 (Vercel function timeout)')
})
