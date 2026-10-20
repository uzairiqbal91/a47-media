import { describe, expect, it } from 'vitest'
import { formatChatPreferencesForPrompt, preferExplicitChatPreferences, selectPromptChatPreferences } from './store'

describe('formatChatPreferencesForPrompt', () => {
  it('returns null for an empty list', () => {
    expect(formatChatPreferencesForPrompt([])).toBeNull()
  })

  it('caps by character budget', () => {
    const block = formatChatPreferencesForPrompt(
      [
        { rule_text: 'Default to LinkedIn carousel.', signature: 'a' },
        { rule_text: 'Keep replies short.', signature: 'b' },
      ],
      40,
    )
    expect(block).toBe('- Default to LinkedIn carousel.')
    expect(block).not.toContain('Keep replies short')
  })

  it('marks the same rows the prompt formatter keeps', () => {
    const rows = [
      { id: 'a', rule_text: 'Default to LinkedIn carousel.', signature: 'a' },
      { id: 'b', rule_text: 'Keep replies short.', signature: 'b' },
    ]
    expect(selectPromptChatPreferences(rows, 40).map((row) => row.id)).toEqual(['a'])
    expect(formatChatPreferencesForPrompt(rows, 40)).toBe('- Default to LinkedIn carousel.')
  })
})

describe('preferExplicitChatPreferences', () => {
  it('keeps you-asked lines ahead of dreamed ones', () => {
    const ranked = preferExplicitChatPreferences(
      [
        { source: 'dreamed' as const, rule: 'learned overnight' },
        { source: 'explicit' as const, rule: 'you asked' },
        { source: 'dreamed' as const, rule: 'also learned' },
      ],
      2,
    )
    expect(ranked.map((row) => row.rule)).toEqual(['you asked', 'learned overnight'])
  })
})
