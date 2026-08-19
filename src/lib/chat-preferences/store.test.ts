import { describe, expect, it } from 'vitest'
import {
  deleteExpiredDreamedPreferences,
  formatChatPreferencesForPrompt,
  uniqueIdsInOrder,
} from './store'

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

describe('deleteExpiredDreamedPreferences', () => {
  it('filters source=dreamed so typed remember cannot match', async () => {
    const filters: Array<[string, string]> = []
    const client = {
      from: () => ({
        delete: () => ({
          eq: (column: string, value: string) => {
            filters.push([column, value])
            return {
              lt: () => ({
                select: async () => ({ data: [{ id: '1' }], error: null }),
              }),
            }
          },
        }),
      }),
    }
    await expect(
      deleteExpiredDreamedPreferences(client as never, '2026-07-20T00:00:00.000Z'),
    ).resolves.toBe(1)
    expect(filters).toEqual([['source', 'dreamed']])
  })
})
