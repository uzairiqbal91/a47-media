import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  loadUnarchivedWorkspaceOwners: vi.fn(),
  scanWorkspacePassiveNap: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./store', () => ({
  loadUnarchivedWorkspaceOwners: mocks.loadUnarchivedWorkspaceOwners,
}))
vi.mock('./run-nap', () => ({
  scanWorkspacePassiveNap: mocks.scanWorkspacePassiveNap,
}))

import {
  DREAM_SLOT_COUNT,
  DREAM_THREAD_CAP,
  dreamSlotForNow,
  dreamSlotForWorkspace,
  rotateForDay,
  runOvernightDream,
  workspacesForDreamSlot,
} from './dream'

const WS_A = '11111111-1111-4111-8111-111111111111'
const WS_B = '22222222-2222-4222-8222-222222222222'
const ACTOR = '33333333-3333-4333-8333-333333333333'

describe('dream slots', () => {
  it('maps a workspace to a stable 15-minute bucket', () => {
    const slot = dreamSlotForWorkspace(WS_A)
    expect(slot).toBeGreaterThanOrEqual(0)
    expect(slot).toBeLessThan(DREAM_SLOT_COUNT)
    expect(dreamSlotForWorkspace(WS_A)).toBe(slot)
  })

  it('selects the UTC 15-minute slot from the clock', () => {
    expect(dreamSlotForNow(new Date('2026-08-19T05:37:00.000Z'))).toBe(
      Math.floor((5 * 60 + 37) / 15),
    )
  })

  it('filters desks into the current slot and rotates daily', () => {
    const aSlot = dreamSlotForWorkspace(WS_A)
    const matched = workspacesForDreamSlot(
      [
        { id: WS_A, created_by: ACTOR },
        { id: WS_B, created_by: ACTOR },
      ],
      aSlot,
    )
    expect(matched.some((row) => row.id === WS_A)).toBe(true)
    const rotated = rotateForDay(['x', 'y', 'z'], new Date('2026-01-02T00:00:00.000Z'))
    expect(rotated).toHaveLength(3)
    expect(new Set(rotated)).toEqual(new Set(['x', 'y', 'z']))
  })
})

describe('runOvernightDream', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([])
    mocks.scanWorkspacePassiveNap.mockResolvedValue({
      status: 'scanned',
      checked: 0,
      empty: 0,
      capped: false,
      keeps: [],
      threads: [],
    })
  })

  it('never calls a delete path and writes with the dream quality bar', async () => {
    const slot = dreamSlotForWorkspace(WS_A)
    const minutes = slot * 15
    const now = new Date(Date.UTC(2026, 7, 19, Math.floor(minutes / 60), minutes % 60, 0))
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR },
      { id: WS_B, created_by: ACTOR },
    ])
    mocks.scanWorkspacePassiveNap.mockResolvedValue({
      status: 'scanned',
      checked: 2,
      empty: 0,
      capped: false,
      keeps: [
        {
          conversationId: '44444444-4444-4444-8444-444444444444',
          title: 'LinkedIn',
          rule_text: 'Default to LinkedIn carousel.',
          signature: 'default_format_linkedin',
        },
      ],
      threads: [],
    })

    const result = await runOvernightDream({ now })
    expect(result.recorded).toBeGreaterThanOrEqual(1)
    expect(result.slot).toBe(slot)
    expect(mocks.scanWorkspacePassiveNap).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS_A,
        actorUserId: ACTOR,
        dryRun: false,
        conversationLimit: DREAM_THREAD_CAP,
        quality: 'dream',
      }),
    )
    const otherSlot = dreamSlotForWorkspace(WS_B)
    if (otherSlot !== slot) {
      expect(mocks.scanWorkspacePassiveNap).not.toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: WS_B }),
      )
    }
  })

  it('does not auto-delete even when no desk is in this slot', async () => {
    const result = await runOvernightDream({ now: new Date('2026-08-19T05:37:00.000Z') })
    expect(result.recorded).toBe(0)
    expect(result.scannedWorkspaces).toBe(0)
    expect(mocks.scanWorkspacePassiveNap).not.toHaveBeenCalled()
  })

  it('isolates a workspace failure and keeps going', async () => {
    const slotA = dreamSlotForWorkspace(WS_A)
    const minutes = slotA * 15
    const now = new Date(Date.UTC(2026, 7, 19, Math.floor(minutes / 60), minutes % 60, 0))
    const sameSlotBuddy = '11111111-1111-4111-8111-111111111112'
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR },
      { id: sameSlotBuddy, created_by: ACTOR },
    ])
    mocks.scanWorkspacePassiveNap.mockImplementation(async (input: { workspaceId: string }) => {
      if (input.workspaceId === WS_A) throw new Error('timeout')
      return {
        status: 'scanned',
        checked: 1,
        empty: 0,
        capped: false,
        keeps: [],
        threads: [],
      }
    })

    const result = await runOvernightDream({ now })
    expect(dreamSlotForWorkspace(sameSlotBuddy)).toBe(slotA)
    expect(result.errors).toBe(1)
    expect(result.scannedWorkspaces).toBe(2)
    expect(result.workspaces.some((row) => row.error === 'timeout')).toBe(true)
  })

  it('stops at the deadline instead of overrunning Vercel', async () => {
    const slot = dreamSlotForWorkspace(WS_A)
    const minutes = slot * 15
    const now = new Date(Date.UTC(2026, 7, 19, Math.floor(minutes / 60), minutes % 60, 0))
    const buddy = '11111111-1111-4111-8111-111111111110'
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR },
      { id: buddy, created_by: ACTOR },
    ])
    let ticks = 0
    const result = await runOvernightDream({
      now,
      deadlineMs: 10,
      nowMs: () => {
        ticks += 1
        if (ticks <= 2) return 0
        return 50
      },
    })
    expect(result.truncated).toBe(true)
    expect(result.scannedWorkspaces).toBe(1)
    expect(mocks.scanWorkspacePassiveNap).toHaveBeenCalledTimes(1)
  })
})
