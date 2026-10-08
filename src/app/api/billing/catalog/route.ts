import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { stripeSecretMode } from '@/lib/ops/preview-vendor-safety'
import { stripeSandboxRefusal } from '@/lib/billing/route-helpers'
import { ensurePortalConfiguration, ensureStripeCatalog, resetCatalogCache } from '@/lib/billing/stripe-catalog'

/**
 * POST /api/billing/catalog (ENG-1143, staff only): create or repair the Stripe products, prices
 * (by lookup key) and the customer-portal configuration for whichever Stripe mode this deployment's
 * key is in. Idempotent; returns lookup key → price id (ids are not secrets). Checkout also does
 * this lazily, so running it is how staff check the catalog, not a prerequisite.
 */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError) return NextResponse.json({ error: 'Could not check staff access' }, { status: 503 })
  if (isStaff !== true) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const sandboxRefusal = stripeSandboxRefusal()
  if (sandboxRefusal) return sandboxRefusal

  try {
    const stripe = getStripe()
    resetCatalogCache()
    const prices = await ensureStripeCatalog(stripe)
    const portalConfiguration = await ensurePortalConfiguration(stripe, prices)
    return NextResponse.json({ mode: stripeSecretMode(), prices, portalConfiguration })
  } catch (error) {
    console.error('[billing] catalog failed:', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Catalog failed' }, { status: 502 })
  }
}
