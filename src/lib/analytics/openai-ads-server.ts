import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { firstPaymentEventId, signupEventId, type AdClick } from '@/lib/analytics/openai-ads'
import { isOpenAiAdSource } from '@/lib/analytics/event-links'

/**
 * ENG-2212 — server half of ChatGPT Ads measurement: the `ad_attributions` record and the
 * Conversions API (https://developers.openai.com/ads/conversions-api).
 *
 * Reporting never changes what the caller does: every failure is logged and swallowed, so a
 * sign-up or a Stripe webhook is never broken by OpenAI being slow or down. Events go out for real
 * only on the production deployment; elsewhere they are sent with `validate_only` so staging can
 * prove the payload is accepted without counting fake conversions.
 */

const CAPI_URL = 'https://bzr.openai.com/v1/events'
const SITE_ORIGIN = 'https://a47media.com'

type ConversionType = 'registration_completed' | 'subscription_created'

type ConversionInput = {
  id: string
  type: ConversionType
  timestampMs: number
  oppref: string | null
  sourceUrl: string
  email?: string | null
  userId: string
  obref?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  amountCents?: number | null
  currency?: string | null
  planId?: string | null
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** The API refuses events older than 7 days or in the future; clamp into the accepted window. */
export function reportableTimestamp(ms: number, now: number = Date.now()): number {
  if (!Number.isFinite(ms) || ms > now || now - ms > 6 * 24 * 60 * 60 * 1000) return now
  return ms
}

function capiConfig(): { pixelId: string; apiKey: string } | null {
  const pixelId = process.env.NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID?.trim()
  const apiKey = process.env.OPENAI_ADS_CAPI_KEY?.trim()
  return pixelId && apiKey ? { pixelId, apiKey } : null
}

/** Exported for tests: the exact body the Conversions API receives. */
export function buildConversionBody(input: ConversionInput, validateOnly: boolean) {
  const user: Record<string, unknown> = { external_ids_sha256: [sha256(input.userId)] }
  if (input.email) user.emails_sha256 = [sha256(input.email.trim().toLowerCase())]
  if (input.obref) user.obref = input.obref
  if (input.ipAddress) user.ip_address = input.ipAddress
  if (input.userAgent) user.user_agent = input.userAgent

  const data: Record<string, unknown> = input.type === 'subscription_created'
    ? { type: 'plan_enrollment' }
    : { type: 'customer_action' }
  if (input.amountCents && input.amountCents > 0 && input.currency) {
    data.amount = input.amountCents
    data.currency = input.currency.toUpperCase()
  }
  if (input.planId) data.plan_id = input.planId

  return {
    validate_only: validateOnly,
    integration_source: 'a47-newsroom',
    events: [{
      id: input.id,
      type: input.type,
      timestamp_ms: input.timestampMs,
      ...(input.oppref ? { oppref: input.oppref } : {}),
      source_url: input.sourceUrl,
      action_source: 'web',
      user,
      data,
    }],
  }
}

/** Sends one event. Returns true when OpenAI accepted it. Never throws. */
export async function sendConversion(input: ConversionInput): Promise<boolean> {
  const config = capiConfig()
  if (!config) return false
  const validateOnly = process.env.VERCEL_ENV !== 'production'
  try {
    const res = await fetch(`${CAPI_URL}?pid=${encodeURIComponent(config.pixelId)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildConversionBody(input, validateOnly)),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) {
      console.error('[openai-ads] conversion rejected', { type: input.type, status: res.status, body: (await res.text()).slice(0, 500) })
      return false
    }
    console.log('[openai-ads] conversion sent', { type: input.type, id: input.id, validateOnly })
    return true
  } catch (err) {
    console.error('[openai-ads] conversion failed', { type: input.type, error: err instanceof Error ? err.message : err })
    return false
  }
}

type ClaimInput = {
  user: { id: string; email?: string | null; created_at: string }
  click: AdClick
  oppref: string | null
  obref: string | null
  ipAddress: string | null
  userAgent: string | null
}

/**
 * Records that this account came from an ad and reports the sign-up once. Safe to call on every
 * page load: the insert is first-wins and the event id is stable.
 */
export async function claimAdSignup(service: SupabaseClient, input: ClaimInput): Promise<'claimed' | 'already' | 'failed'> {
  const oppref = input.oppref ?? input.click.oppref
  const { data, error } = await service
    .from('ad_attributions')
    .upsert({
      user_id: input.user.id,
      source: input.click.source,
      oppref,
      utm_campaign: input.click.campaign,
      utm_content: input.click.content,
      landing_path: input.click.path,
      clicked_at: new Date(input.click.at).toISOString(),
      signed_up_at: input.user.created_at,
    }, { onConflict: 'user_id', ignoreDuplicates: true })
    .select('user_id')
  if (error) {
    console.error('[openai-ads] attribution insert failed', error.message)
    return 'failed'
  }
  if (!data || data.length === 0) return 'already'
  // ENG-2271: an event sign-up (`event:<slug>`) is recorded, never reported to OpenAI as an ad conversion.
  if (!isOpenAiAdSource(input.click.source)) return 'claimed'

  const sent = await sendConversion({
    id: signupEventId(input.user.id),
    type: 'registration_completed',
    timestampMs: reportableTimestamp(new Date(input.user.created_at).getTime()),
    oppref,
    sourceUrl: `${SITE_ORIGIN}${input.click.path.startsWith('/') ? input.click.path : '/'}`,
    email: input.user.email,
    userId: input.user.id,
    obref: input.obref,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  })
  if (sent) {
    await service.from('ad_attributions').update({ signup_reported_at: new Date().toISOString() }).eq('user_id', input.user.id)
  }
  return 'claimed'
}

type PaidInput = {
  publisherId: string
  invoiceId: string
  amountCents: number
  currency: string
  paidAtMs: number
  planId: string | null
}

/**
 * The first paid plan invoice of an attributed account (a ChatGPT ad or, since ENG-2271, an event
 * link): marks it, and for an ad only, reports `subscription_created` once. Accounts with no
 * `ad_attributions` row are left alone. Never throws,
 * so the Stripe webhook's billing work is unaffected.
 */
export async function recordAdFirstPayment(service: SupabaseClient, input: PaidInput): Promise<void> {
  if (!(input.amountCents > 0)) return
  try {
    const { data, error } = await service
      .from('ad_attributions')
      .update({
        paid_at: new Date(input.paidAtMs).toISOString(),
        paid_amount_cents: input.amountCents,
        paid_currency: input.currency.toLowerCase(),
        paid_invoice_id: input.invoiceId,
      })
      .eq('user_id', input.publisherId)
      .is('paid_at', null)
      .select('user_id, oppref, landing_path, source')
    if (error) {
      console.error('[openai-ads] first payment update failed', error.message)
      return
    }
    const row = data?.[0] as { user_id: string; oppref: string | null; landing_path: string | null; source: string | null } | undefined
    if (!row) return
    // ENG-2271: an event payer's first payment is recorded above, but only ad payers go to OpenAI.
    if (!isOpenAiAdSource(row.source)) return

    const { data: auth } = await service.auth.admin.getUserById(input.publisherId)
    const sent = await sendConversion({
      id: firstPaymentEventId(input.publisherId),
      type: 'subscription_created',
      timestampMs: reportableTimestamp(input.paidAtMs),
      oppref: row.oppref,
      sourceUrl: `${SITE_ORIGIN}/dashboard/settings`,
      email: auth?.user?.email ?? null,
      userId: input.publisherId,
      amountCents: input.amountCents,
      currency: input.currency,
      planId: input.planId,
    })
    if (sent) {
      await service.from('ad_attributions').update({ paid_reported_at: new Date().toISOString() }).eq('user_id', input.publisherId)
    }
  } catch (err) {
    console.error('[openai-ads] first payment reporting failed', err instanceof Error ? err.message : err)
  }
}
