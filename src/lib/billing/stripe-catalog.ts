/**
 * ENG-1143 — the app's own Stripe catalog, created idempotently by `lookup_key`.
 *
 * Products have fixed ids (`a47_plan_creator`, `a47_extra_usage_20`, …); prices are found by their
 * lookup keys (`a47_plan_creator_monthly`, `a47_extra_usage_20`, …). A missing product or price is
 * created; a price whose amount no longer matches is replaced (the lookup key moves to the new
 * price). Nothing is stored in the database: every caller resolves price ids from Stripe, cached in
 * memory for a few minutes. Runs from the staff-only POST /api/billing/catalog and lazily on the
 * first checkout that needs a missing price. Test and live mode are separate Stripe catalogs, so
 * the same function builds both.
 */
import type Stripe from 'stripe'
import {
  EXTRA_USAGE_AMOUNTS_USD,
  EXTRA_USAGE_CENTS_PER_DOLLAR,
  OFFERED_PLANS,
  PAID_PLANS,
  WALL_OFFER_COUPON_ID,
  WALL_OFFER_PERCENT_OFF,
  WALL_OFFER_PLAN,
  paidPlanInfo,
  extraUsageLookupKey,
  extraUsageProductId,
} from '@/lib/billing/plans'

export interface CatalogItem {
  lookupKey: string
  productId: string
  productName: string
  unitAmountCents: number
  /** Billing interval for a plan price; false for a one-time extra-usage price. */
  recurring: false | 'month' | 'year'
  metadata: Record<string, string>
}

export const CATALOG: readonly CatalogItem[] = [
  ...PAID_PLANS.map((p) => ({
    lookupKey: p.lookupKey,
    productId: p.productId,
    productName: `A47 ${p.label}`,
    unitAmountCents: p.monthlyCents,
    recurring: 'month' as const,
    metadata: { a47_kind: 'plan', a47_plan: p.plan },
  })),
  // ENG-2257: the yearly price sits on the same product, with the same a47_plan metadata, so the
  // webhook, sync and weekly limits treat a yearly subscriber exactly like a monthly one.
  ...PAID_PLANS.flatMap((p) => p.yearlyLookupKey && p.yearlyCents ? [{
    lookupKey: p.yearlyLookupKey,
    productId: p.productId,
    productName: `A47 ${p.label}`,
    unitAmountCents: p.yearlyCents,
    recurring: 'year' as const,
    metadata: { a47_kind: 'plan', a47_plan: p.plan, a47_interval: 'year' },
  }] : []),
  ...EXTRA_USAGE_AMOUNTS_USD.map((usd) => ({
    lookupKey: extraUsageLookupKey(usd),
    productId: extraUsageProductId(usd),
    productName: `A47 extra usage $${usd}`,
    unitAmountCents: usd * EXTRA_USAGE_CENTS_PER_DOLLAR,
    recurring: false as const,
    metadata: { a47_kind: 'extra_usage', a47_extra_usage_cents: String(usd * EXTRA_USAGE_CENTS_PER_DOLLAR) },
  })),
]

export type CatalogPrices = Record<string, string>

const CACHE_MS = 5 * 60 * 1000
let cache: { prices: CatalogPrices; at: number } | null = null

/** Forget cached price ids (tests; after a catalog change). */
export function resetCatalogCache(): void {
  cache = null
  portalCache = {}
}

function priceMatches(price: Stripe.Price, item: CatalogItem): boolean {
  if (!price.active || price.currency !== 'usd' || price.unit_amount !== item.unitAmountCents) return false
  const productId = typeof price.product === 'string' ? price.product : price.product?.id
  if (productId !== item.productId) return false
  if (item.recurring) return price.recurring?.interval === item.recurring && price.recurring.interval_count === 1
  return price.type === 'one_time'
}

function isMissing(err: unknown): boolean {
  return (err as { code?: string; statusCode?: number })?.code === 'resource_missing'
    || (err as { statusCode?: number })?.statusCode === 404
}

async function ensureProduct(stripe: Stripe, item: CatalogItem): Promise<void> {
  try {
    const product = await stripe.products.retrieve(item.productId)
    if (!product.active) await stripe.products.update(item.productId, { active: true })
  } catch (err) {
    if (!isMissing(err)) throw err
    await stripe.products.create(
      { id: item.productId, name: item.productName, metadata: item.metadata },
      { idempotencyKey: `a47-product-${item.productId}` },
    )
  }
}

/** Read every catalog price by lookup key; create what is missing or wrong. Returns lookupKey → price id. */
/** Stripe's limit on `lookup_keys` in one prices.list call. */
export const STRIPE_LOOKUP_KEYS_PER_CALL = 10

export async function ensureStripeCatalog(stripe: Stripe): Promise<CatalogPrices> {
  // ENG-2257: the catalog has more lookup keys than one call accepts, so read them in groups.
  const keys = CATALOG.map((i) => i.lookupKey)
  const existing: Stripe.Price[] = []
  for (let i = 0; i < keys.length; i += STRIPE_LOOKUP_KEYS_PER_CALL) {
    const page = await stripe.prices.list({
      lookup_keys: keys.slice(i, i + STRIPE_LOOKUP_KEYS_PER_CALL),
      active: true,
      limit: 100,
    })
    existing.push(...page.data)
  }
  const byKey = new Map(existing.map((p) => [p.lookup_key, p]))
  const prices: CatalogPrices = {}
  for (const item of CATALOG) {
    const found = byKey.get(item.lookupKey)
    if (found && priceMatches(found, item)) {
      prices[item.lookupKey] = found.id
      continue
    }
    await ensureProduct(stripe, item)
    const created = await stripe.prices.create(
      {
        product: item.productId,
        currency: 'usd',
        unit_amount: item.unitAmountCents,
        lookup_key: item.lookupKey,
        transfer_lookup_key: true,
        metadata: item.metadata,
        ...(item.recurring ? { recurring: { interval: item.recurring, interval_count: 1 } } : {}),
      },
      { idempotencyKey: `a47-price-${item.lookupKey}-${item.unitAmountCents}-${found?.id ?? 'new'}` },
    )
    prices[item.lookupKey] = created.id
  }
  cache = { prices, at: Date.now() }
  return prices
}

