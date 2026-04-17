import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAuthUrl } from '@/lib/social/postforme-client'

const VALID_PLATFORMS = new Set(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'])

/**
 * POST /api/social/connect
 *
 * Generate a Post for Me OAuth URL for connecting a social account.
 * The user is redirected to the platform's OAuth page (via Post for Me's
 * Quickstart app). After auth, Post for Me redirects to our project-level
 * redirect URL (set in the Post for Me dashboard), which should point to
 * /api/social/callback.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { platform } = body

    if (!platform || !VALID_PLATFORMS.has(platform)) {
      return NextResponse.json(
        { error: `Invalid platform. Must be one of: ${Array.from(VALID_PLATFORMS).join(', ')}` },
        { status: 400 }
      )
    }

    // LinkedIn: fall back to direct integration (Post for Me's LinkedIn OAuth is broken)
    if (platform === 'linkedin') {
      const res = await fetch(new URL('/api/linkedin', req.url), {
        headers: { cookie: req.headers.get('cookie') || '' },
      })
      const data = await res.json()
      if (!res.ok || !data.auth_url) {
        throw new Error(data.error || 'Failed to start LinkedIn connection')
      }
      // Forward Set-Cookie headers from LinkedIn route (CSRF state cookie)
      const response = NextResponse.json({ auth_url: data.auth_url, platform: 'linkedin' })
      const setCookies = res.headers.getSetCookie()
      for (const cookie of setCookies) {
        response.headers.append('Set-Cookie', cookie)
      }
      return response
    }

    // X (Twitter): fall back to direct integration for thread support.
    // Post for Me posts the entire caption as a single tweet; the direct route
    // stores OAuth tokens locally so we can use the Twitter API to post reply chains.
    if (platform === 'x') {
      const res = await fetch(new URL('/api/x', req.url), {
        headers: { cookie: req.headers.get('cookie') || '' },
      })
      const data = await res.json()
      if (!res.ok || !data.auth_url) {
        throw new Error(data.error || 'Failed to start X connection')
      }
      const response = NextResponse.json({ auth_url: data.auth_url, platform: 'x' })
      const setCookies = res.headers.getSetCookie()
      for (const cookie of setCookies) {
        response.headers.append('Set-Cookie', cookie)
      }
      return response
    }

    // Build auth URL params for Post for Me
    const params: Parameters<typeof getAuthUrl>[0] = {
      platform,
      // Pass user ID as external_id so the callback can map the connection
      external_id: user.id,
    }

    // Instagram requires connection_type inside platform_data
    if (platform === 'instagram') {
      params.platform_data = { instagram: { connection_type: 'instagram' } }
    }

    const result = await getAuthUrl(params)

    return NextResponse.json({ auth_url: result.url, platform: result.platform })
  } catch (error) {
    console.error('Social connect error:', error)
    return NextResponse.json(
      { error: 'Failed to generate connection URL' },
      { status: 500 }
    )
  }
}
