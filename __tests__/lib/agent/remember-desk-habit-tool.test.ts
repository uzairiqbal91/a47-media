import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  distillExplicitPreference: vi.fn(),
  upsertExplicitPreference: vi.fn(),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: 'workspace-creator' },
    client: {},
  })),
}))

vi.mock('@/lib/chat-preferences/distill', () => ({
  distillExplicitPreference: mocks.distillExplicitPreference,
}))

vi.mock('@/lib/chat-preferences/store', () => ({
  upsertExplicitPreference: mocks.upsertExplicitPreference,
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { HEADLESS_FORBIDDEN_TOOLS } from '@/lib/automation/agent-runner'

const USER = 'triggering-human'
const WS = 'ws-A'

function stubClient(): SupabaseClient {
  function builder(table: string) {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.single = async () =>
      table === 'client_workspaces'
        ? { data: { agent_config: { enabledTools: [] } }, error: null }
        : { data: null, error: null }
    return b
  }
  return { from: (t: string) => builder(t) } as unknown as SupabaseClient
}

describe('remember_desk_habit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('saves a desk habit and tells the model to confirm, not deny memory', async () => {
    mocks.distillExplicitPreference.mockResolvedValue({
      keep: true,
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      drop_reason: '',
    })
    mocks.upsertExplicitPreference.mockResolvedValue('recorded')

    const res = await executeAgentTool(
      'remember_desk_habit',
      { candidate: 'From now on, always default to LinkedIn carousel.' },
      WS,
      USER,
      stubClient(),
      'conversation-1',
    )

    expect(res.success).toBe(true)
    expect(res.data).toMatchObject({
      kept: true,
      status: 'recorded',
      rule_text: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
    })
    expect(String((res.data as { operator_note: string }).operator_note)).toMatch(/Do not say you cannot remember/)
    expect(mocks.upsertExplicitPreference).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workspaceId: WS,
        actorUserId: USER,
        conversationId: 'conversation-1',
      }),
    )
  })

  it('drops personal facts without claiming save, and does not offer House Lens', async () => {
    mocks.distillExplicitPreference.mockResolvedValue({
      keep: false,
      rule_text: '',
      signature: '',
      drop_reason: 'fact',
    })

    const res = await executeAgentTool(
      'remember_desk_habit',
      { candidate: 'Remember that I like ice cream.' },
      WS,
      USER,
      stubClient(),
    )

    expect(res.success).toBe(true)
    expect(res.data).toMatchObject({
      kept: false,
      status: 'dropped',
      drop_reason: 'fact',
    })
    const note = String((res.data as { operator_note: string }).operator_note)
    expect(note).toMatch(/Not saved/)
    expect(note).toMatch(/Do not offer Brand Voice/)
    expect(mocks.upsertExplicitPreference).not.toHaveBeenCalled()
  })

  it('is stripped from unattended automation runs', () => {
    expect(HEADLESS_FORBIDDEN_TOOLS).toContain('remember_desk_habit')
  })
})
