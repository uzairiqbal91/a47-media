import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  PFM_WORKSPACE_COOKIE,
  clearWorkspaceConnectContext,
  readWorkspaceConnectContext,
  setWorkspaceConnectContext,
} from '../workspace-connect-context'

describe('workspace Post for Me connection context', () => {
  afterEach(() => vi.restoreAllMocks())

  it('round-trips the exact workspace and platform through an HTTP-only cookie', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const response = NextResponse.json({ ok: true })
    setWorkspaceConnectContext(response, {
      workspaceId: 'workspace-1',
      platform: 'linkedin',
    })
    const setCookie = response.headers.get('set-cookie')
    expect(setCookie).toContain(`${PFM_WORKSPACE_COOKIE}=`)
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=lax')

    const cookiePair = setCookie?.split(';')[0] ?? ''
    const request = new NextRequest('http://localhost:3000/api/social/callback', {
      headers: { cookie: cookiePair },
    })
    expect(readWorkspaceConnectContext(request)).toEqual({
      workspaceId: 'workspace-1',
      platform: 'linkedin',
      createdAt: 1_800_000_000_000,
    })
  })

  it('rejects expired context instead of falling back to a personal connection', () => {
    const response = NextResponse.json({ ok: true })
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    setWorkspaceConnectContext(response, {
      workspaceId: 'workspace-1',
      platform: 'linkedin',
    })
    const cookiePair = response.headers.get('set-cookie')?.split(';')[0] ?? ''
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_700_000)
    const request = new NextRequest('http://localhost:3000/api/social/callback', {
      headers: { cookie: cookiePair },
    })
    expect(readWorkspaceConnectContext(request)).toBeNull()
  })

  it('clears the context after the callback', () => {
    const response = NextResponse.redirect('http://localhost:3000/')
    clearWorkspaceConnectContext(response)
    expect(response.headers.get('set-cookie')).toContain(`${PFM_WORKSPACE_COOKIE}=;`)
  })
})
