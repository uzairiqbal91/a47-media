import { NextResponse } from 'next/server'
import { cookies, headers } from 'next/headers'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  AD_CLICK_COOKIE,
  OPENAI_OBREF_COOKIE,
  OPENAI_OPPREF_COOKIE,
  decodeAdClick,
  isSignupFromClick,
} from '@/lib/analytics/openai-ads'
import { claimAdSignup } from '@/lib/analytics/openai-ads-server'
import { clientIp } from '@/lib/auth/signup-event'
import { isOpenAiAdSource } from '@/lib/analytics/event-links'

/**
 * ENG-2212 — a signed-in browser that carries a ChatGPT ad click hands it in once. A new account
 * gets an `ad_attributions` row and a `registration_completed` conversion; an existing account
 * logging in after an ad click is not a sign-up. Either way the click cookie is cleared.
 * ENG-2271: the same cookie also carries event clicks (`/e/<event>`, source `event:<slug>`). They
 * get a row too, so `ad_attributions` is "where a sign-up came from", but no OpenAI conversion.
 */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const jar = await cookies()
  const click = decodeAdClick(jar.get(AD_CLICK_COOKIE)?.value)
  const response = (status: string) => {
    const res = NextResponse.json({ status })
    res.cookies.set(AD_CLICK_COOKIE, '', { maxAge: 0, path: '/' })
    return res
  }
  if (!click) return response('no_click')
  if (!isSignupFromClick(user.created_at, click)) return response('existing_account')

  const h = await headers()
  // ENG-2271: an event click (`event:<slug>`) never carries OpenAI's ids, so no report keys it as an ad.
  const fromAd = isOpenAiAdSource(click.source)
  const outcome = await claimAdSignup(await createServiceClient(), {
    user: { id: user.id, email: user.email, created_at: user.created_at },
    click,
    oppref: fromAd ? jar.get(OPENAI_OPPREF_COOKIE)?.value?.slice(0, 200) || null : null,
    obref: fromAd ? jar.get(OPENAI_OBREF_COOKIE)?.value?.slice(0, 200) || null : null,
    ipAddress: clientIp(h),
    userAgent: h.get('user-agent')?.slice(0, 500) ?? null,
  })
  // A failed insert keeps the cookie so the next page load retries.
  if (outcome === 'failed') return NextResponse.json({ status: 'failed' }, { status: 500 })
  return response(outcome)
}
