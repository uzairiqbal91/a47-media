/**
 * ENG-404 — validation for `client_workspaces.website_url` (R16, KD9, KTD9).
 *
 * The stored value steers an outbound fetch: today the brand-kit colours ingest, next the company-
 * fact research engine. So the shape is checked BEFORE it reaches the column, and the fetch itself
 * still goes through `src/lib/net/safe-fetch.ts` (redirect re-validation + private-IP rejection).
 * Two checks, not one — this one keeps obvious junk out of the column and makes the operator's
 * mistake visible at the point of typing; safe-fetch is what actually contains a hostile URL.
 *
 * `changed` distinguishes "the caller did not mention the website" (absent key — leave the column
 * alone) from "the caller cleared it" (explicit null/empty — write NULL). Without that distinction
 * a Basics save that only touched the language menu would silently wipe the stored website.
 */

export type WebsiteUrlResult =
  | { ok: true; changed: false }
  | { ok: true; changed: true; url: string | null }
  | { ok: false; error: string }

/** Only these reach a fetch. `javascript:`, `data:`, `file:` and friends are rejected outright. */
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

export function normalizeWebsiteUrl(raw: unknown): WebsiteUrlResult {
  if (raw === undefined) return { ok: true, changed: false }
  if (raw === null) return { ok: true, changed: true, url: null }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'website_url must be a URL string or null' }
  }

  const trimmed = raw.trim()
  if (trimmed === '') return { ok: true, changed: true, url: null }

  // A bare host ("clientwebsite.com") is what an operator actually types; assume https rather than
  // rejecting it, but never assume a protocol for something that already declared one.
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { ok: false, error: `"${trimmed}" is not a valid website address` }
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, error: 'A website address must start with http:// or https://' }
  }
  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return { ok: false, error: `"${trimmed}" is not a valid website address` }
  }
  // Credentials in a stored URL are a leak waiting to happen (they ride into logs and run rows).
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'A website address must not contain a username or password' }
  }

  return { ok: true, changed: true, url: parsed.toString() }
}
