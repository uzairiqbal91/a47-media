import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { previewCheckoutAllowed } from '@/lib/ops/preview-vendor-safety'
import { runAutoReloads } from '@/lib/billing/auto-reload'

/**
 * GET /api/cron/billing — every minute (ENG-1143).
 *
 *   1. Extra usage bought more than 12 months ago leaves the balance (`sweep_expired_extra_usage`).
 *   2. Auto-reload: queue a $20 top-up for everyone who is due, send pending ones as off-session
 *      payments (idempotent per attempt), and re-check any the webhook has not finished.
 */
export const maxDuration = 60

export async function GET(req: NextRequest) {
  // FAIL CLOSED, the same form as every other cron here: with CRON_SECRET unset nobody gets in.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try { // rpc-trycatch-ok: every .rpc() here destructures { error } and throws; the catch maps to a response
    const service = await createServiceClient()
    const { data: expiredCents, error } = await service.rpc('sweep_expired_extra_usage', { p_limit: 500 })
    if (error) throw new Error(`sweep_expired_extra_usage failed: ${error.message}`)

    // A sandboxed preview never charges a card.
    const autoReload = previewCheckoutAllowed() && process.env.STRIPE_SECRET_KEY
      ? await runAutoReloads(getStripe(), service)
      : null
    console.log('[cron/billing]', { expiredCents, autoReload })
    return NextResponse.json({ ok: true, expiredCents, autoReload })
  } catch (e) {
    console.error('[cron/billing] failed:', (e as Error).message)
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 })
  }
}
