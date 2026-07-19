/**
 * Tests for the `is_staff` mechanism introduced in
 * supabase/migrations-archive/20260511_add_is_staff_to_publishers.sql.
 *
 * The is_staff() function and protection trigger both live in Postgres, so
 * the meaningful behavioural assertions require a real Supabase test database.
 * Until U2 introduces a test-DB strategy for this project (currently zero
 * infra), those scenarios are recorded here as `it.todo` placeholders.
 *
 * The SQL-string assertions below are real, runnable smoke tests that catch
 * accidental deletion of critical fragments from the migration file (e.g.
 * someone refactoring the migration and dropping the trigger or helper).
 *
 * To run the DB-backed scenarios locally once a test DB exists:
 *   1. Start a local Supabase: `supabase start`
 *   2. Apply the migration: `supabase db reset` (or `supabase migration up`)
 *   3. Export `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
 *      `SUPABASE_ANON_KEY`
 *   4. `npm run test:run`
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  __dirname,
  '../../../supabase/migrations-archive/20260511_add_is_staff_to_publishers.sql',
);

const migrationSql = readFileSync(MIGRATION_PATH, 'utf8');

describe('20260511_add_is_staff_to_publishers migration (SQL smoke checks)', () => {
  it('adds the is_staff column with IF NOT EXISTS for idempotency', () => {
    expect(migrationSql).toMatch(
      /ALTER TABLE publishers[\s\S]+ADD COLUMN IF NOT EXISTS is_staff boolean NOT NULL DEFAULT false/,
    );
  });

  it('documents the column with COMMENT ON COLUMN', () => {
    expect(migrationSql).toMatch(/COMMENT ON COLUMN publishers\.is_staff IS/);
  });

  it('defines the prevent_self_update_is_staff trigger function', () => {
    expect(migrationSql).toMatch(
      /CREATE OR REPLACE FUNCTION prevent_self_update_is_staff\(\)/,
    );
    expect(migrationSql).toMatch(/RAISE EXCEPTION 'Cannot modify is_staff'/);
  });

  it('only blocks the authenticated role (allows service_role)', () => {
    expect(migrationSql).toMatch(
      /current_setting\('request\.jwt\.claim\.role', true\) = 'authenticated'/,
    );
  });

  it('drops the trigger before creating it (idempotent re-run)', () => {
    expect(migrationSql).toMatch(
      /DROP TRIGGER IF EXISTS trg_protect_is_staff ON publishers/,
    );
    expect(migrationSql).toMatch(
      /CREATE TRIGGER trg_protect_is_staff[\s\S]+BEFORE UPDATE ON publishers/,
    );
  });

  it('exposes an is_staff(uid uuid) SQL helper that returns boolean', () => {
    expect(migrationSql).toMatch(
      /CREATE OR REPLACE FUNCTION is_staff\(uid uuid\)[\s\S]+RETURNS boolean/,
    );
  });

  it('marks the is_staff helper STABLE so RLS can call it safely', () => {
    expect(migrationSql).toMatch(/STABLE/);
  });

  it('uses COALESCE so unknown uuids return false (not NULL)', () => {
    expect(migrationSql).toMatch(
      /COALESCE\(\(SELECT is_staff FROM publishers WHERE id = uid\), false\)/,
    );
  });

  it('does not seed any specific user UUIDs (staff seeding is a separate post-deploy task)', () => {
    // UUID v4 shape: 8-4-4-4-12 hex digits
    const uuidPattern = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
    expect(migrationSql).not.toMatch(uuidPattern);
  });
});

describe('is_staff() behaviour (requires Supabase test DB)', () => {
  it.todo('returns true for a publisher row where is_staff = true');
  it.todo('returns false for a publisher row where is_staff = false');
  it.todo('returns false for a nonexistent uuid');
});

describe('publishers.is_staff protection trigger (requires Supabase test DB)', () => {
  it.todo('blocks an authenticated user from updating their own is_staff');
  it.todo('allows a service-role connection to update is_staff');
  it.todo('allows no-op UPDATE that does not change is_staff');
});

describe('migration idempotency (requires Supabase test DB)', () => {
  it.todo('runs twice in a row without error');
});
