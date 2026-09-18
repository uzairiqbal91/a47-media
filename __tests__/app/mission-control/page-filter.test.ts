/**
 * Tests for `/mission-control/page.tsx` — the launchpad's data loading (ENG-436 U3).
 *
 * This file used to guard the Definitive-lens gate. That gate is GONE: a tile now keys on the same
 * "unlocked" predicate the workspace layout's front door enforces, so a tile always opens, where a
 * Definitive-lens tile could belong to a workspace the layout bounces. The assertions below are the
 * ones that replaced it, and each guards something this page has actually got wrong before:
 *
 *  - The service client is used AFTER the `is_staff` check. RLS on `client_workspaces` is
 *    single-owner, so a user-bound client would bifurcate visibility across staff — staff A could
 *    not see workspaces created by staff B.
 *  - The select carries every column the launchpad reads. A select naming a column production does
 *    not have returns a PostgREST 400, and this page has silently rendered empty from exactly that.
 *  - A query error becomes a FAILURE state, not an empty client list. Same incident, other half.
 *  - `lens_versions` is not queried at all. Re-adding that read would be the old gate creeping back.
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
  // The page returns a React element we never render; read the props off it.
  MissionControlDashboard: (props: unknown) => props,
}))

// Each of these has its own suite and its own service-client calls. Stubbing them keeps this file
// about the page's own query rather than teaching the mock three more query shapes.
vi.mock('@/lib/mission-control/exceptions', () => ({
  listExceptions: vi.fn(async () => ({ exceptions: [], total: 0, partial: false })),
}))
vi.mock('@/lib/mission-control/ops-alerts', () => ({
  listOpsAlerts: vi.fn(async () => ({ alerts: [], totals: { open: 0, acked: 0, resolved: 0 } })),
}))
vi.mock('@/lib/mission-control/roster-compliance', () => ({
  loadRosterComplianceStates: vi.fn(async () => new Map()),
  MIN_HEALTHY_APPROVERS: 2,
}))

import type { ReactElement } from 'react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listExceptions } from '@/lib/mission-control/exceptions'
import MissionControlPage from '@/app/mission-control/(staff)/page'
import MissionControlLayout from '@/app/mission-control/(staff)/layout'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'
import { readFileSync } from 'node:fs'
import type { LaunchpadModel } from '@/lib/mission-control/launchpad'

type PageProps = {
  isStaff: boolean
  userId: string
  model?: LaunchpadModel
}

function propsOf(el: ReactElement | null): PageProps {
  return (el as unknown as { props: PageProps }).props
}

const getUser = vi.fn()
const userRpc = vi.fn()
const workspacesTerminal = vi.fn()
const publishersTerminal = vi.fn()

const workspacesChain = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  order: vi.fn().mockImplementation(async () => {
    const result = await workspacesTerminal()
    return {
      ...result,
      data: result.data?.filter((row: Record<string, unknown>) => workspacesChain.eq.mock.calls.every(
        ([column, value]) => (column === 'workspace_kind' ? row[column] ?? 'standard' : row[column as string]) === value,
      )),
    }
  }),
}

const publishersChain = {
  select: vi.fn().mockReturnThis(),
  in: vi.fn().mockImplementation(() => publishersTerminal()),
}

/**
 * ENG-447 U8 — the AI-tells tile's read. Scoped to the live workspaces the partition produced, over
 * a trailing window; the assertions below pin both, because the whole point of loading it here
 * rather than inside the page's `Promise.all` is that it uses the SAME live partition the other
 * tiles do rather than a second rule free to drift from it.
 */
const runsTerminal = vi.fn()
const runsChain = {
  select: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  gte: vi.fn().mockImplementation(() => runsTerminal()),
}

// ENG-721: the staff layout counts the viewer's unseen Studio results for the sidebar badge.
const studioChain = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  is: vi.fn(async () => ({ count: 0, error: null })),
}

const userClient = { auth: { getUser }, rpc: userRpc }

