/**
 * The host the incoming request actually arrived on.
 *
 * ═══ Why a shared helper ═══
 *
 * This WAS ``x-forwarded-host ?? host`` inlined twice (checkout session route +
 * middleware), and the two copies had already diverged — one coalesced to `''`,
 * the other stayed `string | null`. That is the exact failure mode
 * `public-base-url.ts` was created to kill ("two lines inlined twice, and the
 * two copies disagreed"). One derivation, one null contract.
 *
 * On Vercel the edge sets `x-forwarded-host` from the connection's Host and
 * overwrites client-supplied forwarding headers, so this is the host whose
 * cookie jar the browser holds. Any future non-Vercel ingress must make the
 * same overwrite guarantee before these values are trusted for absolute URLs.
 */
export function getRequestHost(headers: { get(name: string): string | null }): string | null {
  return headers.get('x-forwarded-host') ?? headers.get('host')
}
