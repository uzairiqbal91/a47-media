/**
 * ENG-1073 — the workspace layout gives invited clients their own shell, and never runs the staff
 * query that selects the whole `client_workspaces` row (agent config included). Staff and owners keep
 * today's chrome.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  getViewerCapabilities: vi.fn(),
  isGuestOwnBrandView: vi.fn(async () => false),
  getCreditsWithAutoInit: vi.fn(),
  listStaffClientWorkspaces: vi.fn(),
  getClientUsageDisplay: vi.fn(),
  selects: [] as string[],
}))

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`)
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: mocks.resolveWorkspaceActor }))
vi.mock('@/lib/workspace/client-view-gate', () => ({ getViewerCapabilities: mocks.getViewerCapabilities }))
vi.mock('@/lib/workspace/init-credits', () => ({ getCreditsWithAutoInit: mocks.getCreditsWithAutoInit }))
vi.mock('@/lib/clients/staff-client-list', () => ({ listStaffClientWorkspaces: mocks.listStaffClientWorkspaces }))
vi.mock('@/lib/workspace/workbench-title', () => ({ workspaceWorkbenchMetadata: vi.fn() }))
vi.mock('@/lib/usage/workspace-billing-display', () => ({ getClientUsageDisplay: mocks.getClientUsageDisplay }))
vi.mock('@/components/mission-control/ClientUsageBar', () => ({ ClientUsageBar: () => null }))
vi.mock('@/components/workspace/client-view/ClientWorkspaceShell', () => ({ ClientWorkspaceShell: () => null }))
vi.mock('@/components/workspace/WorkspaceSidebar', () => ({ WorkspaceSidebar: () => null }))
// ENG-1486: the staff chrome is the creator app shell behind `MissionControlFrame` (a client component).
vi.mock('@/components/mission-control/MissionControlFrame', () => ({ MissionControlFrame: () => null }))
vi.mock('@/components/workspace/WorkspaceProvider', () => ({ WorkspaceProvider: () => null }))
vi.mock('@/components/workspace/WorkspaceTabs', () => ({ WorkspaceTabs: () => null }))
vi.mock('@/components/workspace/ChatPanelWrapper', () => ({ ChatPanelWrapper: () => null }))
vi.mock('@/components/mission-control/MissionControlHeader', () => ({ MissionControlHeader: () => null }))
vi.mock('@/components/dashboard/MobileTabBar', () => ({ MobileTabBar: () => null }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ CreditBalanceProvider: () => null }))
vi.mock('@/components/credits/CreditBalanceErrorBoundary', () => ({ CreditBalanceErrorBoundary: () => null }))
vi.mock('@/components/shell/AppToaster', () => ({ AppToaster: () => null }))
vi.mock('@/components/analytics/AnalyticsIdentity', () => ({ AnalyticsIdentity: () => null }))
// ENG-1486: the layout imports the Fraunces font for the A47 wrapper; next/font has no test runtime.
vi.mock('@/app/fonts', () => ({ fraunces: { variable: 'font-fraunces-var' } }))

vi.mock('@/lib/workspace/guest-own-brand-view', () => ({ isGuestOwnBrandView: mocks.isGuestOwnBrandView }))

import WorkspaceLayout from '../layout'
import { ClientWorkspaceShell } from '@/components/workspace/client-view/ClientWorkspaceShell'
import { WorkspaceProvider } from '@/components/workspace/WorkspaceProvider'
import { MissionControlFrame } from '@/components/mission-control/MissionControlFrame'
import { ClientUsageBar } from '@/components/mission-control/ClientUsageBar'

const WS = '04cc1ba2-822d-4435-91e5-c1bec04dcf87'
const USER = 'user-1'

/** A chainable Supabase stub that records every select string and answers maybeSingle with `row`. */
function table(row: unknown) {
  const chain: Record<string, unknown> = {}
  for (const m of ['eq', 'is', 'in', 'order', 'limit']) chain[m] = () => chain
  chain.select = (cols: string) => {
    mocks.selects.push(cols)
    return chain
  }
  chain.maybeSingle = async () => ({ data: row, error: null })
  return chain
}

