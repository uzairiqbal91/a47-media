import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { provisionMissionControlPreviewWorkspace } from '../workspace'

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }))
const actor = '10000000-0000-4000-8000-000000000001'
const workspaceId = '20000000-0000-4000-8000-000000000001'

function database(options: { slugConflicts?: boolean; error?: boolean; standardWinner?: boolean } = {}) {
  let row: Record<string, unknown> | null = null
  let inserts = 0
  const payloads: Record<string, unknown>[] = []
  const filters: Array<Record<string, unknown>> = []
  const client = { from(table: string) {
    expect(table).toBe('client_workspaces')
    const where: Record<string, unknown> = {}
    let inserted: Record<string, unknown> | undefined
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { where[key] = value; return query },
      is: (key: string, value: unknown) => { where[key] = value; return query },
      limit: () => query,
      insert: (value: Record<string, unknown>) => { inserted = value; payloads.push(value); return query },
      maybeSingle: async () => {
        filters.push(where)
        if (options.error) return { data: null, error: { message: 'read unavailable' } }
        return { data: row && Object.entries(where).every(([key, value]) => row![key] === value) ? row : null, error: null }
      },
      single: async () => {
        inserts++
        if (options.slugConflicts) return { data: null, error: { code: '23505', message: 'client_workspaces_slug_key' } }
        if (options.standardWinner) {
          row = { ...inserted, id: workspaceId, workspace_kind: 'standard', archived_at: null }
          return { data: null, error: { code: '23505', message: 'one_preview_per_creator' } }
        }
        if (row) return { data: null, error: { code: '23505', message: 'one_preview_per_creator' } }
        row = { ...inserted, id: workspaceId, archived_at: null }
        return { data: row, error: null }
      },
    }
    return query
  } } as unknown as SupabaseClient
  return { client, payloads, filters, inserts: () => inserts }
}

describe('hidden preview workspace provisioning', () => {
  it('converges concurrent requests on one hidden onboarded workspace with no production links', async () => {
    const db = database()
    const results = await Promise.all([provisionMissionControlPreviewWorkspace(actor, db.client), provisionMissionControlPreviewWorkspace(actor, db.client)])
    expect(results).toEqual(expect.arrayContaining([{ ok: true, workspaceId, created: true }, { ok: true, workspaceId, created: false }]))
    for (const payload of db.payloads) expect(payload).toEqual({ created_by: actor, name: 'Mission Control Preview', slug: expect.any(String), agent_config: {}, workspace_kind: 'mission_control_preview', onboarding_status: 'onboarded', is_personal: false })
    for (const filter of db.filters.filter((value) => 'created_by' in value)) expect(filter).toEqual({ created_by: actor, workspace_kind: 'mission_control_preview', archived_at: null })
  })

  it('never returns a standard workspace after a uniqueness race', async () => {
    expect(await provisionMissionControlPreviewWorkspace(actor, database({ standardWinner: true }).client)).toMatchObject({ ok: false })
  })

  it('bounds slug collision retries and fails closed on read errors', async () => {
    const db = database({ slugConflicts: true })
    expect(await provisionMissionControlPreviewWorkspace(actor, db.client)).toMatchObject({ ok: false })
    expect(db.inserts()).toBe(5)
    const broken = database({ error: true })
    expect(await provisionMissionControlPreviewWorkspace(actor, broken.client)).toMatchObject({ ok: false })
    expect(broken.inserts()).toBe(0)
  })
})
