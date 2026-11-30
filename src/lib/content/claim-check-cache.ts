import 'server-only'
import { createHash } from 'node:crypto'
import { checkClaims, type CheckClaimsArgs, type ClaimCheckResult } from './claim-check'

/**
 * ENG-2490 — the claim verdicts of ONE publish request. The agent's `publish_content` judges a piece once
 * and then publishes it to every platform through `preparePublish`, which judges it again per platform:
 * the same paid, uncached judge call up to seven times for one post. The verdict depends only on the
 * piece (its stored body, sources, class and brand claims), never on the platform, so one request may
 * reuse it.
 *
 * A cache is made per request by the server and dropped with it. It is never read from a request, never
 * shared between requests, and keyed on everything the judge reads, so an edit between two calls is a
 * miss and is judged again.
 */
export type ClaimCheckCache = Map<string, Promise<ClaimCheckResult>>

export function createClaimCheckCache(): ClaimCheckCache {
  return new Map()
}

function cacheKey(args: CheckClaimsArgs): string {
  return createHash('sha256')
    .update(JSON.stringify([
      args.outputId ?? null,
      args.body,
      args.contentClass ?? null,
      args.sources ?? null,
      args.brandClaims ?? null,
      args.model ?? null,
      args.config ?? null,
    ]))
    .digest('hex')
}

/** `checkClaims`, judged at most once per identical input within `cache`. No cache: a plain call. */
export function checkClaimsOnce(cache: ClaimCheckCache | undefined, args: CheckClaimsArgs): Promise<ClaimCheckResult> {
  if (!cache) return checkClaims(args)
  const key = cacheKey(args)
  const known = cache.get(key)
  if (known) return known
  const verdict = checkClaims(args)
  cache.set(key, verdict)
  // A thrown call is not a verdict: forget it so the next caller asks again.
  verdict.catch(() => cache.delete(key))
  return verdict
}
