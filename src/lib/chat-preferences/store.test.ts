import { describe, expect, it } from 'vitest'
import {
  formatChatPreferencesForPrompt,
  loadOpenWorkspaceConversations,
  uniqueIdsInOrder,
} from './store'

function conversationClient(pages: Array<Array<{ id: string; title: string | null }>>) {
  let index = 0
  return {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                is() {
                  return {
                    order() {
                      return {
                        async range() {
                          const data = pages[index] ?? []
                          index += 1
                          return { data, error: null }
                        },
                      }
                    },
                  }
                },
              }
            },
          }
        },
      }
    },
  } as never
}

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

describe('loadOpenWorkspaceConversations', () => {
  it('pages every open thread on one desk', async () => {
    const listed = await loadOpenWorkspaceConversations(
      conversationClient([
        [
          { id: '11111111-1111-4111-8111-111111111111', title: 'A' },
          { id: '22222222-2222-4222-8222-222222222222', title: 'B' },
        ],
      ]),
      '33333333-3333-4333-8333-333333333333',
      200,
    )
    expect(listed.capped).toBe(false)
    expect(listed.conversations.map((row) => row.id)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ])
  })

  it('stops at the per-desk ceiling and marks capped', async () => {
    const listed = await loadOpenWorkspaceConversations(
      conversationClient([
        [
          { id: '11111111-1111-4111-8111-111111111111', title: 'A' },
          { id: '22222222-2222-4222-8222-222222222222', title: 'B' },
          { id: '33333333-3333-4333-8333-333333333333', title: 'C' },
        ],
      ]),
      '44444444-4444-4444-8444-444444444444',
      2,
    )
    expect(listed.capped).toBe(true)
    expect(listed.conversations).toHaveLength(2)
  })
})
