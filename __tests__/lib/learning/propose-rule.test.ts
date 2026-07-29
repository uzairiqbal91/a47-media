import { describe, it, expect, vi, beforeEach } from 'vitest'

const callOpenRouterMock = vi.fn()
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouter: (...args: unknown[]) => callOpenRouterMock(...args),
  HAIKU_MODEL: 'anthropic/claude-haiku-4.5',
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))

import { distillRejectionToRule, insertProposedRuleIfNew } from '@/lib/learning/propose-rule'

describe('propose-rule', () => {
  beforeEach(() => {
    callOpenRouterMock.mockReset()
  })

  it('distills rejection into rule_text and failure_signature', async () => {
    callOpenRouterMock.mockResolvedValue(
      JSON.stringify({
        rule_text: 'Open with the key statistic.',
        failure_signature: 'buried_lead_number',
      }),
    )

    const result = await distillRejectionToRule({
      reason: 'Too formal and buried the number',
      content_snippet: 'Sample headline text',
    })

    expect(result.rule_text).toBe('Open with the key statistic.')
    expect(result.failure_signature).toBe('buried_lead_number')
  })

  it('falls back when model call fails', async () => {
    callOpenRouterMock.mockRejectedValue(new Error('timeout'))

    const result = await distillRejectionToRule({
      reason: 'Tone is too stiff',
      content_snippet: '',
    })

    expect(result.rule_text).toContain('Tone is too stiff')
    expect(result.failure_signature.length).toBeGreaterThan(0)
  })

  it('skips insert when open rule shares failure_signature', async () => {
    const insertMock = vi.fn()
    const mockClient = {
      from: (table: string) => {
        expect(table).toBe('workspace_learning_rules')
        let pass = 0
        const chain: Record<string, unknown> = {}
        const self = () => chain
        chain.select = self
        chain.eq = self
        chain.in = self
        chain.limit = self
        chain.maybeSingle = () => {
          pass += 1
          if (pass === 1) {
            return Promise.resolve({ data: { id: 'existing-rule' }, error: null })
          }
          return Promise.resolve({ data: null, error: null })
        }
        chain.insert = (...args: unknown[]) => {
          insertMock(...args)
          return chain
        }
        chain.single = () => Promise.resolve({ data: { id: 'new' }, error: null })
        return chain
      },
    }

    const id = await insertProposedRuleIfNew(
      mockClient as unknown as import('@supabase/supabase-js').SupabaseClient,
      {
        workspaceId: 'ws-1',
        contentOutputId: 'co-1',
        originReason: 'Too formal',
        createdBy: 'user-1',
        proposed: { rule_text: 'Be direct.', failure_signature: 'too_formal' },
      },
    )

    expect(id).toBeNull()
    expect(insertMock).not.toHaveBeenCalled()
  })
})