vi.mock('@/lib/clients/staff-client-list', () => ({ listStaffClientWorkspaces: vi.fn(async () => ({ isStaff: true, workspaces: [] })) }))
vi.mock('@/lib/workspace/init-credits', () => ({ getCreditsWithAutoInit: vi.fn(async () => 37) }))
vi.mock('@/components/workspace/WorkspaceSidebar', () => ({ WorkspaceSidebar: () => null }))
vi.mock('@/components/mission-control/MissionControlHeader', () => ({ MissionControlHeader: () => null }))
vi.mock('@/components/analytics/AnalyticsIdentity', () => ({ AnalyticsIdentity: () => null }))

const serviceClient = {
  from: vi.fn((table: string) => {
    if (table === 'client_workspaces') return workspacesChain
    if (table === 'publishers') return publishersChain
    if (table === 'runs') return runsChain
    if (table === 'studio_generations') return studioChain
    // A `lens_versions` read here would be the retired Definitive gate coming back. Throwing names
    // it loudly instead of quietly returning an empty set that looks like a passing test.
    throw new Error(`Unexpected table in service client: ${table}`)
  }),
}

const STAFF_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const STAFF_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const NON_STAFF = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

function workspace(overrides: Record<string, unknown> & { id: string }) {
  return {
    name: `Client ${overrides.id}`,
    onboarding_status: 'onboarded',
    am_user_id: null,
    updated_at: '2026-08-01T00:00:00Z',
    is_personal: false,
    is_test: false,
    workspace_content_stats: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue(userClient as never)
  vi.mocked(createServiceClient).mockResolvedValue(serviceClient as never)
  publishersTerminal.mockResolvedValue({ data: [], error: null })
  runsTerminal.mockResolvedValue({ data: [], error: null })
  vi.mocked(listExceptions).mockResolvedValue({ exceptions: [], total: 0, partial: false })
})

function asStaff(id = STAFF_A) {
  getUser.mockResolvedValue({ data: { user: { id } } })
  userRpc.mockResolvedValue({ data: true, error: null })
}

