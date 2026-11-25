/** ENG-2368: a signed-in person cannot add or change an API key row; the server still can. */
import { randomUUID } from 'node:crypto'

import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser } from './db'

afterAll(closePool)

async function write(owner: string, sql: string, params: unknown[], role: 'authenticated' | 'anon' | 'service_role' = 'authenticated') {
  return asRole(role, owner, (db: PoolClient) => db.query(sql, params).then(r => ({ rows: r.rowCount, code: null }), (e: { code?: string }) => ({ rows: 0, code: e.code ?? 'error' })))
}

const INSERT = `INSERT INTO api_keys (publisher_id, name, prefix, key_hash, scopes) VALUES ($1, 'k', 'a47_live_x', $2, ARRAY['media:read', 'media:write'])`

async function seed(revoked = false) {
  return asAdmin(async (db) => {
    const owner = await seedUser(db)
    const hash = randomUUID()
    const { rows } = await db.query<{ id: string }>(`${INSERT} RETURNING id`, [owner, hash])
    if (revoked) await db.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1', [rows[0].id])
    return { owner, hash, id: rows[0].id }
  })
}

describe('API keys are written by the server only', () => {
  it('refuses the owner writing any column, and an insert', async () => {
    const { owner, id } = await seed()
    const columns = await asAdmin((db) => db.query<{ c: string }>(
      `SELECT attname AS c FROM pg_attribute WHERE attrelid = 'public.api_keys'::regclass AND attnum > 0 AND NOT attisdropped`,
    ).then(r => r.rows.map(row => row.c)))
    expect(columns).toEqual(expect.arrayContaining(['scopes', 'key_hash', 'revoked_at', 'publisher_id']))
    for (const role of ['authenticated', 'anon'] as const) {
      for (const column of columns) {
        expect([column, await write(owner, `UPDATE api_keys SET "${column}" = "${column}" WHERE id = $1`, [id], role)]).toEqual([column, { rows: 0, code: '42501' }])
      }
      expect(await write(owner, INSERT, [owner, randomUUID()], role)).toEqual({ rows: 0, code: '42501' })
    }
  })

  it('refuses un-revoking a key', async () => {
    const { owner, id } = await seed(true)
    expect(await write(owner, 'UPDATE api_keys SET revoked_at = NULL WHERE id = $1', [id])).toEqual({ rows: 0, code: '42501' })
  })

  it('keeps the owner reading and deleting only their own keys', async () => {
    const { owner, id } = await seed()
    const { owner: other } = await seed()
    expect(await write(owner, 'SELECT id FROM api_keys WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'SELECT id FROM api_keys WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
    expect(await write(owner, 'DELETE FROM api_keys WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'DELETE FROM api_keys WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
  })

  it('lets the server make, use and revoke a key', async () => {
    const { owner, hash, id } = await seed()
    expect(await write(owner, INSERT, [owner, randomUUID()], 'service_role')).toEqual({ rows: 1, code: null })
    const used = await asRole('service_role', null, async (db) => {
      await db.query('SELECT touch_api_key_last_used($1)', [hash])
      await db.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND publisher_id = $2', [id, owner])
      return (await db.query<{ used: boolean; revoked: boolean }>('SELECT last_used_at IS NOT NULL AS used, revoked_at IS NOT NULL AS revoked FROM api_keys WHERE id = $1', [id])).rows[0]
    })
    expect(used).toEqual({ used: true, revoked: true })
    expect(await write(owner, 'SELECT touch_api_key_last_used($1)', [hash])).toEqual({ rows: 0, code: '42501' })
  })
})