function findAll(node: ReactNode, type: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((n) => findAll(n, type, out))
  else if (isValidElement(node)) {
    if (node.type === type) out.push(node)
    const props = node.props as { children?: ReactNode; banner?: ReactNode }
    findAll(props.children, type, out)
    // ENG-1486: `MissionControlFrame` carries the usage bar in its `banner` slot, not as a child.
    findAll(props.banner, type, out)
  }
  return out
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.selects.length = 0
  const workspaceRow = {
    id: WS,
    name: 'Pandan Lane',
    onboarding_status: 'onboarded',
    workspace_content_stats: [{ pending_review_count: 3 }],
  }
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    from: () => table({ display_name: 'James', name: null }),
    rpc: async () => ({ data: false }),
  })
  mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'allowlist', client: { from: () => table(workspaceRow) } })
  mocks.getCreditsWithAutoInit.mockResolvedValue(0)
  mocks.listStaffClientWorkspaces.mockResolvedValue({ workspaces: [] })
  mocks.getClientUsageDisplay.mockResolvedValue({ percent: 10 })
})

const props = { params: Promise.resolve({ workspaceId: WS }), children: 'page' }

describe('workspace layout — invited client', () => {
  beforeEach(() => {
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'external', workspaceIds: [WS] })
  })

  it('ENG-2365: a brand of their own gets the own-brand view', async () => {
    expect(findAll(await WorkspaceLayout(props), ClientWorkspaceShell)[0]!.props).toMatchObject({ ownBrand: false })
    mocks.isGuestOwnBrandView.mockResolvedValueOnce(true)
    expect(findAll(await WorkspaceLayout(props), ClientWorkspaceShell)[0]!.props).toMatchObject({ ownBrand: true, canReview: true })
  })

  it('renders the client shell with the narrow workspace read', async () => {
    const tree = await WorkspaceLayout(props)
    const [shell] = findAll(tree, ClientWorkspaceShell)
    expect(shell.props).toMatchObject({
      workspaceId: WS,
      workspaceName: 'Pandan Lane',
      viewerName: 'James',
      pendingCount: 3,
      waitingForLive: false,
      canReview: true,
    })
    expect(findAll(tree, WorkspaceProvider)).toHaveLength(0)
    expect(findAll(tree, MissionControlFrame)).toHaveLength(0)
  })

  it('never selects the whole workspace row or loads staff-only data', async () => {
    await WorkspaceLayout(props)
    const workspaceSelects = mocks.selects.filter((s) => s.includes('onboarding_status') || s.includes('*'))
    expect(workspaceSelects.length).toBeGreaterThan(0)
    for (const s of workspaceSelects) {
      expect(s).not.toContain('*')
      expect(s).not.toContain('agent_config')
    }
    expect(mocks.getCreditsWithAutoInit).not.toHaveBeenCalled()
    expect(mocks.listStaffClientWorkspaces).not.toHaveBeenCalled()
  })

  it('passes "not live yet" through for a workspace still onboarding', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      via: 'allowlist',
      client: { from: () => table({ id: WS, name: 'Pandan Lane', onboarding_status: 'onboarding', workspace_content_stats: null }) },
    })
    const tree = await WorkspaceLayout(props)
    expect(findAll(tree, ClientWorkspaceShell)[0].props).toMatchObject({ waitingForLive: true, pendingCount: 0 })
  })

  it('404s when the workspace row is gone', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'allowlist', client: { from: () => table(null) } })
    await expect(WorkspaceLayout(props)).rejects.toThrow('NOT_FOUND')
  })
})

describe('workspace layout — staff and owners are unchanged', () => {
  // A 'none' owner here is a personal workspace: a customer's own brand gets the client view (below).
  it.each(['staff', 'none'])('renders the staff chrome for a %s viewer', async (kind) => {
    mocks.getViewerCapabilities.mockResolvedValue({ kind, workspaceIds: [] })
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      via: 'owner',
      workspace: { id: WS, created_by: USER, is_personal: kind === 'none' },
      client: { from: () => table({ id: WS, name: 'Pandan Lane', onboarding_status: 'onboarded', workspace_content_stats: [] }) },
    })
    const tree = await WorkspaceLayout(props)
    expect(findAll(tree, ClientWorkspaceShell)).toHaveLength(0)
    expect(findAll(tree, MissionControlFrame)).toHaveLength(1)
    expect(mocks.selects.some((s) => s.includes('*'))).toBe(true)
  })
})

