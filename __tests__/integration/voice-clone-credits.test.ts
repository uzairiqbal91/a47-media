import { afterAll, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  asAdmin,
  asRole,
  closePool,
  getPool,
  pgErrorCode,
  seedUser,
} from './db'

async function seedClone(status: 'failed' | 'ready' = 'failed', debitAmount = 5) {
  return asAdmin(async (db) => {
    const publisherId = await seedUser(db)
    const { rows: [clone] } = await db.query<{ id: string }>(
      `INSERT INTO cloned_voices
         (publisher_id, name, preferred_name, status, credits_charged)
       VALUES ($1, 'Maya', 'a47_clone', $2, 5)
       RETURNING id`,
      [publisherId, status],
    )
    await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [publisherId])
    if (debitAmount > 0) {
      await db.query(
        `INSERT INTO credit_transactions
           (publisher_id, type, amount, description, dedupe_id, balance_after)
         VALUES ($1, 'deduction', $2, 'Voice clone creation', $3, 20)`,
        [publisherId, -debitAmount, clone.id],
      )
    }
    return { publisherId, cloneId: clone.id }
  })
}

afterAll(closePool)

describe('consumer voice clone credit migration', () => {
  it('provisions the clone sample bucket privately and idempotently', async () => {
    const sql = await readFile(join(
      process.cwd(),
      'supabase/infrastructure/20260818_ensure_voice_clone_samples_bucket.sql',
    ), 'utf8')

    const bucket = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query('CREATE SCHEMA IF NOT EXISTS storage')
        await db.query(`CREATE TABLE storage.buckets (
          id text PRIMARY KEY,
          name text NOT NULL,
          public boolean NOT NULL,
          file_size_limit bigint,
          allowed_mime_types text[]
        )`)
        await db.query('ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY')
        await db.query(`CREATE POLICY "Users can upload cloned voice samples"
          ON storage.objects FOR INSERT TO authenticated WITH CHECK (true)`)
        await db.query(`CREATE POLICY "Users can read cloned voice samples"
          ON storage.objects FOR SELECT TO authenticated USING (true)`)
        await db.query(`CREATE POLICY "Users can delete cloned voice samples"
          ON storage.objects FOR DELETE TO authenticated USING (true)`)
        await db.query(sql)
        await db.query(`UPDATE storage.buckets
                           SET public = true, file_size_limit = 1, allowed_mime_types = ARRAY['text/plain']
                         WHERE id = 'voice-clone-samples'`)
        await db.query(sql)
        const result = await db.query<{
          public: boolean
          file_size_limit: string
          allowed_mime_types: string[]
        }>(`SELECT public, file_size_limit, allowed_mime_types
              FROM storage.buckets
             WHERE id = 'voice-clone-samples'`)
        const policies = await db.query<{ policyname: string }>(
          `SELECT policyname
             FROM pg_policies
            WHERE schemaname = 'storage'
              AND tablename = 'objects'
              AND policyname IN (
                'Users can upload cloned voice samples',
                'Users can read cloned voice samples',
                'Users can delete cloned voice samples'
              )`,
        )
        return { bucket: result.rows[0], policies: policies.rows }
      } finally {
        await db.query('ROLLBACK')
      }
    })

    expect(bucket).toEqual({
      bucket: {
        public: false,
        file_size_limit: '10485760',
        allowed_mime_types: [
          'audio/wav',
          'audio/x-wav',
          'audio/mpeg',
          'audio/mp4',
          'audio/x-m4a',
          'audio/webm',
          'audio/aac',
        ],
      },
      policies: [],
    })
  })

  it('adds the billing fields, generation label, and non-ready deletion state', async () => {
    const columns = await asAdmin((db) => db.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (table_name, column_name) IN (
            ('cloned_voices', 'credits_charged'),
            ('cloned_voices', 'credits_refunded'),
            ('cloned_voices', 'error_code'),
            ('ai_voice_generations', 'voice_label')
          )
        ORDER BY table_name, column_name`,
    ))
    expect(columns.rows).toHaveLength(4)

    const fixture = await seedClone()
    const deleting = await asRole('service_role', fixture.publisherId, (db) =>
      db.query(`UPDATE cloned_voices SET status = 'deleting' WHERE id = $1 RETURNING status`, [fixture.cloneId]),
    )
    expect(deleting.rows[0].status).toBe('deleting')
  })

  it('denies raw cloned_voices access to browser roles and leaves service access', async () => {
    const { rows: [privileges] } = await asAdmin((db) => db.query<{
      auth_select: boolean
      auth_insert: boolean
      auth_update: boolean
      auth_delete: boolean
      anon_select: boolean
      service_select: boolean
    }>(
      `SELECT
         has_table_privilege('authenticated', 'public.cloned_voices', 'SELECT') AS auth_select,
         has_table_privilege('authenticated', 'public.cloned_voices', 'INSERT') AS auth_insert,
         has_table_privilege('authenticated', 'public.cloned_voices', 'UPDATE') AS auth_update,
         has_table_privilege('authenticated', 'public.cloned_voices', 'DELETE') AS auth_delete,
         has_table_privilege('anon', 'public.cloned_voices', 'SELECT') AS anon_select,
         has_table_privilege('service_role', 'public.cloned_voices', 'SELECT') AS service_select`,
    ))

    expect(privileges).toEqual({
      auth_select: false,
      auth_insert: false,
      auth_update: false,
      auth_delete: false,
      anon_select: false,
      service_select: true,
    })

    const fixture = await seedClone()
    const error = await asRole('authenticated', fixture.publisherId, (db) =>
      db.query('SELECT id FROM cloned_voices').then(() => null, (value) => value),
    )
    expect(pgErrorCode(error)).toBe('42501')
  })

  it('allows only service_role to execute the refund RPC', async () => {
    const { rows: [privileges] } = await asAdmin((db) => db.query<{
      anon: boolean
      authenticated: boolean
      service_role: boolean
    }>(
      `SELECT
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
         has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'refund_clone_credits'`,
    ))
    expect(privileges).toEqual({ anon: false, authenticated: false, service_role: true })
  })

  it('allows only service_role to execute the provider-attempt claim RPC', async () => {
    const { rows: [privileges] } = await asAdmin((db) => db.query<{
      anon: boolean
      authenticated: boolean
      service_role: boolean
    }>(
      `SELECT
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
         has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'claim_voice_clone_provider_attempt'`,
    ))
    expect(privileges).toEqual({ anon: false, authenticated: false, service_role: true })
  })

  it('allows only service_role to execute the sample-upload claim RPC', async () => {
    const { rows: [privileges] } = await asAdmin((db) => db.query<{
      anon: boolean
      authenticated: boolean
      service_role: boolean
    }>(
      `SELECT
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
         has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'claim_voice_clone_sample_upload'`,
    ))
    expect(privileges).toEqual({ anon: false, authenticated: false, service_role: true })
  })

  it('keeps the recovery claim and stale-alert batch service-only', async () => {
    const privileges = await asAdmin((db) => db.query<{
      proname: string
      anon: boolean
      authenticated: boolean
      service_role: boolean
    }>(
      `SELECT p.proname,
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
         has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN (
           'claim_or_reclaim_voice_clone_sample_upload',
           'claim_stale_voice_clone_provider_alerts',
           'claim_stale_voice_clone_reaps'
         )
       ORDER BY p.proname`,
    ))
    expect(privileges.rows).toEqual([
      {
        proname: 'claim_or_reclaim_voice_clone_sample_upload',
        anon: false,
        authenticated: false,
        service_role: true,
      },
      {
        proname: 'claim_stale_voice_clone_provider_alerts',
        anon: false,
        authenticated: false,
        service_role: true,
      },
      {
        proname: 'claim_stale_voice_clone_reaps',
        anon: false,
        authenticated: false,
        service_role: true,
      },
    ])
  })

  it('rejects a fresh sample claim but atomically reclaims it after the lease expires', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const { rows: [clone] } = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, error_message)
         VALUES ($1, 'Maya', 'a47_lease', 'registering', 0, 'voice_clone_sample_upload_started')
         RETURNING id`,
        [publisherId],
      )
      return { publisherId, cloneId: clone.id }
    })
    const result = await asRole('service_role', fixture.publisherId, async (db) => {
      const fresh = await db.query<{ claim_or_reclaim_voice_clone_sample_upload: boolean }>(
        `SELECT claim_or_reclaim_voice_clone_sample_upload($1, $2, now() - interval '5 minutes')`,
        [fixture.cloneId, fixture.publisherId],
      )
      await db.query(`UPDATE cloned_voices SET updated_at = now() - interval '10 minutes' WHERE id = $1`, [fixture.cloneId])
      const stale = await db.query<{ claim_or_reclaim_voice_clone_sample_upload: boolean }>(
        `SELECT claim_or_reclaim_voice_clone_sample_upload($1, $2, now() - interval '5 minutes')`,
        [fixture.cloneId, fixture.publisherId],
      )
      return { fresh: fresh.rows[0].claim_or_reclaim_voice_clone_sample_upload, stale: stale.rows[0].claim_or_reclaim_voice_clone_sample_upload }
    })
    expect(result).toEqual({ fresh: false, stale: true })
  })

  it('claims stale provider alerts in durable pages so the second page advances past 25', async () => {
    const publisherId = await asAdmin(async (db) => {
      const id = await seedUser(db)
      await db.query(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, error_message, updated_at)
         SELECT $1, 'Maya', 'a47_page_' || n, 'registering', 0,
                'provider_registration_started', now() - interval '30 minutes'
           FROM generate_series(1, 30) AS n`,
        [id],
      )
      return id
    })
    const pages = await asRole('service_role', publisherId, async (db) => {
      const first = await db.query(
        `SELECT * FROM claim_stale_voice_clone_provider_alerts(
           now() - interval '15 minutes', now() - interval '5 minutes', 25
         )`,
      )
      const second = await db.query(
        `SELECT * FROM claim_stale_voice_clone_provider_alerts(
           now() - interval '15 minutes', now() - interval '5 minutes', 25
         )`,
      )
      const markers = await db.query<{ count: string }>(
        `SELECT count(*) FROM cloned_voices
          WHERE publisher_id = $1 AND error_message = 'provider_reconciliation_alerting'`,
        [publisherId],
      )
      return { first: first.rowCount, second: second.rowCount, claimed: Number(markers.rows[0].count) }
    })
    expect(pages).toEqual({ first: 25, second: 5, claimed: 30 })
  })

  it('atomically fails only safe stale clone registrations and returns debit proof', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [publisherId])
      const { rows } = await db.query<{ id: string; preferred_name: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, dashscope_voice_id, ref_audio_path,
            credits_charged, error_message, updated_at)
         VALUES
           ($1, 'Pre-provider proven', 'a47_reap_pre_proven', 'registering', NULL, $2, 5,
            'voice_clone_creation_started', now() - interval '30 minutes'),
           ($1, 'Pre-provider unproven', 'a47_reap_pre_unproven', 'registering', NULL, $3, 5,
            'voice_clone_creation_started', now() - interval '30 minutes'),
           ($1, 'Pre-provider zero', 'a47_reap_pre_zero', 'registering', NULL, $4, 0,
            'voice_clone_creation_started', now() - interval '30 minutes'),
           ($1, 'Provider', 'a47_reap_provider', 'registering', 'provider-1', $5, 5,
            'voice_clone_debit_confirmed', now() - interval '30 minutes'),
           ($1, 'Uncertain', 'a47_reap_uncertain', 'registering', NULL, $6, 5,
            'provider_registration_started', now() - interval '30 minutes'),
           ($1, 'Fresh', 'a47_reap_fresh', 'registering', NULL, NULL, 0,
            'voice_clone_creation_started', now()),
           ($1, 'Ready', 'a47_reap_ready', 'ready', 'provider-ready', $7, 5,
            NULL, now() - interval '30 minutes')
         RETURNING id, preferred_name`,
        [
          publisherId,
          `${publisherId}/clones/pre-proven/original.mp3`,
          `${publisherId}/clones/pre-unproven/original.mp3`,
          `${publisherId}/clones/pre-zero/original.mp3`,
          `${publisherId}/clones/provider/original.mp3`,
          `${publisherId}/clones/uncertain/original.mp3`,
          `${publisherId}/clones/ready/original.mp3`,
        ],
      )
      const preProven = rows.find((row) => row.preferred_name === 'a47_reap_pre_proven')!
      const provider = rows.find((row) => row.preferred_name === 'a47_reap_provider')!
      await db.query(
        `INSERT INTO credit_transactions
           (publisher_id, type, amount, description, dedupe_id, balance_after)
         VALUES
           ($1, 'deduction', -5, 'Voice clone creation', $2, 20),
           ($1, 'deduction', -5, 'Voice clone creation', $3, 20)`,
        [publisherId, preProven.id, provider.id],
      )
      return { publisherId, rows }
    })

    const result = await asRole('service_role', fixture.publisherId, async (db) => {
      const claimed = await db.query<{
        preferred_name: string
        debit_confirmed: boolean
      }>(
        `SELECT claimed.preferred_name, claimed.debit_confirmed
           FROM claim_stale_voice_clone_reaps(
             now() - interval '15 minutes', now() - interval '5 minutes', 25
           ) AS claimed
          ORDER BY claimed.preferred_name`,
      )
      const claimedStates = await db.query<{ preferred_name: string; status: string }>(
        `SELECT preferred_name, status
           FROM cloned_voices
          WHERE publisher_id = $1
            AND preferred_name IN ('a47_reap_pre_proven', 'a47_reap_provider')
          ORDER BY preferred_name`,
        [fixture.publisherId],
      )
      const untouched = await db.query<{
        preferred_name: string
        status: string
        error_message: string | null
        ref_audio_path: string | null
      }>(
        `SELECT preferred_name, status, error_message, ref_audio_path
           FROM cloned_voices
          WHERE publisher_id = $1
            AND preferred_name IN (
              'a47_reap_pre_unproven', 'a47_reap_pre_zero',
              'a47_reap_uncertain', 'a47_reap_fresh', 'a47_reap_ready'
            )
          ORDER BY preferred_name`,
        [fixture.publisherId],
      )
      return { claimed: claimed.rows, claimedStates: claimedStates.rows, untouched: untouched.rows }
    })

    expect(result.claimed).toEqual([
      { preferred_name: 'a47_reap_pre_proven', debit_confirmed: true },
      { preferred_name: 'a47_reap_provider', debit_confirmed: true },
    ])
    expect(result.claimedStates).toEqual([
      { preferred_name: 'a47_reap_pre_proven', status: 'failed' },
      { preferred_name: 'a47_reap_provider', status: 'failed' },
    ])
    expect(result.untouched).toEqual([
      { preferred_name: 'a47_reap_fresh', status: 'registering', error_message: 'voice_clone_creation_started', ref_audio_path: null },
      {
        preferred_name: 'a47_reap_pre_unproven', status: 'registering',
        error_message: 'voice_clone_creation_started',
        ref_audio_path: `${fixture.publisherId}/clones/pre-unproven/original.mp3`,
      },
      {
        preferred_name: 'a47_reap_pre_zero', status: 'registering',
        error_message: 'voice_clone_creation_started',
        ref_audio_path: `${fixture.publisherId}/clones/pre-zero/original.mp3`,
      },
      {
        preferred_name: 'a47_reap_ready', status: 'ready', error_message: null,
        ref_audio_path: `${fixture.publisherId}/clones/ready/original.mp3`,
      },
      {
        preferred_name: 'a47_reap_uncertain', status: 'registering',
        error_message: 'provider_registration_started',
        ref_audio_path: `${fixture.publisherId}/clones/uncertain/original.mp3`,
      },
    ])
  })

  it('uses SKIP LOCKED so concurrent reapers claim different eligible rows without waiting', async () => {
    const fixture = await asAdmin(async (db) => {
      // Integration fixtures intentionally survive their arranging connection. Close any eligible
      // rows from the preceding claim test so this test measures one shared target, not suite debris.
      await db.query(`UPDATE cloned_voices
                         SET status = 'ready', error_message = NULL
                       WHERE status = 'registering'
                         AND updated_at < now() - interval '15 minutes'
                         AND (dashscope_voice_id IS NOT NULL OR error_message IN (
                           'voice_clone_creation_started', 'voice_clone_sample_upload_started'
                         ))`)
      const publisherId = await seedUser(db)
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [publisherId])
      const { rows: clones } = await db.query<{ id: string; preferred_name: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, error_message, updated_at)
         VALUES
           ($1, 'Oldest', 'a47_reap_atomic_oldest', 'registering', 5,
            'voice_clone_creation_started', now() - interval '40 minutes'),
           ($1, 'Next', 'a47_reap_atomic_next', 'registering', 5,
            'voice_clone_creation_started', now() - interval '30 minutes')
         RETURNING id, preferred_name`,
        [publisherId],
      )
      await db.query(
        `INSERT INTO credit_transactions
           (publisher_id, type, amount, description, dedupe_id, balance_after)
         SELECT $1, 'deduction', -5, 'Voice clone creation', id, 20
           FROM cloned_voices
          WHERE id = ANY($2::uuid[])`,
        [publisherId, clones.map((clone) => clone.id)],
      )
      return {
        publisherId,
        oldestId: clones.find((clone) => clone.preferred_name === 'a47_reap_atomic_oldest')!.id,
        nextId: clones.find((clone) => clone.preferred_name === 'a47_reap_atomic_next')!.id,
      }
    })
    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      await first.query('BEGIN')
      await first.query('SET LOCAL ROLE service_role')
      await second.query('BEGIN')
      await second.query('SET LOCAL ROLE service_role')
      await second.query(`SET LOCAL lock_timeout = '100ms'`)
      await first.query('SELECT id FROM cloned_voices WHERE id = $1 FOR UPDATE', [fixture.oldestId])
      const secondClaim = await second.query<{ id: string }>(
        `SELECT * FROM claim_stale_voice_clone_reaps(
           now() - interval '15 minutes', now() - interval '5 minutes', 25
         )`,
      )
      const firstClaim = await first.query<{ id: string }>(
        `SELECT * FROM claim_stale_voice_clone_reaps(
           now() - interval '15 minutes', now() - interval '5 minutes', 25
         )`,
      )
      expect(secondClaim.rows.map((row) => row.id)).toContain(fixture.nextId)
      expect(secondClaim.rows.map((row) => row.id)).not.toContain(fixture.oldestId)
      expect(firstClaim.rows.map((row) => row.id)).toContain(fixture.oldestId)
      expect(firstClaim.rows.map((row) => row.id)).not.toContain(fixture.nextId)
    } finally {
      await first.query('ROLLBACK').catch(() => {})
      await second.query('ROLLBACK').catch(() => {})
      first.release()
      second.release()
    }
  })

  it('skips a locked eligible row that concurrently becomes ready', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [publisherId])
      const { rows: [clone] } = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, error_message, updated_at)
         VALUES ($1, 'Maya', 'a47_reap_ready_race', 'registering', 5,
                 'voice_clone_creation_started', now() - interval '30 minutes')
         RETURNING id`,
        [publisherId],
      )
      await db.query(
        `INSERT INTO credit_transactions
           (publisher_id, type, amount, description, dedupe_id, balance_after)
         VALUES ($1, 'deduction', -5, 'Voice clone creation', $2, 20)`,
        [publisherId, clone.id],
      )
      return { publisherId, cloneId: clone.id }
    })
    const registration = await getPool().connect()
    const reaper = await getPool().connect()
    try {
      await registration.query('BEGIN')
      await registration.query('SET LOCAL ROLE service_role')
      await reaper.query('BEGIN')
      await reaper.query('SET LOCAL ROLE service_role')
      await reaper.query(`SET LOCAL lock_timeout = '100ms'`)
      await registration.query('SELECT id FROM cloned_voices WHERE id = $1 FOR UPDATE', [fixture.cloneId])
      const claimed = await reaper.query<{ id: string }>(
        `SELECT * FROM claim_stale_voice_clone_reaps(
           now() - interval '15 minutes', now() - interval '5 minutes', 100
         )`,
      )
      expect(claimed.rows.some((row) => row.id === fixture.cloneId)).toBe(false)
      await registration.query(
        `UPDATE cloned_voices SET status = 'ready', error_message = NULL WHERE id = $1`,
        [fixture.cloneId],
      )
      await registration.query('COMMIT')
      expect((await reaper.query('SELECT status FROM cloned_voices WHERE id = $1', [fixture.cloneId])).rows[0].status)
        .toBe('ready')
    } finally {
      await registration.query('ROLLBACK').catch(() => {})
      await reaper.query('ROLLBACK').catch(() => {})
      registration.release()
      reaper.release()
    }
  })

  it('keeps the reaper token valid when the refund RPC updates the row timestamp', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      await db.query(`INSERT INTO credits (publisher_id, balance) VALUES ($1, 20)`, [publisherId])
      const { rows: [clone] } = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, error_message, updated_at)
         VALUES ($1, 'Maya', 'a47_reap_refund', 'registering', 5,
                 'voice_clone_creation_started', now() - interval '1 day')
         RETURNING id`,
        [publisherId],
      )
      await db.query(
        `INSERT INTO credit_transactions
           (publisher_id, type, amount, description, dedupe_id, balance_after)
         VALUES ($1, 'deduction', -5, 'Voice clone creation', $2, 20)`,
        [publisherId, clone.id],
      )
      return { publisherId, cloneId: clone.id }
    })

    const result = await asRole('service_role', fixture.publisherId, async (db) => {
      const claim = await db.query<{ id: string; claim_marker: string }>(
        `SELECT id, claim_marker FROM claim_stale_voice_clone_reaps(
           now() - interval '15 minutes', now() - interval '5 minutes', 100
         )`,
      )
      const target = claim.rows.find((row) => row.id === fixture.cloneId)!
      await db.query(`SELECT refund_clone_credits($1, 5, 'timeout', $2)`, [fixture.publisherId, fixture.cloneId])
      const finalized = await db.query(
        `UPDATE cloned_voices
            SET error_code = 'timeout', error_message = 'clone_registration_timeout'
          WHERE id = $1 AND publisher_id = $2 AND status = 'failed' AND error_message = $3
          RETURNING id`,
        [fixture.cloneId, fixture.publisherId, target.claim_marker],
      )
      return finalized.rowCount
    })

    expect(result).toBe(1)
  })

  it('atomically grants one sample-upload claim while a concurrent caller waits', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const { rows: [clone] } = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, error_message)
         VALUES ($1, 'Maya', 'a47_sample', 'registering', 0, 'voice_clone_creation_started')
         RETURNING id`,
        [publisherId],
      )
      return { publisherId, cloneId: clone.id }
    })
    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      await first.query('BEGIN')
      await first.query('SET LOCAL ROLE service_role')
      await second.query('BEGIN')
      await second.query('SET LOCAL ROLE service_role')
      await first.query('SELECT id FROM cloned_voices WHERE id = $1 FOR UPDATE', [fixture.cloneId])
      const waitingClaim = second.query<{ claim_voice_clone_sample_upload: boolean }>(
        'SELECT claim_voice_clone_sample_upload($1, $2)',
        [fixture.cloneId, fixture.publisherId],
      )
      const winner = await first.query<{ claim_voice_clone_sample_upload: boolean }>(
        'SELECT claim_voice_clone_sample_upload($1, $2)',
        [fixture.cloneId, fixture.publisherId],
      )
      await first.query('COMMIT')
      const loser = await waitingClaim
      expect(winner.rows[0].claim_voice_clone_sample_upload).toBe(true)
      expect(loser.rows[0].claim_voice_clone_sample_upload).toBe(false)
      expect((await second.query('SELECT error_message FROM cloned_voices WHERE id = $1', [fixture.cloneId])).rows[0])
        .toEqual({ error_message: 'voice_clone_sample_upload_started' })
    } finally {
      await first.query('ROLLBACK').catch(() => {})
      await second.query('ROLLBACK').catch(() => {})
      first.release()
      second.release()
    }
  })

  it('atomically grants one provider-attempt claim while a concurrent caller waits', async () => {
    const fixture = await asAdmin(async (db) => {
      const publisherId = await seedUser(db)
      const { rows: [clone] } = await db.query<{ id: string }>(
        `INSERT INTO cloned_voices
           (publisher_id, name, preferred_name, status, credits_charged, ref_audio_path, error_message)
         VALUES ($1, 'Maya', 'a47_atomic', 'registering', 0, $2, 'voice_clone_creation_started')
         RETURNING id`,
        [publisherId, `${publisherId}/clones/atomic/original.mp3`],
      )
      return { publisherId, cloneId: clone.id }
    })
    const first = await getPool().connect()
    const second = await getPool().connect()
    try {
      await first.query('BEGIN')
      await first.query('SET LOCAL ROLE service_role')
      await second.query('BEGIN')
      await second.query('SET LOCAL ROLE service_role')
      await first.query('SELECT id FROM cloned_voices WHERE id = $1 FOR UPDATE', [fixture.cloneId])
      const waitingClaim = second.query<{ claim_voice_clone_provider_attempt: boolean }>(
        'SELECT claim_voice_clone_provider_attempt($1, $2)',
        [fixture.cloneId, fixture.publisherId],
      )
      const winner = await first.query<{ claim_voice_clone_provider_attempt: boolean }>(
        'SELECT claim_voice_clone_provider_attempt($1, $2)',
        [fixture.cloneId, fixture.publisherId],
      )
      await first.query('COMMIT')
      const loser = await waitingClaim
      expect(winner.rows[0].claim_voice_clone_provider_attempt).toBe(true)
      expect(loser.rows[0].claim_voice_clone_provider_attempt).toBe(false)
      expect((await second.query('SELECT error_message FROM cloned_voices WHERE id = $1', [fixture.cloneId])).rows[0])
        .toEqual({ error_message: 'provider_registration_started' })
    } finally {
      await first.query('ROLLBACK').catch(() => {})
      await second.query('ROLLBACK').catch(() => {})
      first.release()
      second.release()
    }
  })

  it('refunds the stored charge exactly once only when a matching debit exists', async () => {
    const fixture = await seedClone()

    const state = await asRole('service_role', fixture.publisherId, async (db) => {
      const first = await db.query<{ refund_clone_credits: number }>(
        `SELECT refund_clone_credits($1, 999, 'Voice clone refund', $2)`,
        [fixture.publisherId, fixture.cloneId],
      )
      const clone = await db.query<{ credits_refunded: boolean }>(
        `SELECT credits_refunded FROM cloned_voices WHERE id = $1`,
        [fixture.cloneId],
      )
      const refund = await db.query<{ amount: number }>(
        `SELECT amount FROM credit_transactions
          WHERE publisher_id = $1 AND dedupe_id = $2 AND type = 'refund'`,
        [fixture.publisherId, fixture.cloneId],
      )
      const replay = await db.query<{ refund_clone_credits: number }>(
        `SELECT refund_clone_credits($1, 5, 'Voice clone refund', $2)`,
        [fixture.publisherId, fixture.cloneId],
      )
      return {
        firstBalance: first.rows[0].refund_clone_credits,
        clone: clone.rows[0],
        refunds: refund.rows,
        replay: replay.rows[0].refund_clone_credits,
      }
    })
    expect(state).toEqual({
      firstBalance: 25,
      clone: { credits_refunded: true },
      refunds: [{ amount: 5 }],
      replay: -1,
    })
  })

  it('does not refund a ready clone observed by a stale reaper', async () => {
    const fixture = await seedClone('ready')

    const result = await asRole('service_role', fixture.publisherId, (db) =>
      db.query<{ refund_clone_credits: number }>(
        `SELECT refund_clone_credits($1, 5, 'stale timeout', $2)`,
        [fixture.publisherId, fixture.cloneId],
      ),
    )
    expect(result.rows[0].refund_clone_credits).toBe(-1)

    const balance = await asAdmin((db) =>
      db.query<{ balance: number }>('SELECT balance FROM credits WHERE publisher_id = $1', [fixture.publisherId]),
    )
    expect(balance.rows[0].balance).toBe(20)
  })

  it('fails atomically when the exact matching debit cannot be proven', async () => {
    const fixture = await seedClone('failed', 4)

    const error = await asRole('service_role', fixture.publisherId, (db) =>
      db.query(`SELECT refund_clone_credits($1, 5, 'invalid refund', $2)`, [fixture.publisherId, fixture.cloneId])
        .then(() => null, (value) => value),
    )
    expect((error as Error).message).toContain('Matching clone debit not found')

    const state = await asAdmin(async (db) => {
      const clone = await db.query<{ credits_refunded: boolean }>(
        'SELECT credits_refunded FROM cloned_voices WHERE id = $1',
        [fixture.cloneId],
      )
      const credits = await db.query<{ balance: number }>(
        'SELECT balance FROM credits WHERE publisher_id = $1',
        [fixture.publisherId],
      )
      return { refunded: clone.rows[0].credits_refunded, balance: credits.rows[0].balance }
    })
    expect(state).toEqual({ refunded: false, balance: 20 })
  })

  it('unlinks a brand kit through the real ON DELETE SET NULL foreign key', async () => {
    const fixture = await seedClone('ready')
    const brandKitId = await asAdmin(async (db) => {
      const { rows: [kit] } = await db.query<{ id: string }>(
        'INSERT INTO brand_kits (publisher_id, cloned_voice_id) VALUES ($1, $2) RETURNING id',
        [fixture.publisherId, fixture.cloneId],
      )
      return kit.id
    })
    const linked = await asRole('service_role', fixture.publisherId, async (db) => {
      await db.query('DELETE FROM cloned_voices WHERE id = $1 AND publisher_id = $2', [fixture.cloneId, fixture.publisherId])
      return db.query<{ cloned_voice_id: string | null }>('SELECT cloned_voice_id FROM brand_kits WHERE id = $1', [brandKitId])
    })
    expect(linked.rows[0]).toEqual({ cloned_voice_id: null })
  })
})
