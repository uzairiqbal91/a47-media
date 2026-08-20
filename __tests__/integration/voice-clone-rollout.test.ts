import { afterAll, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { asAdmin, asRole, closePool, seedUser } from './db'

const additiveBucketSqlPath = join(
  process.cwd(),
  'supabase/infrastructure/20260818_ensure_voice_clone_samples_bucket.sql',
)
const finalizerSqlPath = join(
  process.cwd(),
  'supabase/infrastructure/20260818_finalize_voice_clone_security.sql',
)
const freezeSqlPath = join(
  process.cwd(),
  'supabase/infrastructure/20260820_freeze_voice_clone_writes.sql',
)
const restoreFreezeSqlPath = join(
  process.cwd(),
  'supabase/infrastructure/20260820_restore_voice_clone_writes.sql',
)

afterAll(closePool)

describe('consumer voice clone two-phase rollout', () => {
  it('blocks direct authenticated mutations during manifest freeze and restores them for rollback', async () => {
    const freezeSql = await readFile(freezeSqlPath, 'utf8')
    const restoreSql = await readFile(restoreFreezeSqlPath, 'utf8')
    const publisherId = await asAdmin(seedUser)
    try {
      await asAdmin((db) => db.query(freezeSql))
      const blocked = await asRole('authenticated', publisherId, (db) => db.query(
        `INSERT INTO cloned_voices (publisher_id, name, preferred_name)
         VALUES ($1, 'Frozen', 'a47_frozen')`,
        [publisherId],
      ).then(() => null, (error) => error))
      expect((blocked as { code?: string }).code).toBe('42501')
    } finally {
      await asAdmin((db) => db.query(restoreSql))
    }

    const restored = await asRole('authenticated', publisherId, (db) => db.query<{ id: string }>(
      `INSERT INTO cloned_voices (publisher_id, name, preferred_name)
       VALUES ($1, 'Restored', 'a47_restored') RETURNING id`,
      [publisherId],
    ))
    expect(restored.rows).toHaveLength(1)
  })

  it('keeps the old browser application usable during the additive database phase', async () => {
    const publisherId = await asAdmin(seedUser)
    const result = await asRole('authenticated', publisherId, async (db) => {
      const inserted = await db.query<{ id: string; ref_audio_bucket: string }>(
        `INSERT INTO cloned_voices (publisher_id, name, preferred_name, ref_audio_path)
         VALUES ($1, 'Legacy app', 'a47_legacy_app', $2)
         RETURNING id, ref_audio_bucket`,
        [publisherId, `${publisherId}/clones/legacy/original.wav`],
      )
      const visible = await db.query<{ id: string }>(
        'SELECT id FROM cloned_voices WHERE id = $1',
        [inserted.rows[0].id],
      )
      await db.query('DELETE FROM cloned_voices WHERE id = $1', [inserted.rows[0].id])
      return { inserted: inserted.rows[0], visible: visible.rowCount }
    })

    expect(result.inserted.ref_audio_bucket).toBe('voice-samples')
    expect(result.visible).toBe(1)
  })

  it('adds the private bucket without revoking legacy storage policies', async () => {
    const sql = await readFile(additiveBucketSqlPath, 'utf8')
    const state = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query(`CREATE TABLE IF NOT EXISTS storage.buckets (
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

        const bucket = await db.query<{ public: boolean }>(
          `SELECT public FROM storage.buckets WHERE id = 'voice-clone-samples'`,
        )
        const policies = await db.query<{ policyname: string }>(
          `SELECT policyname FROM pg_policies
            WHERE schemaname = 'storage' AND tablename = 'objects'
              AND policyname LIKE 'Users can % cloned voice samples'
            ORDER BY policyname`,
        )
        return { bucket: bucket.rows[0], policies: policies.rows.map((row) => row.policyname) }
      } finally {
        await db.query('ROLLBACK')
      }
    })

    expect(state).toEqual({
      bucket: { public: false },
      policies: [
        'Users can delete cloned voice samples',
        'Users can read cloned voice samples',
        'Users can upload cloned voice samples',
      ],
    })
  })

  it('refuses to harden while a legacy sample remains and preserves browser grants', async () => {
    const sql = await readFile(finalizerSqlPath, 'utf8')
    const publisherId = await asAdmin(seedUser)
    const result = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query(`CREATE TABLE IF NOT EXISTS storage.buckets (
          id text PRIMARY KEY,
          name text NOT NULL,
          public boolean NOT NULL,
          file_size_limit bigint,
          allowed_mime_types text[]
        )`)
        await db.query(`INSERT INTO storage.buckets (id, name, public, file_size_limit)
          VALUES ('voice-clone-samples', 'voice-clone-samples', false, 10485760)
          ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760`)
        await db.query(
          `INSERT INTO cloned_voices (publisher_id, name, preferred_name, status, ref_audio_path)
           VALUES ($1, 'Legacy', 'a47_legacy_gate', 'ready', $2)`,
          [publisherId, `${publisherId}/clones/legacy/original.wav`],
        )
        await db.query('SAVEPOINT before_finalizer')
        const error = await db.query(sql).then(() => null, (value: unknown) => value as Error)
        await db.query('ROLLBACK TO SAVEPOINT before_finalizer')
        const privilege = await db.query<{ allowed: boolean }>(
          `SELECT has_table_privilege('authenticated', 'public.cloned_voices', 'SELECT') AS allowed`,
        )
        return { error, allowed: privilege.rows[0].allowed }
      } finally {
        await db.query('ROLLBACK')
      }
    })

    expect(result.error?.message).toMatch(/legacy voice clone samples remain/i)
    expect(result.allowed).toBe(true)
  })

  it('hardens idempotently after copy gates and revokes both table and storage access', async () => {
    const sql = await readFile(finalizerSqlPath, 'utf8')
    const result = await asAdmin(async (db) => {
      await db.query('BEGIN')
      try {
        await db.query(`CREATE TABLE IF NOT EXISTS storage.buckets (
          id text PRIMARY KEY,
          name text NOT NULL,
          public boolean NOT NULL,
          file_size_limit bigint,
          allowed_mime_types text[]
        )`)
        await db.query(`INSERT INTO storage.buckets (id, name, public, file_size_limit)
          VALUES ('voice-clone-samples', 'voice-clone-samples', false, 10485760)
          ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760`)
        await db.query('ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY')
        await db.query(`CREATE POLICY "Users can upload cloned voice samples"
          ON storage.objects FOR INSERT TO authenticated WITH CHECK (true)`)
        await db.query(`CREATE POLICY "Users can read cloned voice samples"
          ON storage.objects FOR SELECT TO authenticated USING (true)`)
        await db.query(`CREATE POLICY "Users can delete cloned voice samples"
          ON storage.objects FOR DELETE TO authenticated USING (true)`)

        // Other integration files intentionally persist arranging fixtures. Put that suite
        // debris behind the same gates an operator must satisfy before exercising finalization.
        await db.query(`UPDATE cloned_voices
                           SET ref_audio_bucket = 'voice-clone-samples',
                               status = CASE WHEN status IN ('registering', 'deleting')
                                             THEN 'failed' ELSE status END
                         WHERE ref_audio_bucket <> 'voice-clone-samples'
                            OR status IN ('registering', 'deleting')`)

        await db.query(sql)
        await db.query(sql)

        const privileges = await db.query<{
          authenticated: boolean
          anon: boolean
          service_role: boolean
        }>(`SELECT
          has_table_privilege('authenticated', 'public.cloned_voices', 'SELECT') AS authenticated,
          has_table_privilege('anon', 'public.cloned_voices', 'SELECT') AS anon,
          has_table_privilege('service_role', 'public.cloned_voices', 'SELECT') AS service_role`)
        const policies = await db.query<{ count: string }>(
          `SELECT count(*) FROM pg_policies
            WHERE schemaname = 'storage' AND tablename = 'objects'
              AND policyname LIKE 'Users can % cloned voice samples'`,
        )
        return { privileges: privileges.rows[0], policies: Number(policies.rows[0].count) }
      } finally {
        await db.query('ROLLBACK')
      }
    })

    expect(result).toEqual({
      privileges: { authenticated: false, anon: false, service_role: true },
      policies: 0,
    })
  })
})
