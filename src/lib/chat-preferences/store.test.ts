import { describe, expect, it } from 'vitest'
import { formatChatPreferencesForPrompt, uniqueIdsInOrder } from './store'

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
})

describe('uniqueIdsInOrder', () => {
  it('keeps first-seen order and drops empties', () => {
    expect(uniqueIdsInOrder(['b', 'a', 'b', '', null, 'a', 'c'])).toEqual(['b', 'a', 'c'])
  })
})
