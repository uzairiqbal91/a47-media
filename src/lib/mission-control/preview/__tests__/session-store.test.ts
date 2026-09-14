import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPreviewSession, resolvePreviewSession, commitPreviewPatch } from '../session-store'
import { createPreviewSessionState } from '../state'
import { PREVIEW_SEED_VERSION } from '../types'
import type { PreviewSessionPatch } from '../types'

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), provision: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('../workspace', () => ({ provisionMissionControlPreviewWorkspace: mocks.provision }))
const actor = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000001'
const workspaceId = '30000000-0000-4000-8000-000000000001'
const clock = new Date('2026-09-14T08:00:00.000Z')
const patch: PreviewSessionPatch = { type: 'automation.enabled.set', clientSlug: 'meranti-coffee', automationId: 'meranti-coffee-automation-1', enabled: false }

function database() {
  let readError = false
  let mutation: { patch: PreviewSessionPatch; session_id: string; mutation_key: string; committed_revision: number } | null = null
  let row = { id: sessionId, actor_user_id: actor, workspace_id: workspaceId, seed_version: PREVIEW_SEED_VERSION, state: createPreviewSessionState(clock), revision: 0, expires_at: '2026-09-15T08:00:00.000Z' }
  const filters: Record<string, unknown>[] = []
  const writes: Record<string, unknown>[] = []
  const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => {
    row = { ...row, state: args.p_next_state as typeof row.state, revision: row.revision + 1 }
    return { data: [{ revision: row.revision, patch: args.p_patch, created: true }], error: null }
  })
  const client = { rpc, from(table: string) {
    expect(['mission_control_preview_sessions', 'mission_control_preview_mutations']).toContain(table)
    const where: Record<string, unknown> = {}
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { where[key] = value; return query },
      insert: (value: Record<string, unknown>) => { writes.push(value); row = { ...row, ...value }; return query },
      single: async () => ({ data: row, error: null }),
      maybeSingle: async () => { filters.push(where); return { data: table === 'mission_control_preview_mutations' ? mutation : row, error: readError ? { message: 'database unavailable' } : null } },
    }
    return query
  } }
  mocks.createServiceClient.mockResolvedValue(client)
  return { rpc, filters, writes, getRow: () => row, setReadError: () => { readError = true }, setRow: (value: Partial<typeof row>) => { row = { ...row, ...value } }, setMutation: (value: NonNullable<typeof mutation>) => { mutation = value } }
}

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(clock); vi.clearAllMocks()
  mocks.provision.mockResolvedValue({ ok: true, workspaceId, created: false })
})
afterEach(() => vi.useRealTimers())

