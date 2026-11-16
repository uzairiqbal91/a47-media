/**
 * ENG-2109 — `client_workspaces.origin` against a real Postgres: rows default to 'mission_control',
 * `create_brand_workspace` writes 'chat', and only the server may set or change it.
 */
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

async function inRolledBackTxn<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  return asAdmin(async (db) => {
    await db.query('BEGIN')
    try {
      return await fn(db)
    } finally {
      await db.query('ROLLBACK').catch(() => {})
    }
  })
}

describe('client_workspaces.origin (ENG-2109)', () => {
  it("defaults to mission_control, and add_brand's function writes chat", async () => {
    const origins = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const agency = await seedWorkspace(db, user, 'Agency')
      const { rows } = await db.query<{ id: string }>(
        `SELECT public.create_brand_workspace($1, 'Kettle', 'kettle', null, false, 5) AS id`, [user])
      const read = async (id: string) => (await db.query<{ origin: string }>('SELECT origin FROM client_workspaces WHERE id = $1', [id])).rows[0].origin
      return { agency: await read(agency), brand: await read(rows[0].id) }
    })
    expect(origins).toEqual({ agency: 'mission_control', brand: 'chat' })
  })

  it('a real A47 client a staff member adds in chat stays an agency client; a staff test brand is chat', async () => {
    const origins = await inRolledBackTxn(async (db) => {
      const staff = await seedUser(db, { isStaff: true })
      const client = (await db.query<{ id: string }>(`SELECT public.create_brand_workspace($1, 'Real Client', 'real-client', null, false, null) AS id`, [staff])).rows[0].id
      const test = (await db.query<{ id: string }>(`SELECT public.create_brand_workspace($1, 'Test Brand', 'test-brand', null, true, null) AS id`, [staff])).rows[0].id
      const read = async (id: string) => (await db.query<{ origin: string }>('SELECT origin FROM client_workspaces WHERE id = $1', [id])).rows[0].origin
      return { client: await read(client), test: await read(test) }
    })
    expect(origins).toEqual({ client: 'mission_control', test: 'chat' })
  })

  it('ENG-2110: archiving a brand frees one of the 5 slots', async () => {
    const result = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const ids: string[] = []
      for (let i = 1; i <= 5; i++) {
        ids.push((await db.query<{ id: string }>(`SELECT public.create_brand_workspace($1, $2, $3, null, false, 5) AS id`, [user, `Brand ${i}`, `brand-${i}`])).rows[0].id)
      }
      let sixth = 'created'
      try {
        await db.query('SAVEPOINT at_limit')
        await db.query(`SELECT public.create_brand_workspace($1, 'Brand 6', 'brand-6', null, false, 5)`, [user])
      } catch (error) {
        sixth = (error as Error).message
        await db.query('ROLLBACK TO SAVEPOINT at_limit')
      }
      await db.query(`UPDATE client_workspaces SET archived_at = now() WHERE id = $1`, [ids[0]])
      const afterArchive = (await db.query<{ id: string }>(`SELECT public.create_brand_workspace($1, 'Brand 6', 'brand-6', null, false, 5) AS id`, [user])).rows[0].id
      return { sixth, afterArchive: Boolean(afterArchive) }
    })
    expect(result.sixth).toContain('brand_limit')
    expect(result.afterArchive).toBe(true)
  })

  it('only the server may set or change it', async () => {
    const ids = await asAdmin(async (db) => {
      const user = await seedUser(db)
      return { user, workspace: await seedWorkspace(db, user, 'Mine') }
    })
    // A signed-in owner cannot change it: the update is refused, or matches no row it may write.
    const attempt = await asRole('authenticated', ids.user, async (db) => {
      try {
        const result = await db.query(`UPDATE client_workspaces SET origin = 'chat' WHERE id = $1`, [ids.workspace])
        return { rowCount: result.rowCount, code: null as string | null }
      } catch (error) {
        return { rowCount: 0, code: (error as { code?: string }).code ?? 'error' }
      }
    })
    expect(attempt.rowCount).toBe(0)
    const { rows } = await asAdmin((db) => db.query<{ origin: string }>('SELECT origin FROM client_workspaces WHERE id = $1', [ids.workspace]))
    expect(rows[0].origin).toBe('mission_control')

    // The trigger itself refuses a non-service role even where the row is writable.
    await expect(inRolledBackTxn(async (db) => {
      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ids.user, role: 'authenticated' })])
      await db.query(`UPDATE client_workspaces SET origin = 'chat' WHERE id = $1`, [ids.workspace])
    })).rejects.toMatchObject({ code: '42501' })

    // The service role may.
    const changed = await asRole('service_role', null, async (db) => {
      await db.query(`UPDATE client_workspaces SET origin = 'chat' WHERE id = $1`, [ids.workspace])
      return (await db.query<{ origin: string }>('SELECT origin FROM client_workspaces WHERE id = $1', [ids.workspace])).rows[0].origin
    })
    expect(changed).toBe('chat')
  })

  it('refuses any value other than the two origins', async () => {
    await expect(inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const workspace = await seedWorkspace(db, user, 'X')
      await db.query(`UPDATE client_workspaces SET origin = 'elsewhere' WHERE id = $1`, [workspace])
    })).rejects.toMatchObject({ code: '23514' })
  })
})
