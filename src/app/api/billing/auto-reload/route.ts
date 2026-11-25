import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { forbidGuestPurchase, stripeSandboxRefusal } from '@/lib/billing/route-helpers'
import { resolvePaymentMethod } from '@/lib/billing/auto-reload'
import { AUTO_RELOAD_CAP_MAX_CENTS, AUTO_RELOAD_CAP_MIN_CENTS } from '@/lib/billing/plans'

/**
 * POST /api/billing/auto-reload (ENG-1143) — { enabled: boolean, monthlyCapUsd: number }
 *
 * Auto-reload buys $20 of extra usage on the saved card when the week is used up and extra usage
 * is below $2, up to the monthly cap (whole dollars, $20–$10,000). Only someone on an active plan
 * with a saved card can switch it on (a review-only guest: ENG-2323, `forbidGuestPurchase`). Switching it on clears the last "why it stopped" note.
 */
export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = ((await req.json().catch(() => null)) ?? {}) as { enabled?: unknown; monthlyCapUsd?: unknown }
  // ENG-2323: switching it ON spends, so it is a purchase. Anyone may always switch their own OFF, and only
  // that: anything else in the body meets the gate first.
  if (body.enabled !== false) {
    const guestDenial = await forbidGuestPurchase(user.id)
    if (guestDenial) return guestDenial
  }
  if (typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'Say whether auto-reload is on.' }, { status: 400 })
  }
  const capUsd = body.monthlyCapUsd
  const capCents = typeof capUsd === 'number' && Number.isInteger(capUsd) ? capUsd * 100 : Number.NaN
  if (body.enabled && !(capCents >= AUTO_RELOAD_CAP_MIN_CENTS && capCents <= AUTO_RELOAD_CAP_MAX_CENTS)) {
    return NextResponse.json({ error: 'Set a monthly cap between $20 and $10,000.' }, { status: 400 })
  }

  try {
    const service = await createServiceClient()
    const { data: billing, error } = await service
      .from('billing_subscriptions')
      .select('stripe_customer_id, subscription_id, plan_state')
      .eq('publisher_id', user.id)
      .maybeSingle()
    if (error) throw new Error(`billing lookup failed: ${error.message}`)

    if (!body.enabled) {
      if (billing) {
        const { error: offError } = await service
          .from('billing_subscriptions')
          .update({ auto_reload_enabled: false, updated_at: new Date().toISOString() })
          .eq('publisher_id', user.id)
        if (offError) throw new Error(`auto-reload update failed: ${offError.message}`)
      }
      return NextResponse.json({ enabled: false })
    }

    if (billing?.plan_state !== 'active' || !billing.stripe_customer_id) {
      return NextResponse.json({ error: 'Auto-reload is for people on an active plan.' }, { status: 403 })
    }
    const sandboxRefusal = stripeSandboxRefusal()
    if (sandboxRefusal) return sandboxRefusal
    const card = await resolvePaymentMethod(getStripe(), billing.stripe_customer_id as string, (billing.subscription_id as string | null) ?? null)
    if (!card) {
      return NextResponse.json({ error: 'Add a card in Manage plan first.' }, { status: 400 })
    }
    const { error: onError } = await service
      .from('billing_subscriptions')
      .update({
        auto_reload_enabled: true,
        auto_reload_monthly_cap_cents: capCents,
        auto_reload_disabled_reason: null,
        auto_reload_disabled_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('publisher_id', user.id)
    if (onError) throw new Error(`auto-reload update failed: ${onError.message}`)
    return NextResponse.json({ enabled: true, monthlyCapCents: capCents })
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) {
      console.error('[billing] auto-reload Stripe error:', { type: error.type, code: error.code, message: error.message })
      return NextResponse.json({ error: `Stripe error: ${error.message}` }, { status: 502 })
    }
    console.error('[billing] auto-reload failed:', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Failed to update auto-reload' }, { status: 500 })
  }
}
