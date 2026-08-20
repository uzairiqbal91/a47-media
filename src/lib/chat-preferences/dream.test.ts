import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  loadUnarchivedWorkspaceOwners: vi.fn(),
  start: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./store', () => ({
  loadUnarchivedWorkspaceOwners: mocks.loadUnarchivedWorkspaceOwners,
}))
vi.mock('workflow/api', () => ({
  start: mocks.start,
}))
vi.mock('@/workflows/preference-dream', () => ({
  preferenceDreamWorkflow: vi.fn(),
}))

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { preferenceDreamWorkflow } from '@/workflows/preference-dream'

import { dispatchOvernightDreams } from './dream'

const WS_A = '11111111-1111-4111-8111-111111111111'
const WS_B = '22222222-2222-4222-8222-222222222222'
const ACTOR_A = '33333333-3333-4333-8333-333333333333'
const ACTOR_B = '44444444-4444-4444-8444-444444444444'

describe('dispatchOvernightDreams', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([])
    mocks.start.mockResolvedValue({ runId: 'run-1' })
  })

  it('starts one durable pipeline per live desk and does not scan chats here', async () => {
    mocks.loadUnarchivedWorkspaceOwners.mockResolvedValue([
      { id: WS_A, created_by: ACTOR_A },
      { id: WS_B, created_by: ACTOR_B },
    ])
    mocks.start
      .mockResolvedValueOnce({ runId: 'run-a' })
      .mockResolvedValueOnce({ runId: 'run-b' })

    const result = await dispatchOvernightDreams()

    expect(result.eligible).toBe(2)
    expect(result.started).toBe(2)
    expect(result.errors).toBe(0)
    expect(mocks.start).toHaveBeenCalledTimes(2)
    expect(mocks.start).toHaveBeenCalledWith(preferenceDreamWorkflow, [
      { workspaceId: WS_A, actorUserId: ACTOR_A },
    ])
    expect(mocks.start).toHaveBeenCalledWith(preferenceDreamWorkflow, [
      { workspaceId: WS_B, actorUserId: ACTOR_B },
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
    expect(result).toEqual({ eligible: 0, started: 0, errors: 0, workspaces: [] })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('does not import the remember writer', () => {
    const src = readFileSync(join(process.cwd(), 'src/lib/chat-preferences/dream.ts'), 'utf8')
    const workflow = readFileSync(join(process.cwd(), 'src/workflows/preference-dream.ts'), 'utf8')
    expect(src).not.toMatch(/recordExplicitPreference|upsertExplicitPreference|remember_desk_habit/)
    expect(workflow).not.toMatch(/recordExplicitPreference|upsertExplicitPreference|remember_desk_habit/)
    expect(workflow).toContain("quality: 'dream'")
  })
})
