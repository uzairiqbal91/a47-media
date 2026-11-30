/**
 * ENG-2374: a signed-in person cannot write the cost, status, refund mark, task id or file paths of a
 * video or picture row, and a generation refund needs a recorded charge.
 */
import { randomUUID } from 'node:crypto'

import type { PoolClient } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'

import { asAdmin, asRole, closePool, seedUser } from './db'

afterAll(closePool)

type Table = 'ai_video_generations' | 'ai_image_generations'

async function seedPaidUser(): Promise<string> {
  return asAdmin(async (db) => {
    const id = await seedUser(db)
    await db.query(
      `INSERT INTO credits (publisher_id, balance) VALUES ($1, 500)
       ON CONFLICT (publisher_id) DO UPDATE SET balance = 500`,
      [id],
    )
    return id
  })
}

async function seedRow(table: Table, publisherId: string, cost = 0, id = randomUUID(), mediaRequestId: string | null = null): Promise<string> {
  await asAdmin((db) => table === 'ai_video_generations'
    ? db.query(
      `INSERT INTO ai_video_generations (id, publisher_id, prompt, model, credit_cost, media_request_id) VALUES ($1, $2, 'p', 'seedance-2-0', $3, $4)`,
      [id, publisherId, cost, mediaRequestId],
    )
    : db.query(`INSERT INTO ai_image_generations (id, publisher_id, prompt, media_request_id) VALUES ($1, $2, 'p', $3)`, [id, publisherId, mediaRequestId]))
  return id
}

async function write(owner: string, sql: string, params: unknown[], role: 'authenticated' | 'anon' | 'service_role' = 'authenticated') {
  return asRole(role, owner, (db: PoolClient) => db.query(sql, params).then(r => ({ rows: r.rowCount, code: null }), (e: { code?: string }) => ({ rows: 0, code: e.code ?? 'error' })))
}

const LOCKED: Record<Table, Array<[string, unknown]>> = {
  ai_video_generations: [
    ['status', 'completed'], ['provider', 'kling'], ['credit_cost', 99999], ['credits_refunded', false],
    ['external_task_id', 'task'], ['storage_path', 'x/y.mp4'], ['storage_provider', 'tos'], ['options', '{}'],
    ['video_url', 'https://x.test/a.mp4'], ['provider_video_url', 'https://x.test/a.mp4'], ['model', 'kling-3-0'],
    ['media_request_id', randomUUID()], ['client_workspace_id', null], ['account_index', 1], ['parent_video_id', null],
    ['fallback_stage', 2], ['prompt', 'q'], ['created_at', '2020-01-01'],
  ],
  ai_image_generations: [
    ['status', 'pending'], ['credits_refunded', false], ['storage_path', 'x/y.png'], ['image_url', 'https://x.test/a.png'],
    ['model', 'gpt-image-2'], ['quality', 'high'], ['media_request_id', null], ['prompt', 'q'], ['created_at', '2020-01-01'],
    ['publisher_id', randomUUID()],
  ],
}