describe('service-only preview session store', () => {
  it('creates independent validated seeds with a 24-hour expiry', async () => {
    const db = database()
    const first = await createPreviewSession(actor)
    expect(first).toMatchObject({ id: sessionId, workspaceId, revision: 0, expiresAt: '2026-09-15T08:00:00.000Z' })
    first.state.brandDrafts['meranti-coffee'].voice = 'Changed'
    const second = await createPreviewSession(actor)
    expect(second.state.brandDrafts['meranti-coffee'].voice).toContain('Warm')
    expect(db.writes[0]).toMatchObject({ actor_user_id: actor, workspace_id: workspaceId, seed_version: PREVIEW_SEED_VERSION, revision: 0 })
    expect(db.writes[0].state).not.toBe(db.writes[1].state)
  })

  it('binds reads to exact actor and session, without staff exemptions', async () => {
    const db = database()
    await expect(resolvePreviewSession(sessionId, actor)).resolves.toMatchObject({ id: sessionId })
    expect(db.filters[0]).toEqual({ id: sessionId, actor_user_id: actor })
    await expect(resolvePreviewSession(sessionId, '40000000-0000-4000-8000-000000000001')).rejects.toThrow()
    await expect(resolvePreviewSession('50000000-0000-4000-8000-000000000001', actor)).rejects.toThrow()
  })

  it('fails closed for expired, malformed and unsupported-version rows', async () => {
    for (const changes of [{ expires_at: clock.toISOString() }, { state: {} }, { seed_version: 'unknown' }, { revision: -1 }]) {
      const db = database(); db.setRow(changes as never)
      await expect(resolvePreviewSession(sessionId, actor)).rejects.toThrow()
    }
  })

  it('commits an absolute patch through the atomic RPC', async () => {
    const db = database()
    const result = await commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'turn-1:tool-1', expectedRevision: 0, patch })
    expect(result).toMatchObject({ created: true, appliedPatch: patch, snapshot: { revision: 1 } })
    expect(result.snapshot.state.clients['meranti-coffee'].automations[0].enabled).toBe(false)
    expect(db.rpc).toHaveBeenCalledWith('commit_mission_control_preview_state', expect.objectContaining({ p_session_id: sessionId, p_actor_user_id: actor, p_mutation_key: 'turn-1:tool-1', p_expected_revision: 0 }))
  })

  it('reloads conflicts at most twice using the same mutation key', async () => {
    const db = database()
    db.rpc.mockImplementation((async () => { db.setRow({ revision: db.getRow().revision + 1 }); return { data: null, error: { code: '40001', message: 'conflict' } } }) as never)
    await expect(commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'stable', expectedRevision: 0, patch })).rejects.toThrow()
    expect(db.rpc).toHaveBeenCalledTimes(3)
    expect(db.rpc.mock.calls.map(([, args]) => args.p_expected_revision)).toEqual([0, 1, 2])
    expect(db.rpc.mock.calls.map(([, args]) => args.p_mutation_key)).toEqual(['stable', 'stable', 'stable'])
  })

  it('does not retry indeterminate database errors or malformed RPC results', async () => {
    for (const response of [{ data: null, error: { code: '08006', message: 'connection lost' } }, { data: [{ revision: 1, patch: { type: 'publish' }, created: true }], error: null }]) {
      const db = database(); db.rpc.mockResolvedValue(response as never)
      await expect(commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'stable', expectedRevision: 0, patch })).rejects.toThrow()
      expect(db.rpc).toHaveBeenCalledTimes(1)
    }
  })

  it('refuses a caller revision ahead of its observed state before any write', async () => {
    const db = database()
    await expect(commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'future', expectedRevision: 1, patch })).rejects.toThrow()
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('replays a stored mutation after reset removes its target, returning the stored patch', async () => {
    const db = database()
    const savedPatch: PreviewSessionPatch = { ...patch, automationId: 'meranti-coffee-automation-removed' }
    db.setRow({ revision: 3 })
    db.setMutation({ session_id: sessionId, mutation_key: 'replay', committed_revision: 2, patch: savedPatch })
    db.rpc.mockResolvedValue({ data: [{ revision: 2, patch: savedPatch, created: false }], error: null })
    const result = await commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'replay', expectedRevision: 1, patch: savedPatch })
    expect(result).toMatchObject({ snapshot: { revision: 3 }, appliedPatch: savedPatch, created: false })
    expect(db.filters).toContainEqual({ session_id: sessionId, mutation_key: 'replay' })
    expect(db.rpc.mock.calls[0][1].p_next_state).toEqual(db.getRow().state)
  })

  it('preserves concurrent changes when retry succeeds', async () => {
    const db = database()
    db.rpc.mockImplementationOnce((async () => {
      const state = structuredClone(db.getRow().state)
      state.brandDrafts['meranti-coffee'].voice = 'Concurrent edit'
      db.setRow({ state, revision: 1 })
      return { data: null, error: { code: '40001', message: 'conflict' } }
    }) as never)
    const result = await commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'retry', expectedRevision: 0, patch })
    expect(result.snapshot.revision).toBe(2)
    expect(result.snapshot.state.brandDrafts['meranti-coffee'].voice).toBe('Concurrent edit')
    expect(result.snapshot.state.clients['meranti-coffee'].automations[0].enabled).toBe(false)
  })

  it('fails before writes for invalid patches, unauthorized actors and failed provisioning', async () => {
    const db = database()
    await expect(commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'bad', expectedRevision: 0, patch: { type: 'publish' } as never })).rejects.toThrow()
    await expect(commitPreviewPatch({ sessionId, actorUserId: '40000000-0000-4000-8000-000000000001', mutationKey: 'bad', expectedRevision: 0, patch })).rejects.toThrow()
    expect(db.rpc).not.toHaveBeenCalled()
    mocks.provision.mockResolvedValue({ ok: false, reason: 'unavailable' })
    await expect(createPreviewSession(actor)).rejects.toThrow()
    expect(db.writes).toHaveLength(0)
  })

  it('fails closed on read errors and mismatched mutation receipts', async () => {
    const db = database()
    db.setReadError()
    await expect(resolvePreviewSession(sessionId, actor)).rejects.toThrow()
    await expect(commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'bad', expectedRevision: 0, patch })).rejects.toThrow()
    expect(db.rpc).not.toHaveBeenCalled()
    const mismatched = database()
    mismatched.setMutation({ session_id: '40000000-0000-4000-8000-000000000001', mutation_key: 'bad', committed_revision: 1, patch })
    await expect(commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: 'bad', expectedRevision: 0, patch })).rejects.toThrow()
    expect(mismatched.rpc).not.toHaveBeenCalled()
  })
})
