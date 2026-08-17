import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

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
    const { error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      return NextResponse.redirect(`${origin}${next}`)
    }
  }

  // If code exchange failed or no code, redirect to login with error
  return NextResponse.redirect(`${origin}/auth/login?error=${encodeURIComponent('Authentication failed. Please try again.')}`)
}
