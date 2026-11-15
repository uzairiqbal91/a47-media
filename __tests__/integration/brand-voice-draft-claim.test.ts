/**
 * ENG-2115 — `claim_brand_voice_draft` against a real Postgres: a brand gets 5 claimed draft
 * attempts per 24 hours, counted per brand, and only the service role may call it.
 */
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { asAdmin, closePool, seedUser, seedWorkspace } from './db'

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

async function claim(db: PoolClient, workspaceId: string, userId: string, limit = 5): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>(
    'SELECT public.claim_brand_voice_draft($1, $2, $3) AS ok',
    [workspaceId, userId, limit],
  )
  return rows[0].ok
}

describe('claim_brand_voice_draft (ENG-2115)', () => {
  it('allows 5 attempts a day per brand, then refuses; another brand has its own 5', async () => {
    const results = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const brand = await seedWorkspace(db, user, 'Brand')
      const other = await seedWorkspace(db, user, 'Other')
      const first = []
      for (let i = 0; i < 6; i++) first.push(await claim(db, brand, user))
      return { first, other: await claim(db, other, user) }
    })
    expect(results.first).toEqual([true, true, true, true, true, false])
    expect(results.other).toBe(true)
  })

  it('an attempt older than 24 hours no longer counts', async () => {
    const ok = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const brand = await seedWorkspace(db, user, 'Brand')
      for (let i = 0; i < 5; i++) await claim(db, brand, user)
      await db.query(`UPDATE brand_voice_draft_attempts SET created_at = now() - interval '25 hours' WHERE client_workspace_id = $1`, [brand])
      return claim(db, brand, user)
    })
    expect(ok).toBe(true)
  })

  it('is executable only by service_role', async () => {
    const grants = await asAdmin(async (db) => {
      const { rows } = await db.query<{ role: string; ok: boolean }>(
        `SELECT r AS role, has_function_privilege(r, 'public.claim_brand_voice_draft(uuid,uuid,integer)', 'EXECUTE') AS ok
           FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r`,
      )
      return Object.fromEntries(rows.map((row) => [row.role, row.ok]))
    })
    expect(grants).toEqual({ anon: false, authenticated: false, service_role: true })
  })
})
