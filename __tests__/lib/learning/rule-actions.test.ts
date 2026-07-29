import { describe, it, expect, vi, beforeEach } from 'vitest'
import { formatAppliedRulesForPrompt } from '@/lib/learning/rule-actions'

describe('learning rule-actions', () => {
  describe('formatAppliedRulesForPrompt', () => {
    it('returns null for empty rules', () => {
      expect(formatAppliedRulesForPrompt([])).toBeNull()
    })

    it('formats rules with failure signatures', () => {
      const out = formatAppliedRulesForPrompt([
        { rule_text: 'Use conversational tone.', failure_signature: 'too_formal' },
      ])
      expect(out).toContain('Use conversational tone.')
      expect(out).toContain('too_formal')
    })

    it('respects maxChars budget', () => {
      const rules = Array.from({ length: 50 }, (_, i) => ({
        rule_text: `Rule number ${i} with enough text to consume budget quickly.`,
        failure_signature: `sig_${i}`,
      }))
      const out = formatAppliedRulesForPrompt(rules, 200)
      expect(out).not.toBeNull()
      expect(out!.length).toBeLessThanOrEqual(200)
    })
  })
})

describe('loadAppliedLearningRules workspace isolation', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('queries only the requested workspace id', async () => {
    const eqCalls: Array<[string, string]> = []
    const mockClient = {
      from: (table: string) => {
        expect(table).toBe('workspace_learning_rules')
        const chain: Record<string, unknown> = {}
        const self = () => chain
        chain.select = self
        chain.eq = (col: string, val: string) => {
          eqCalls.push([col, val])
          return chain
        }
        chain.order = self
        chain.limit = () =>
          Promise.resolve({
            data: [{ rule_text: 'Only A', failure_signature: 'a_rule' }],
            error: null,
          })
        return chain
      },
    }

    const { loadAppliedLearningRules } = await import('@/lib/learning/rule-actions')
    const rules = await loadAppliedLearningRules(
      mockClient as unknown as import('@supabase/supabase-js').SupabaseClient,
      'workspace-a',
    )

    expect(eqCalls).toContainEqual(['client_workspace_id', 'workspace-a'])
    expect(eqCalls).toContainEqual(['status', 'applied'])
    expect(rules).toEqual([{ rule_text: 'Only A', failure_signature: 'a_rule' }])
  })
})
