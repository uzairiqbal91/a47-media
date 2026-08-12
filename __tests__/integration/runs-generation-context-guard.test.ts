/**
 * The generation inputs pinned onto a run are server-managed.
 *
 * Pipeline readers use `news_id`, `lens_version_id`, and `brand_context_cache` as trusted prompt
 * context through a service-role client. The owner can otherwise satisfy runs_update_own and point
 * an existing run at another valid row (or inject prompt text) directly through PostgREST.
 */
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  asAdmin,
  asRole,
  closePool,
  pgErrorCode,
  seedRun,
  seedUser,
  seedWorkspace,
} from './db'

afterAll(closePool)

async function seedGuardFixture(db: PoolClient) {
  const ownerId = await seedUser(db)
  const primary = await seedRun(db, ownerId)
  const alternate = await seedRun(db, ownerId)
  const workspaceId = await seedWorkspace(db, ownerId)
  const { rows: news } = await db.query<{ news_id: string }>(
    `INSERT INTO news (title, publisher_id) VALUES ('Guard probe', $1) RETURNING news_id`,
    [ownerId],
  )
  const { rows: run } = await db.query<{ format_spec_id: string }>(
    `SELECT format_spec_id FROM runs WHERE id = $1`,
    [primary.runId],
  )
  return {
    ownerId,
    runId: primary.runId,
    lensVersionId: alternate.lensVersionId,
    newsId: news[0].news_id,
    formatSpecId: run[0].format_spec_id,
    workspaceId,
  }
}

describe('runs generation context is server-managed', () => {
  it.each([
    ['news_id', (f: Awaited<ReturnType<typeof seedGuardFixture>>) => f.newsId],
    ['lens_version_id', (f: Awaited<ReturnType<typeof seedGuardFixture>>) => f.lensVersionId],
    ['brand_context_cache', () => 'FORGED EDITORIAL INSTRUCTION'],
  ])('rejects an owning authenticated user changing %s with 42501', async (column, value) => {
    const f = await asAdmin(seedGuardFixture)

    await expect(
      asRole('authenticated', f.ownerId, (db) =>
        db.query(`UPDATE runs SET ${column} = $1 WHERE id = $2`, [value(f), f.runId]),
      ),
    ).rejects.toSatisfy((err) => pgErrorCode(err) === '42501')
  })

  it.each(['news_id', 'lens_version_id', 'brand_context_cache'])(
    'also rejects clearing nullable %s, so NULL cannot bypass the guard',
    async (column) => {
      const f = await asAdmin(async (db) => {
        const fixture = await seedGuardFixture(db)
        const initial =
          column === 'news_id'
            ? fixture.newsId
            : column === 'lens_version_id'
              ? fixture.lensVersionId
              : 'APPROVED EDITORIAL GUIDELINE'
        await db.query(`UPDATE runs SET ${column} = $1 WHERE id = $2`, [initial, fixture.runId])
        return fixture
      })

      await expect(
        asRole('authenticated', f.ownerId, (db) =>
          db.query(`UPDATE runs SET ${column} = NULL WHERE id = $1`, [f.runId]),
        ),
      ).rejects.toSatisfy((err) => pgErrorCode(err) === '42501')
    },
  )

  it('lets the same owner update an ordinary run field, proving RLS reaches the row', async () => {
    const f = await asAdmin(seedGuardFixture)

    const result = await asRole('authenticated', f.ownerId, (db) =>
      db.query(`UPDATE runs SET selected_angle_index = 2 WHERE id = $1 RETURNING id`, [f.runId]),
    )

    expect(result.rowCount).toBe(1)
  })

  it.each([
    ['news_id', (f: Awaited<ReturnType<typeof seedGuardFixture>>) => f.newsId],
    ['lens_version_id', (f: Awaited<ReturnType<typeof seedGuardFixture>>) => f.lensVersionId],
    ['brand_context_cache', () => 'FORGED EDITORIAL INSTRUCTION'],
    ['client_workspace_id', (f: Awaited<ReturnType<typeof seedGuardFixture>>) => f.workspaceId],
    ['metadata', () => JSON.stringify({ forged: true })],
  ])('rejects forged %s on owner-created rows, not only later updates', async (column, value) => {
    const f = await asAdmin(seedGuardFixture)

    await expect(
      asRole('authenticated', f.ownerId, (db) =>
        db.query(
          `INSERT INTO runs (publisher_id, format_spec_id, ${column}) VALUES ($1, $2, $3)`,
          [f.ownerId, f.formatSpecId, value(f)],
        ),
      ),
    ).rejects.toSatisfy((err) => pgErrorCode(err) === '42501')
  })

  it('still permits an owner-created run shell with only server-managed defaults', async () => {
    const f = await asAdmin(seedGuardFixture)

    const result = await asRole('authenticated', f.ownerId, (db) =>
      db.query(
        `INSERT INTO runs (publisher_id, format_spec_id) VALUES ($1, $2) RETURNING id`,
        [f.ownerId, f.formatSpecId],
      ),
    )

    expect(result.rowCount).toBe(1)
  })

  it('preserves the service-role prepare/update path', async () => {
    const f = await asAdmin(seedGuardFixture)

    const result = await asRole('service_role', null, async (db) => {
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO runs
           (publisher_id, lens_version_id, format_spec_id, news_id, brand_context_cache)
         VALUES ($1, $2, $3, $4, 'APPROVED EDITORIAL GUIDELINE')
         RETURNING id`,
        [f.ownerId, f.lensVersionId, f.formatSpecId, f.newsId],
      )
      return db.query(
        `UPDATE runs
         SET news_id = NULL, lens_version_id = NULL, brand_context_cache = 'UPDATED BY SERVER'
         WHERE id = $1 RETURNING id`,
        [inserted.rows[0].id],
      )
    })

    expect(result.rowCount).toBe(1)
  })

  it('keeps the trigger function executable only by service_role', async () => {
    const privileges = await asAdmin((db) =>
      db.query<{ anon: boolean; authenticated: boolean; service_role: boolean }>(
        `SELECT
           has_function_privilege('anon', 'public.runs_block_workspace_reanchor()', 'EXECUTE') AS anon,
           has_function_privilege('authenticated', 'public.runs_block_workspace_reanchor()', 'EXECUTE') AS authenticated,
           has_function_privilege('service_role', 'public.runs_block_workspace_reanchor()', 'EXECUTE') AS service_role`,
      ),
    )

    expect(privileges.rows[0]).toEqual({
      anon: false,
      authenticated: false,
      service_role: true,
    })
  })

  it('installs the guard before both INSERT and UPDATE', async () => {
    const trigger = await asAdmin((db) =>
      db.query<{ definition: string }>(
        `SELECT pg_get_triggerdef(oid) AS definition
         FROM pg_trigger
         WHERE tgrelid = 'public.runs'::regclass
           AND tgname = 'runs_workspace_anchor_protect'
           AND NOT tgisinternal`,
      ),
    )

    expect(trigger.rows).toHaveLength(1)
    expect(trigger.rows[0].definition).toMatch(/BEFORE INSERT OR UPDATE ON public\.runs/i)
  })
})
