import type { SupabaseClient } from '@supabase/supabase-js'
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

const service = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => service.client }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => service.client }))
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'

// Execute the resolvers' actual selections and predicates against PostgreSQL, including service-role bypass.
function pgClient(db: PoolClient): SupabaseClient {
  return {
    rpc: async (name: string, args: { uid: string }) => {
      if (name !== 'is_staff') throw new Error(`Unexpected RPC ${name}`)
      return { data: (await db.query('SELECT public.is_staff($1) AS value', [args.uid])).rows[0].value, error: null }
    },
    from: (table: string) => {
      if (table !== 'client_workspaces') throw new Error(`Unexpected table ${table}`)
      let columns = '*'
      const filters: string[] = []
      const values: unknown[] = []
      const identifier = (s: string) => {
        if (!/^[a-z_]+$/.test(s)) throw new Error(`Invalid identifier ${s}`)
        return `"${s}"`
      }
      const query = {
        select: (s: string) => { columns = s.split(',').map((c) => identifier(c.trim())).join(','); return query },
        eq: (column: string, value: unknown) => { values.push(value); filters.push(`${identifier(column)} = $${values.length}`); return query },
        is: (column: string, value: unknown) => {
          if (value !== null) throw new Error('Only null filters supported')
          filters.push(`${identifier(column)} IS NULL`)
          return query
        },
        single: async () => {
          const { rows } = await db.query(`SELECT ${columns} FROM client_workspaces WHERE ${filters.join(' AND ')}`, values)
          return { data: rows[0] ?? null, error: rows.length === 1 ? null : { code: 'PGRST116' } }
        },
      }
      return query
    },
  } as unknown as SupabaseClient
}

afterAll(closePool)

describe('production resolvers isolate real preview rows under service_role', () => {
  it.each([false, true])('denies preview owner (staff=%s) and other staff while preserving standard authorization', async (ownerIsStaff) => {
    const fixture = await asAdmin(async (db) => {
      const owner = await seedUser(db, { isStaff: ownerIsStaff })
      const staff = await seedUser(db, { isStaff: true })
      const preview = await seedWorkspace(db, owner, 'Preview')
      const standard = await seedWorkspace(db, owner, 'Standard')
      await db.query("UPDATE client_workspaces SET workspace_kind = 'mission_control_preview' WHERE id = $1", [preview])
      return { owner, staff, preview, standard }
    })
    await asRole('service_role', null, async (db) => {
      const client = pgClient(db)
      service.client = client
      for (const actor of [fixture.owner, fixture.staff]) {
        expect(await resolveWorkspaceActor(fixture.preview, actor, client)).toEqual({ ok: false, reason: 'workspace_not_found' })
        expect((await createStaffWorkspaceSession(fixture.preview, actor)).ok).toBe(false)
        expect((await resolveWorkspaceActor(fixture.standard, actor, client)).ok).toBe(true)
      }
      expect((await createStaffWorkspaceSession(fixture.standard, fixture.staff)).ok).toBe(true)
    })
  })
})
