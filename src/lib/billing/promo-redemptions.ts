/**
 * Promo codes typed on Stripe's checkout page (Andre, 8 Oct): once per customer per coupon.
 *
 * Stripe cannot limit a coupon to one use per customer, so after a checkout completes we record
 * which coupon it used (`record_promo_redemption`, idempotent per session). The first use of a
 * coupon by a person counts; a later one is a repeat:
 *   - extra usage: the pack's discounted part is credited only on the first use (the webhook);
 *   - a plan: Stripe has already applied the discount, so Andre gets an email and decides.
 */
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendTransactionalEmail } from '@/lib/email/transactional'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/** Who hears about a repeat use of a code on a plan. */
export const PROMO_REPEAT_ALERT_EMAIL = 'andre@a47.ae'

export interface SessionDiscount {
  couponId: string
  promotionCodeId: string | null
  /** US cents taken off (the session's own currency is USD; Adaptive Pricing's local currency is separate). */
  discountCents: number
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null
  return typeof value === 'string' ? value : value.id
}

/**
 * The coupon a completed session used, or null without a discount. Reads the session's
 * `discounts`; when Stripe left them out, retrieves the session's discount breakdown.
 */
export async function sessionDiscount(stripe: Stripe, session: Stripe.Checkout.Session): Promise<SessionDiscount | null> {
  const discountCents = Math.max(0, session.total_details?.amount_discount ?? 0)
  if (discountCents <= 0) return null
  const first = (session.discounts ?? []).find((d) => idOf(d.coupon as string | { id: string } | null))
  if (first) {
    return {
      couponId: idOf(first.coupon as string | { id: string } | null)!,
      promotionCodeId: idOf(first.promotion_code as string | { id: string } | null),
      discountCents,
    }
  }
  const full = await stripe.checkout.sessions.retrieve(session.id, { expand: ['total_details.breakdown'] })
  const discount = full.total_details?.breakdown?.discounts?.[0]?.discount
  const couponId = idOf(discount?.source?.coupon as string | { id: string } | null | undefined)
  if (!discount || !couponId) return null
  return { couponId, promotionCodeId: idOf(discount.promotion_code as string | { id: string } | null), discountCents }
}

/** The code the customer typed, for the record and the email; null when it can't be read. */
async function promotionCodeText(stripe: Stripe, promotionCodeId: string | null): Promise<string | null> {
  if (!promotionCodeId) return null
  try {
    return (await stripe.promotionCodes.retrieve(promotionCodeId)).code ?? null
  } catch (err) {
    console.warn('[promo] could not read promotion code', { promotionCodeId, error: err instanceof Error ? err.message : err })
    return null
  }
}

export interface RecordedRedemption extends SessionDiscount {
  code: string | null
  isFirst: boolean
  /** False when this session was already recorded (a webhook redelivery). */
  inserted: boolean
}

/** Record that this session used a coupon; null when it used none. */
export async function recordSessionRedemption(
  stripe: Stripe,
  service: SupabaseClient,
  input: { session: Stripe.Checkout.Session; publisherId: string; kind: 'plan' | 'extra_usage' },
): Promise<RecordedRedemption | null> {
  const discount = await sessionDiscount(stripe, input.session)
  if (!discount) return null
  const code = await promotionCodeText(stripe, discount.promotionCodeId)
  const { data, error } = await service.rpc('record_promo_redemption', {
    p_publisher_id: input.publisherId,
    p_coupon_id: discount.couponId,
    p_promotion_code_id: discount.promotionCodeId,
    p_code: code,
    p_checkout_session_id: input.session.id,
    p_kind: input.kind,
    p_discount_cents: discount.discountCents,
  })
  if (error) throw new Error(`record_promo_redemption failed: ${error.message}`)
  const result = (data ?? {}) as { is_first?: boolean; inserted?: boolean }
  return { ...discount, code, isFirst: result.is_first === true, inserted: result.inserted === true }
}

/**
 * A repeat use on a plan: one email to Andre and an ops alert. Sent on every delivery of the
 * session's event (Resend's idempotency key and the alert's dedupe key keep it to one); an email
 * that could not be sent throws, so Stripe retries the event.
 */
export async function reportRepeatPlanRedemption(
  service: SupabaseClient,
  input: { redemption: RecordedRedemption; publisherId: string; customerEmail: string | null; plan: string | null; sessionId: string },
): Promise<void> {
  const { redemption } = input
  if (redemption.isFirst) return
  const who = input.customerEmail ?? input.publisherId
  const code = redemption.code ?? redemption.couponId
  const amount = `$${(redemption.discountCents / 100).toFixed(2)}`
  const email = await sendTransactionalEmail({
    idempotencyKey: `promo-repeat-${input.sessionId}`,
    to: PROMO_REPEAT_ALERT_EMAIL,
    subject: `Promo code used twice: ${code} by ${who}`,
    text: [
      `${who} used the promo code ${code} again, this time on the ${input.plan ?? 'unknown'} plan.`,
      `Stripe took ${amount} off their first month. Codes are meant to be once per customer.`,
      '',
      'Nothing was changed automatically. To charge them, find the customer in Stripe and add an invoice item; or leave it.',
      '',
      `A47 account: ${input.publisherId}`,
      `Checkout session: ${input.sessionId}`,
    ].join('\n'),
    tag: 'promo-repeat-use',
  })
  await reportOpsAlert(service, {
    kind: 'billing_promo_repeat_use',
    dedupeKey: input.sessionId,
    message: `A promo code was used a second time by the same customer on a plan (${code}, ${amount} off).`,
    context: { publisherId: input.publisherId, couponId: redemption.couponId, code, discountCents: redemption.discountCents, sessionId: input.sessionId },
  })
  // No key (local dev, previews) is not a failure; anything else is retried by Stripe.
  if (!email.sent && email.reason !== 'no-key') {
    throw new Error(`promo repeat-use email to ${PROMO_REPEAT_ALERT_EMAIL} failed: ${email.reason ?? 'unknown'}`)
  }
}
