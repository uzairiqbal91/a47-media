---
title: "A validate-then-fetch SSRF guard that only string-matches the hostname is defeated by DNS resolution and HTTP redirects (TOCTOU)"
date: 2026-07-13
module: brand-rag
problem_type: security_issue
component: service_object
severity: high
symptoms:
  - "validateExternalURL blocks a literal private host (127.0.0.1, 169.254.169.254) but a public hostname whose A record resolves to a private IP passes"
  - "The subsequent fetch follows redirects by default, so a public URL that 302s to http://169.254.169.254/... is followed after the check passed"
  - "The from-url reel route returns the fetched page body to the caller, making the SSRF content-reflecting (attacker reads internal-service/metadata responses)"
root_cause: missing_validation
resolution_type: code_fix
related_components:
  - "src/lib/rag/extractors.ts"
  - "src/app/api/reels/from-url/route.ts"
  - "src/app/api/rag/upload/route.ts"
tags:
  - ssrf
  - dns-rebinding
  - redirect
  - toctou
  - fetch
  - fail-closed
  - validate-then-fetch
---

# A hostname-string SSRF guard is bypassed by DNS resolution and redirects

## Problem
`validateExternalURL` guarded server-side URL fetching by pattern-matching the **literal hostname string** against private/loopback ranges, then a normal `fetch` retrieved the page. Two gaps made this a real SSRF: it never resolved DNS, and the fetch followed redirects — so the value that was validated was not the value that was ultimately connected to (a time-of-check/time-of-use gap). The `POST /api/reels/from-url` route reflects the fetched body back to the caller, making it a *readable* SSRF.

## Symptoms
- A public hostname (`attacker.com`) whose A record points at `127.0.0.1` / `169.254.169.254` passed `validateExternalURL` (it only saw the string `attacker.com`).
- A public URL that returns `302 Location: http://169.254.169.254/latest/meta-data/` was followed transparently by `fetch` after the guard had already passed.
- Because `from-url` returns the page body as `articleText`, an attacker reads internal-service / cloud-metadata responses (content-reflecting, not blind).

## What Didn't Work
- **Trusting the existing pre-check.** `validateExternalURL(url)` runs before the fetch and *looks* sufficient, but it is a string check on the pre-redirect, pre-resolution hostname — it cannot see where DNS or a redirect actually sends the request. Adding more regex patterns to it does not help; the defect is the missing DNS + redirect step, not the pattern list.

## Solution
Harden at the **fetch boundary**, and keep the cheap sync check as a pre-filter. The real protection resolves DNS and re-validates every redirect hop. Now on `main` via PR #300 (`src/lib/rag/extractors.ts`):

- `isPrivateIpAddress(ip)` — classify a **resolved** address against private/loopback/link-local/CGNAT/reserved ranges (IPv4 + IPv6, incl. IPv4-mapped), and **fail closed** on anything not a well-formed public IP (`src/lib/rag/extractors.ts:62`):

```ts
export function isPrivateIpAddress(ip: string): boolean {
  // ...IPv4 (incl. ::ffff: mapped) octet checks: 10/127/0, 169.254, 172.16-31, 192.168, 100.64/10, >=224...
  if (addr.includes(':')) { /* ::1, ::, ::ffff:, fe80:, fc/fd -> true; else public IPv6 -> false */ }
  return true // not a recognizable public IP -> block (defense in depth)
}
```

- `assertUrlSafeToFetch(url)` — sync hostname guard **plus a DNS lookup** that rejects if ANY resolved address is private (`src/lib/rag/extractors.ts:97`):

```ts
validateExternalURL(url)                            // fast string pre-filter (unchanged, still sync)
const addresses = await dns.lookup(hostname, { all: true })
if (addresses.length === 0 || addresses.some(a => isPrivateIpAddress(a.address)))
  throw new Error('Internal or private URLs are not allowed')
```

- `safeFetch(url, init)` — follow redirects **manually**, re-running `assertUrlSafeToFetch` on every hop (`src/lib/rag/extractors.ts:125`):

```ts
for (let hop = 0; hop <= MAX_SAFE_REDIRECTS; hop++) {
  await assertUrlSafeToFetch(current)
  const res = await fetch(current, { ...init, redirect: 'manual' })
  if (res.status >= 300 && res.status < 400) { current = new URL(res.headers.get('location'), current).toString(); continue }
  return res
}
```

`extractURL` and `downloadImageAsBase64` now fetch via `safeFetch`; every user-URL fetch funnels through these two sites. `validateExternalURL` stays **sync** so no caller (`rag/upload`, `reels/from-url`) breaks — it is the pre-filter, `safeFetch` is the boundary.

## Why This Works
- The private-IP check runs against the **actual resolved addresses**, closing the `public-hostname → private-IP` bypass a string check can't see.
- `redirect: 'manual'` turns the transparent redirect chain into an explicit loop where each hop is re-validated, closing the TOCTOU where a public URL bounces to an internal one.
- Failing closed on non-IP input means a malformed/garbage resolution can't be treated as "public/allowed".

## Prevention
- **Validate the address you will connect to, not the string you were given.** Any server-side fetch of a user-supplied URL must resolve DNS and check the resolved IPs — a hostname allowlist/denylist alone is not an SSRF control.
- **A validate-then-fetch guard must own redirects.** Default `fetch`/`undici` follows redirects, so a guard that checks only the initial URL is TOCTOU-vulnerable. Use `redirect: 'manual'` and re-validate each `Location`, with a hop cap.
- **Fail closed.** An IP/host classifier used for a security decision should treat unrecognized input as unsafe, not safe.
- **Assume reflected bodies.** Treat any route that returns fetched content to the caller as a *readable* SSRF target and hold it to the strictest bar.
- **Residual to document, not hide:** a narrow DNS-rebinding window remains (fetch re-resolves after the check); fully closing it needs IP-pinned connections, which break TLS SNI with plain `fetch`. Related provider-side SSRF hardening (host allowlist + CSP) is in [`../integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md`](../integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md).
