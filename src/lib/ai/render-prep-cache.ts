/**
 * ENG-848 (A4 + A1) — render preparation that outlives one render: `public.render_prep_cache`.
 *
 * Three kinds of work a carousel render used to redo every time, each a pure function of its key:
 *  - `style_description` — what a brand style reference looks like (`describe-style-reference.ts`),
 *    keyed by the SHA-256 of the exact bytes the describer sees, and a version naming the vision
 *    model and a hash of its prompt;
 *  - `face_boxes` — where the faces are in that same reference (`mask-reference-faces.ts`), keyed
 *    the same way. The mosaic itself is still drawn from the bytes every time;
 *  - `source_photo` — the usable photo (or none) behind one cited source page
 *    (`source-image.ts`), keyed by the page URL, prefetched while the pipeline writes the angles.
 *
 * Content hash, not asset id: the same bytes give the same answer whichever asset (or attachment)
 * they came from, and changed bytes under the same asset id can never be served a stale answer.
 *
 * ── It can only ever save time ──
 * Every read is bounded (1.5 s) and never throws; a miss, an error, a missing table (the migration
 * not yet applied), or an entry past its age is "not cached", and the caller computes exactly as it
 * did before. Writes are fire-and-forget and swallow every error. Only successful results are ever
 * written — a failed description or face scan is never stored, so it is retried next time, as today.
 *
 * ── Why a bare fetch ──
 * Same reason as `usage-meter.ts`: modules on the image path are reached from places that must
 * stay free of the Supabase client, so this talks to PostgREST with the service-role key directly.
 * The table is service-role only (RLS on, every grant revoked from anon and authenticated).
 *
 * OFF under Vitest unless a test installs a store (`__setRenderPrepStoreForTests`), so no unit test
 * reaches the network through it and no fetch-counting test sees an extra request.
 */

export type RenderPrepKind = 'style_description' | 'face_boxes' | 'source_photo'

export interface RenderPrepStore {
  get(kind: RenderPrepKind, key: string, version: string): Promise<{ value: unknown; createdAt: number } | undefined>
  put(kind: RenderPrepKind, key: string, version: string, value: unknown): Promise<void>
}

/** A read may cost at most this long; past it the caller computes. */
const READ_TIMEOUT_MS = 1_500
const WRITE_TIMEOUT_MS = 5_000
/** After the table is found missing, stop asking for this long (the migration may land meanwhile). */
const MISSING_TABLE_BACKOFF_MS = 10 * 60_000
const TABLE = 'render_prep_cache'

let testStore: RenderPrepStore | null | undefined
let missingUntil = 0

/** Test seam. `undefined` restores the environment's own store (none under Vitest). */
export function __setRenderPrepStoreForTests(store: RenderPrepStore | null | undefined): void {
  testStore = store
  missingUntil = 0
}

function isMissingTable(status: number, body: string): boolean {
  // PostgREST: 404 + PGRST205 ("Could not find the table … in the schema cache"); Postgres 42P01.
  return status === 404 || /PGRST205|42P01/.test(body)
}

function restStore(): RenderPrepStore | null {
  const env = typeof process !== 'undefined' ? process.env : undefined
  if (!env) return null
  if (env.RENDER_PREP_CACHE === 'off') return null
  if (env.VITEST) return null
  const base = env.NEXT_PUBLIC_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return null
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  return {
    async get(kind, cacheKey, version) {
      if (Date.now() < missingUntil) return undefined
      const query = new URLSearchParams({
        kind: `eq.${kind}`,
        cache_key: `eq.${cacheKey}`,
        model_version: `eq.${version}`,
        select: 'value,created_at',
        limit: '1',
      })
      const res = await fetch(`${base}/rest/v1/${TABLE}?${query}`, {
        headers,
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      })
      if (!res.ok) {
        if (isMissingTable(res.status, await res.text().catch(() => ''))) missingUntil = Date.now() + MISSING_TABLE_BACKOFF_MS
        return undefined
      }
      const rows = await res.json() as Array<{ value: unknown; created_at: string }>
      const row = Array.isArray(rows) ? rows[0] : undefined
      if (!row) return undefined
      const createdAt = Date.parse(row.created_at)
      return { value: row.value, createdAt: Number.isFinite(createdAt) ? createdAt : 0 }
    },
    async put(kind, cacheKey, version, value) {
      if (Date.now() < missingUntil) return
      const res = await fetch(`${base}/rest/v1/${TABLE}?on_conflict=kind,cache_key,model_version`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          kind,
          cache_key: cacheKey,
          model_version: version,
          value,
          created_at: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
      })
      if (!res.ok && isMissingTable(res.status, await res.text().catch(() => ''))) {
        missingUntil = Date.now() + MISSING_TABLE_BACKOFF_MS
      }
    },
  }
}

function store(): RenderPrepStore | null {
  return testStore === undefined ? restStore() : testStore
}

/**
 * The stored value, or undefined — never throws, never waits past `READ_TIMEOUT_MS`. An entry older
 * than `maxAgeMs` is treated as absent.
 */
export async function readRenderPrep(
  kind: RenderPrepKind,
  key: string,
  version: string,
  options: { maxAgeMs: number },
): Promise<unknown | undefined> {
  const active = store()
  if (!active) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const found = await Promise.race([
      active.get(kind, key, version),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), READ_TIMEOUT_MS) }),
    ])
    if (!found) return undefined
    if (Date.now() - found.createdAt > options.maxAgeMs) return undefined
    return found.value
  } catch {
    return undefined
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Store a SUCCESSFUL result. Fire-and-forget: returns at once, swallows every error. */
export function writeRenderPrep(kind: RenderPrepKind, key: string, version: string, value: unknown): void {
  const active = store()
  if (!active) return
  try {
    active.put(kind, key, version, value).catch(() => {})
  } catch {
    // A store that throws synchronously is still only a cache.
  }
}
