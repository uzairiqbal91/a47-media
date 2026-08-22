import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getRequestHost } from '@/lib/net/request-host'

export async function middleware(request: NextRequest) {
  // Canonicalize host: www.a47media.com → a47media.com (apex is canonical
  // everywhere in the app). Supabase auth cookies are host-only, so a session
  // split across the two hosts makes users appear logged out after cross-host
  // navigation. Redirect early, preserving path + query; only the exact www
  // host matches (no loop on apex; preview/vercel.app/localhost untouched).
  // Vercel's domain redirect currently shadows this rule in prod — this block
  // is the durable in-code owner of canonicalization if that platform config
  // ever changes. The URL is built by mutating a clone of nextUrl (never by
  // concatenating path into a base), so a protocol-relative pathname like
  // '//evil.com/x' stays a path and cannot escape the apex host.
  const host = getRequestHost(request.headers)
  if (host === 'www.a47media.com') {
    const url = request.nextUrl.clone()
    url.protocol = 'https:'
    url.hostname = 'a47media.com'
    url.port = ''
    return NextResponse.redirect(url, 308)
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value,
            ...options,
          })
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          })
          response.cookies.set({
            name,
            value,
            ...options,
          })
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value: '',
            ...options,
          })
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          })
          response.cookies.set({
            name,
            value: '',
            ...options,
          })
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Protect dashboard routes
  if (request.nextUrl.pathname.startsWith('/dashboard') && !user) {
    return NextResponse.redirect(new URL('/auth/login', request.url))
  }

  // Redirect authenticated users away from auth pages (except password reset)
  if (
    (request.nextUrl.pathname.startsWith('/auth/login') ||
      request.nextUrl.pathname.startsWith('/auth/sign-up')) &&
    user &&
    !request.nextUrl.pathname.startsWith('/auth/reset-password') &&
    !request.nextUrl.pathname.startsWith('/auth/forgot-password')
  ) {
    return NextResponse.redirect(new URL('/dashboard', request.url))
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - .well-known/workflow/ (Workflow DevKit internal queue + flow endpoints)
     * - public files
     */
    '/((?!_next/static|_next/image|favicon.ico|\\.well-known/workflow/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}