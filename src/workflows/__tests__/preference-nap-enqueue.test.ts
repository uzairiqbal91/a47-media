import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  start: vi.fn(async () => ({ runId: 'nap-run-1' })),
  createServiceClient: vi.fn(),
  countConversationUserMessages: vi.fn(),
  passiveNapRanRecently: vi.fn(async () => false),
  stampPassiveNap: vi.fn(async () => undefined),
  clearPassiveNapStamp: vi.fn(async () => undefined),
}))

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  getWritable: vi.fn(),
  sleep: vi.fn(async () => undefined),
  RetryableError: class RetryableError extends Error {},
  FatalError: class FatalError extends Error {},
}))
vi.mock('workflow/api', () => ({
  start: mocks.start,
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/chat-preferences/store', () => ({
  countConversationUserMessages: mocks.countConversationUserMessages,
}))
vi.mock('@/lib/chat-preferences/dream-state', () => ({
  passiveNapRanRecently: mocks.passiveNapRanRecently,
  stampPassiveNap: mocks.stampPassiveNap,
  clearPassiveNapStamp: mocks.clearPassiveNapStamp,
}))

import { createProductionAgentRuntime } from '../agent-turn'
import { preferenceNapWorkflow } from '../preference-nap'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const actorUserId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'

describe('enqueuePreferenceNap cadence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
  })

  it('starts an explicit nap without counting messages', async () => {
    await expect(
      createProductionAgentRuntime().enqueuePreferenceNap({
        workspaceId,
        actorUserId,
        conversationId,
        userMessage: 'From now on, always default to LinkedIn carousel.',
      }),
    ).resolves.toEqual({ started: true })

    expect(mocks.countConversationUserMessages).not.toHaveBeenCalled()
    expect(mocks.start).toHaveBeenCalledWith(preferenceNapWorkflow, [
      expect.objectContaining({ kind: 'explicit' }),
    ])
  })

  it('starts a passive nap on the 10th user message', async () => {
    mocks.countConversationUserMessages.mockResolvedValue(10)
    await expect(
      createProductionAgentRuntime().enqueuePreferenceNap({
        workspaceId,
        actorUserId,
        conversationId,
        userMessage: 'Write a post about the budget.',
      }),
    ).resolves.toEqual({ started: true })

    expect(mocks.countConversationUserMessages).toHaveBeenCalled()
    expect(mocks.stampPassiveNap).toHaveBeenCalled()
    expect(mocks.stampPassiveNap.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.start.mock.invocationCallOrder[0],
    )
    expect(mocks.start).toHaveBeenCalledWith(preferenceNapWorkflow, [
      expect.objectContaining({ kind: 'passive' }),
    ])
  })

  it('does not start a passive nap when this chat napped within 6 hours', async () => {
    mocks.countConversationUserMessages.mockResolvedValue(20)
    mocks.passiveNapRanRecently.mockResolvedValue(true)
    await expect(
      createProductionAgentRuntime().enqueuePreferenceNap({
        workspaceId,
        actorUserId,
        conversationId,
        userMessage: 'Write a post about the budget.',
      }),
    ).resolves.toEqual({ started: false })
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.stampPassiveNap).not.toHaveBeenCalled()
  })

  it('does not start a nap on ordinary turns between cadences', async () => {
    mocks.countConversationUserMessages.mockResolvedValue(1)
    await expect(
      createProductionAgentRuntime().enqueuePreferenceNap({
        workspaceId,
        actorUserId,
        conversationId,
        userMessage: 'Write a post about the budget.',
      }),
    ).resolves.toEqual({ started: false })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('fails closed when the count query throws', async () => {
    mocks.countConversationUserMessages.mockRejectedValue(new Error('db down'))
    await expect(
      createProductionAgentRuntime().enqueuePreferenceNap({
        workspaceId,
        actorUserId,
        conversationId,
        userMessage: 'Write a post about the budget.',
      }),
    ).resolves.toEqual({ started: false })
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
