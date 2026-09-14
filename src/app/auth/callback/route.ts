import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import {
  GA_AUTH_EVENT_COOKIE,
  authEventForUser,
  encodeAuthEvent,
  isGoogleAnalyticsEnabled,
} from '@/lib/analytics/gtag'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next'))

  // Handle OAuth errors (e.g. user cancelled, token error, state mismatch)
  const oauthError = searchParams.get('error_description') || searchParams.get('error')
  if (oauthError) {
    return NextResponse.redirect(
      `${origin}/auth/login?error=${encodeURIComponent(oauthError)}&next=${encodeURIComponent(next)}`
    )
  }

  if (code) {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      const response = NextResponse.redirect(`${origin}${next}`)
      // Google Analytics only runs in the browser, and the OAuth round trip ends here on the
      // server — so the login / sign_up event rides to the next page in a short-lived cookie.
      const authEvent = isGoogleAnalyticsEnabled() && data.user ? authEventForUser(data.user) : null
      if (authEvent) {
        response.cookies.set(GA_AUTH_EVENT_COOKIE, encodeAuthEvent(authEvent), {
          path: '/',
          maxAge: 60,
          sameSite: 'lax',
        })
      }
      return response
    }
  }

  // If code exchange failed or no code, redirect to login with error
  return NextResponse.redirect(
    `${origin}/auth/login?error=${encodeURIComponent('Authentication failed. Please try again.')}&next=${encodeURIComponent(next)}`
  )
}
