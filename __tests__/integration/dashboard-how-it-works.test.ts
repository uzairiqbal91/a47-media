import { describe, expect, it } from 'vitest'
import { asAdmin, asRole } from './db'

describe('dashboard guide account preference', () => {
  it('starts unseen and lets only the owner read and dismiss without changing signup onboarding', async () => {
    const { owner, other } = await asAdmin(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        'INSERT INTO auth.users (email) VALUES ($1), ($2) RETURNING id',
        [`guide-${crypto.randomUUID()}@test.local`, `guide-${crypto.randomUUID()}@test.local`],
      )
      const ids = rows.map((row) => row.id)
      await db.query('INSERT INTO publishers (id) SELECT unnest($1::uuid[])', [ids])
      return { owner: ids[0], other: ids[1] }
    })
    await asRole('authenticated', owner, async (db) => {
      const before = await db.query('SELECT dashboard_how_it_works_dismissed_at, creator_onboarding_completed_at FROM publishers WHERE id = $1', [owner])
      expect(before.rows[0].dashboard_how_it_works_dismissed_at).toBeNull()
      const result = await db.query("UPDATE publishers SET dashboard_how_it_works_dismissed_at = '2026-10-26T00:00:00Z' WHERE id = $1 AND dashboard_how_it_works_dismissed_at IS NULL RETURNING creator_onboarding_completed_at", [owner])
      expect(result.rowCount).toBe(1)
      expect(result.rows[0].creator_onboarding_completed_at).toEqual(before.rows[0].creator_onboarding_completed_at)
      const repeated = await db.query('UPDATE publishers SET dashboard_how_it_works_dismissed_at = now() WHERE id = $1 AND dashboard_how_it_works_dismissed_at IS NULL RETURNING id', [owner])
      expect(repeated.rowCount).toBe(0)
    })
    for (const [role, actor] of [['authenticated', other], ['anon', null]] as const) {
      await asRole(role, actor, async (db) => {
        expect((await db.query('SELECT dashboard_how_it_works_dismissed_at FROM publishers WHERE id = $1', [owner])).rowCount).toBe(0)
        expect((await db.query('UPDATE publishers SET dashboard_how_it_works_dismissed_at = now() WHERE id = $1 RETURNING id', [owner])).rowCount).toBe(0)
      })
    }
  })
})
