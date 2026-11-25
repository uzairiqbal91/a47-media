/** ENG-2382: a signed-in person cannot add or change a social connection row; the server still can. */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser, seedWorkspace } from './db'

afterAll(closePool)

async function write(owner: string, sql: string, params: unknown[], role: 'authenticated' | 'anon' | 'service_role' = 'authenticated') {
  return asRole(role, owner, (db: PoolClient) => db.query(sql, params).then(r => ({ rows: r.rowCount, code: null }), (e: { code?: string }) => ({ rows: 0, code: e.code ?? 'error' })))
}

const INSERT = `INSERT INTO social_connections (publisher_id, client_workspace_id, platform, connected, postforme_account_id) VALUES ($1, $2, 'x', true, 'acct')`

async function seed() {
  return asAdmin(async (db) => {
    const owner = await seedUser(db)
    const workspace = await seedWorkspace(db, owner)
    const { rows } = await db.query<{ id: string }>(`${INSERT} RETURNING id`, [owner, workspace])
    return { owner, workspace, id: rows[0].id }
  })
}

describe('social connections are written by the server only', () => {
  it('refuses the owner writing any column, and an insert into any workspace', async () => {
    const { owner, id } = await seed()
    const { workspace: theirs } = await seed()
    const columns = await asAdmin((db) => db.query<{ c: string }>(
      `SELECT attname AS c FROM pg_attribute WHERE attrelid = 'public.social_connections'::regclass AND attnum > 0 AND NOT attisdropped`,
    ).then(r => r.rows.map(row => row.c)))
    expect(columns).toEqual(expect.arrayContaining(['client_workspace_id', 'postforme_account_id', 'publisher_id', 'connected']))
    for (const role of ['authenticated', 'anon'] as const) {
      for (const column of columns) {
        expect([column, await write(owner, `UPDATE social_connections SET "${column}" = "${column}" WHERE id = $1`, [id], role)]).toEqual([column, { rows: 0, code: '42501' }])
      }
      expect(await write(owner, INSERT, [owner, theirs], role)).toEqual({ rows: 0, code: '42501' })
      expect(await write(owner, INSERT, [owner, null], role)).toEqual({ rows: 0, code: '42501' })
    }
  })

  it('keeps the owner reading and deleting only their own rows', async () => {
    const { owner, id } = await seed()
    const { owner: other } = await seed()
    expect(await write(owner, 'SELECT platform, connected, connected_at, platform_username FROM social_connections WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'SELECT id FROM social_connections WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
    expect(await write(other, 'DELETE FROM social_connections WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
    expect(await write(owner, 'DELETE FROM social_connections WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
  })

  it('lets the server connect, reconnect and disconnect', async () => {
    const { owner, workspace, id } = await seed()
    expect(await write(owner, `${INSERT} ON CONFLICT (publisher_id, client_workspace_id, platform) DO UPDATE SET connected = true`, [owner, workspace], 'service_role')).toEqual({ rows: 1, code: null })
    expect(await write(owner, INSERT, [owner, null], 'service_role')).toEqual({ rows: 1, code: null })
    expect(await write(owner, 'UPDATE social_connections SET connected = false, connected_at = NULL, postforme_account_id = NULL WHERE id = $1', [id], 'service_role')).toEqual({ rows: 1, code: null })
  })
})
