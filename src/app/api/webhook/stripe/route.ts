import { NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { getStripe } from '@/lib/stripe'
import { createServiceClient } from '@/lib/supabase/server'
import { handleStripeEvent } from '@/lib/billing/stripe-webhook'

export const maxDuration = 30

/**
 * Stripe webhook (ENG-1143): plans, extra usage, auto-reload, and legacy credit packs.
 * Verifies the signature on the raw body, then hands the event to `handleStripeEvent`, which is
 * idempotent (processed event ids in `stripe_events`) and reads subscription state from Stripe.
 * A handler error answers 500 so Stripe retries.
 */
export async function POST(req: Request) {
  const stripe = getStripe()

  // Get raw body for signature verification — must use text(), NOT json()
  const body = await req.text()
  const signature = req.headers.get('stripe-signature')

  if (!signature) {
    console.error('[Stripe Webhook] Missing stripe-signature header')
    return NextResponse.json({ error: 'Missing signature' }, { status: 400 })
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
  if (!webhookSecret) {
    console.error('[Stripe Webhook] STRIPE_WEBHOOK_SECRET not configured')
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 })
  }

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    console.error('[Stripe Webhook] Signature verification failed:', message)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    const outcome = await handleStripeEvent(event, { stripe, service: await createServiceClient() })
    return NextResponse.json({ received: true, outcome })
  } catch (err) {
    console.error('[Stripe Webhook] Handler error:', { event: event.id, type: event.type, error: err instanceof Error ? err.message : err })
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }
}
