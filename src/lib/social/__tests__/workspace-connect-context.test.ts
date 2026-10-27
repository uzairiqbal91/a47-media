import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  PFM_WORKSPACE_COOKIE,
  clearWorkspaceConnectContext,
  readWorkspaceConnectContext,
  resolveConnectReturnUrl,
  safeReturnTo,
  setWorkspaceConnectContext,
} from '../workspace-connect-context'

/** Round-trip a context through a real Set-Cookie header into a real request. */
function roundTrip(
  context: Parameters<typeof setWorkspaceConnectContext>[1],
) {
  const response = NextResponse.json({ ok: true })
  setWorkspaceConnectContext(response, context)
  const cookiePair = response.headers.get('set-cookie')?.split(';')[0] ?? ''
  return {
    setCookie: response.headers.get('set-cookie'),
    request: new NextRequest('http://localhost:3000/api/social/callback', {
      headers: { cookie: cookiePair },
    }),
  }
}

describe('workspace Post for Me connection context', () => {
  afterEach(() => vi.restoreAllMocks())

  it('round-trips the exact workspace, platform and return path through an HTTP-only cookie', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { setCookie, request } = roundTrip({
      workspaceId: 'workspace-1',
      platform: 'linkedin',
      returnTo: '/w/workspace-1/connectors',
    })
    expect(setCookie).toContain(`${PFM_WORKSPACE_COOKIE}=`)
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=lax')

    expect(readWorkspaceConnectContext(request)).toEqual({
      workspaceId: 'workspace-1',
      platform: 'linkedin',
      returnTo: '/w/workspace-1/connectors',
      createdAt: 1_800_000_000_000,
    })
  })

  it('round-trips the Postiz channel snapshot, including an empty one', () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role')
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { request } = roundTrip({
      workspaceId: 'workspace-1',
      platform: 'instagram',
      returnTo: '/w/workspace-1/channels',
      seenIntegrationIds: [],
    })
    expect(readWorkspaceConnectContext(request)?.seenIntegrationIds).toEqual([])

    const withIds = roundTrip({
      workspaceId: null,
      platform: 'instagram',
      returnTo: null,
      seenIntegrationIds: ['int-old'],
    })
    expect(readWorkspaceConnectContext(withIds.request)?.seenIntegrationIds).toEqual(['int-old'])
    vi.unstubAllEnvs()
  })

  it('ignores a channel snapshot whose signature was edited', () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role')
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { setCookie } = roundTrip({
      workspaceId: 'workspace-1',
      platform: 'instagram',
      returnTo: null,
      seenIntegrationIds: ['int-old'],
    })
    const raw = decodeURIComponent(setCookie?.split(';')[0]?.split('=').slice(1).join('=') ?? '')
    const body = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { seenIntegrationIds: string[] }
    body.seenIntegrationIds = []
    const forged = Buffer.from(JSON.stringify(body)).toString('base64url')
    const request = new NextRequest('http://localhost:3000/api/social/callback', {
      headers: { cookie: `${PFM_WORKSPACE_COOKIE}=${forged}` },
    })
    expect(readWorkspaceConnectContext(request)).toBeNull()
    vi.unstubAllEnvs()
  })

  it('round-trips a personal connect, which carries a return path but no workspace', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { request } = roundTrip({
      workspaceId: null,
      platform: 'x',
      returnTo: '/dashboard/settings?tab=integrations',
    })
    expect(readWorkspaceConnectContext(request)).toEqual({
      workspaceId: null,
      platform: 'x',
      returnTo: '/dashboard/settings?tab=integrations',
      createdAt: 1_800_000_000_000,
    })
  })

  it('survives a consent flow slower than ten minutes', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { request } = roundTrip({
      workspaceId: 'workspace-1',
      platform: 'linkedin',
      returnTo: null,
    })
    // 20 minutes later: platform login, two-factor, an account picker.
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000 + 20 * 60 * 1000)
    expect(readWorkspaceConnectContext(request)?.workspaceId).toBe('workspace-1')
  })

  it('rejects expired context instead of falling back to a personal connection', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { request } = roundTrip({
      workspaceId: 'workspace-1',
      platform: 'linkedin',
      returnTo: null,
    })
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000 + 31 * 60 * 1000)
    expect(readWorkspaceConnectContext(request)).toBeNull()
  })

  it('clears the context after the callback', () => {
    const response = NextResponse.redirect('http://localhost:3000/')
    clearWorkspaceConnectContext(response)
    expect(response.headers.get('set-cookie')).toContain(`${PFM_WORKSPACE_COOKIE}=;`)
  })
})

describe('safeReturnTo', () => {
  it('keeps a same-origin path with its query string', () => {
    expect(safeReturnTo('/w/abc/connectors?tab=social')).toBe('/w/abc/connectors?tab=social')
  })

  it.each<[unknown, string]>([
    ['//evil.example.com', 'protocol-relative'],
    ['/\\evil.example.com', 'backslash protocol-relative'],
    ['https://evil.example.com', 'absolute URL'],
    ['javascript:alert(1)', 'javascript scheme'],
    ['dashboard/settings', 'relative without leading slash'],
    ['', 'empty'],
    [undefined, 'missing'],
    [42, 'non-string'],
  ])('refuses %s (%s)', (value) => {
    expect(safeReturnTo(value)).toBeNull()
  })

  it('refuses a path long enough to bloat the cookie', () => {
    expect(safeReturnTo(`/${'a'.repeat(600)}`)).toBeNull()
  })

  it('strips an off-site return path smuggled into the cookie payload', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const forged = Buffer.from(
      JSON.stringify({
        workspaceId: 'workspace-1',
        platform: 'x',
        returnTo: '//evil.example.com',
        createdAt: 1_800_000_000_000,
      }),
    ).toString('base64url')
    const request = new NextRequest('http://localhost:3000/api/social/callback', {
      headers: { cookie: `${PFM_WORKSPACE_COOKIE}=${forged}` },
    })
    expect(readWorkspaceConnectContext(request)?.returnTo).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('resolveConnectReturnUrl', () => {
  const base = 'http://localhost:4000/api/social/callback?isSuccess=true'

  it('sends the operator back to the page that started the flow', () => {
    const url = resolveConnectReturnUrl(
      {
        workspaceId: 'workspace-1',
        platform: 'x',
        returnTo: '/w/workspace-1/connectors',
        createdAt: Date.now(),
      },
      base,
    )
    expect(url.pathname).toBe('/w/workspace-1/connectors')
    expect(url.origin).toBe('http://localhost:4000')
  })

  it('falls back to the client Connectors page when no return path was recorded', () => {
    const url = resolveConnectReturnUrl(
      { workspaceId: 'workspace-1', platform: 'x', returnTo: null, createdAt: Date.now() },
      base,
    )
    expect(url.pathname).toBe('/w/workspace-1/connectors')
    expect(url.searchParams.get('tab')).toBe('integrations')
  })

  it('falls back to personal Settings when there is no context at all', () => {
    const url = resolveConnectReturnUrl(null, base)
    expect(url.pathname).toBe('/dashboard/settings')
    expect(url.searchParams.get('tab')).toBe('integrations')
  })

  it('never leaves the origin, even though returnTo is resolved against the request URL', () => {
    const url = resolveConnectReturnUrl(
      { workspaceId: null, platform: 'x', returnTo: '/dashboard/library', createdAt: Date.now() },
      base,
    )
    expect(url.origin).toBe('http://localhost:4000')
  })
})
