/**
 * Tests for `/mission-control/page.tsx` (U2).
 *
 * Verifies the page-level gate that surfaces ONLY workspaces with a current
 * Definitive Master Lens version, fetched via a service client AFTER an
 * `is_staff` check. The RLS-bound user client would bifurcate visibility by
 * `created_by = auth.uid()` — these tests assert that bifurcation regression
 * cannot recur (staff A sees workspaces created by staff B).
 *
 * The empty-state render path is covered by a separate component test
 * (`__tests__/components/mission-control/DashboardEmptyState.test.tsx`) so the
 * page test stays focused on data-shape assertions and doesn't need a full
 * React render harness.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`__REDIRECT__:${path}`)
  }),
}))

vi.mock('@/components/mission-control/MissionControlDashboard', () => ({
  // The page returns `<MissionControlDashboard workspaces={...} />` which is a
  // React element; we never actually render it in these tests. Pull the
  // workspaces prop out of the returned element via `element.props`.
  MissionControlDashboard: (props: { workspaces: unknown[] }) => props,
}))

import type { ReactElement } from 'react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import MissionControlPage from '@/app/mission-control/page'

function workspacesFromElement(el: ReactElement | null): unknown[] {
  if (!el) return []
  const props = (el as { props?: { workspaces?: unknown[] } }).props
  return props?.workspaces ?? []
}

// The exception stream has its own suite (`__tests__/lib/mission-control/exceptions.test.ts`)
// and its own service-client calls. This file is about the Definitive-lens filter, so stub it
// out rather than teach this mock a second query shape it does not test.
vi.mock('@/lib/mission-control/exceptions', () => ({
  listExceptions: vi.fn(async () => []),
}))

// Same reasoning for the ops-alerts panel loader (U14): it has its own suite
// (`__tests__/lib/mission-control/ops-alerts.test.ts`) and its own service-client call.
vi.mock('@/lib/mission-control/ops-alerts', () => ({
  listOpsAlerts: vi.fn(async () => ({ alerts: [], totals: { open: 0, acked: 0, resolved: 0 } })),
}))

const getUser = vi.fn()
const userRpc = vi.fn()
const lensVersionsTerminal = vi.fn()
const workspacesTerminal = vi.fn()

const workspacesChain = {
  select: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  order: vi.fn().mockImplementation(() => workspacesTerminal()),
}

// The lens_versions gate (getDefinitiveLensIds) is `.select().in().eq().eq().eq()` then AWAIT —
// there is deliberately NO `.is('archived_at', null)` (lens_versions has no archived_at column;
// filtering it 400s the query — see the note in staff-client-list.ts, fixed in db8a22bf). A
// PostgREST builder is thenable, so the chain object itself is awaited: `then` resolves it to
// lensVersionsTerminal() after the .eq discriminators.
const lensVersionsChain = {
  select: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  eq: vi.fn().mockImplementation(function (this: typeof lensVersionsChain, _col: string, _val: unknown) {
    eqCallCount += 1
    return this
  }),
  // Present (chainable) ONLY so a regression that re-adds `.is('archived_at', null)` here is
  // caught by the `.not.toHaveBeenCalled()` guard below rather than throwing an opaque error.
  is: vi.fn().mockReturnThis(),
  then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(lensVersionsTerminal()).then(resolve, reject),
}

let eqCallCount = 0

const userClient = {
  auth: { getUser },
  rpc: userRpc,
}

const serviceClient = {
  from: vi.fn((table: string) => {
    if (table === 'client_workspaces') return workspacesChain
    if (table === 'lens_versions') return lensVersionsChain
    throw new Error(`Unexpected table in service client: ${table}`)
  }),
}

const STAFF_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const STAFF_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const NON_STAFF = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

const LENS_DEFINITIVE = 'deadbeef-dead-beef-dead-beefdeadbeef'
const LENS_DRAFT_ONLY = 'cafebabe-cafe-babe-cafe-babecafebabe'

beforeEach(() => {
  vi.clearAllMocks()
  eqCallCount = 0
  vi.mocked(createClient).mockResolvedValue(userClient as never)
  vi.mocked(createServiceClient).mockResolvedValue(serviceClient as never)
})

describe('/mission-control page filter (U2)', () => {
  it('uses the service client and applies the Definitive-Master EXISTS filter for staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_A } } })
    userRpc.mockResolvedValue({ data: true, error: null })

    workspacesTerminal.mockResolvedValue({
      data: [
        // Excluded: lens_id is null
        { id: 'w-null', name: 'No Lens', slug: 'no-lens', lens_id: null },
        // Excluded: lens points to a draft-only lens
        { id: 'w-draft', name: 'Draft', slug: 'draft', lens_id: LENS_DRAFT_ONLY },
        // Included: lens has a current Definitive Master version
        { id: 'w-def', name: 'Definitive', slug: 'definitive', lens_id: LENS_DEFINITIVE },
      ],
      error: null,
    })
    lensVersionsTerminal.mockResolvedValue({
      data: [{ lens_id: LENS_DEFINITIVE }],
      error: null,
    })

    const result = await MissionControlPage()

    // Service client was used (not the user client) for the workspaces fetch
    expect(createServiceClient).toHaveBeenCalledOnce()
    expect(userRpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_A })

    // archived_at filter applied
    expect(workspacesChain.is).toHaveBeenCalledWith('archived_at', null)

    // lens_versions query uses the correct discriminators
    expect(lensVersionsChain.in).toHaveBeenCalledWith('lens_id', [
      LENS_DRAFT_ONLY,
      LENS_DEFINITIVE,
    ])
    const eqArgs = lensVersionsChain.eq.mock.calls.map((c) => c.slice(0, 2))
    expect(eqArgs).toContainEqual(['lens_type', 'master'])
    expect(eqArgs).toContainEqual(['is_definitive', true])
    expect(eqArgs).toContainEqual(['is_current', true])
    // The lens_versions gate has EXACTLY these three discriminators — no
    // `.is('archived_at', null)`. lens_versions is not soft-deleted (no such
    // column); the earlier "defensive" archived_at filter 400'd the query and
    // silently passed nobody, and was dropped in db8a22bf. Guard the regression:
    expect(lensVersionsChain.is).not.toHaveBeenCalled()

    const passed = workspacesFromElement(result as ReactElement)
    expect(passed).toHaveLength(1)
    expect((passed[0] as { id: string }).id).toBe('w-def')
  })

  it('excludes workspaces whose lens has no current Definitive Master version', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_A } } })
    userRpc.mockResolvedValue({ data: true, error: null })

    workspacesTerminal.mockResolvedValue({
      data: [
        { id: 'w-draft', name: 'Draft Only', slug: 'draft', lens_id: LENS_DRAFT_ONLY },
      ],
      error: null,
    })
    // No definitive versions returned — the EXISTS subquery would yield false.
    lensVersionsTerminal.mockResolvedValue({ data: [], error: null })

    const result = await MissionControlPage()

    expect(workspacesFromElement(result as ReactElement)).toEqual([])
  })

  it('excludes workspaces whose lens_id is null even though Definitive Masters exist elsewhere', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_A } } })
    userRpc.mockResolvedValue({ data: true, error: null })

    workspacesTerminal.mockResolvedValue({
      data: [
        { id: 'w-null', name: 'Sample-only', slug: 'sample-only', lens_id: null },
      ],
      error: null,
    })
    lensVersionsTerminal.mockResolvedValue({
      data: [{ lens_id: LENS_DEFINITIVE }],
      error: null,
    })

    const result = await MissionControlPage()

    expect(workspacesFromElement(result as ReactElement)).toEqual([])
    // Skip the lens_versions roundtrip when there are no candidate IDs
    expect(lensVersionsChain.in).not.toHaveBeenCalled()
  })

  it('still excludes archived workspaces — the .is(archived_at, null) filter is preserved', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_A } } })
    userRpc.mockResolvedValue({ data: true, error: null })

    // The driver enforces archived_at filtering server-side; here we just
    // verify the page asks for it (Supabase will not return archived rows).
    workspacesTerminal.mockResolvedValue({ data: [], error: null })

    await MissionControlPage()

    expect(workspacesChain.is).toHaveBeenCalledWith('archived_at', null)
  })

  it('bifurcation regression: staff A sees Definitive workspaces created by staff B', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_A } } })
    userRpc.mockResolvedValue({ data: true, error: null })

    // The service client bypasses RLS, so `created_by` does not filter the
    // result set. Staff A sees workspaces created by both staff A and staff B.
    workspacesTerminal.mockResolvedValue({
      data: [
        {
          id: 'w-by-a',
          name: 'Owned by A',
          slug: 'a',
          lens_id: LENS_DEFINITIVE,
          created_by: STAFF_A,
        },
        {
          id: 'w-by-b',
          name: 'Owned by B',
          slug: 'b',
          lens_id: LENS_DEFINITIVE,
          created_by: STAFF_B,
        },
      ],
      error: null,
    })
    lensVersionsTerminal.mockResolvedValue({
      data: [{ lens_id: LENS_DEFINITIVE }],
      error: null,
    })

    const result = await MissionControlPage()
    const passed = workspacesFromElement(result as ReactElement)

    expect(passed).toHaveLength(2)
    const ids = (passed as Array<{ id: string }>).map((w) => w.id)
    expect(ids).toContain('w-by-a')
    expect(ids).toContain('w-by-b')
  })

  it('non-staff user gets an empty workspaces list — no service-client lookup, no leak', async () => {
    getUser.mockResolvedValue({ data: { user: { id: NON_STAFF } } })
    userRpc.mockResolvedValue({ data: false, error: null })

    const result = await MissionControlPage()

    expect(workspacesFromElement(result as ReactElement)).toEqual([])
    // Critical: never construct the service client for non-staff
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(workspacesTerminal).not.toHaveBeenCalled()
    expect(lensVersionsTerminal).not.toHaveBeenCalled()
  })

  it('redirects unauthenticated users to /auth/login', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    await expect(MissionControlPage()).rejects.toThrow('__REDIRECT__:/auth/login')
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(userRpc).not.toHaveBeenCalled()
  })
})
