/**
 * D1 — the personal-workspace provisioner. Pins: idempotency (return the existing one), the
 * server-managed insert payload (is_personal=true + onboarding_status='onboarded'), anchor-lens
 * preference (definitive over merely-current), lens-less tolerance, and the 23505 race → return-winner.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { provisionPersonalWorkspace } from '@/lib/workspace/provision-personal-workspace'

interface MockCfg {
  existingPersonal?: { id: string; lens_id: string | null } | null
  winnerAfterRace?: { id: string; lens_id: string | null } | null
  lenses?: Array<{ id: string; lens_versions: Array<{ is_definitive: boolean | null }> }>
  publisher?: { display_name?: string | null; name?: string | null } | null
  slugTaken?: string[]
  insertError?: { code?: string; message: string } | null
}

function makeClient(cfg: MockCfg) {
  const inserts: Array<Record<string, unknown>> = []
  let personalLookups = 0
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    let op: 'select' | 'insert' = 'select'
    let vals: Record<string, unknown> | null = null
    const resolve = () => {
      if (op === 'insert' && table === 'client_workspaces') {
        inserts.push(vals!)
        if (cfg.insertError) return { data: null, error: cfg.insertError }
        return { data: { id: 'ws-new', lens_id: (vals as { lens_id?: string | null }).lens_id ?? null }, error: null }
      }
      if (table === 'client_workspaces') {
        if ('slug' in filters) {
          return { data: (cfg.slugTaken ?? []).includes(filters.slug as string) ? { id: 'x' } : null, error: null }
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
  return { client: { from } as unknown as SupabaseClient, inserts }
}

describe('provisionPersonalWorkspace', () => {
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
        { id: 'lens-plain', lens_versions: [{ is_definitive: false }] },
        { id: 'lens-def', lens_versions: [{ is_definitive: true }] },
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
      lens_id: 'lens-def', // DEFINITIVE preferred over the merely-current lens-plain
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

  it('on the 23505 partial-unique race, returns the concurrent winner (created:false)', async () => {
    const { client } = makeClient({
      existingPersonal: null,
      lenses: [{ id: 'lens-1', lens_versions: [{ is_definitive: true }] }],
      insertError: { code: '23505', message: 'duplicate key' },
      winnerAfterRace: { id: 'ws-winner', lens_id: 'lens-1' },
    })
    const res = await provisionPersonalWorkspace('user-3', client)
    expect(res).toEqual({ ok: true, workspaceId: 'ws-winner', created: false, hasLens: true })
  })

  it('returns ok:false on a non-race insert error', async () => {
    const { client } = makeClient({
      existingPersonal: null,
      lenses: [{ id: 'lens-1', lens_versions: [{ is_definitive: true }] }],
      insertError: { code: '23502', message: 'not-null violation' },
    })
    const res = await provisionPersonalWorkspace('user-4', client)
    expect(res).toEqual({ ok: false, reason: 'not-null violation' })
  })
})
