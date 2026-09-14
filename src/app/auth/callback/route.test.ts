import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { exchangeCodeForSession: mocks.exchangeCodeForSession } })),
}))

vi.mock('@/lib/analytics/gtag', () => ({
  GA_AUTH_EVENT_COOKIE: 'a47_auth_event',
  authEventForUser: vi.fn(),
  encodeAuthEvent: vi.fn(),
  isGoogleAnalyticsEnabled: vi.fn(() => false),
}))

import { GET } from './route'

describe('GET /auth/callback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.exchangeCodeForSession.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  })

  it('preserves a safe preview return when OAuth is cancelled', async () => {
    const response = await GET(new NextRequest(
      'http://localhost/auth/callback?error=Access%20denied&next=%2Fmission-control%2Fpreview',
    ))

    expect(response.headers.get('location')).toBe(
      'http://localhost/auth/login?error=Access%20denied&next=%2Fmission-control%2Fpreview',
    )
  })

  it('returns a completed OAuth exchange to the safe preview path', async () => {
    const response = await GET(new NextRequest(
      'http://localhost/auth/callback?code=code-1&next=%2Fmission-control%2Fpreview',
    ))

    expect(response.headers.get('location')).toBe('http://localhost/mission-control/preview')
  })
})
