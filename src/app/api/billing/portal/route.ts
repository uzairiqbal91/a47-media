import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { getSiteUrl, stripeSandboxRefusal } from '@/lib/billing/route-helpers'
import { ensurePortalConfiguration } from '@/lib/billing/stripe-catalog'

/**
 * POST /api/billing/portal (ENG-1143): open the Stripe customer portal ("Manage plan") — switch
 * between the plans on sale, cancel, update the card, see invoices. No promo codes there. Someone
 * still on Creator gets a switcher that keeps Creator (ENG-2258).
 */
export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id)
  if (externalDenial) return externalDenial
  const sandboxRefusal = stripeSandboxRefusal()
  if (sandboxRefusal) return sandboxRefusal

  try {
    const service = await createServiceClient()
    const { data: billing, error } = await service
      .from('billing_subscriptions')
      .select('stripe_customer_id, plan')
      .eq('publisher_id', user.id)
      .maybeSingle()
    if (error) throw new Error(`billing lookup failed: ${error.message}`)
    if (!billing?.stripe_customer_id) {
      return NextResponse.json({ error: 'You have no plan to manage yet. Choose a plan first.' }, { status: 404 })
    }
    const stripe = getStripe()
    const configuration = await ensurePortalConfiguration(stripe, undefined, { keepCreator: billing.plan === 'creator' })
    const session = await stripe.billingPortal.sessions.create({
      customer: billing.stripe_customer_id as string,
      configuration,
      return_url: `${getSiteUrl(req)}/dashboard/settings?tab=billing`,
    })
    return NextResponse.json({ url: session.url })
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) {
      console.error('[billing] portal Stripe error:', { type: error.type, code: error.code, message: error.message })
      return NextResponse.json({ error: `Stripe error: ${error.message}` }, { status: 502 })
    }
    console.error('[billing] portal failed:', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Failed to open the plan manager' }, { status: 500 })
  }
}
