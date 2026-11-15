/**
 * D1 — the personal-workspace provisioner. Pins: idempotency (return the existing one), the
 * server-managed insert payload (is_personal=true + onboarding_status='onboarded'), anchor-lens
 * preference (definitive over merely-current), lens-less tolerance, and the 23505 race → return-winner.
 */
import { afterEach, describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { provisionPersonalWorkspace } from '@/lib/workspace/provision-personal-workspace'
import { BRAND_NEEDED, brandsOpenToCustomers, mayCreatePersonalWorkspace } from '@/lib/workspace/brand-launch'

type InsertError = { code?: string; message: string; details?: string }

interface MockCfg {
  existingPersonal?: { id: string; lens_id: string | null } | null
  winnerAfterRace?: { id: string; lens_id: string | null } | null
  lenses?: Array<{ id: string; lens_versions: Array<{ is_current?: boolean | null; is_definitive: boolean | null }> }>
  publisher?: { display_name?: string | null; name?: string | null } | null
  slugTaken?: string[]
  insertError?: InsertError | null
  /** Per-attempt insert outcomes (index N is attempt N); a null entry = that attempt SUCCEEDS. Lets a
   *  test drive the slug-collision retry loop (fail once on a slug 23505, then succeed). */
  insertErrorsSeq?: Array<InsertError | null>
  /** ENG-2111: what the is_staff RPC answers (default: not staff, a customer). */
  staff?: boolean
}

function makeClient(cfg: MockCfg) {
  const inserts: Array<Record<string, unknown>> = []
  // Dynamic so a slug collision marks that slug taken — the next uniqueSlug probe then avoids it,
  // exactly as the real DB would after another user won the row.
  const takenSlugs = new Set<string>(cfg.slugTaken ?? [])
  let personalLookups = 0
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    let op: 'select' | 'insert' = 'select'
    let vals: Record<string, unknown> | null = null
    const resolve = () => {
      if (op === 'insert' && table === 'client_workspaces') {
        const attempt = inserts.length
        inserts.push(vals!)
        const err = cfg.insertErrorsSeq
          ? (attempt < cfg.insertErrorsSeq.length ? cfg.insertErrorsSeq[attempt] : null)
          : cfg.insertError
        if (err) {
          const sig = `${err.details ?? ''} ${err.message ?? ''}`
          if (sig.includes('slug')) takenSlugs.add((vals as { slug?: string }).slug as string)
          return { data: null, error: err }
        }
        return { data: { id: 'ws-new', lens_id: (vals as { lens_id?: string | null }).lens_id ?? null }, error: null }
      }
      if (table === 'client_workspaces') {
        if ('slug' in filters) {
          return { data: takenSlugs.has(filters.slug as string) ? { id: 'x' } : null, error: null }
        }
        if ('is_personal' in filters) {
          personalLookups += 1
          const row = personalLookups === 1 ? cfg.existingPersonal ?? null : cfg.winnerAfterRace ?? null
          return { data: row, error: null }
        }
        return { data: null, error: null }
      }
      if (table === 'lenses') return { data: cfg.lenses ?? [], error: null }
      if (table === 'publishers') return { data: cfg.publisher ?? null, error: null }
      return { data: null, error: null }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    b.select = () => b
    b.insert = (v: Record<string, unknown>) => { op = 'insert'; vals = v; return b }
    b.eq = (c: string, v: unknown) => { filters[c] = v; return b }
    b.is = (c: string, v: unknown) => { filters[c] = v; return b }
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => resolve()
    b.single = async () => resolve()
    b.then = (onF: (v: unknown) => unknown) => Promise.resolve(resolve()).then(onF)
    return b
  }
  const rpc = async (fn: string) => ({ data: fn === 'is_staff' ? cfg.staff === true : null, error: null })
  return { client: { from, rpc } as unknown as SupabaseClient, inserts }
}

describe('provisionPersonalWorkspace', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('ENG-2111: makes no new personal workspace for staff, who create a brand instead', async () => {
    const { client, inserts } = makeClient({ existingPersonal: null, staff: true, publisher: { display_name: 'Chyi' } })
    expect(await provisionPersonalWorkspace('user-1', client)).toEqual({ ok: false, reason: BRAND_NEEDED })
    expect(inserts).toHaveLength(0)
  })

  it('ENG-2111: still returns a personal workspace staff already have', async () => {
    const { client, inserts } = makeClient({ existingPersonal: { id: 'ws-existing', lens_id: null }, staff: true })
    expect(await provisionPersonalWorkspace('user-1', client)).toMatchObject({ ok: true, workspaceId: 'ws-existing', created: false })
    expect(inserts).toHaveLength(0)
  })

  it('ENG-2111: customers keep getting one until the brand tools open to them', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', '')
    expect(brandsOpenToCustomers()).toBe(false)
    expect(mayCreatePersonalWorkspace(false)).toBe(true)
    expect(mayCreatePersonalWorkspace(true)).toBe(false)
  })

  it('ENG-2119: with the launch switch on, nobody gets a new personal workspace', async () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    expect(mayCreatePersonalWorkspace(false)).toBe(false)
    const { client, inserts } = makeClient({ existingPersonal: null, staff: false })
    expect(await provisionPersonalWorkspace('user-1', client)).toEqual({ ok: false, reason: BRAND_NEEDED })
    expect(inserts).toHaveLength(0)
  })

  it('is idempotent — returns the existing personal workspace without inserting', async () => {
    const { client, inserts } = makeClient({ existingPersonal: { id: 'ws-existing', lens_id: 'lens-1' } })
    const res = await provisionPersonalWorkspace('user-1', client)
    expect(res).toEqual({ ok: true, workspaceId: 'ws-existing', created: false, hasLens: true })
    expect(inserts).toHaveLength(0)
  })

  it('creates a workspace with is_personal + onboarding_status=onboarded + the anchor lens', async () => {
    const { client, inserts } = makeClient({
      existingPersonal: null,
      lenses: [
        // Both lenses have a current version (usable). lens-def's DEFINITIVE version is NOT the current
        // one — the old is_current-filtered join would have missed it and fallen back to lens-plain.
        { id: 'lens-plain', lens_versions: [{ is_current: true, is_definitive: false }] },
        { id: 'lens-def', lens_versions: [{ is_current: true, is_definitive: false }, { is_current: false, is_definitive: true }] },
      ],
      publisher: { display_name: 'Andre' },
    })
    const res = await provisionPersonalWorkspace('user-1', client)
    expect(res).toMatchObject({ ok: true, created: true, hasLens: true })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      created_by: 'user-1',
      is_personal: true,
      onboarding_status: 'onboarded',
      lens_id: 'lens-def', // DEFINITIVE (on a non-current version) preferred over the plain current lens
      agent_config: {},
    })
    expect(inserts[0].name).toBe('Andre — Personal')
  })

  it('tolerates a lens-less user — creates the workspace with lens_id null, hasLens false', async () => {
    const { client, inserts } = makeClient({ existingPersonal: null, lenses: [], publisher: null })
    const res = await provisionPersonalWorkspace('user-2', client)
    expect(res).toMatchObject({ ok: true, created: true, hasLens: false })
    expect(inserts[0].lens_id).toBeNull()
    expect(inserts[0].name).toBe('Personal — Personal')
  })

  it('on the same-user 23505 (one-personal-per-creator index), returns the concurrent winner (created:false)', async () => {
    const { client, inserts } = makeClient({
      existingPersonal: null,
      lenses: [{ id: 'lens-1', lens_versions: [{ is_current: true, is_definitive: true }] }],
      // Realistic personal-index violation — names the constraint + the created_by key.
      insertError: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "client_workspaces_one_personal_per_creator"',
        details: 'Key (created_by)=(user-3) already exists.',
      },
      winnerAfterRace: { id: 'ws-winner', lens_id: 'lens-1' },
    })
    const res = await provisionPersonalWorkspace('user-3', client)
    expect(res).toEqual({ ok: true, workspaceId: 'ws-winner', created: false, hasLens: true })
    // The personal-index race must NOT retry a fresh slug — one insert attempt, then return the winner.
    expect(inserts).toHaveLength(1)
  })

  it('retries a fresh slug on a SLUG 23505 (two distinct users, same "Personal" base) and succeeds', async () => {
    const { client, inserts } = makeClient({
      existingPersonal: null,
      lenses: [{ id: 'lens-1', lens_versions: [{ is_current: true, is_definitive: true }] }],
      publisher: null, // no display_name/name → base "personal-personal", the collision-prone case
      // Attempt 0 collides on the SLUG unique (a different user won that slug); attempt 1 succeeds.
      insertErrorsSeq: [
        {
          code: '23505',
          message: 'duplicate key value violates unique constraint "client_workspaces_slug_key"',
          details: 'Key (slug)=(personal-personal) already exists.',
        },
        null,
      ],
    })
    const res = await provisionPersonalWorkspace('user-5', client)
    expect(res).toMatchObject({ ok: true, created: true, hasLens: true })
    // It must have retried with a second, freshly-probed slug — not given up or mis-returned a winner.
    expect(inserts).toHaveLength(2)
    expect(inserts[0].slug).not.toBe(inserts[1].slug)
  })

  it('returns ok:false on a non-race insert error', async () => {
    const { client } = makeClient({
      existingPersonal: null,
      lenses: [{ id: 'lens-1', lens_versions: [{ is_current: true, is_definitive: true }] }],
      insertError: { code: '23502', message: 'not-null violation' },
    })
    const res = await provisionPersonalWorkspace('user-4', client)
    expect(res).toEqual({ ok: false, reason: 'not-null violation' })
  })
})