describe('workspace layout — a customer on their own brand (ENG-2108)', () => {
  const brandRow = { id: WS, name: 'Kettle & Co', onboarding_status: 'onboarded', workspace_content_stats: [{ pending_review_count: 2 }] }

  it('gets the client shell, may review, and never the staff chrome', async () => {
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner', workspace: { id: WS, created_by: USER, is_personal: false, origin: 'chat' }, client: { from: () => table(brandRow) } })
    const tree = await WorkspaceLayout(props)
    const shells = findAll(tree, ClientWorkspaceShell)
    expect(shells).toHaveLength(1)
    expect(shells[0].props).toMatchObject({ canReview: true, ownBrand: true, workspaceName: 'Kettle & Co' })
    expect(findAll(tree, MissionControlFrame)).toHaveLength(0)
    expect(mocks.selects.some((s) => s.includes('*'))).toBe(false)
  })

  it('a staff member on that brand keeps the staff chrome', async () => {
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'staff', workspaceIds: [] })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'staff', workspace: { id: WS, created_by: 'customer-1', is_personal: false }, client: { from: () => table(brandRow) } })
    const tree = await WorkspaceLayout(props)
    expect(findAll(tree, ClientWorkspaceShell)).toHaveLength(0)
  })
})

describe('workspace layout — first paint (ENG-1219)', () => {
  const ownerRow = { id: WS, name: 'Pandan Lane', onboarding_status: 'onboarded', workspace_content_stats: [] }

  function staffClient(isStaff: boolean) {
    mocks.createClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
      from: () => table({ display_name: 'Andre', name: null }),
      rpc: async () => ({ data: isStaff }),
    })
  }

  it('starts the capability lookup beside the access check, not after it', async () => {
    let authorize!: (value: unknown) => void
    mocks.resolveWorkspaceActor.mockReturnValue(new Promise((resolve) => (authorize = resolve)))
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })

    const pending = WorkspaceLayout(props)
    // The actor check has not answered yet, and the capability read is already on its way.
    await vi.waitFor(() => expect(mocks.resolveWorkspaceActor).toHaveBeenCalled())
    expect(mocks.getViewerCapabilities).toHaveBeenCalledWith(USER)

    authorize({ ok: true, via: 'owner', workspace: { id: WS, created_by: USER, is_personal: true }, client: { from: () => table(ownerRow) } })
    await pending
  })

  it('still answers 404 for a refused actor when the capability lookup also failed', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
    mocks.getViewerCapabilities.mockRejectedValue(new Error('rpc down'))
    await expect(WorkspaceLayout(props)).rejects.toThrow('NOT_FOUND')
  })

  it('still fails loudly when access was granted but the capability lookup failed', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner', client: { from: () => table(ownerRow) } })
    mocks.getViewerCapabilities.mockRejectedValue(new Error('rpc down'))
    await expect(WorkspaceLayout(props)).rejects.toThrow('rpc down')
  })

  it('reads the client usage for staff with the batch and shows it when is_staff agrees', async () => {
    staffClient(true)
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'staff', workspaceIds: [] })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'staff', client: { from: () => table(ownerRow) } })

    const tree = await WorkspaceLayout(props)
    expect(mocks.getClientUsageDisplay).toHaveBeenCalledTimes(1)
    expect(findAll(tree, ClientUsageBar)[0].props).toMatchObject({ usage: { percent: 10 } })
  })

  it('never shows the usage bar when is_staff says no, even if it was read early', async () => {
    staffClient(false)
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'staff', workspaceIds: [] })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner', client: { from: () => table(ownerRow) } })

    const tree = await WorkspaceLayout(props)
    expect(findAll(tree, ClientUsageBar)).toHaveLength(0)
  })

  it('does not read client usage for a non-staff owner', async () => {
    staffClient(false)
    mocks.getViewerCapabilities.mockResolvedValue({ kind: 'none', workspaceIds: [] })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner', workspace: { id: WS, created_by: USER, is_personal: true }, client: { from: () => table(ownerRow) } })

    await WorkspaceLayout(props)
    expect(mocks.getClientUsageDisplay).not.toHaveBeenCalled()
  })
})
