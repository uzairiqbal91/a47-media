import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const TRANSACTION_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '33333333-3333-4333-8333-333333333333'

const state = vi.hoisted(() => ({
  user: { id: '11111111-1111-4111-8111-111111111111' } as { id: string } | null,
  filters: [] as Array<[string, string, string]>,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => {
          state.filters.push([table, column, value])
          return chain
        },
        maybeSingle: async () => {
          if (table === 'credit_transactions') return { data: { media_request_id: REQUEST_ID }, error: null }
          return {
            data: {
              kind: 'video',
              prompt: 'A quiet cinematic interview in a sunlit studio.',
              negative_prompt: null,
              settings: { model: 'seedance-2-0', duration: 5, resolution: '720p' },
            },
            error: null,
          }
        },
      }
      return chain
    },
  }),
}))

import { GET } from './route'

describe('GET /api/credits/transactions/[transactionId]', () => {
  beforeEach(() => {
    state.user = { id: USER_ID }
    state.filters.length = 0
  })

  it('returns a linked request only after checking transaction and request ownership', async () => {
    const response = await GET(
      new NextRequest(`http://localhost/api/credits/transactions/${TRANSACTION_ID}`),
      { params: Promise.resolve({ transactionId: TRANSACTION_ID }) },
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      request: {
        kind: 'video',
        prompt: 'A quiet cinematic interview in a sunlit studio.',
        negativePrompt: null,
        settings: { model: 'seedance-2-0', duration: 5, resolution: '720p' },
      },
    })
    expect(state.filters).toContainEqual(['credit_transactions', 'publisher_id', USER_ID])
    expect(state.filters).toContainEqual(['media_generation_requests', 'publisher_id', USER_ID])
  })

  it('rejects an unauthenticated detail request', async () => {
    state.user = null

    const response = await GET(
      new NextRequest(`http://localhost/api/credits/transactions/${TRANSACTION_ID}`),
      { params: Promise.resolve({ transactionId: TRANSACTION_ID }) },
    )

    expect(response.status).toBe(401)
  })
})
