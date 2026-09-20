import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMissionControlPreviewTurn, PreviewDailyLimitError, PreviewTurnActiveError, PreviewSessionExpiredError } from '../agent-task-store'

const mocks = vi.hoisted(() => ({ createServiceClient: vi.fn(), rpc: vi.fn(), maybeSingle: vi.fn(), filters: {} as Record<string, unknown> }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
const actor = '10000000-0000-4000-8000-000000000001'
const session = '20000000-0000-4000-8000-000000000001'
const workspace = '30000000-0000-4000-8000-000000000001'
const task = '40000000-0000-4000-8000-000000000001'
const conversation = '50000000-0000-4000-8000-000000000001'
const message = '60000000-0000-4000-8000-000000000001'
const request = '70000000-0000-4000-8000-000000000001'
const input = { actorUserId: actor, sessionId: session, workspaceId: workspace, clientSlug: 'meranti-coffee' as const, clientRequestId: request, instruction: '  Draft coffee copy  ' }
const row = { task_id: task, conversation_id: conversation, message_id: message, created: true, accepted_messages: 2, remaining_messages: 98, resets_at: '2026-09-15T00:00:00+00:00' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.filters = {}
  mocks.rpc.mockResolvedValue({ data: [row], error: null })
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null })
  const query = { select: () => query, eq: (key: string, value: unknown) => { mocks.filters[key] = value; return query }, maybeSingle: mocks.maybeSingle }
  mocks.createServiceClient.mockResolvedValue({ rpc: mocks.rpc, from: (table: string) => { expect(table).toBe('mission_control_preview_daily_usage'); return query } })
})

describe('narrow preview turn store', () => {
  it('validates input, trims instructions and returns the atomic receipt', async () => {
    expect(await createMissionControlPreviewTurn(input)).toEqual({ taskId: task, conversationId: conversation, messageId: message, created: true })
    expect(mocks.rpc).toHaveBeenCalledWith('create_mission_control_preview_turn', {
      p_actor_user_id: actor, p_session_id: session, p_workspace_id: workspace, p_client_slug: 'meranti-coffee', p_client_request_id: request,
      p_conversation_id: null, p_instruction: 'Draft coffee copy',
    })
  })

  it('rejects profile injection, unknown clients, invalid identities and instruction limits before the database', async () => {
    for (const changes of [{ executionProfile: 'workspace' }, { actorUserId: 'invalid' }, { clientSlug: 'unknown' }, { instruction: '   ' }, { instruction: 'a'.repeat(4001) }]) {
      await expect(createMissionControlPreviewTurn({ ...input, ...changes } as never)).rejects.toThrow()
    }
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it.each([['PM001', PreviewDailyLimitError], ['PM002', PreviewTurnActiveError], ['PM003', PreviewSessionExpiredError]] as const)('maps %s without retrying', async (code, errorClass) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code } })
    await expect(createMissionControlPreviewTurn(input)).rejects.toBeInstanceOf(errorClass)
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('fails closed on unknown errors and malformed or inconsistent receipts', async () => {
    for (const response of [
      { data: null, error: { code: '08006' } }, { data: [], error: null },
      { data: [{ ...row, accepted_messages: 101 }], error: null }, { data: [{ ...row, remaining_messages: 99 }], error: null },
      { data: [{ ...row, resets_at: '2026-09-15T01:00:00Z' }], error: null },
      { data: [{ ...row, task_id: 'bad' }], error: null },
    ]) {
      mocks.rpc.mockResolvedValue(response)
      await expect(createMissionControlPreviewTurn(input)).rejects.toThrow()
    }
  })

  it('preserves replay status and rejects a mismatched supplied conversation', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ ...row, created: false }], error: null })
    expect((await createMissionControlPreviewTurn(input)).created).toBe(false)
    await expect(createMissionControlPreviewTurn({ ...input, conversationId: task })).rejects.toThrow()
  })

})
