import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'
import { unusableAuthCookieNames } from '@/lib/auth/session-cookie'
import { getRequestHost } from '@/lib/net/request-host'
import { addAcceptVary, agentMarkdownResponse } from '@/lib/agent-ready/respond'

/**
 * Redirect WITHOUT throwing away a refreshed session.
 *
 * `supabase.auth.getUser()` below rotates an expiring access token, and the new
 * cookies are written onto the `response` object the cookie handlers keep
 * reassigning. A bare `NextResponse.redirect()` is a DIFFERENT response, so those
 * Set-Cookie headers never reach the browser: it keeps the refresh token that was
 * just rotated out, and the very next request signs the user out. The symptom looks
 * random ("it logged me out again") because it only bites on the request where the
 * token happened to expire.
 *
 * Every auth redirect in this file must therefore carry `response`'s cookies over.
 */
function redirectWithSession(
  request: NextRequest,
  response: NextResponse,
  destination: string
) {
  const redirect = NextResponse.redirect(new URL(destination, request.url))
  for (const cookie of response.cookies.getAll()) {
    redirect.cookies.set(cookie)
  }
  return redirect
}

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

  // ENG-2298: an agent asking for `Accept: text/markdown` gets the Markdown version of a public page, or a
  // Markdown 404 for a path that cannot exist. Answered before auth: these pages are public and need no
  // session. Browsers never send this header first, so they carry on to the HTML page below.
  const agentResponse = agentMarkdownResponse(request)
  if (agentResponse) return agentResponse

  // Every cookie Supabase asked to write this request, latest value per name: a second `setAll`
  // (a code verifier, then the session) must not drop the first one's cookies.
  const written = new Map<string, { name: string; value: string; options: CookieOptions }>()

  // ENG-1355 — a damaged session cookie (a lone chunk, a bare string) crashed auth-js and kept the
  // browser looping back to login. Clear it before Supabase reads anything: the user reads as
  // signed out once, the browser drops the cookie, and they can sign in again.
  const unusable = unusableAuthCookieNames(request.cookies.getAll())
  if (unusable.length > 0) {
    console.warn('[middleware] cleared unreadable session cookies', unusable)
    for (const name of unusable) {
      request.cookies.delete(name)
      written.set(name, { name, value: '', options: { path: '/', maxAge: 0 } })
    }
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  })
  for (const { name, value, options } of written.values()) response.cookies.set(name, value, options)

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        // ENG-1352 — all cookies in one write. A refreshed session is split into chunks
        // (`…auth-token.0`, `.1`); the old per-cookie `set` rebuilt `response` on each call, so
        // only the LAST chunk reached the browser and a two-chunk (Google) session signed out.
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          for (const cookie of cookiesToSet) {
            written.set(cookie.name, cookie)
            // A removal is written as an empty value: later readers on this request see it gone.
            if (cookie.value) request.cookies.set(cookie.name, cookie.value)
            else request.cookies.delete(cookie.name)
          }
          response = NextResponse.next({ request })
          for (const { name, value, options } of written.values()) response.cookies.set(name, value, options)
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Protect dashboard routes
  if (request.nextUrl.pathname.startsWith('/dashboard') && !user) {
    return redirectWithSession(request, response, '/auth/login')
  }

  // A signed-in visitor typing the bare domain wants the product, not the pitch.
  // Only the exact marketing homepage bounces — `/about-us`, `/contact` and the legal
  // pages stay reachable while signed in so the marketing site can be reviewed without
  // logging out. Everyone lands on `/dashboard`; staff reach Mission Control from its
  // sidebar. No DB read here: `user` is already resolved above.
  if (request.nextUrl.pathname === '/' && user) {
    return redirectWithSession(request, response, '/dashboard')
  }

  // Redirect authenticated users away from auth pages (except password reset)
  if (
    (request.nextUrl.pathname.startsWith('/auth/login') ||
      request.nextUrl.pathname.startsWith('/auth/sign-up')) &&
    user &&
    !request.nextUrl.pathname.startsWith('/auth/reset-password') &&
    !request.nextUrl.pathname.startsWith('/auth/forgot-password')
  ) {
    const next = safeNextPath(request.nextUrl.searchParams.get('next'))
    return redirectWithSession(request, response, next)
  }

  return addAcceptVary(request.nextUrl.pathname, response)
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