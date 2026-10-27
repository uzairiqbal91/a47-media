import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  distillExplicitPreference: vi.fn(),
  distillPassivePreference: vi.fn(),
  distillDreamPreference: vi.fn(),
  upsertExplicitPreference: vi.fn(),
  insertDreamedPreference: vi.fn(),
  loadChatPreferences: vi.fn(),
  loadRecentUserMessages: vi.fn(),
  loadRecentUserMessageWindow: vi.fn(),
  loadWorkspaceConversationsForNap: vi.fn(),
  consolidateAfterLearning: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./distill', () => ({
  distillExplicitPreference: mocks.distillExplicitPreference,
  distillPassivePreference: mocks.distillPassivePreference,
  distillDreamPreference: mocks.distillDreamPreference,
}))
vi.mock('./consolidate', () => ({
  consolidateAfterLearning: mocks.consolidateAfterLearning,
}))
vi.mock('./store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./store')>()
  return {
    ...actual,
    upsertExplicitPreference: mocks.upsertExplicitPreference,
    insertDreamedPreference: mocks.insertDreamedPreference,
    loadChatPreferences: mocks.loadChatPreferences,
    loadRecentUserMessages: mocks.loadRecentUserMessages,
    loadRecentUserMessageWindow: mocks.loadRecentUserMessageWindow,
    loadWorkspaceConversationsForNap: mocks.loadWorkspaceConversationsForNap,
  }
})

import { DREAM_CONVERSATION_HARD_CAP } from './store'
import { recordExplicitPreference, runPreferenceNap, scanWorkspacePassiveNap } from './run-nap'

