import { NextRequest } from 'next/server'
import { vi } from 'vitest'

export const VALID_TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
export const SAME_LENGTH_WRONG_TOKEN = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
export const WRONG_LENGTH_TOKEN = 'short'

export const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
export const JOB_ID = '22222222-2222-4222-8222-222222222222'
export const PUBLISHER_ID = '33333333-3333-4333-8333-333333333333'

export type Resolved = { data: unknown; error: unknown }

export function makeChain(resolved: Resolved): Record<string, unknown> & {
  __resolved: Resolved
} {
  const chain: Record<string, unknown> & { __resolved: Resolved } = {
    __resolved: resolved,
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    is: vi.fn(() => chain),
    or: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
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

export function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return {
    headers: {
      get(name: string) {
        const norm = name.toLowerCase()
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === norm) return headers[key]
        }
        return null
      },
    },
  } as unknown as NextRequest
}

export function bearerHeaders(token = VALID_TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}
