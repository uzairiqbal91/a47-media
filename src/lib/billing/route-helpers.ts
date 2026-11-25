/**
 * ENG-1143 — small helpers shared by the billing routes (checkout, portal).
 */
import { NextResponse } from 'next/server'
import { getRequestHost } from '@/lib/net/request-host'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { previewCheckoutAllowed, stripeSecretMode } from '@/lib/ops/preview-vendor-safety'

/**
 * Return to the host the user is actually browsing. Supabase auth cookies are host-only, so
 * redirecting to a fixed NEXT_PUBLIC_SITE_URL can land the user on a host without their session
 * cookie, bouncing them to /auth/login after a successful payment (ENG-28).
 */
export function getSiteUrl(req: Request): string {
  const forwardedHost = getRequestHost(req.headers)
  if (forwardedHost) {
    const proto = req.headers.get('x-forwarded-proto') ??
      (forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1') ? 'http' : 'https')
    return `${proto}://${forwardedHost}`
  }
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'http://localhost:3000'
}

/** 503 when this deployment must not reach live Stripe (branch previews without a test key). */
export function stripeSandboxRefusal(): NextResponse | null {
  if (previewCheckoutAllowed()) return null
  const mode = stripeSecretMode()
  const message = mode === 'live'
    ? 'Preview checkout is blocked because STRIPE_SECRET_KEY is a live key. Set a Preview-only test key (sk_test_ or rk_test_), or set PREVIEW_ALLOW_LIVE_STRIPE=true if you intend to charge.'
    : 'Preview checkout needs a Preview-scoped Stripe test key (STRIPE_SECRET_KEY=sk_test_… or rk_test_…). Pay with a Stripe test card (docs.stripe.com/testing), then fire the test webhook to /api/webhook/stripe.'
  return NextResponse.json({ error: message, stripeMode: mode }, { status: 503 })
}

/**
 * ENG-2323 / ENG-2365 — the gate for BUYING on the caller's OWN account (a plan, extra usage, switching
 * auto-reload on). A review-only guest may buy only with `GUEST_OWN_ACCOUNT_ENABLED` on, the same switch that
 * lets them create there, so nobody is sold a plan they cannot use. Off, it is `forbidExternalUser` (a guest
 * gets the review-only 403). A failed lookup is a 503 either way. It decides only who may buy: the caller
 * must take the account, Stripe customer and subscription from `userId`, never from the request.
 *
 * @param userId - The session user (`auth.getUser()`), whose own account pays and is credited.
 */
export async function forbidGuestPurchase(userId: string): Promise<NextResponse | null> {
  return forbidExternalUser(userId, 'own_account')
}
