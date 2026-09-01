import { afterAll, describe, expect, it } from 'vitest'
import { asAdmin, asRole, closePool, getPool, seedUser } from './db'

afterAll(closePool)

describe('consumer voice clone schema and lifecycle RPCs', () => {
  it('adds the clone billing, storage-coordinate, generation-idempotency, and deletion fields', async () => {
    const columns = await asAdmin((db) => db.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (table_name, column_name) IN (
            ('cloned_voices', 'credits_charged'),
            ('cloned_voices', 'credits_refunded'),
            ('cloned_voices', 'error_code'),
            ('cloned_voices', 'ref_audio_bucket'),
            ('cloned_voices', 'voice_clone_billing_id'),
            ('ai_voice_generations', 'voice_label'),
            ('ai_voice_generations', 'request_fingerprint')
          )
        ORDER BY table_name, column_name`,
    ))
    expect(columns.rows).toHaveLength(7)

    const tables = await asAdmin((db) => db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('voice_clone_billing', 'voice_clone_billing_events')
        ORDER BY table_name`,
    ))
    expect(tables.rows).toEqual([
      { table_name: 'voice_clone_billing' },
      { table_name: 'voice_clone_billing_events' },
    ])

    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const clone = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices (publisher_id, name, preferred_name)
         VALUES ($1, 'Maya', 'a47_delete_state') RETURNING id`,
        [publisherId],
      )
      return { publisherId, cloneId: clone.rows[0].id }
    })
    const deleting = await asRole('service_role', fixture.publisherId, (db) =>
      db.query(`UPDATE cloned_voices SET status = 'deleting' WHERE id = $1 RETURNING status`, [fixture.cloneId]),
    )
    expect(deleting.rows[0].status).toBe('deleting')
  })

  it('keeps every SECURITY DEFINER voice-clone RPC service-only with a fixed search path', async () => {
    const functions = await asAdmin((db) => db.query<{
      proname: string
      anon: boolean
      authenticated: boolean
      service_role: boolean
      config: string[] | null
    }>(
      `SELECT p.proname,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
              p.proconfig AS config
         FROM pg_proc AS p
         JOIN pg_namespace AS n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.prosecdef
          AND (p.proname LIKE '%voice_clone%' OR p.proname = 'refund_clone_credits')
        ORDER BY p.proname`,
    ))

    expect(functions.rows.length).toBeGreaterThanOrEqual(10)
    for (const rpc of functions.rows) {
      expect(rpc, rpc.proname).toMatchObject({
        anon: false,
        authenticated: false,
        service_role: true,
      })
      expect(rpc.config, rpc.proname).toContain('search_path=pg_catalog, public')
    }
  })

  it('rejects a fresh sample claim and atomically reclaims it after lease expiry', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const clone = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, error_message)
         VALUES ($1, 'Maya', 'a47_sample_lease', 'registering', 'voice_clone_sample_upload_started')
         RETURNING id`,
        [publisherId],
      )
      return { publisherId, cloneId: clone.rows[0].id }
    })

    const result = await asRole('service_role', fixture.publisherId, async (db) => {
      const fresh = await db.query<{ value: boolean }>(
        `SELECT claim_or_reclaim_voice_clone_sample_upload(
           $1, $2, now() - interval '5 minutes'
         ) AS value`,
        [fixture.cloneId, fixture.publisherId],
      )
      await db.query(
        `UPDATE cloned_voices SET updated_at = now() - interval '10 minutes' WHERE id = $1`,
        [fixture.cloneId],
      )
      const stale = await db.query<{ value: boolean }>(
        `SELECT claim_or_reclaim_voice_clone_sample_upload(
           $1, $2, now() - interval '5 minutes'
         ) AS value`,
        [fixture.cloneId, fixture.publisherId],
      )
      return { fresh: fresh.rows[0].value, stale: stale.rows[0].value }
    })

    expect(result).toEqual({ fresh: false, stale: true })
  })

  it('grants exactly one sample-upload claim across two real connections', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const clone = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, error_message)
         VALUES ($1, 'Maya', 'a47_sample_atomic', 'registering', 'voice_clone_creation_started')
         RETURNING id`,
        [publisherId],
      )
      return { publisherId, cloneId: clone.rows[0].id }
    })

    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      await first.query('BEGIN')
      await first.query('SET LOCAL ROLE service_role')
      await second.query('BEGIN')
      await second.query('SET LOCAL ROLE service_role')
      await first.query('SELECT id FROM cloned_voices WHERE id = $1 FOR UPDATE', [fixture.cloneId])
      const waiting = second.query<{ won: boolean }>(
        'SELECT claim_voice_clone_sample_upload($1, $2) AS won',
        [fixture.cloneId, fixture.publisherId],
      )
      const winner = await first.query<{ won: boolean }>(
        'SELECT claim_voice_clone_sample_upload($1, $2) AS won',
        [fixture.cloneId, fixture.publisherId],
      )
      await first.query('COMMIT')
      const loser = await waiting
      expect(winner.rows[0].won).toBe(true)
      expect(loser.rows[0].won).toBe(false)
    } finally {
      await first.query('ROLLBACK').catch(() => {})
      await second.query('ROLLBACK').catch(() => {})
      first.release()
      second.release()
    }
  })

  it('grants exactly one provider-attempt claim across two real connections', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const clone = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, ref_audio_path, error_message)
         VALUES ($1, 'Maya', 'a47_provider_atomic', 'registering', $2,
                 'voice_clone_creation_started')
         RETURNING id`,
        [publisherId, `${publisherId}/clones/atomic/original.mp3`],
      )
      return { publisherId, cloneId: clone.rows[0].id }
    })

    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      await first.query('BEGIN')
      await first.query('SET LOCAL ROLE service_role')
      await second.query('BEGIN')
      await second.query('SET LOCAL ROLE service_role')
      await first.query('SELECT id FROM cloned_voices WHERE id = $1 FOR UPDATE', [fixture.cloneId])
      const waiting = second.query<{ won: boolean }>(
        'SELECT claim_voice_clone_provider_attempt($1, $2) AS won',
        [fixture.cloneId, fixture.publisherId],
      )
      const winner = await first.query<{ won: boolean }>(
        'SELECT claim_voice_clone_provider_attempt($1, $2) AS won',
        [fixture.cloneId, fixture.publisherId],
      )
      await first.query('COMMIT')
      const loser = await waiting
      expect(winner.rows[0].won).toBe(true)
      expect(loser.rows[0].won).toBe(false)
    } finally {
      await first.query('ROLLBACK').catch(() => {})
      await second.query('ROLLBACK').catch(() => {})
      first.release()
      second.release()
    }
  })

  it('unlinks a brand kit through the real ON DELETE SET NULL foreign key', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const clone = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices (publisher_id, name, preferred_name, status)
         VALUES ($1, 'Maya', 'a47_brand_kit', 'ready') RETURNING id`,
        [publisherId],
      )
      const kit = await db.query<{ id: string }>(
        `INSERT INTO brand_kits (publisher_id, cloned_voice_id)
         VALUES ($1, $2) RETURNING id`,
        [publisherId, clone.rows[0].id],
      )
      return { publisherId, cloneId: clone.rows[0].id, brandKitId: kit.rows[0].id }
    })

    const linked = await asRole('service_role', fixture.publisherId, async (db) => {
      await db.query(
        'DELETE FROM cloned_voices WHERE id = $1 AND publisher_id = $2',
        [fixture.cloneId, fixture.publisherId],
      )
      return db.query<{ cloned_voice_id: string | null }>(
        'SELECT cloned_voice_id FROM brand_kits WHERE id = $1',
        [fixture.brandKitId],
      )
    })
    expect(linked.rows[0]).toEqual({ cloned_voice_id: null })
  })
})
