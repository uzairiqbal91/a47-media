/**
 * ENG-1143 — create or check the A47 Stripe catalog (plan + extra-usage products and prices by
 * lookup key) and the customer-portal configuration, with the same function the app uses.
 *
 *   npx tsx scripts/stripe-catalog.ts --env-file=/private/path/stg.env            # test mode
 *   npx tsx scripts/stripe-catalog.ts --env-file=/private/path/prod.env --live     # production
 *
 * Reads STRIPE_SECRET_KEY from the env file (never printed). Refuses a live key without --live.
 * Prints lookup key → price id and the portal configuration id (none of these are secrets).
 * Idempotent: running it again changes nothing unless a price amount changed.
 */
import { readFileSync } from 'node:fs'
import Stripe from 'stripe'

import { ensurePortalConfiguration, ensureStripeCatalog } from '@/lib/billing/stripe-catalog'
import { stripeSecretMode } from '@/lib/ops/preview-vendor-safety'

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit?.slice(name.length + 3)
}

function keyFromEnvFile(path: string): string | undefined {
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^STRIPE_SECRET_KEY=(.*)$/.exec(line.trim())
    if (m) return m[1]!.replace(/^["']|["']$/g, '').trim()
  }
  return undefined
}

async function main(): Promise<void> {
  const envFile = arg('env-file')
  const key = envFile ? keyFromEnvFile(envFile) : process.env.STRIPE_SECRET_KEY
  const mode = stripeSecretMode(key)
  if (mode !== 'test' && mode !== 'live') throw new Error(`STRIPE_SECRET_KEY is ${mode}`)
  if (mode === 'live' && !process.argv.includes('--live')) throw new Error('This is a LIVE key. Re-run with --live if you mean production.')
  const stripe = new Stripe(key!)
  const prices = await ensureStripeCatalog(stripe)
  const portal = await ensurePortalConfiguration(stripe, prices)
  console.log(JSON.stringify({ mode, prices, portalConfiguration: portal }, null, 2))
}

main().catch((err) => {
  console.error('stripe-catalog failed:', err instanceof Error ? err.message : err)
  process.exitCode = 1
})
