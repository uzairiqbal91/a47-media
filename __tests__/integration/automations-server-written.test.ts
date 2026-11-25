/** ENG-2377: a signed-in person cannot add or change an automation row; the server still can. */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

async function write(owner: string, sql: string, params: unknown[], role: 'authenticated' | 'anon' | 'service_role' = 'authenticated') {
  return asRole(role, owner, (db: PoolClient) => db.query(sql, params).then(r => ({ rows: r.rowCount, code: null }), (e: { code?: string }) => ({ rows: 0, code: e.code ?? 'error' })))
}

const INSERT = `INSERT INTO automations (publisher_id, client_workspace_id, name, schedule_type, schedule_time) VALUES ($1, $2, 'a', 'daily', '09:00')`

async function seed() {
  return asAdmin(async (db) => {
    const owner = await seedUser(db)
    const workspace = await seedWorkspace(db, owner)
    const { rows } = await db.query<{ id: string }>(`${INSERT} RETURNING id`, [owner, workspace])
    return { owner, workspace, id: rows[0].id }
  })
}

describe('automations are written by the server only', () => {
  it('refuses the owner writing any column, and an insert', async () => {
    const { owner, workspace, id } = await seed()
    const columns = await asAdmin((db) => db.query<{ c: string }>(
      `SELECT attname AS c FROM pg_attribute WHERE attrelid = 'public.automations'::regclass AND attnum > 0 AND NOT attisdropped`,
    ).then(r => r.rows.map(row => row.c)))
    expect(columns).toEqual(expect.arrayContaining(['status', 'confirmed_run_cents', 'last_run_at', 'publisher_id', 'client_workspace_id', 'output_type', 'selection_criteria']))
    for (const role of ['authenticated', 'anon'] as const) {
      for (const column of columns) {
        expect([column, await write(owner, `UPDATE automations SET "${column}" = "${column}" WHERE id = $1`, [id], role)]).toEqual([column, { rows: 0, code: '42501' }])
      }
      expect(await write(owner, INSERT, [owner, workspace], role)).toEqual({ rows: 0, code: '42501' })
    }
  })

  it('keeps the owner reading and deleting only their own rows', async () => {
    const { owner, id } = await seed()
    const { owner: other } = await seed()
    expect(await write(owner, 'SELECT id FROM automations WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'SELECT id FROM automations WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
    expect(await write(owner, 'DELETE FROM automations WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'DELETE FROM automations WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
  })

  it('lets the server create, edit, pause, claim and delete', async () => {
    const { owner, workspace, id } = await seed()
    expect(await write(owner, INSERT, [owner, workspace], 'service_role')).toEqual({ rows: 1, code: null })
    for (const set of [`name = 'b'`, `status = 'paused'`, `last_run_at = now(), run_count = 1`, `confirmed_run_cents = 450`]) {
      expect(await write(owner, `UPDATE automations SET ${set} WHERE id = $1`, [id], 'service_role')).toEqual({ rows: 1, code: null })
    }
    expect(await write(owner, 'DELETE FROM automations WHERE id = $1', [id], 'service_role')).toEqual({ rows: 1, code: null })
  })

  it('still pauses a workspace\'s automations when its owner archives it', async () => {
    const { owner, workspace, id } = await seed()
    const status = await asRole('authenticated', owner, async (db) => {
      await db.query('UPDATE client_workspaces SET archived_at = now() WHERE id = $1', [workspace])
      return (await db.query<{ status: string }>('SELECT status FROM automations WHERE id = $1', [id])).rows
    })
    expect(status).toEqual([{ status: 'paused' }])
  })
})