describe('runPreferenceNap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
    mocks.consolidateAfterLearning.mockResolvedValue(undefined)
    mocks.loadRecentUserMessageWindow.mockImplementation(async (client: unknown, conversationId: string, limit?: number) => {
      const texts = await mocks.loadRecentUserMessages(client, conversationId, limit)
      const list = Array.isArray(texts) ? texts : []
      return list.map((content: string, index: number) => ({
        id: `m-${index}`,
        content,
        createdAt: `2026-10-01T00:00:${String(index).padStart(2, '0')}.000Z`,
      }))
    })
  })

  it('skips ordinary chat', async () => {
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'Write a post about the budget.',
        conversationId: null,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'no_trigger' })
    expect(mocks.distillExplicitPreference).not.toHaveBeenCalled()
  })

  it('skips when distill drops a fact', async () => {
    mocks.distillExplicitPreference.mockResolvedValue({
      keep: false,
      rule_text: '',
      signature: '',
      drop_reason: 'fact',
    })
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'Remember the deal closed at $40m.',
        conversationId: null,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'fact' })
    expect(mocks.upsertExplicitPreference).not.toHaveBeenCalled()
  })

  it('records a tool candidate even without a remember trigger word', async () => {
    mocks.distillExplicitPreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    mocks.upsertExplicitPreference.mockResolvedValue('recorded')
    await expect(
      recordExplicitPreference({
        client: {} as never,
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        conversationId: null,
        candidate: 'Always default to LinkedIn carousel.',
      }),
    ).resolves.toEqual({
      status: 'recorded',
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
    })
    expect(mocks.consolidateAfterLearning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'explicit', workspaceId: '11111111-1111-4111-8111-111111111111' }),
    )
  })

  it('upserts an explicit preference', async () => {
    mocks.distillExplicitPreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    mocks.upsertExplicitPreference.mockResolvedValue('recorded')
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'From now on, always default to LinkedIn carousel.',
        conversationId: '33333333-3333-4333-8333-333333333333',
      }),
    ).resolves.toEqual({
      status: 'recorded',
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      source: 'explicit',
    })
  })

  it('skips a passive nap with an empty window', async () => {
    mocks.loadRecentUserMessages.mockResolvedValue([])
    mocks.loadChatPreferences.mockResolvedValue([])
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'Write a post about the budget.',
        conversationId: '33333333-3333-4333-8333-333333333333',
        kind: 'passive',
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'empty_window' })
    expect(mocks.distillPassivePreference).not.toHaveBeenCalled()
    expect(mocks.insertDreamedPreference).not.toHaveBeenCalled()
  })

  it('records a dreamed preference when the six gates keep a line', async () => {
    mocks.loadRecentUserMessages.mockResolvedValue([
      'Make a LinkedIn carousel about coffee.',
      'Another LinkedIn carousel please.',
      'LinkedIn carousel again for this one.',
      'Carousel for the funding note.',
    ])
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.distillPassivePreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    mocks.insertDreamedPreference.mockResolvedValue('recorded')
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'Carousel for the funding note.',
        conversationId: '33333333-3333-4333-8333-333333333333',
        kind: 'passive',
      }),
    ).resolves.toEqual({
      status: 'recorded',
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      source: 'passive',
    })
    expect(mocks.upsertExplicitPreference).not.toHaveBeenCalled()
    expect(mocks.insertDreamedPreference).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        signature: 'default_format_linkedin',
        ruleText: 'Default to LinkedIn carousel.',
      }),
    )
    expect(mocks.consolidateAfterLearning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'passive',
        added: [{ rule_text: 'Default to LinkedIn carousel.', signature: 'default_format_linkedin' }],
      }),
    )
  })

  it('does not write when a passive window fails the gates', async () => {
    mocks.loadRecentUserMessages.mockResolvedValue(['Write a post about the budget.'])
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.distillPassivePreference.mockResolvedValue({
      keep: false,
      rule_text: '',
      signature: '',
      drop_reason: 'earned',
    })
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'Write a post about the budget.',
        conversationId: '33333333-3333-4333-8333-333333333333',
        kind: 'passive',
      }),
    ).resolves.toEqual({
      status: 'skipped',
      reason: 'earned',
      window: ['Write a post about the budget.'],
    })
    expect(mocks.insertDreamedPreference).not.toHaveBeenCalled()
  })

  it('previews a passive nap without writing', async () => {
    mocks.loadRecentUserMessages.mockResolvedValue([
      'Make a LinkedIn carousel about coffee.',
      'Another LinkedIn carousel please.',
    ])
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.distillPassivePreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    await expect(
      runPreferenceNap({
        workspaceId: '11111111-1111-4111-8111-111111111111',
        actorUserId: '22222222-2222-4222-8222-222222222222',
        userMessage: 'Another LinkedIn carousel please.',
        conversationId: '33333333-3333-4333-8333-333333333333',
        kind: 'passive',
        dryRun: true,
      }),
    ).resolves.toEqual({
      status: 'preview',
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
      source: 'passive',
      window: [
        'Make a LinkedIn carousel about coffee.',
        'Another LinkedIn carousel please.',
      ],
    })
    expect(mocks.insertDreamedPreference).not.toHaveBeenCalled()
  })

  it('scans every open thread and skips empty ones without calling Haiku', async () => {
    const emptyId = '44444444-4444-4444-8444-444444444444'
    const linkedInId = '33333333-3333-4333-8333-333333333333'
    const iceCreamId = '55555555-5555-4555-8555-555555555555'
    mocks.loadWorkspaceConversationsForNap.mockResolvedValue([
      { id: emptyId, title: 'Empty' },
      { id: linkedInId, title: 'LinkedIn' },
      { id: iceCreamId, title: 'Ice cream' },
    ])
    mocks.loadChatPreferences.mockResolvedValue([
      { id: 'p1', rule_text: 'Default to LinkedIn carousel.', signature: 'default_format_linkedin', source: 'explicit' },
    ])
    mocks.loadRecentUserMessages.mockImplementation(async (_client: unknown, conversationId: string) => {
      if (conversationId === emptyId) return []
      if (conversationId === linkedInId) {
        return ['From now on, always default to LinkedIn carousel.']
      }
      return ['can you remember that I like ice cream?']
    })
    mocks.distillPassivePreference.mockImplementation(async (window: string[]) => {
      if (window[0]?.includes('ice cream')) {
        return { keep: false, rule_text: '', signature: '', drop_reason: 'personal' }
      }
      return {
        keep: false,
        rule_text: '',
        signature: '',
        drop_reason: 'already captured as default_format_linkedin',
      }
    })

    const result = await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
      dryRun: true,
    })

    expect(result).toMatchObject({
      status: 'scanned',
      checked: 3,
      empty: 1,
      capped: false,
      keeps: [],
    })
    expect(result.threads).toHaveLength(3)
    expect(result.threads[0]).toMatchObject({ conversationId: emptyId, drop_reason: 'empty_window' })
    expect(mocks.distillPassivePreference).toHaveBeenCalledTimes(2)
    expect(mocks.insertDreamedPreference).not.toHaveBeenCalled()
    expect(mocks.consolidateAfterLearning).not.toHaveBeenCalled()
  })

  it('accumulates a kept signature so a later thread cannot re-keep it', async () => {
    const firstId = '33333333-3333-4333-8333-333333333333'
    const secondId = '55555555-5555-4555-8555-555555555555'
    mocks.loadWorkspaceConversationsForNap.mockResolvedValue([
      { id: firstId, title: 'A' },
      { id: secondId, title: 'B' },
    ])
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.loadRecentUserMessages.mockResolvedValue(['Always use LinkedIn carousel.'])
    mocks.distillPassivePreference
      .mockResolvedValueOnce({
        keep: true,
        rule_text: 'Default to LinkedIn carousel.',
        signature: 'default_format_linkedin',
        drop_reason: '',
      })
      .mockResolvedValueOnce({
        keep: false,
        rule_text: '',
        signature: '',
        drop_reason: 'novel',
      })

    const result = await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
      dryRun: true,
    })

    expect(result.keeps).toEqual([
      {
        conversationId: firstId,
        title: 'A',
        rule_text: 'Default to LinkedIn carousel.',
        signature: 'default_format_linkedin',
      },
    ])
    expect(mocks.distillPassivePreference).toHaveBeenNthCalledWith(
      2,
      ['Always use LinkedIn carousel.'],
      ['default_format_linkedin'],
      '11111111-1111-4111-8111-111111111111',
    )
    expect(mocks.insertDreamedPreference).not.toHaveBeenCalled()
  })

  it('writes kept lines when the workspace scan is not a dry run', async () => {
    mocks.loadWorkspaceConversationsForNap.mockResolvedValue([
      { id: '33333333-3333-4333-8333-333333333333', title: 'A' },
    ])
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.loadRecentUserMessages.mockResolvedValue(['Always use British spelling.'])
    mocks.distillPassivePreference.mockResolvedValue({
      keep: true,
      rule_text: 'Use British spelling.',
      signature: 'spelling_british',
      drop_reason: '',
    })
    mocks.insertDreamedPreference.mockResolvedValue('recorded')

    const result = await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
    })

    expect(result.keeps).toHaveLength(1)
    expect(result.recorded).toHaveLength(1)
    expect(mocks.insertDreamedPreference).toHaveBeenCalledTimes(1)
    expect(mocks.consolidateAfterLearning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'scan' }),
    )
  })

  it('caps the workspace scan at 20 threads', async () => {
    mocks.loadWorkspaceConversationsForNap.mockResolvedValue(
      Array.from({ length: 21 }, (_, index) => ({
        id: `c${index}`,
        title: `T${index}`,
      })),
    )
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.loadRecentUserMessages.mockResolvedValue([])

    const result = await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
      dryRun: true,
    })

    expect(result.checked).toBe(20)
    expect(result.capped).toBe(true)
    expect(result.empty).toBe(20)
    expect(mocks.distillPassivePreference).not.toHaveBeenCalled()
  })

  it('scans a provided conversation list without listing the whole desk', async () => {
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.loadRecentUserMessages.mockResolvedValue(['Always use British spelling.'])
    mocks.distillPassivePreference.mockResolvedValue({
      keep: true,
      rule_text: 'Use British spelling.',
      signature: 'spelling_british',
      drop_reason: '',
    })
    mocks.insertDreamedPreference.mockResolvedValue('recorded')

    const result = await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
      conversations: [{ id: '33333333-3333-4333-8333-333333333333', title: 'Recent' }],
    })

    expect(result.checked).toBe(1)
    expect(result.capped).toBe(false)
    expect(result.keeps).toHaveLength(1)
    expect(mocks.loadWorkspaceConversationsForNap).not.toHaveBeenCalled()
    expect(mocks.insertDreamedPreference).toHaveBeenCalledTimes(1)
  })

  it('uses the dream quality bar when scanning for the overnight cron', async () => {
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.loadRecentUserMessages.mockResolvedValue(['Always default to LinkedIn carousel.'])
    mocks.distillDreamPreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel format.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    mocks.insertDreamedPreference.mockResolvedValue('recorded')

    await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
      conversations: [{ id: '33333333-3333-4333-8333-333333333333', title: 'Recent' }],
      quality: 'dream',
    })

    expect(mocks.distillDreamPreference).toHaveBeenCalled()
    expect(mocks.distillPassivePreference).not.toHaveBeenCalled()
    expect(mocks.upsertExplicitPreference).not.toHaveBeenCalled()
    expect(mocks.loadChatPreferences).toHaveBeenCalledWith(
      expect.anything(),
      '11111111-1111-4111-8111-111111111111',
      DREAM_CONVERSATION_HARD_CAP,
    )
    expect(mocks.insertDreamedPreference).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        signature: 'default_format_linkedin',
        source: 'dreamed',
        evidenceAt: '2026-10-01T00:00:00.000Z',
      }),
    )
    expect(mocks.consolidateAfterLearning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'dream' }),
    )
  })

  it('leaves per-chat dream scans for the desk pass to tidy', async () => {
    mocks.loadChatPreferences.mockResolvedValue([])
    mocks.loadRecentUserMessages.mockResolvedValue(['Always default to LinkedIn carousel.'])
    mocks.distillDreamPreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel format.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    mocks.insertDreamedPreference.mockResolvedValue('recorded')

    const result = await scanWorkspacePassiveNap({
      workspaceId: '11111111-1111-4111-8111-111111111111',
      actorUserId: '22222222-2222-4222-8222-222222222222',
      conversations: [{ id: '33333333-3333-4333-8333-333333333333', title: 'Recent' }],
      quality: 'dream',
      consolidate: false,
    })

    expect(result.recorded).toHaveLength(1)
    expect(mocks.consolidateAfterLearning).not.toHaveBeenCalled()
  })
})
