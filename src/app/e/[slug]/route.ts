import { NextResponse, type NextRequest } from 'next/server'
import { AD_CLICK_COOKIE, AD_CLICK_MAX_AGE_SECONDS, encodeAdClick } from '@/lib/analytics/openai-ads'
import { eventClick, eventSlug } from '@/lib/analytics/event-links'

/**
 * ENG-2271 — GET /e/<event>: remember which event this person came from, then send them to sign up.
 * A new account's first dashboard visit claims it (`/api/attribution/claim`); onboarding then offers
 * the one-tap starter ideas (ENG-2250). Someone already signed in is sent on to the dashboard by
 * the auth middleware and is not counted as an event sign-up.
 */
export function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  return params.then(({ slug: raw }) => {
    const slug = eventSlug(raw)
    const target = new URL(slug ? '/auth/sign-up' : '/', request.nextUrl.origin)
    const response = NextResponse.redirect(target, 307)
    if (slug) {
      response.cookies.set(AD_CLICK_COOKIE, encodeAdClick(eventClick(slug)), {
        maxAge: AD_CLICK_MAX_AGE_SECONDS,
        path: '/',
        sameSite: 'lax',
        secure: request.nextUrl.protocol === 'https:',
        // The browser reads it to know when to claim (AdSignupClaim), like the ad click cookie.
        httpOnly: false,
      })
    }
    return response
  })
}