describe('/mission-control — the launchpad query', () => {
  it('uses the service client after the is_staff check, and excludes archived rows', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({ data: [], error: null })

    await MissionControlPage()

    expect(userRpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_A })
    expect(createServiceClient).toHaveBeenCalledOnce()
    expect(workspacesChain.is).toHaveBeenCalledWith('archived_at', null)
  })

  it('selects every column the launchpad reads', async () => {
    // A missing column here is a PostgREST 400 that used to render as "no clients".
    asStaff()
    workspacesTerminal.mockResolvedValue({ data: [], error: null })

    await MissionControlPage()

    const select = workspacesChain.select.mock.calls[0][0] as string
    for (const column of [
      'id',
      'name',
      'onboarding_status',
      'am_user_id',
      'updated_at',
      'is_personal',
      'is_test',
      'workspace_content_stats',
      'draft_count',
      'pending_review_count',
      'approved_count',
      'published_count',
    ]) {
      expect(select).toContain(column)
    }
  })

  it('does NOT read lens_versions — the Definitive gate is retired', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [workspace({ id: 'w-1' })],
      error: null,
    })

    // The service mock throws on any table but these two, so reaching the end proves it.
    await MissionControlPage()

    const tables = serviceClient.from.mock.calls.map((c) => c[0])
    expect(tables).not.toContain('lens_versions')
  })

  it('AE12 — an unlocked client gets a tile whether or not it has a Definitive lens', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [workspace({ id: 'w-1', onboarding_status: 'onboarded' })],
      error: null,
    })

    const model = propsOf(await MissionControlPage()).model!
    expect(model.live.map((c) => c.id)).toEqual(['w-1'])
    expect(model.onboarding).toEqual([])
  })

  it('partitions the result into live, onboarding and test, and drops personal workspaces', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [
        workspace({ id: 'live', onboarding_status: 'onboarded' }),
        workspace({ id: 'onb', onboarding_status: 'onboarding' }),
        workspace({ id: 'sandbox', is_test: true }),
        workspace({ id: 'scratch', is_personal: true }),
      ],
      error: null,
    })

    const model = propsOf(await MissionControlPage()).model!
    expect(model.live.map((c) => c.id)).toEqual(['live'])
    expect(model.onboarding.map((c) => c.id)).toEqual(['onb'])
    expect(model.test.map((c) => c.id)).toEqual(['sandbox'])
    // The set-level assertion: the personal workspace is in none of them.
    expect([...model.live, ...model.onboarding, ...model.test].map((c) => c.id)).not.toContain(
      'scratch',
    )
  })

  it('AE16 — a query error becomes a failure state, not an empty client list', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: null,
      error: { message: 'column client_workspaces.is_test does not exist', code: '42703' },
    })

    const model = propsOf(await MissionControlPage()).model!
    expect(model.queryFailed).toBe(true)
    expect(model.live).toEqual([])
  })

  it('reports queryFailed: false for a genuinely empty client list', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({ data: [], error: null })

    const model = propsOf(await MissionControlPage()).model!
    expect(model.queryFailed).toBe(false)
  })

  it('bifurcation regression: staff A sees workspaces created by staff B', async () => {
    asStaff(STAFF_A)
    workspacesTerminal.mockResolvedValue({
      data: [
        workspace({ id: 'w-by-a', created_by: STAFF_A }),
        workspace({ id: 'w-by-b', created_by: STAFF_B }),
      ],
      error: null,
    })

    const model = propsOf(await MissionControlPage()).model!
    expect(model.live.map((c) => c.id).sort()).toEqual(['w-by-a', 'w-by-b'])
  })

  it('resolves AM display names in ONE batch, never per row', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [
        workspace({ id: 'w-1', am_user_id: 'am-1' }),
        workspace({ id: 'w-2', am_user_id: 'am-1' }),
        workspace({ id: 'w-3', am_user_id: 'am-2' }),
      ],
      error: null,
    })
    publishersTerminal.mockResolvedValue({
      data: [
        { id: 'am-1', name: 'asad', display_name: 'Asad' },
        { id: 'am-2', name: 'amna', display_name: null },
      ],
      error: null,
    })

    const model = propsOf(await MissionControlPage()).model!

    expect(publishersChain.in).toHaveBeenCalledTimes(1)
    expect(publishersChain.in.mock.calls[0][1]).toEqual(['am-1', 'am-2'])
    const byId = new Map(model.live.map((c) => [c.id, c.amName]))
    expect(byId.get('w-1')).toBe('Asad')
    expect(byId.get('w-3')).toBe('amna')
  })

  it('skips the publishers roundtrip when no client has an AM', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [workspace({ id: 'w-1', am_user_id: null })],
      error: null,
    })

    await MissionControlPage()
    expect(publishersChain.in).not.toHaveBeenCalled()
  })

  it('carries the exception queue\'s partial flag into the model', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({ data: [], error: null })
    vi.mocked(listExceptions).mockResolvedValue({ exceptions: [], total: 0, partial: true })

    const model = propsOf(await MissionControlPage()).model!
    expect(model.needsYou.partial).toBe(true)
  })
})

