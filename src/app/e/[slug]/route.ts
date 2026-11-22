import { NextResponse, type NextRequest } from 'next/server'
import { AD_CLICK_COOKIE, AD_CLICK_MAX_AGE_SECONDS, decodeAdClick, encodeAdClick } from '@/lib/analytics/openai-ads'
import { eventClick, eventSlug, isOpenAiAdSource } from '@/lib/analytics/event-links'

/**
 * ENG-2271 — GET /e/<event>: remember which event this person came from, then send them to sign up.
 * A new account's first dashboard visit claims it (`/api/attribution/claim`); onboarding then offers
 * the one-tap starter ideas (ENG-2250). Someone already signed in is sent on to the dashboard by
 * the auth middleware and is not counted as an event sign-up.
 *
 * A ChatGPT ad click that is still waiting to be claimed is kept: it is reported to OpenAI, and
 * overwriting it would lose that conversion. That person counts as an ad sign-up, not an event one.
 * Counts are a lower bound: the cookie lives in the browser that opened the link, so someone who
 * confirms their email in another browser (a mail app's) is not counted. Google sign-up avoids it.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const slug = eventSlug((await params).slug)
  const target = new URL(slug ? '/auth/sign-up' : '/', request.nextUrl.origin)
  const response = NextResponse.redirect(target, 307)
  if (!slug) return response

  const pending = decodeAdClick(request.cookies.get(AD_CLICK_COOKIE)?.value)
  const pendingAdIsLive = pending
    && isOpenAiAdSource(pending.source)
    && Date.now() - pending.at <= AD_CLICK_MAX_AGE_SECONDS * 1000
  if (pendingAdIsLive) return response

  const content = request.nextUrl.searchParams.get('utm_content')
  response.cookies.set(AD_CLICK_COOKIE, encodeAdClick(eventClick(slug, Date.now(), content)), {
    maxAge: AD_CLICK_MAX_AGE_SECONDS,
    path: '/',
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
    // The browser reads it to know when to claim (AdSignupClaim), like the ad click cookie.
    httpOnly: false,
  })
  return response
}
