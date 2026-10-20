import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  loadUnarchivedWorkspaceOwners: vi.fn(),
  loadPreferenceDreamFingerprints: vi.fn(),
  loadPreferenceDreamStates: vi.fn(),
  claimPreferenceDream: vi.fn(),
  finishPreferenceDream: vi.fn(),
  start: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./store', () => ({
  loadUnarchivedWorkspaceOwners: mocks.loadUnarchivedWorkspaceOwners,
}))
vi.mock('./dream-state', async () => {
  const actual = await vi.importActual<typeof import('./dream-state')>('./dream-state')
  return {
    ...actual,
    loadPreferenceDreamFingerprints: mocks.loadPreferenceDreamFingerprints,
    loadPreferenceDreamStates: mocks.loadPreferenceDreamStates,
    claimPreferenceDream: mocks.claimPreferenceDream,
    finishPreferenceDream: mocks.finishPreferenceDream,
  }
})
vi.mock('workflow/api', () => ({
  start: mocks.start,
}))
vi.mock('@/workflows/preference-dream', () => ({
  preferenceDreamWorkflow: vi.fn(),
}))

import { preferenceDreamWorkflow } from '@/workflows/preference-dream'

import { dispatchOvernightDreams } from './dream'
import { isSchemaGap, preferenceWindowHash, samePreferenceWindow } from './dream-state'

const WS_A = '11111111-1111-4111-8111-111111111111'
const WS_B = '22222222-2222-4222-8222-222222222222'
const ACTOR_A = '33333333-3333-4333-8333-333333333333'
const ACTOR_B = '44444444-4444-4444-8444-444444444444'
const HASH_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const HASH_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

describe('dispatchOvernightDreams', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([])
    mocks.loadPreferenceDreamFingerprints.mockResolvedValue([])
    mocks.loadPreferenceDreamStates.mockResolvedValue([])
    mocks.claimPreferenceDream.mockResolvedValue(undefined)
    mocks.finishPreferenceDream.mockResolvedValue(undefined)
    mocks.start.mockResolvedValue({ runId: 'run-1' })
  })

  it('starts one durable pipeline per live desk that has no dream record yet', async () => {
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR_A },
      { id: WS_B, created_by: ACTOR_B },
    ])
    mocks.loadPreferenceDreamFingerprints.mockResolvedValue([
      { workspaceId: WS_A, inputHash: HASH_A, windows: 3 },
      { workspaceId: WS_B, inputHash: HASH_B, windows: 1 },
    ])
    mocks.start
      .mockResolvedValueOnce({ runId: 'run-a' })
      .mockResolvedValueOnce({ runId: 'run-b' })

    const result = await dispatchOvernightDreams()

    expect(result.eligible).toBe(2)
    expect(result.skipped).toBe(0)
    expect(result.started).toBe(2)
    expect(result.startedWindows).toBe(4)
    expect(result.errors).toBe(0)
    expect(mocks.start).toHaveBeenCalledTimes(2)
    expect(mocks.claimPreferenceDream).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS_A,
      inputHash: HASH_A,
      windows: 3,
    })
    expect(mocks.start).toHaveBeenCalledWith(preferenceDreamWorkflow, [
      { workspaceId: WS_A, actorUserId: ACTOR_A, inputHash: HASH_A },
    ])
    expect(mocks.start).toHaveBeenCalledWith(preferenceDreamWorkflow, [
      { workspaceId: WS_B, actorUserId: ACTOR_B, inputHash: HASH_B },
    ])
    expect(result.workspaces).toEqual([
      { workspaceId: WS_A, started: true, runId: 'run-a' },
      { workspaceId: WS_B, started: true, runId: 'run-b' },
    ])
  })

  it('isolates a start failure so other desks still get a pipeline', async () => {
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR_A },
      { id: WS_B, created_by: ACTOR_B },
    ])
    mocks.start.mockImplementation(async (_workflow: unknown, args: unknown[]) => {
      const input = args[0] as { workspaceId: string }
      if (input.workspaceId === WS_A) throw new Error('start denied')
      return { runId: 'run-b' }
    })

    const result = await dispatchOvernightDreams()
    expect(result.started).toBe(1)
    expect(result.errors).toBe(1)
    expect(result.workspaces).toEqual([
      { workspaceId: WS_A, started: false, error: 'start denied' },
      { workspaceId: WS_B, started: true, runId: 'run-b' },
    ])
  })

  it('starts nothing when there are no live desks', async () => {
    const result = await dispatchOvernightDreams()
    expect(result).toEqual({
      eligible: 0,
      skipped: 0,
      started: 0,
      errors: 0,
      skippedWindows: 0,
      startedWindows: 0,
      workspaces: [],
    })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('skips a desk whose message windows match its last dream', async () => {
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR_A },
      { id: WS_B, created_by: ACTOR_B },
    ])
    mocks.loadPreferenceDreamFingerprints.mockResolvedValue([
      { workspaceId: WS_A, inputHash: HASH_A, windows: 12 },
      { workspaceId: WS_B, inputHash: HASH_B, windows: 2 },
    ])
    mocks.loadPreferenceDreamStates.mockResolvedValue([
      { workspaceId: WS_A, inputHash: HASH_A, status: 'dreamed', startedAt: null },
    ])

    const result = await dispatchOvernightDreams()

    expect(result.skipped).toBe(1)
    expect(result.started).toBe(1)
    expect(result.skippedWindows).toBe(12)
    expect(result.startedWindows).toBe(2)
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(mocks.start).toHaveBeenCalledWith(preferenceDreamWorkflow, [
      { workspaceId: WS_B, actorUserId: ACTOR_B, inputHash: HASH_B },
    ])
    expect(mocks.claimPreferenceDream).toHaveBeenCalledTimes(1)
  })

  it('skips a desk claimed by a dream that has not finished yet', async () => {
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR_A },
    ])
    mocks.loadPreferenceDreamFingerprints.mockResolvedValue([
      { workspaceId: WS_A, inputHash: HASH_A, windows: 5 },
    ])
    mocks.loadPreferenceDreamStates.mockResolvedValue([
      {
        workspaceId: WS_A,
        inputHash: HASH_A,
        status: 'running',
        startedAt: new Date().toISOString(),
      },
    ])

    const result = await dispatchOvernightDreams()

    expect(result.skipped).toBe(1)
    expect(result.started).toBe(0)
    expect(result.skippedWindows).toBe(5)
    expect(result.startedWindows).toBe(0)
    expect(mocks.start).not.toHaveBeenCalled()
  })
})

describe('per-chat dream skip', () => {
  it('hashes a message window the same way twice and skips only an exact match', () => {
    const hash = preferenceWindowHash(['msg-a', 'msg-b'])
    expect(hash).toHaveLength(32)
    expect(preferenceWindowHash(['msg-a', 'msg-b'])).toBe(hash)
    expect(samePreferenceWindow(hash, hash)).toBe(true)
    expect(samePreferenceWindow(null, hash)).toBe(false)
    expect(samePreferenceWindow(hash, preferenceWindowHash(['msg-a', 'msg-c']))).toBe(false)
  })

  it('treats a missing chat_hashes column as a schema gap and nothing else', () => {
    expect(isSchemaGap({ code: 'PGRST204', message: "Could not find the 'chat_hashes' column" }, 'chat_hashes')).toBe(true)
    expect(isSchemaGap({ code: '42703', message: 'column chat_hashes does not exist' }, 'chat_hashes')).toBe(true)
    expect(isSchemaGap({ code: 'PGRST204', message: "Could not find the 'rule_text' column" }, 'chat_hashes')).toBe(false)
  })
})
