import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const { getUser, from, updates } = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  updates: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, from }),
}))

import { POST } from './route'

function request(body: unknown): NextRequest {
  return new Request('http://localhost/api/onboarding/complete', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  }) as NextRequest
}

function configurePublisher(completedAt: string | null = null) {
  const publisher = {
    id: 'user-1',
    creator_onboarding_completed_at: completedAt,
    preferred_creation_mode: null as string | null,
  }

  from.mockReturnValue({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({ maybeSingle: async () => ({ data: publisher, error: null }) })),
    })),
    update: vi.fn((changes: Record<string, unknown>) => {
      updates(changes)
      return {
        eq: vi.fn((column: string, value: string) => {
          expect(column).toBe('id')
          expect(value).toBe('user-1')
          return {
            is: vi.fn(() => ({
              select: vi.fn(() => ({
                maybeSingle: async () => {
                  Object.assign(publisher, changes)
                  return { data: publisher, error: null }
                },
              })),
            })),
            select: vi.fn(() => ({
              maybeSingle: async () => {
                Object.assign(publisher, changes)
                return { data: publisher, error: null }
              },
            })),
          }
        }),
      }
    }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  configurePublisher()
})

describe('POST /api/onboarding/complete', () => {
  it.each([
    ['image', 200],
    [null, 200],
    ['article', 400],
  ])('returns %i for mode %o', async (mode, status) => {
    const response = await POST(request({ mode }))

    expect(response.status).toBe(status)
  })

  it('rejects an unauthenticated request', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null })

    const response = await POST(request({ mode: 'image' }))

    expect(response.status).toBe(401)
    expect(updates).not.toHaveBeenCalled()
  })

  it('keeps completion intact when a completed creator changes their mode', async () => {
    configurePublisher('2026-08-30T00:00:00.000Z')

    const response = await POST(request({ mode: 'voice' }))

    expect(response.status).toBe(200)
    expect(updates).toHaveBeenCalledWith({ preferred_creation_mode: 'voice' })
  })

  it('does not allow a completed creator to replace their preference with skip', async () => {
    configurePublisher('2026-08-30T00:00:00.000Z')

    const response = await POST(request({ mode: null }))

    expect(response.status).toBe(400)
    expect(updates).not.toHaveBeenCalled()
  })
})
