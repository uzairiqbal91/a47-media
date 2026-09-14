import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'
import {
  GA_AUTH_EVENT_COOKIE,
  authEventForUser,
  encodeAuthEvent,
  isGoogleAnalyticsEnabled,
} from '@/lib/analytics/gtag'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  const nextParam = searchParams.get('next') ?? DEFAULT_DASHBOARD_ROUTE
  // Sanitize redirect: only allow relative paths (prevent open redirect)
  const next = nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : DEFAULT_DASHBOARD_ROUTE

  // Handle OAuth errors (e.g. user cancelled, token error, state mismatch)
  const oauthError = searchParams.get('error_description') || searchParams.get('error')
  if (oauthError) {
    return NextResponse.redirect(
      `${origin}/auth/login?error=${encodeURIComponent(oauthError)}`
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
  return NextResponse.redirect(`${origin}/auth/login?error=${encodeURIComponent('Authentication failed. Please try again.')}`)
}