/** Price ids for the catalog, from the cache or Stripe (creating anything missing). */
export async function catalogPrices(stripe: Stripe): Promise<CatalogPrices> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.prices
  return ensureStripeCatalog(stripe)
}

export async function priceIdFor(stripe: Stripe, lookupKey: string): Promise<string> {
  const prices = await catalogPrices(stripe)
  const id = prices[lookupKey]
  if (!id) throw new Error(`No Stripe price for ${lookupKey}`)
  return id
}

// ── Customer portal ─────────────────────────────────────────────────────────────────────
const PORTAL_MARKER = 'a47_portal'
// v2 (ENG-2258): Creator left the plan switcher. A new version makes a fresh configuration on
// deploy instead of waiting for an instance's cached v1 id to expire.
const PORTAL_VERSION = 'v2'
/** The configuration for people still on Creator: the same switcher with Creator kept in it. */
const PORTAL_VERSION_KEEP_CREATOR = 'v2-creator'
let portalCache: Record<string, { id: string; at: number }> = {}

/**
 * The portal lets a subscriber switch between the plans we still sell (not Creator, ENG-2258), cancel (at period end) and
 * update their card. Promotion codes are NOT allowed in the portal (`default_allowed_updates` is
 * price only) — promo codes are typed only on the Stripe checkout page.
 */
export function portalFeatures(
  prices: CatalogPrices,
  { keepCreator = false }: { keepCreator?: boolean } = {},
): Stripe.BillingPortal.ConfigurationCreateParams.Features {
  // Someone already on Creator keeps it in their switcher, so Stripe still lets them change plan
  // (ENG-2258: they keep Creator at $19; nobody new can pick it).
  const plans = keepCreator ? PAID_PLANS : OFFERED_PLANS
  return {
    customer_update: { enabled: true, allowed_updates: ['email', 'address', 'name'] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end' },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ['price'],
      proration_behavior: 'create_prorations',
      // ENG-2257: each plan offers its monthly and yearly price, so people can switch between them.
      products: plans.map((p) => ({
        product: p.productId,
        prices: [prices[p.lookupKey]!, ...(p.yearlyLookupKey && prices[p.yearlyLookupKey] ? [prices[p.yearlyLookupKey]!] : [])],
      })),
    },
  }
}

/** Find (by metadata) or create the portal configuration; keep its features current. */
export async function ensurePortalConfiguration(
  stripe: Stripe,
  prices?: CatalogPrices,
  { keepCreator = false }: { keepCreator?: boolean } = {},
): Promise<string> {
  const version = keepCreator ? PORTAL_VERSION_KEEP_CREATOR : PORTAL_VERSION
  const cached = portalCache[version]
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.id
  const catalog = prices ?? await catalogPrices(stripe)
  const features = portalFeatures(catalog, { keepCreator })
  const list = await stripe.billingPortal.configurations.list({ active: true, limit: 100 })
  const found = list.data.find((c) => c.metadata?.[PORTAL_MARKER] === version)
  let id: string
  if (found) {
    await stripe.billingPortal.configurations.update(found.id, { features })
    id = found.id
  } else {
    const created = await stripe.billingPortal.configurations.create(
      {
        name: 'A47 plans',
        features,
        business_profile: { headline: 'Manage your A47 plan' },
        metadata: { [PORTAL_MARKER]: version },
      },
      { idempotencyKey: `a47-portal-${version}` },
    )
    id = created.id
  }
  portalCache[version] = { id, at: Date.now() }
  return id
}

// ── ENG-2255: the wall-offer coupon ──────────────────────────────────────────────────────
let wallCouponReady = false

/**
 * Find or create the wall-offer coupon: 50% off once, Editor only. Created lazily on the first
 * offer checkout (Andre gave his written OK for the live coupon on 22 Nov 2026, ENG-2255).
 */
export async function ensureWallOfferCoupon(stripe: Stripe): Promise<string> {
  if (wallCouponReady) return WALL_OFFER_COUPON_ID
  try {
    await stripe.coupons.retrieve(WALL_OFFER_COUPON_ID)
  } catch (error) {
    if ((error as { code?: string })?.code !== 'resource_missing') throw error
    await stripe.coupons.create(
      {
        id: WALL_OFFER_COUPON_ID,
        name: `${paidPlanInfo(WALL_OFFER_PLAN).label} — ${WALL_OFFER_PERCENT_OFF}% off the first month`,
        percent_off: WALL_OFFER_PERCENT_OFF,
        duration: 'once',
        applies_to: { products: [paidPlanInfo(WALL_OFFER_PLAN).productId] },
        metadata: { a47_kind: 'wall_offer' },
      },
      { idempotencyKey: `a47-coupon-${WALL_OFFER_COUPON_ID}` },
    )
  }
  wallCouponReady = true
  return WALL_OFFER_COUPON_ID
}
