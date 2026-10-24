import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  callOpenRouter: vi.fn(),
}))

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  getWritable: vi.fn(),
  sleep: vi.fn(async () => undefined),
  RetryableError: class RetryableError extends Error {},
  FatalError: class FatalError extends Error {},
}))
vi.mock('workflow/api', () => ({
  start: vi.fn(async () => ({ runId: 'nap-run-1' })),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/ai', () => ({
  callOpenRouter: mocks.callOpenRouter,
}))

import { createProductionAgentRuntime } from '../agent-turn'

const conversationId = '33333333-3333-4333-8333-333333333333'
const GREETING_TITLE = 'What Can You Do? Capabilities Overview'
const SUBSTANTIVE_INSTRUCTION = 'make a carousel about tariffs / AI in newsrooms'
const GENERATED_TITLE = 'Tariffs Carousel for Newsrooms'

function conversationDb(existingTitle: string | null) {
  const state = { title: existingTitle }
  const updates: Array<Record<string, unknown>> = []
  mocks.createServiceClient.mockResolvedValue({
    from: (table: string) => {
      if (table !== 'agent_conversations') throw new Error(`unexpected table ${table}`)
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: { title: state.title }, error: null }),
        update: (patch: Record<string, unknown>) => {
          updates.push(patch)
          if (typeof patch.title === 'string') state.title = patch.title
          return query
        },
      }
      return query
    },
  })
  return { updates, state }
}

describe('generateConversationTitleFromDatabase', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.callOpenRouter.mockResolvedValue(GENERATED_TITLE)
  })

  it('generates a title when the conversation is still untitled', async () => {
    const db = conversationDb(null)
    await expect(
      createProductionAgentRuntime().generateConversationTitle(
        conversationId,
        SUBSTANTIVE_INSTRUCTION,
        { workspaceId: 'ws-1', taskId: 'task-1', publisherId: 'user-1' },
      ),
    ).resolves.toBe(GENERATED_TITLE)
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ tag: 'chat.conversation-title', attribution: { workspaceId: 'ws-1', taskId: 'task-1', publisherId: 'user-1' } }),
    )
    expect(db.updates).toEqual([{ title: GENERATED_TITLE }])
  })

  it('returns null without writing when title generation fails', async () => {
    const db = conversationDb(null)
    mocks.callOpenRouter.mockResolvedValue('')
    await expect(
      createProductionAgentRuntime().generateConversationTitle(
        conversationId,
        SUBSTANTIVE_INSTRUCTION,
      ),
    ).resolves.toBeNull()
    expect(db.updates).toEqual([])
  })

  it('retitles a greeting-derived picker title after a later substantive turn', async () => {
    const db = conversationDb(GREETING_TITLE)
    await expect(
      createProductionAgentRuntime().generateConversationTitle(
        conversationId,
        SUBSTANTIVE_INSTRUCTION,
      ),
    ).resolves.toBe(GENERATED_TITLE)
    expect(mocks.callOpenRouter).toHaveBeenCalled()
    expect(db.updates).toEqual([{ title: GENERATED_TITLE }])
    expect(db.state.title).toBe(GENERATED_TITLE)
  })

  it('does not generate a title from a greeting-only first turn', async () => {
    const db = conversationDb(null)
    await expect(
      createProductionAgentRuntime().generateConversationTitle(
        conversationId,
        'hi, what can you do?',
      ),
    ).resolves.toBeNull()
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(db.updates).toEqual([])
  })

  it('keeps an already-good title on a later substantive turn', async () => {
    const db = conversationDb('Daily News Breakdown Carousel with Strong Visuals')
    await expect(
      createProductionAgentRuntime().generateConversationTitle(
        conversationId,
        'now add a LinkedIn caption',
      ),
    ).resolves.toBeNull()
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
    expect(db.updates).toEqual([])
    expect(db.state.title).toBe('Daily News Breakdown Carousel with Strong Visuals')
  })

  it('does not persist a raw echo of the user message', async () => {
    const db = conversationDb(null)
    mocks.callOpenRouter.mockResolvedValue(SUBSTANTIVE_INSTRUCTION)
    await expect(
      createProductionAgentRuntime().generateConversationTitle(
        conversationId,
        SUBSTANTIVE_INSTRUCTION,
      ),
    ).resolves.toBeNull()
    expect(mocks.callOpenRouter).toHaveBeenCalled()
    expect(db.updates).toEqual([])
  })
})
