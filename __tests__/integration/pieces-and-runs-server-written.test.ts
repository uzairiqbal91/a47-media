/** ENG-2383: a signed-in person cannot write a piece or a run, except which version of their own is current. */
import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedRun, seedUser, seedWorkspace } from './db'

afterAll(closePool)

async function write(owner: string, sql: string, params: unknown[], role: 'authenticated' | 'anon' | 'service_role' = 'authenticated') {
  return asRole(role, owner, (db: PoolClient) => db.query(sql, params).then(r => ({ rows: r.rowCount, code: null }), (e: { code?: string }) => ({ rows: 0, code: e.code ?? 'error' })))
}

const PIECE = `INSERT INTO content_outputs (run_id, content, version_number, is_current, status) VALUES ($1, '"x"'::jsonb, $2, $3, 'final')`

async function seed() {
  return asAdmin(async (db) => {
    const owner = await seedUser(db)
    const { runId } = await seedRun(db, owner)
    const first = await db.query<{ id: string }>(`${PIECE} RETURNING id`, [runId, 1, true])
    const second = await db.query<{ id: string }>(`${PIECE} RETURNING id`, [runId, 2, false])
    const { rows } = await db.query<{ format_spec_id: string }>('SELECT format_spec_id FROM runs WHERE id = $1', [runId])
    return { owner, runId, formatSpecId: rows[0].format_spec_id, first: first.rows[0].id, second: second.rows[0].id }
  })
}

async function columnsOf(table: string) {
  return asAdmin((db) => db.query<{ c: string }>(
    `SELECT attname AS c FROM pg_attribute WHERE attrelid = ('public.' || $1)::regclass AND attnum > 0 AND NOT attisdropped`,
    [table],
  ).then(r => r.rows.map(row => row.c)))
}

describe('pieces and runs are written by the server only', () => {
  it('refuses the owner writing any piece column but is_current, and an insert', async () => {
    const { owner, runId, first } = await seed()
    const columns = await columnsOf('content_outputs')
    expect(columns).toEqual(expect.arrayContaining(['client_workspace_id', 'review_status', 'reviewed_by', 'reviewed_at', 'approval_note', 'content', 'video_url', 'generated_image_urls', 'run_id']))
    for (const role of ['authenticated', 'anon'] as const) {
      for (const column of columns) {
        const allowed = role === 'authenticated' && column === 'is_current'
        expect([role, column, await write(owner, `UPDATE content_outputs SET "${column}" = "${column}" WHERE id = $1`, [first], role)])
          .toEqual([role, column, allowed ? { rows: 1, code: null } : { rows: 0, code: '42501' }])
      }
      expect(await write(owner, PIECE, [runId, 3, false], role)).toEqual({ rows: 0, code: '42501' })
    }
    expect(await write(owner, `UPDATE content_outputs SET is_current = true, review_status = 'approved' WHERE id = $1`, [first])).toEqual({ rows: 0, code: '42501' })
  })

  it('refuses the owner writing any run column, and an insert with a storyboard', async () => {
    const { owner, runId, formatSpecId } = await seed()
    for (const role of ['authenticated', 'anon'] as const) {
      for (const column of await columnsOf('runs')) {
        expect([column, await write(owner, `UPDATE runs SET "${column}" = "${column}" WHERE id = $1`, [runId], role)]).toEqual([column, { rows: 0, code: '42501' }])
      }
      expect(await write(owner, `INSERT INTO runs (publisher_id, format_spec_id, status, storyboard) VALUES ($1, $2, 'completed', '{"sections":[]}')`, [owner, formatSpecId], role)).toEqual({ rows: 0, code: '42501' })
    }
  })

  it('keeps "Make current" for the owner\'s own run only', async () => {
    const { owner, runId, second } = await seed()
    const { owner: other } = await seed()
    const current = await asRole('authenticated', owner, async (db) => {
      await db.query('UPDATE content_outputs SET is_current = false WHERE run_id = $1', [runId])
      await db.query('UPDATE content_outputs SET is_current = true WHERE run_id = $1 AND version_number = 2', [runId])
      return (await db.query<{ id: string }>('SELECT id FROM content_outputs WHERE run_id = $1 AND is_current', [runId])).rows
    })
    expect(current).toEqual([{ id: second }])
    expect(await write(other, 'UPDATE content_outputs SET is_current = false WHERE run_id = $1', [runId])).toEqual({ rows: 0, code: null })
  })

  it('keeps reading both and deleting one\'s own run', async () => {
    const { owner, runId, first } = await seed()
    const { owner: other } = await seed()
    expect(await write(owner, 'SELECT id FROM content_outputs WHERE id = $1', [first])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'SELECT id FROM content_outputs WHERE id = $1', [first])).toEqual({ rows: 0, code: null })
    expect(await write(other, 'DELETE FROM runs WHERE id = $1', [runId])).toEqual({ rows: 0, code: null })
    expect(await write(owner, 'DELETE FROM runs WHERE id = $1', [runId])).toEqual({ rows: 1, code: null })
  })

  it('lets the server make, approve, file and edit', async () => {
    const { owner, runId, formatSpecId, first } = await seed()
    const workspace = await asAdmin((db) => seedWorkspace(db, owner))
    expect(await write(owner, `INSERT INTO runs (publisher_id, format_spec_id, status, client_workspace_id, storyboard) VALUES ($1, $2, 'completed', $3, '{"sections":[]}')`, [owner, formatSpecId, workspace], 'service_role')).toEqual({ rows: 1, code: null })
    expect(await write(owner, PIECE, [runId, 3, false], 'service_role')).toEqual({ rows: 1, code: null })
    expect(await write(owner, `UPDATE content_outputs SET review_status = 'approved', reviewed_by = $2, client_workspace_id = $3 WHERE id = $1`, [first, owner, workspace], 'service_role')).toEqual({ rows: 1, code: null })
    expect(await write(owner, `UPDATE runs SET storyboard = '{"sections":[]}', metadata = '{"a":1}' WHERE id = $1`, [runId], 'service_role')).toEqual({ rows: 1, code: null })
  })
})