describe.each(Object.keys(LOCKED) as Table[])('%s is written by the server only', (table) => {
  it.each(LOCKED[table])('refuses the owner writing %s', async (column, value) => {
    const owner = await seedPaidUser()
    const id = await seedRow(table, owner)
    for (const role of ['authenticated', 'anon'] as const) {
      expect(await write(owner, `UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [id, value], role)).toEqual({ rows: 0, code: '42501' })
    }
  })

  it('refuses an owner insert, and lets the service role insert and update', async () => {
    const owner = await seedPaidUser()
    const columns = '(publisher_id, prompt, model)'
    const values = table === 'ai_video_generations' ? `($1, 'p', 'seedance-2-0')` : `($1, 'p', 'seedream-5-0-260128')`
    for (const role of ['authenticated', 'anon'] as const) {
      expect(await write(owner, `INSERT INTO ${table} ${columns} VALUES ${values}`, [owner], role)).toEqual({ rows: 0, code: '42501' })
    }
    expect(await write(owner, `INSERT INTO ${table} ${columns} VALUES ${values}`, [owner], 'service_role')).toEqual({ rows: 1, code: null })
    const id = await seedRow(table, owner)
    expect(await write(owner, `UPDATE ${table} SET status = 'failed' WHERE id = $1`, [id], 'service_role')).toEqual({ rows: 1, code: null })
  })

  it('leaves user roles no write privilege but DELETE', async () => {
    const { rows } = await asAdmin((db) => db.query<{ role: string; privilege: string }>(
      `SELECT r AS role, p AS privilege FROM unnest(ARRAY['anon', 'authenticated']) r,
         unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES']) p
       WHERE has_table_privilege(r, 'public.' || $1, p) ORDER BY 1, 2`,
      [table],
    ))
    expect(rows.filter(row => !['DELETE', 'TRUNCATE'].includes(row.privilege))).toEqual([])
  })

  it('keeps the owner reading and deleting only their own rows', async () => {
    const owner = await seedPaidUser()
    const other = await seedPaidUser()
    const id = await seedRow(table, owner)
    expect(await write(owner, `SELECT id FROM ${table} WHERE id = $1`, [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, `SELECT id FROM ${table} WHERE id = $1`, [id])).toEqual({ rows: 0, code: null })
    expect(await write(owner, `DELETE FROM ${table} WHERE id = $1`, [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, `DELETE FROM ${table} WHERE id = $1`, [id])).toEqual({ rows: 0, code: null })
  })
})

describe('the picture delete still works with a person\'s session', () => {
  it('lets the owner hide a picture and clean its references, and nobody else', async () => {
    const owner = await seedPaidUser()
    const other = await seedPaidUser()
    const id = await seedRow('ai_image_generations', owner)
    expect(await write(owner, 'UPDATE ai_image_generations SET deleted_at = now() WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(owner, 'UPDATE ai_image_generations SET reference_image_url = NULL WHERE id = $1', [id])).toEqual({ rows: 1, code: null })
    expect(await write(other, 'UPDATE ai_image_generations SET deleted_at = now() WHERE id = $1', [id])).toEqual({ rows: 0, code: null })
    expect(await write(owner, `UPDATE ai_image_generations SET deleted_at = now(), status = 'pending' WHERE id = $1`, [id])).toEqual({ rows: 0, code: '42501' })
  })
})

describe('a deleted parent video still clears its children', () => {
  it('runs ON DELETE SET NULL as the table owner', async () => {
    const owner = await seedPaidUser()
    const parent = await seedRow('ai_video_generations', owner)
    const child = await seedRow('ai_video_generations', owner)
    await asAdmin((db) => db.query('UPDATE ai_video_generations SET parent_video_id = $2 WHERE id = $1', [child, parent]))
    const left = await asRole('authenticated', owner, async (db) => {
      await db.query('DELETE FROM ai_video_generations WHERE id = $1', [parent])
      return (await db.query<{ parent_video_id: string | null }>('SELECT parent_video_id FROM ai_video_generations WHERE id = $1', [child])).rows
    })
    expect(left).toEqual([{ parent_video_id: null }])
  })
})

describe('a generation refund needs a recorded charge', () => {
  const balance = (db: PoolClient, id: string) =>
    db.query<{ balance: number }>('SELECT balance FROM credits WHERE publisher_id = $1', [id]).then(r => r.rows[0].balance)

  async function charge(db: PoolClient, owner: string, amount: number, by: { dedupe?: string; request?: string }) {
    await db.query('SELECT deduct_credits($1, $2, $3, NULL, $4, $5)', [owner, amount, 'charge', by.dedupe ?? null, by.request ?? null])
  }

  async function seedRequest(owner: string): Promise<string> {
    const { rows } = await asAdmin((db) => db.query<{ id: string }>(
      `INSERT INTO media_generation_requests (publisher_id, kind, prompt, settings) VALUES ($1, 'video', 'x', '{}') RETURNING id`,
      [owner],
    ))
    return rows[0].id
  }

  const refundVideo = 'SELECT refund_credits($1, $2, $3, NULL, $4)'
  const refundImage = 'SELECT refund_image_credits($1, $2, $3, $4)'

  it.each([
    ['ai_video_generations' as const, refundVideo],
    ['ai_image_generations' as const, refundImage],
  ])('refuses %s with no charge, moves nothing and leaves the row unrefunded', async (table, sql) => {
    const owner = await seedPaidUser()
    const id = await seedRow(table, owner, 99999)
    const outcome = await asRole('service_role', null, async (db) => {
      await db.query('SAVEPOINT s')
      const message = await db.query(sql, [owner, 300, 'x', id]).then(() => null, (e: Error) => e.message)
      await db.query('ROLLBACK TO SAVEPOINT s')
      const row = await db.query<{ credits_refunded: boolean }>(`SELECT credits_refunded FROM ${table} WHERE id = $1`, [id])
      return { message, refunded: row.rows[0].credits_refunded, balance: await balance(db, owner) }
    })
    expect(outcome.message).toContain('No recorded charge')
    expect(outcome).toMatchObject({ refunded: false, balance: 500 })
  })

  it.each([
    ['ai_video_generations' as const, refundVideo, 'the media request'],
    ['ai_image_generations' as const, refundImage, 'the media request'],
    ['ai_video_generations' as const, refundVideo, 'the row id'],
    ['ai_image_generations' as const, refundImage, 'the row id'],
  ])('refunds %s (%#) charged under %s once, never above the charge', async (table, sql, by) => {
    const owner = await seedPaidUser()
    const request = by === 'the media request' ? await seedRequest(owner) : null
    const id = await seedRow(table, owner, 60, randomUUID(), request)
    const result = await asRole('service_role', null, async (db) => {
      await charge(db, owner, 60, request ? { request } : { dedupe: id })
      const charged = await balance(db, owner)
      // A row whose cost says more than was charged gets back only the charge.
      await db.query(sql, [owner, 300, 'x', id])
      const again = await db.query<Record<string, number>>(sql, [owner, 300, 'x', id])
      return { charged, after: await balance(db, owner), again: Object.values(again.rows[0])[0] }
    })
    expect(result).toEqual({ charged: 440, after: 500, again: -1 })
  })

  it.each([
    ['refunds a cost the ledger covers', 60, null, 500],
    ['refuses a cost above what the ledger holds', 300, 'No recorded charge', 440],
  ])('a charge on the ledger only: %s', async (_label, cost, error, balanceAfter) => {
    const owner = await seedPaidUser()
    const id = await seedRow('ai_video_generations', owner, cost)
    const result = await asRole('service_role', null, async (db) => {
      await charge(db, owner, 60, { dedupe: id })
      await db.query('RESET ROLE')
      await db.query('DELETE FROM usage_charges WHERE publisher_id = $1', [owner])
      await db.query('SET LOCAL ROLE service_role')
      await db.query('SAVEPOINT s')
      const message = await db.query(refundVideo, [owner, cost, 'x', id]).then(() => null, (e: Error) => e.message)
      if (message) await db.query('ROLLBACK TO SAVEPOINT s')
      return { message, after: await balance(db, owner) }
    })
    if (error) expect(result.message).toContain(error)
    else expect(result.message).toBeNull()
    expect(result.after).toBe(balanceAfter)
  })

  it('refunds each failed picture of one batch charge on its own row, once, never above the charge (ENG-2487)', async () => {
    const owner = await seedPaidUser()
    const { rows } = await asAdmin((db) => db.query<{ id: string }>(
      `INSERT INTO media_generation_requests (publisher_id, kind, prompt, settings) VALUES ($1, 'image', 'x', '{}') RETURNING id`,
      [owner],
    ))
    const request = rows[0].id
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    for (const id of ids) await seedRow('ai_image_generations', owner, 0, id, request)
    const result = await asRole('service_role', null, async (db) => {
      // The route charges the whole batch once, under the media request.
      await charge(db, owner, 3 * 23, { request })
      const charged = await balance(db, owner)
      const firsts: number[] = []
      for (const id of ids) {
        const r = await db.query<{ refund_image_credits: number }>(refundImage, [owner, 23, 'failed', id])
        firsts.push(r.rows[0].refund_image_credits)
      }
      const again = await db.query<{ refund_image_credits: number }>(refundImage, [owner, 23, 'failed', ids[0]])
      const flags = await db.query<{ n: string }>(
        'SELECT count(*) AS n FROM ai_image_generations WHERE id = ANY($1) AND credits_refunded', [ids])
      return {
        charged,
        after: await balance(db, owner),
        again: again.rows[0].refund_image_credits,
        refundedRows: Number(flags.rows[0].n),
        allApplied: firsts.every((value) => value >= 0),
      }
    })
    expect(result).toEqual({ charged: 500 - 69, after: 500, again: -1, refundedRows: 3, allApplied: true })
  })

  it('does not count another account\'s charge, and leaves refunds with no row id alone', async () => {
    const owner = await seedPaidUser()
    const other = await seedPaidUser()
    const id = await seedRow('ai_video_generations', owner, 60)
    const result = await asRole('service_role', null, async (db) => {
      await charge(db, other, 60, { dedupe: id })
      await db.query('SAVEPOINT s')
      const message = await db.query(refundVideo, [owner, 60, 'x', id]).then(() => null, (e: Error) => e.message)
      await db.query('ROLLBACK TO SAVEPOINT s')
      const hold = randomUUID()
      await charge(db, owner, 40, { dedupe: hold })
      await db.query('SELECT refund_credits($1, 40, $2, NULL, NULL, NULL, $3)', [owner, 'hold', `dd:${hold}`])
      return { message, after: await balance(db, owner) }
    })
    expect(result.message).toContain('No recorded charge')
    expect(result.after).toBe(500)
  })
})
