import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  distillExplicitPreference: vi.fn(),
  distillPassivePreference: vi.fn(),
  upsertExplicitPreference: vi.fn(),
  insertDreamedPreference: vi.fn(),
  loadChatPreferences: vi.fn(),
  loadRecentUserMessages: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./distill', () => ({
  distillExplicitPreference: mocks.distillExplicitPreference,
  distillPassivePreference: mocks.distillPassivePreference,
}))
vi.mock('./store', () => ({
  upsertExplicitPreference: mocks.upsertExplicitPreference,
  insertDreamedPreference: mocks.insertDreamedPreference,
  loadChatPreferences: mocks.loadChatPreferences,
  loadRecentUserMessages: mocks.loadRecentUserMessages,
}))

import { recordExplicitPreference, runPreferenceNap } from './run-nap'

describe('runPreferenceNap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createServiceClient.mockResolvedValue({})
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
      source: 'dreamed',
    })
    expect(mocks.upsertExplicitPreference).not.toHaveBeenCalled()
    expect(mocks.insertDreamedPreference).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        signature: 'default_format_linkedin',
        ruleText: 'Default to LinkedIn carousel.',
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
      source: 'dreamed',
      window: [
        'Make a LinkedIn carousel about coffee.',
        'Another LinkedIn carousel please.',
      ],
    })
    expect(mocks.insertDreamedPreference).not.toHaveBeenCalled()
  })
})
