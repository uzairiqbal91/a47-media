/**
 * The one social-host suffix list, and the one host test over it.
 *
 * ── Why it lives here rather than in verify-sources.ts ──
 * Two callers now read it, and they answer different questions with the same list (ENG-176 U8/U9):
 *
 *   1. `verify-sources.ts` REJECTS a search-supplied candidate whose FINAL resolved host is on it.
 *   2. `content-class.ts` asks whether a cited set contains any NON-social source, because content
 *      whose only sources are social posts must not publish as verified fact.
 *
 * Splitting the list would let those two drift, and a host that one side treats as social while the
 * other does not is precisely the gap either rule exists to close. `content-class.ts` is reachable
 * from client components, so the shared home has to be import-free — it cannot be the server-only
 * verifier. `verify-sources.ts` re-exports both names so every existing import path is unchanged.
 *
 * ── The list is a TRUST-CLASS instrument, not a blocklist ──
 * ENG-90 KTD12 added it to stop a SEARCH-SUPPLIED URL redirecting into a social page whose "content"
 * would be answered from model memory. ENG-176 KTD9 splits it by trust class: an operator-pasted URL
 * carries `operator_pinned` and is exempt; a searched candidate — and a destination reached by
 * FOLLOWING a link inside a post (KTD27) — is not. Same code, two trust classes. Collapsing them back
 * into one rule looks like a simplification and silently re-opens the redirect path.
 */

/**
 * Social-host suffixes. Suffix-matched, NOT the exact-map `detectSocialPlatform` (which misses
 * `m.facebook.com`, `fb.watch`, `instagr.am`). `l.instagram.com` / `m.facebook.com` /
 * `web.facebook.com` are covered by the `.`-subdomain rule on `instagram.com` / `facebook.com`;
 * `instagr.am`, `fb.watch`, `fb.me`, `ig.me` need their own entries. Kept TIGHT so a legitimate news
 * host (the negative control `reuters.com`) is never over-blocked.
 */
export const SOCIAL_HOST_SUFFIXES = [
  'facebook.com',
  'fb.com',
  'fb.watch',
  'fb.me',
  'instagram.com',
  'instagr.am',
  'ig.me',
  'tiktok.com',
  'twitter.com',
  'x.com',
  /**
   * ENG-482 — ADDED, which is the safe direction on this list: an entry makes a host LESS trusted.
   * (Never REMOVE one to "enable" a platform; that re-opens the ENG-90 redirect hole.)
   *
   * `scan_trending` ships Reddit as its second platform, and the whole design rests on scan results
   * being mechanically incapable of becoming sources. That was only true for the hosts already on
   * this list: a Reddit thread returned by a scan, pasted back or re-fetched, passed
   * `verify-sources.ts` and counted as a NON-social source in `content-class.ts` — so it could be
   * cited and published as verified fact. LinkedIn had the same gap.
   *
   * Both are user-generated posts, which is the exact category this list exists to keep out of a
   * citation. Blast radius measured on production before the change: 14 Reddit and 66 LinkedIn URLs
   * across 95,342 cited sources (0.08%), and only FUTURE verification is affected — stored rows are
   * not re-verified.
   */
  'reddit.com',
  'linkedin.com',
  // ENG-774 — Threads. ADDED (the safe direction): a Threads URL a search turns up is a user post
  // and must not pass as a non-social source; the operator-pinned read has its own adapter.
  'threads.com',
  'threads.net',
] as const

/**
 * Suffix-matched host test over an arbitrary list. Non-throwing; an unparseable URL is never a
 * match. The trailing-dot strip matters: `instagram.com.` is the same host as `instagram.com` to
 * DNS but not to `endsWith`, and a check that misses it can be walked straight past.
 *
 * ENG-535 lifted this out of {@link isSocialHost} so the clip download's Instagram/Facebook CDN
 * ALLOWLIST is the same matcher as the social DENYLIST. Two hand-rolled suffix tests over two lists
 * is how one of them ends up subtly weaker than the other.
 */
export function hostMatchesSuffixes(
  url: string,
  suffixes: readonly string[],
  options?: { httpsOnly?: boolean },
): boolean {
  let host: string
  try {
    const parsed = new URL(url)
    if (options?.httpsOnly && parsed.protocol !== 'https:') return false
    host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return suffixes.some((s) => host === s || host.endsWith('.' + s))
}

/**
 * Facebook's media CDN. Exact `fbcdn.net` or a `.fbcdn.net` suffix — `notfbcdn.net` is a different
 * host and must not match. Video downloads and image reads share this list so one of them cannot
 * grow a weaker check than the other.
 */
export const FACEBOOK_CDN_HOST_SUFFIXES = ['fbcdn.net'] as const

/** True when the URL's host is the Facebook CDN. Unparseable URLs are not. */
export function isFacebookCdnHost(url: string): boolean {
  return hostMatchesSuffixes(url, FACEBOOK_CDN_HOST_SUFFIXES)
}

/** Suffix-matched social-host check on a URL. Non-throwing; an unparseable URL is "not social". */
export function isSocialHost(url: string): boolean {
  return hostMatchesSuffixes(url, SOCIAL_HOST_SUFFIXES)
}
