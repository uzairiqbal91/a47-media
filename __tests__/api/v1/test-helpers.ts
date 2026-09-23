import { NextRequest } from 'next/server'
import { vi } from 'vitest'

export const VALID_TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
export const SAME_LENGTH_WRONG_TOKEN = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
export const WRONG_LENGTH_TOKEN = 'short'

export const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
export const JOB_ID = '22222222-2222-4222-8222-222222222222'
export const PUBLISHER_ID = '33333333-3333-4333-8333-333333333333'
export const TRANSACTION_ID = '44444444-4444-4444-8444-444444444444'
export const ACTOR_ID = '55555555-5555-4555-8555-555555555555'
export const CLUSTER_ID = '66666666-6666-4666-8666-666666666666'
export const CARD_ID = '77777777-7777-4777-8777-777777777777'
export const REQUEST_ID = '88888888-8888-4888-8888-888888888888'

export type Resolved = { data: unknown; error: unknown; count?: number | null }

export function makeChain(resolved: Resolved): Record<string, unknown> & {
  __resolved: Resolved
} {
  const chain: Record<string, unknown> & { __resolved: Resolved } = {
    __resolved: resolved,
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    is: vi.fn(() => chain),
    or: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    range: vi.fn(() => chain),
    in: vi.fn(() => chain),
    not: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    gt: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => chain.__resolved),
    insert: vi.fn(() => chain),
    upsert: vi.fn(() => chain),
    update: vi.fn(() => chain),
    then(onFulfilled: (value: Resolved) => unknown, onRejected?: (reason: unknown) => unknown) {
      return Promise.resolve(chain.__resolved).then(onFulfilled, onRejected)
    },
  }
  return chain
}

export function makeRequest(headers: Record<string, string> = {}, url = 'http://localhost/api/v1'): NextRequest {
  return new NextRequest(url, { headers })
}

export function bearerHeaders(token = VALID_TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}
