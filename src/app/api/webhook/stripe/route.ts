import { NextResponse } from 'next/server'
import { getStripe } from '@/lib/stripe'
import { createServiceClient } from '@/lib/supabase/server'
import type Stripe from 'stripe'
import { CENTS_PER_OLD_CREDIT, USAGE_CONVERSION_ID } from '@/lib/usage/prices'

export const maxDuration = 30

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

  // Verify signature
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    console.error('[Stripe Webhook] Signature verification failed:', message)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  // Handle events
  try { // rpc-trycatch-ok: handler-wide error boundary; the add_credits rpc inside checks { error }
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session

        if (session.payment_status !== 'paid') {
          console.log('[Stripe Webhook] Session not paid, skipping:', session.id)
          break
        }

        const publisherId = session.metadata?.publisher_id
        const creditsStr = session.metadata?.credits
        const tierName = session.metadata?.tier_name ?? 'Credit purchase'

        if (!publisherId || !creditsStr) {
          console.error('[Stripe Webhook] Missing metadata on session:', session.id)
          break
        }

        const credits = parseInt(creditsStr, 10)
        if (isNaN(credits) || credits <= 0) {
          console.error('[Stripe Webhook] Invalid credits amount:', creditsStr)
          break
        }

        // payment_intent can be string, PaymentIntent object, or null ($0 checkouts with 100% off coupons)
        const paymentIntentId = typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id

        // Fall back to session ID for $0 checkouts (100% off coupons produce no payment_intent)
        const stripePaymentId = paymentIntentId ?? `cs_${session.id}`

        if (!stripePaymentId) {
          console.error('[Stripe Webhook] Missing payment_intent and session id:', session.id)
          break
        }

        // ENG-1142: a pack (still sold until pricing step 4) buys EXTRA usage in US cents, at the
        // old-balance rate: pack credits × 15 — but only once the database has been switched to
        // cents (the ×15 conversion's marker exists). Before that, balances are still credits and
        // the conversion will multiply this purchase with everything else, so add raw credits.
        const serviceClient = await createServiceClient()
        const { data: conversion, error: conversionError } = await serviceClient
          .from('usage_conversions')
          .select('id')
          .eq('id', USAGE_CONVERSION_ID)
          .maybeSingle()
        if (conversionError) {
          console.error('[Stripe Webhook] usage_conversions read failed:', conversionError.message)
          return NextResponse.json({ error: 'Failed to add credits' }, { status: 500 })
        }
        const extraUsageCents = conversion ? credits * CENTS_PER_OLD_CREDIT : credits

        // Add extra usage atomically via Postgres function (idempotent on the payment id)
        const { data, error } = await serviceClient.rpc('add_credits', {
          p_publisher_id: publisherId,
          p_amount: extraUsageCents,
          p_description: `Credit purchase: ${tierName}`,
          p_stripe_payment_id: stripePaymentId,
        })

        if (error) {
          console.error('[Stripe Webhook] add_credits RPC error:', error.message)
          // Return 500 so Stripe retries
          return NextResponse.json({ error: 'Failed to add credits' }, { status: 500 })
        }

        if (data === -1) {
          console.log('[Stripe Webhook] Already processed payment:', stripePaymentId)
        } else {
          console.log('[Stripe Webhook] Extra usage added:', {
            publisherId,
            credits,
            extraUsageCents,
            newBalance: data,
            paymentId: stripePaymentId,
          })
        }
        break
      }

      default:
        // Acknowledge unhandled events without processing
        break
    }
  } catch (err) {
    console.error('[Stripe Webhook] Handler error:', err)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
