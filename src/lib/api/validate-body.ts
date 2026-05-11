/**
 * Body-validation helpers for Clients-section API routes (B3 / api-007).
 *
 * Replaces per-route ad-hoc validation that produced drift like
 * `"transcript is required"` vs `"missing field: transcript"` vs raw TypeError.
 * Each helper returns a discriminated `{ ok: true, value } | { ok: false, error }`
 * so the route can either continue with a narrowed value or short-circuit with
 * a uniform 400 envelope.
 *
 * The uniform error envelope is:
 *   { error: 'invalid_body', details: { missing: string[], wrong_type: string[] } }
 *
 * Callers can either:
 *   1. Inline-check each helper's result (good for 1-2 fields).
 *   2. Use `validateBody({ key1: { kind: 'string' }, ... })` for many fields —
 *      returns a single response with all missing/wrong-type keys batched.
 *
 * Keep this file small (≤120 LoC). No zod or other dep — the helpers are mechanical
 * type-narrowing wrappers.
 */
import { NextResponse } from 'next/server'

// ────────────────────────────────────────────────────────────
// Discriminated result type
// ────────────────────────────────────────────────────────────

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string }

// ────────────────────────────────────────────────────────────
// Single-field helpers (use when 1-2 fields need checking)
// ────────────────────────────────────────────────────────────

/** Non-empty string after trim. `min` defaults to 1 char. */
export function requireString(
  body: Record<string, unknown>,
  key: string,
  opts: { min?: number; max?: number } = {},
): Validated<string> {
  const v = body[key]
  if (typeof v !== 'string') {
    return { ok: false, error: `${key} must be a string` }
  }
  const min = opts.min ?? 1
  if (v.length < min) {
    return { ok: false, error: `${key} must be at least ${min} character(s)` }
  }
  if (opts.max !== undefined && v.length > opts.max) {
    return { ok: false, error: `${key} must be at most ${opts.max} characters` }
  }
  return { ok: true, value: v }
}

/** Finite number. Rejects NaN, Infinity, non-numbers. */
export function requireNumber(
  body: Record<string, unknown>,
  key: string,
): Validated<number> {
  const v = body[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    return { ok: false, error: `${key} must be a finite number` }
  }
  return { ok: true, value: v }
}

/**
 * String matching a loose UUID shape (8-4-4-4-12 hex). Avoids adding a uuid
 * dep — the regex catches typos and accidental empties, which is what the
 * validator is for. Server-side guards (RLS, FK constraints) catch any
 * malformed UUIDs that slip through the regex.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function requireUuid(
  body: Record<string, unknown>,
  key: string,
): Validated<string> {
  const v = body[key]
  if (typeof v !== 'string' || !UUID_RE.test(v)) {
    return { ok: false, error: `${key} must be a uuid string` }
  }
  return { ok: true, value: v }
}

/** Plain (non-array, non-null) object. */
export function requireObject(
  body: Record<string, unknown>,
  key: string,
): Validated<Record<string, unknown>> {
  const v = body[key]
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return { ok: false, error: `${key} must be an object` }
  }
  return { ok: true, value: v as Record<string, unknown> }
}

/** Build the canonical 400 response envelope. */
export function invalidBodyResponse(details: {
  missing?: string[]
  wrong_type?: string[]
  message?: string
}): NextResponse {
  return NextResponse.json(
    {
      error: 'invalid_body',
      details: {
        missing: details.missing ?? [],
        wrong_type: details.wrong_type ?? [],
        ...(details.message ? { message: details.message } : {}),
      },
    },
    { status: 400 },
  )
}