describe('/mission-control — access', () => {
  it('source-filters preview anchors before loading launchpad client content', async () => {
    asStaff()
    workspacesTerminal.mockResolvedValue({ data: [
      workspace({ id: 'live' }),
      workspace({ id: 'preview', workspace_kind: 'mission_control_preview' }),
    ], error: null })
    const model = propsOf(await MissionControlPage()).model!
    expect(model.live.map((row) => row.id)).toEqual(['live'])
    expect(workspacesChain.eq).toHaveBeenCalledWith('workspace_kind', 'standard')
  })
  it.each([
    [false, null, '__REDIRECT__:/mission-control/preview'],
    [null, { message: 'connection reset' }, 'Unable to verify Mission Control access'],
  ])('guards both concurrently rendered route boundaries before staff reads (%s)', async (data, error, expected) => {
    getUser.mockResolvedValue({ data: { user: { id: NON_STAFF } } })
    userRpc.mockResolvedValue({ data, error })
    const results = await Promise.allSettled([
      MissionControlLayout({ children: null }),
      MissionControlPage(),
    ])
    for (const result of results) {
      expect(result.status).toBe('rejected')
      if (result.status === 'rejected') expect(result.reason.message).toBe(expected)
    }
    expect(listStaffClientWorkspaces).not.toHaveBeenCalled()
    expect(getCreditsWithAutoInit).not.toHaveBeenCalled()
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(listExceptions).not.toHaveBeenCalled()
  })

  it('retains the staff layout loaders after the successful role check', async () => {
    asStaff()
    const from = vi.fn(() => ({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: null })) }))
    vi.mocked(createClient).mockResolvedValue({ ...userClient, from } as never)
    await MissionControlLayout({ children: null })
    expect(listStaffClientWorkspaces).toHaveBeenCalledWith(STAFF_A)
    expect(getCreditsWithAutoInit).toHaveBeenCalledWith(STAFF_A, expect.objectContaining({ auth: { getUser } }))
    expect(userRpc.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(listStaffClientWorkspaces).mock.invocationCallOrder[0])
    expect(userRpc.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(getCreditsWithAutoInit).mock.invocationCallOrder[0])
  })

  it('places the layout redirect before starting parallel staff loaders', () => {
    const source = readFileSync('src/app/mission-control/(staff)/layout.tsx', 'utf8')
    const gate = source.indexOf("if (!isStaff) redirect('/mission-control/preview')")
    expect(gate).toBeGreaterThan(-1)
    expect(gate).toBeLessThan(source.indexOf('await Promise.all'))
  })

  it('redirects a non-staff user before any service-client lookup', async () => {
    getUser.mockResolvedValue({ data: { user: { id: NON_STAFF } } })
    userRpc.mockResolvedValue({ data: false, error: null })

    await expect(MissionControlPage()).rejects.toThrow('__REDIRECT__:/mission-control/preview')

    expect(createServiceClient).not.toHaveBeenCalled()
    expect(serviceClient.from).not.toHaveBeenCalled()
    expect(listExceptions).not.toHaveBeenCalled()
  })

  it('throws an infrastructure error when the is_staff RPC fails', async () => {
    getUser.mockResolvedValue({ data: { user: { id: NON_STAFF } } })
    userRpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })

    await expect(MissionControlPage()).rejects.toThrow('Unable to verify Mission Control access')

    expect(createServiceClient).not.toHaveBeenCalled()
    expect(serviceClient.from).not.toHaveBeenCalled()
    expect(listExceptions).not.toHaveBeenCalled()
  })

  it('redirects a signed-out visitor to login', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    await expect(MissionControlPage()).rejects.toThrow('__REDIRECT__:/auth/login')
  })
})

describe('ENG-447 U8 — the AI-tells read is scoped to the SAME live partition as the tiles', () => {
  it('asks only for the live workspaces the partition produced, not for every run', async () => {
    // The load sits after `buildLaunchpadModel` rather than inside the page's `Promise.all` for
    // exactly this reason: it needs the live ids that partition produces. Deriving them a second
    // time here would be a second rule, free to drift from the one that excludes test and
    // onboarding workspaces everywhere else — and a test workspace's throwaway drafts inflating a
    // quality metric is the specific failure the test switch exists to prevent.
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [
        workspace({ id: 'live', onboarding_status: 'onboarded' }),
        workspace({ id: 'onb', onboarding_status: 'onboarding' }),
        workspace({ id: 'sandbox', is_test: true }),
      ],
      error: null,
    })

    const el = await MissionControlPage()
    const live = propsOf(el).model!.live.map((c) => c.id)
    expect(live).toEqual(['live'])
    expect(runsChain.in).toHaveBeenCalledWith('client_workspace_id', live)
    expect(live).not.toContain('sandbox')
    expect(live).not.toContain('onb')
    // And a trailing window, not the whole table.
    expect(runsChain.gte).toHaveBeenCalledWith('created_at', expect.any(String))
  })

  it('a failed tells read does not blank the client surfaces', async () => {
    // Three independent loads feed this page. One failing must not take the others with it — the
    // dashboard already applies that rule to the client query, and this is the same rule for the
    // newest load rather than a new one.
    asStaff()
    workspacesTerminal.mockResolvedValue({
      data: [workspace({ id: 'live', onboarding_status: 'onboarded' })],
      error: null,
    })
    runsTerminal.mockResolvedValue({ data: null, error: { message: 'boom' } })

    const el = await MissionControlPage()
    const props = propsOf(el) as PageProps & { slopTells?: { failed: boolean; totals: unknown } }
    expect(props.model!.live).toHaveLength(1)
    expect(props.slopTells!.failed).toBe(true)
    expect(props.slopTells!.totals).toBeNull()
  })
})
