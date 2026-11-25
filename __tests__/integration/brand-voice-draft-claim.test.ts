/**
 * ENG-2115, ENG-2384 — `claim_brand_voice_draft` against a real Postgres. A brand gets 5 claimed draft attempts
 * per 24 hours; a person gets 5 for each live brand they made in chat (5 brands at most), so archiving a brand
 * and adding it again gives none. Only the service role may call it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { BRAND_LIMIT } from '@/lib/mcp/add-brand'
import { FREE_DRAFTS_PER_DAY } from '@/lib/mcp/brand-voice-self-serve'
import { asAdmin, closePool, getPool, seedUser, seedWorkspace } from './db'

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

/** A brand as `add_brand` makes it for a customer. */
async function seedBrand(db: PoolClient, owner: string, name = 'Brand'): Promise<string> {
  const id = await seedWorkspace(db, owner, name)
  await db.query(`UPDATE client_workspaces SET origin = 'chat' WHERE id = $1`, [id])
  return id
}

async function archive(db: PoolClient, brand: string): Promise<void> {
  await db.query('UPDATE client_workspaces SET archived_at = now() WHERE id = $1', [brand])
}

async function claim(db: PoolClient, workspaceId: string, userId: string, limit = FREE_DRAFTS_PER_DAY): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>(
    'SELECT public.claim_brand_voice_draft($1, $2, $3) AS ok',
    [workspaceId, userId, limit],
  )
  return rows[0].ok
}

/** How many of `tries` claims passed. */
async function claims(db: PoolClient, brand: string, user: string, tries = FREE_DRAFTS_PER_DAY + 1): Promise<number> {
  let passed = 0
  for (let i = 0; i < tries; i++) if (await claim(db, brand, user)) passed += 1
  return passed
}

