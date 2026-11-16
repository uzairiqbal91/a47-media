/**
 * #344 — the staged read-compat resolver. Pins: READ resolves workspace-first with a legacy fallback;
 * WRITE targets the existing kit (workspace-first, legacy in place) and only creates a fresh
 * workspace kit when the user has neither.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_NEEDED } from '@/lib/workspace/brand-launch'
import { resolvePersonalBrandKit, getOrCreatePersonalBrandKitId } from '@/lib/brand/personal-brand-kit'

interface MockCfg {
  /** findPersonalWorkspace result (client_workspaces where created_by + is_personal). */
  personalWorkspace?: { id: string; lens_id: string | null } | null
  /** brand_kits WHERE client_workspace_id. */
  workspaceKit?: Record<string, unknown> | null
  /** brand_kits WHERE publisher_id. */
  legacyKit?: Record<string, unknown> | null
  /** provision path (fresh create): lenses for the anchor + the inserted kit id. */
  lenses?: Array<{ id: string; lens_versions: Array<{ is_definitive: boolean | null }> }>
  insertedKitId?: string
}

function makeClient(cfg: MockCfg & { staff?: boolean }) {
  const inserts: Array<{ table: string; vals: Record<string, unknown> }> = []
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    let op: 'select' | 'insert' | 'update' = 'select'
    let vals: Record<string, unknown> | null = null
    const resolve = () => {
      if (op === 'insert') {
        inserts.push({ table, vals: vals! })
        if (table === 'brand_kits') return { data: { id: cfg.insertedKitId ?? 'kit-new' }, error: null }
        if (table === 'client_workspaces') return { data: { id: 'ws-prov', lens_id: null }, error: null }
        return { data: null, error: null }
      }
      if (op === 'update') return { data: null, error: null }
      if (table === 'client_workspaces') {
        // findPersonalWorkspace (is_personal filter)
        if ('is_personal' in filters) return { data: cfg.personalWorkspace ?? null, error: null }
        return { data: null, error: null }
      }
      if (table === 'brand_kits') {
        if ('client_workspace_id' in filters) return { data: cfg.workspaceKit ?? null, error: null }
        if ('publisher_id' in filters) return { data: cfg.legacyKit ?? null, error: null }
        return { data: null, error: null }
      }
      if (table === 'lenses') return { data: cfg.lenses ?? [], error: null }
      if (table === 'publishers') return { data: null, error: null }
      return { data: null, error: null }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    b.select = () => b
    b.insert = (v: Record<string, unknown>) => { op = 'insert'; vals = v; return b }
    b.update = (v: Record<string, unknown>) => { op = 'update'; vals = v; return b }
    b.eq = (c: string, v: unknown) => { filters[c] = v; return b }
    b.is = (c: string, v: unknown) => { filters[c] = v; return b }
    b.order = () => b
    b.limit = () => b
    b.maybeSingle = async () => resolve()
    b.single = async () => resolve()
    b.then = (onF: (v: unknown) => unknown) => Promise.resolve(resolve()).then(onF)
    return b
  }
  // ENG-2111: the is_staff RPC — a customer unless the test says staff.
  const rpc = async (fn: string) => ({ data: fn === 'is_staff' ? cfg.staff === true : null, error: null })
  return { client: { from, rpc } as unknown as SupabaseClient, inserts }
}

describe('resolvePersonalBrandKit (read)', () => {
  it('resolves the WORKSPACE kit first', async () => {
    const { client } = makeClient({
      personalWorkspace: { id: 'ws-1', lens_id: 'lens-1' },
      workspaceKit: { id: 'kit-ws', colors: { primary: '#111111' } },
      legacyKit: { id: 'kit-legacy' },
    })
    const res = await resolvePersonalBrandKit(client, 'user-1')
    expect(res.source).toBe('workspace')
    expect(res.kit).toMatchObject({ id: 'kit-ws' })
  })

  it('falls back to the LEGACY publisher kit when the workspace has none', async () => {
    const { client } = makeClient({
      personalWorkspace: { id: 'ws-1', lens_id: 'lens-1' },
      workspaceKit: null,
      legacyKit: { id: 'kit-legacy', colors: { primary: '#222222' } },
    })
    const res = await resolvePersonalBrandKit(client, 'user-1')
    expect(res.source).toBe('legacy')
    expect(res.kit).toMatchObject({ id: 'kit-legacy' })
  })

  it('returns none when the user has no kit at all', async () => {
    const { client } = makeClient({ personalWorkspace: null, workspaceKit: null, legacyKit: null })
    const res = await resolvePersonalBrandKit(client, 'user-1')
    expect(res).toMatchObject({ kit: null, source: 'none' })
  })
})

describe('getOrCreatePersonalBrandKitId (write target)', () => {
  it('returns the existing WORKSPACE kit id (no insert)', async () => {
    const { client, inserts } = makeClient({
      personalWorkspace: { id: 'ws-1', lens_id: 'lens-1' },
      workspaceKit: { id: 'kit-ws' },
    })
    const res = await getOrCreatePersonalBrandKitId(client, 'user-1')
    expect(res).toMatchObject({ ok: true, brandKitId: 'kit-ws', source: 'workspace' })
    expect(inserts).toHaveLength(0)
  })

  it('writes to the LEGACY kit in place (no insert) — data is preserved, Stage 2 migrates it later', async () => {
    const { client, inserts } = makeClient({
      personalWorkspace: null,
      workspaceKit: null,
      legacyKit: { id: 'kit-legacy' },
    })
    const res = await getOrCreatePersonalBrandKitId(client, 'user-1')
    expect(res).toMatchObject({ ok: true, brandKitId: 'kit-legacy', source: 'legacy' })
    expect(inserts).toHaveLength(0)
  })

  it('creates a fresh WORKSPACE kit when the user has neither', async () => {
    const { client, inserts } = makeClient({
      personalWorkspace: null,
      workspaceKit: null,
      legacyKit: null,
      lenses: [{ id: 'lens-1', lens_versions: [{ is_definitive: true }] }],
      insertedKitId: 'kit-fresh',
    })
    const res = await getOrCreatePersonalBrandKitId(client, 'user-1')
    expect(res).toMatchObject({ ok: true, brandKitId: 'kit-fresh', source: 'workspace' })
    // a brand_kits insert happened (workspace-scoped, publisher_id NULL)
    expect(inserts.some((i) => i.table === 'brand_kits')).toBe(true)
    const kitInsert = inserts.find((i) => i.table === 'brand_kits')!
    expect(kitInsert.vals).not.toHaveProperty('publisher_id')
    expect(kitInsert.vals).toHaveProperty('client_workspace_id')
  })

  it('ENG-2111: staff with neither get no new personal workspace or kit, and are told to create a brand', async () => {
    const { client, inserts } = makeClient({
      personalWorkspace: null,
      workspaceKit: null,
      legacyKit: null,
      lenses: [],
      insertedKitId: 'kit-fresh',
      staff: true,
    })
    expect(await getOrCreatePersonalBrandKitId(client, 'user-1')).toEqual({ ok: false, reason: BRAND_NEEDED })
    expect(inserts).toHaveLength(0)
  })
})
