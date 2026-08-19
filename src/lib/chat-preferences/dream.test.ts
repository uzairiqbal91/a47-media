import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  deleteExpiredDreamedPreferences: vi.fn(),
  loadRecentlyActiveWorkspaceIds: vi.fn(),
  loadActiveWorkspaceOwners: vi.fn(),
  loadRecentlyActiveConversations: vi.fn(),
  scanWorkspacePassiveNap: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./store', () => ({
  deleteExpiredDreamedPreferences: mocks.deleteExpiredDreamedPreferences,
  loadRecentlyActiveWorkspaceIds: mocks.loadRecentlyActiveWorkspaceIds,
  loadActiveWorkspaceOwners: mocks.loadActiveWorkspaceOwners,
  loadRecentlyActiveConversations: mocks.loadRecentlyActiveConversations,
}))
vi.mock('./run-nap', () => ({
  scanWorkspacePassiveNap: mocks.scanWorkspacePassiveNap,
}))

import { DREAM_THREAD_CAP, DREAM_WORKSPACE_CAP, DREAMED_TTL_DAYS, runOvernightDream } from './dream'

const WS_A = '11111111-1111-4111-8111-111111111111'
const WS_B = '22222222-2222-4222-8222-222222222222'
const ACTOR = '33333333-3333-4333-8333-333333333333'
const CONV = '44444444-4444-4444-8444-444444444444'

describe('runOvernightDream', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
    mocks.deleteExpiredDreamedPreferences.mockResolvedValue(0)
    mocks.loadRecentlyActiveWorkspaceIds.mockResolvedValue([])
    mocks.loadActiveWorkspaceOwners.mockResolvedValue([])
    mocks.loadRecentlyActiveConversations.mockResolvedValue([])
    mocks.scanWorkspacePassiveNap.mockResolvedValue({
      status: 'scanned',
      checked: 0,
      empty: 0,
      capped: false,
      keeps: [],
      threads: [],
    })
  })

  it('forgets stale dreamed lines even when no desk was active', async () => {
    mocks.deleteExpiredDreamedPreferences.mockResolvedValue(2)
    const result = await runOvernightDream(new Date('2026-08-19T05:37:00.000Z'))
    expect(result).toMatchObject({
      forgotten: 2,
      scannedWorkspaces: 0,
      recorded: 0,
      errors: 0,
    })
    expect(mocks.deleteExpiredDreamedPreferences).toHaveBeenCalledWith(
      {},
      new Date('2026-07-20T05:37:00.000Z').toISOString(),
    )
    expect(DREAMED_TTL_DAYS).toBe(30)
    expect(mocks.scanWorkspacePassiveNap).not.toHaveBeenCalled()
  })

  it('continues learning when forget throws', async () => {
    mocks.deleteExpiredDreamedPreferences.mockRejectedValue(new Error('db down'))
    const result = await runOvernightDream()
    expect(result.forgotten).toBe(0)
    expect(mocks.loadRecentlyActiveWorkspaceIds).toHaveBeenCalled()
  })

  it('learns from recently active threads and writes (not dry-run)', async () => {
    mocks.loadRecentlyActiveWorkspaceIds.mockResolvedValue([WS_A])
    mocks.loadActiveWorkspaceOwners.mockResolvedValue([{ id: WS_A, created_by: ACTOR }])
    mocks.loadRecentlyActiveConversations.mockResolvedValue([{ id: CONV, title: 'LinkedIn' }])
    mocks.scanWorkspacePassiveNap.mockResolvedValue({
      status: 'scanned',
      checked: 1,
      empty: 0,
      capped: false,
      keeps: [
        {
          conversationId: CONV,
          title: 'LinkedIn',
          rule_text: 'Default to LinkedIn carousel.',
          signature: 'default_format_linkedin',
        },
      ],
      threads: [],
    })

    const result = await runOvernightDream()
    expect(result.recorded).toBe(1)
    expect(result.scannedWorkspaces).toBe(1)
    expect(mocks.scanWorkspacePassiveNap).toHaveBeenCalledWith({
      workspaceId: WS_A,
      actorUserId: ACTOR,
      dryRun: false,
      conversations: [{ id: CONV, title: 'LinkedIn' }],
    })
    expect(mocks.loadRecentlyActiveConversations).toHaveBeenCalledWith(
      {},
      WS_A,
      expect.any(String),
      DREAM_THREAD_CAP,
    )
  })

  it('skips archived desks and caps the nightly batch', async () => {
    const extra = Array.from({ length: DREAM_WORKSPACE_CAP + 2 }, (_, index) =>
      `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${String(index).padStart(2, '0')}`,
    )
    mocks.loadRecentlyActiveWorkspaceIds.mockResolvedValue([WS_B, ...extra])
    mocks.loadActiveWorkspaceOwners.mockResolvedValue(
      extra.slice(0, DREAM_WORKSPACE_CAP).map((id) => ({ id, created_by: ACTOR })),
    )
    mocks.loadRecentlyActiveConversations.mockResolvedValue([{ id: CONV, title: 'A' }])
    mocks.scanWorkspacePassiveNap.mockResolvedValue({
      status: 'scanned',
      checked: 1,
      empty: 0,
      capped: false,
      keeps: [],
      threads: [],
    })

    const result = await runOvernightDream()
    expect(result.scannedWorkspaces).toBe(DREAM_WORKSPACE_CAP)
    expect(mocks.scanWorkspacePassiveNap).toHaveBeenCalledTimes(DREAM_WORKSPACE_CAP)
    expect(result.workspaces.some((row) => row.workspaceId === WS_B)).toBe(false)
  })

  it('isolates a workspace failure and keeps going', async () => {
    mocks.loadRecentlyActiveWorkspaceIds.mockResolvedValue([WS_A, WS_B])
    mocks.loadActiveWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR },
      { id: WS_B, created_by: ACTOR },
    ])
    mocks.loadRecentlyActiveConversations.mockImplementation(async (_client, workspaceId: string) => {
      if (workspaceId === WS_A) throw new Error('timeout')
      return [{ id: CONV, title: 'B' }]
    })
    mocks.scanWorkspacePassiveNap.mockResolvedValue({
      status: 'scanned',
      checked: 1,
      empty: 0,
      capped: false,
      keeps: [],
      threads: [],
    })

    const result = await runOvernightDream()
    expect(result.errors).toBe(1)
    expect(result.scannedWorkspaces).toBe(2)
    expect(result.workspaces[0]).toMatchObject({ workspaceId: WS_A, error: 'timeout' })
    expect(mocks.scanWorkspacePassiveNap).toHaveBeenCalledTimes(1)
  })
})