describe('claim_brand_voice_draft, per brand (ENG-2115)', () => {
  it('allows 5 attempts a day per brand, then refuses; another live brand has its own 5', async () => {
    const results = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const brand = await seedBrand(db, user, 'Brand')
      const other = await seedBrand(db, user, 'Other')
      const first = []
      for (let i = 0; i < 6; i++) first.push(await claim(db, brand, user))
      return { first, other: await claims(db, other, user) }
    })
    expect(results.first).toEqual([true, true, true, true, true, false])
    expect(results.other).toBe(5)
  })

  it('an attempt older than 24 hours no longer counts', async () => {
    const ok = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const brand = await seedBrand(db, user)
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

describe('claim_brand_voice_draft, per person (ENG-2384)', () => {
  it('archiving a brand and adding it again gives no more drafts', async () => {
    const passed = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      let total = 0
      for (let i = 0; i < 3; i++) {
        const brand = await seedBrand(db, user, 'Kettle')
        total += await claims(db, brand, user)
        await archive(db, brand)
      }
      return total
    })
    expect(passed).toBe(FREE_DRAFTS_PER_DAY)
  })

  it('drafts left before archiving are still there after', async () => {
    const passed = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const first = await seedBrand(db, user, 'Typo')
      const used = await claims(db, first, user, 2)
      await archive(db, first)
      return used + await claims(db, await seedBrand(db, user, 'Right'), user)
    })
    expect(passed).toBe(FREE_DRAFTS_PER_DAY)
  })

  it('every live brand has its own 5 drafts, up to the brand limit, and a full set cannot be swapped for more', async () => {
    const { all, swapped } = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const brands: string[] = []
      for (let i = 0; i < BRAND_LIMIT; i++) brands.push(await seedBrand(db, user, `Brand ${i}`))
      let total = 0
      for (const brand of brands) total += await claims(db, brand, user)
      await archive(db, brands[0])
      return { all: total, swapped: await claims(db, await seedBrand(db, user, 'Brand 0'), user) }
    })
    expect(all).toBe(BRAND_LIMIT * FREE_DRAFTS_PER_DAY)
    expect(swapped).toBe(0)
  })

  it('an account with more live brands than the limit still stops at the limit', async () => {
    const total = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      let passed = 0
      for (let i = 0; i < BRAND_LIMIT + 2; i++) passed += await claims(db, await seedBrand(db, user, `Brand ${i}`), user)
      return passed
    })
    expect(total).toBe(BRAND_LIMIT * FREE_DRAFTS_PER_DAY)
  })

  it('workspaces that are not brands made in chat add nothing, and one person never uses up another person\'s', async () => {
    const result = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const other = await seedUser(db)
      await seedWorkspace(db, user, 'Agency')
      const personal = await seedBrand(db, user, 'Personal')
      await db.query('UPDATE client_workspaces SET is_personal = true WHERE id = $1', [personal])
      const old = await seedBrand(db, user, 'Old')
      const mine = await claims(db, old, user)
      await archive(db, old)
      return { mine, again: await claims(db, await seedBrand(db, user, 'New'), user), theirs: await claims(db, await seedBrand(db, other, 'Theirs'), other) }
    })
    expect(result).toEqual({ mine: 5, again: 0, theirs: 5 })
  })

  it('two live brands, 5 used on A, A archived: B waits, though it never had a draft (Andre decides this rule)', async () => {
    const result = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const a = await seedBrand(db, user, 'A')
      const b = await seedBrand(db, user, 'B')
      const usedOnA = await claims(db, a, user)
      await archive(db, a)
      const onB = await claim(db, b, user)
      await db.query(`UPDATE brand_voice_draft_attempts SET created_at = now() - interval '25 hours' WHERE publisher_id = $1`, [user])
      return { usedOnA, onB, aDayLater: await claims(db, b, user) }
    })
    expect(result).toEqual({ usedOnA: 5, onB: false, aDayLater: 5 })
  })

  it.each([
    ['archived while the call was running', async (db: PoolClient, mine: string) => { await archive(db, mine); return mine }],
    ['another person\'s', async (db: PoolClient) => seedBrand(db, await seedUser(db), 'Theirs')],
    ['not made in chat', async (db: PoolClient, _mine: string, user: string) => seedWorkspace(db, user, 'Agency')],
  ])('a brand that is %s claims nothing, even with another live brand', async (_name, pick) => {
    const result = await inRolledBackTxn(async (db) => {
      const user = await seedUser(db)
      const mine = await seedBrand(db, user, 'Mine')
      const other = await seedBrand(db, user, 'Other')
      const brand = await pick(db, mine, user)
      await db.query('SAVEPOINT before_claim')
      const error = await claim(db, brand, user).then(() => null, (e: Error) => e.message)
      await db.query('ROLLBACK TO SAVEPOINT before_claim')
      return { error, other: await claim(db, other, user) }
    })
    expect(result).toEqual({ error: 'brand_not_claimable', other: true })
  })

  it('two calls at once on two brands cannot both take the last draft', async () => {
    // Committed data, so two connections see it; removed at the end. One draft each: 2 live brands = 2 drafts, and
    // the archived brand used one, so exactly one is left.
    const { user, brands } = await asAdmin(async (db) => {
      const owner = await seedUser(db)
      const old = await seedBrand(db, owner, 'Old')
      if (!(await claim(db, old, owner, 1))) throw new Error('the first draft should pass')
      await archive(db, old)
      return { user: owner, brands: [old, await seedBrand(db, owner, 'B'), await seedBrand(db, owner, 'C')] }
    })
    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      for (const db of [first, second]) await db.query('BEGIN; SET LOCAL ROLE service_role')
      expect(await claim(first, brands[1], user, 1)).toBe(true)
      // The second call waits for the first to finish, even though it is on another brand.
      let answered = false
      const waiting = claim(second, brands[2], user, 1).then((ok) => { answered = true; return ok })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(answered).toBe(false)
      await first.query('COMMIT')
      expect(await waiting).toBe(false)
      await second.query('COMMIT')
    } finally {
      for (const db of [first, second]) {
        await db.query('ROLLBACK').catch(() => {})
        db.release()
      }
      await asAdmin(async (db) => {
        await db.query('DELETE FROM client_workspaces WHERE id = ANY($1)', [brands])
      })
    }
  })

  it('the migration runs twice, and its rollback puts the old count back', async () => {
    const sql = (file: string) => readFileSync(join(process.cwd(), file), 'utf8').replace(/^(BEGIN|COMMIT);$/gm, '')
    const migration = sql('supabase/migrations/20261125_06_brand_voice_drafts_per_person.sql')
    const rollback = sql('supabase/prepared/ROLLBACK_20261125_06_brand_voice_drafts_per_person.sql')
    const result = await inRolledBackTxn(async (db) => {
      const swap = async () => {
        const user = await seedUser(db)
        const brand = await seedBrand(db, user, 'Swap')
        await claims(db, brand, user)
        await archive(db, brand)
        return claims(db, await seedBrand(db, user, 'Swap'), user)
      }
      await db.query(migration)
      await db.query(migration)
      const on = await swap()
      await db.query(rollback)
      await db.query(rollback)
      const off = await swap()
      const { rows } = await db.query<{ ok: boolean }>(
        `SELECT has_function_privilege('authenticated', 'public.claim_brand_voice_draft(uuid,uuid,integer)', 'EXECUTE') AS ok`,
      )
      return { on, off, authenticated: rows[0].ok }
    })
    expect(result).toEqual({ on: 0, off: 5, authenticated: false })
  })
})
