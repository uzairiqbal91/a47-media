import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  distillExplicitPreference: vi.fn(),
  upsertExplicitPreference: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('./distill', () => ({
  distillExplicitPreference: mocks.distillExplicitPreference,
}))
vi.mock('./store', () => ({
  upsertExplicitPreference: mocks.upsertExplicitPreference,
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
    ).resolves.toEqual({ status: 'recorded' })
  })
})
