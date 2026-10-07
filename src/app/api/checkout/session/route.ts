import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { PRICING_TIERS } from '@/lib/credits/constants'
import { CENTS_PER_OLD_CREDIT } from '@/lib/usage/prices'

/** `credits.credits_balance_ceiling` (ENG-1142): 10,000,000 cents = $100k of extra usage. */
const EXTRA_USAGE_CEILING_CENTS = 10_000_000
import { getStripe, getStripePriceId } from '@/lib/stripe'
import { getRequestHost } from '@/lib/net/request-host'
import { previewCheckoutAllowed, stripeSecretMode } from '@/lib/ops/preview-vendor-safety'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

function getSiteUrl(req: Request): string {
  // Return to the host the user is actually browsing. Supabase auth cookies are
  // host-only, so redirecting to a fixed NEXT_PUBLIC_SITE_URL can land the user
  // on a host without their session cookie, bouncing them to /auth/login after a
  // successful payment. The request's own host is where their cookie lives.
  // www→apex canonicalization now exists (middleware.ts + the Vercel domain
  // redirect), so in practice this derivation matters most for preview
  // deployments and localhost — and for any host the user genuinely browses.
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

export async function POST(req: Request) {
  try {
    // Authenticate
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    // Parse and validate tier
    const body = await req.json()
    const { tierName } = body as { tierName?: string }

    if (!tierName) {
      return NextResponse.json({ error: 'Missing tierName' }, { status: 400 })
    }

    const tier = PRICING_TIERS.find(t => t.name === tierName)
    if (!tier) {
      return NextResponse.json({ error: 'Invalid tier' }, { status: 400 })
    }

    if (!previewCheckoutAllowed()) {
      const mode = stripeSecretMode()
      const message = mode === 'live'
        ? 'Preview checkout is blocked because STRIPE_SECRET_KEY is a live key. Set a Preview-only sk_test_ key, or set PREVIEW_ALLOW_LIVE_STRIPE=true if you intend to charge.'
        : 'Preview checkout needs a Preview-scoped Stripe test key (STRIPE_SECRET_KEY=sk_test_…). Pay with a Stripe test card (docs.stripe.com/testing), then fire the test webhook to /api/webhook/stripe.'
      return NextResponse.json({ error: message, stripeMode: mode }, { status: 503 })
    }

    // Look up Stripe Price ID (server-only)
    const stripePriceId = getStripePriceId(tierName)
    if (!stripePriceId) {
      console.error('[Checkout] Stripe Price ID not configured for tier:', tierName)
      return NextResponse.json({ error: 'Payment not configured for this tier' }, { status: 500 })
    }

    // Ceiling check: fetch current extra usage (cents); the pack adds credits × 15 cents
    const serviceClient = await createServiceClient()
    const { data: credits } = await serviceClient
      .from('credits')
      .select('balance')
      .eq('publisher_id', user.id)
      .single()

    const currentBalance = credits?.balance ?? 0
    if (currentBalance + tier.credits * CENTS_PER_OLD_CREDIT > EXTRA_USAGE_CEILING_CENTS) {
      return NextResponse.json(
        { error: 'Purchase would exceed the extra usage limit ($100,000)' },
        { status: 400 }
      )
    }

    // Create Stripe Checkout Session
    const stripe = getStripe()
    const siteUrl = getSiteUrl(req)
    console.log('[Checkout] Creating session:', { tierName, stripePriceId, siteUrl, userId: user.id })

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: stripePriceId, quantity: 1 }],
      client_reference_id: user.id,
      customer_email: user.email ?? undefined,
      allow_promotion_codes: true,
      metadata: {
        publisher_id: user.id,
        credits: String(tier.credits),
        tier_name: tier.name,
      },
      success_url: `${siteUrl}/dashboard/settings?tab=billing&success=true`,
      cancel_url: `${siteUrl}/dashboard/settings?tab=billing&cancelled=true`,
    })

    return NextResponse.json({ url: session.url })
  } catch (error) {
    // Log detailed error for debugging
    if (error instanceof Stripe.errors.StripeError) {
      console.error('[Checkout] Stripe error:', {
        type: error.type,
        code: error.code,
        message: error.message,
        statusCode: error.statusCode,
      })
      return NextResponse.json(
        { error: `Stripe error: ${error.message}` },
        { status: error.statusCode ?? 500 }
      )
    }
    console.error('[Checkout] Unexpected error:', error instanceof Error ? error.message : error)
    return NextResponse.json(
      { error: 'Failed to create checkout session' },
      { status: 500 }
    )
  }
}
