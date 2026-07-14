/**
 * Where a third party should call us back.
 *
 * ═══ Why this is a module and not two lines inlined twice ═══
 *
 * It WAS two lines inlined twice, and the two copies disagreed — which is the whole failure mode
 * R-E1 names. The Next.js route had a hardened version that throws; the Trigger worker had
 * `` `${process.env.PUBLIC_BASE_URL}/api/webhook/apify` ``, which on a worker where that variable
 * is unset produces the literal string:
 *
 *     undefined/api/webhook/apify
 *
 * Apify accepts that, the run starts, the webhook is posted into the void, and the ingest sits in
 * `running` forever. **An ingest whose webhook never arrives looks exactly like an ingest that is
 * still working.** The reconciler cron eventually marks it failed, hours later, with no clue why.
 *
 * ═══ `VERCEL_URL` is the trap underneath the trap ═══
 *
 * It is set on Vercel and NOWHERE ELSE. The Trigger worker is not on Vercel. So a fallback chain
 * that ends at `VERCEL_URL` silently yields `https://undefined` off-platform — the same class of
 * bug wearing a different hat. It stays in the chain because it is genuinely right *on* Vercel,
 * but it is never the last resort. The last resort is throwing.
 *
 * Fail loudly, at the boundary, before the third party is told to call an address that does not
 * exist.
 */
export function publicBaseUrl(): string {
  const explicit = process.env.PUBLIC_BASE_URL ?? process.env.NEXT_PUBLIC_APP_URL
  if (explicit) return explicit.replace(/\/$/, '')

  // Correct on Vercel, absent everywhere else — so it can never be the fallback of last resort.
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`

  throw new Error(
    'PUBLIC_BASE_URL is not set — cannot build a callback URL. ' +
      'Set it on Vercel AND on the Trigger.dev worker (the worker has no VERCEL_URL).',
  )
}

/** A callback URL for a third party, built from the one base every caller agrees on. */
export function callbackUrl(path: string): string {
  return `${publicBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`
}
