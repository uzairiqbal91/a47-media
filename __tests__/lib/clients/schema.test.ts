/**
 * Tests for the Clients-section schema migrations introduced in U2 + U4 + U5:
 *
 *   - supabase/migrations-archive/20260511_extend_client_workspaces_for_clients_section.sql
 *   - supabase/migrations-archive/20260511_create_client_interviews.sql
 *   - supabase/migrations-archive/20260511_create_client_workspace_audit_log.sql
 *   - supabase/migrations-archive/20260511_extend_lens_versions_for_clients_section.sql
 *   - supabase/migrations-archive/20260511_link_lenses_to_client_workspaces.sql (U4)
 *   - supabase/migrations-archive/20260512_delete_test_client_workspaces.sql (U5)
 *
 * Tables, triggers, RLS policies and CHECK constraints all live in Postgres,
 * so meaningful behavioural assertions require a real Supabase test DB.
 * Until U2's follow-up brings a test-DB strategy online, those scenarios
 * are recorded here as `it.todo` placeholders.
 *
 * The SQL-string assertions below are real, runnable smoke tests that catch
 * accidental deletion of critical fragments (someone refactoring a migration
 * and dropping a trigger, policy, CHECK constraint, etc).
 *
 * To run the DB-backed scenarios locally once a test DB exists:
 *   1. Start a local Supabase: `supabase start`
 *   2. Apply migrations: `supabase db reset` (or `supabase migration up`)
 *   3. Export `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`
 *   4. `npm run test:run`
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.resolve(__dirname, '../../../supabase/migrations-archive');

function readMigration(filename: string): string {
  return readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
}

const extendClientWorkspacesSql = readMigration(
  '20260511_extend_client_workspaces_for_clients_section.sql',
);
const createClientInterviewsSql = readMigration(
  '20260511_create_client_interviews.sql',
);
const createAuditLogSql = readMigration(
  '20260511_create_client_workspace_audit_log.sql',
);
const extendLensVersionsSql = readMigration(
  '20260511_extend_lens_versions_for_clients_section.sql',
);
const linkLensesToClientWorkspacesSql = readMigration(
  '20260511_link_lenses_to_client_workspaces.sql',
);
const promoteMasterToDefinitiveSql = readMigration(
  '20260511_create_promote_master_to_definitive_fn.sql',
);
const deleteTestClientWorkspacesSql = readMigration(
  '20260512_delete_test_client_workspaces.sql',
);
const promoteMasterRequireAmSql = readMigration(
  '20260512_promote_master_to_definitive_require_am.sql',
);

describe('20260511_extend_client_workspaces_for_clients_section (SQL smoke checks)', () => {
  it('adds am_user_id with FK to publishers', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS am_user_id uuid REFERENCES publishers\(id\) ON DELETE SET NULL/,
    );
  });

  it('adds editorial_owner_name as a free-text column', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS editorial_owner_name text/,
    );
  });

  it('adds interview_date as timestamptz (denormalized for sort)', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS interview_date timestamptz/,
    );
  });

  it('adds primary_beats as a text[] with empty-array default', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS primary_beats text\[\] NOT NULL DEFAULT '\{\}'/,
    );
  });

  it('adds next_refresh_due as date', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS next_refresh_due date/,
    );
  });

  it('adds updated_by with FK to publishers', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES publishers\(id\) ON DELETE SET NULL/,
    );
  });

  it('adds version with NOT NULL DEFAULT 1 (optimistic locking)', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1/,
    );
  });

  it('defines the increment_client_workspace_version trigger function', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /CREATE OR REPLACE FUNCTION increment_client_workspace_version\(\)/,
    );
    // Increments version and stamps updated_at
    expect(extendClientWorkspacesSql).toMatch(
      /NEW\.version\s*:=\s*COALESCE\(OLD\.version,\s*0\)\s*\+\s*1/,
    );
    expect(extendClientWorkspacesSql).toMatch(/NEW\.updated_at\s*:=\s*now\(\)/);
  });

  it('drops the trigger before creating it (idempotent re-run)', () => {
    expect(extendClientWorkspacesSql).toMatch(
      /DROP TRIGGER IF EXISTS trg_increment_client_workspace_version ON client_workspaces/,
    );
    expect(extendClientWorkspacesSql).toMatch(
      /CREATE TRIGGER trg_increment_client_workspace_version[\s\S]+BEFORE UPDATE ON client_workspaces/,
    );
  });
});

describe('20260511_create_client_interviews (SQL smoke checks)', () => {
  it('creates the client_interviews table idempotently', () => {
    expect(createClientInterviewsSql).toMatch(
      /CREATE TABLE IF NOT EXISTS client_interviews/,
    );
  });

  it('declares client_workspace_id as NOT NULL FK with cascade delete', () => {
    expect(createClientInterviewsSql).toMatch(
      /client_workspace_id uuid NOT NULL REFERENCES client_workspaces\(id\) ON DELETE CASCADE/,
    );
  });

  it('has nullable transcript (manual capture path)', () => {
    // transcript text without NOT NULL
    expect(createClientInterviewsSql).toMatch(/transcript text,/);
  });

  it('declares interview_question_set, captured_answers, field_origin_flags as jsonb', () => {
    expect(createClientInterviewsSql).toMatch(
      /interview_question_set jsonb NOT NULL DEFAULT '\{\}'::jsonb/,
    );
    expect(createClientInterviewsSql).toMatch(
      /captured_answers jsonb NOT NULL DEFAULT '\{\}'::jsonb/,
    );
    expect(createClientInterviewsSql).toMatch(
      /field_origin_flags jsonb NOT NULL DEFAULT '\{\}'::jsonb/,
    );
  });

  it('has archived_at for soft-delete', () => {
    expect(createClientInterviewsSql).toMatch(/archived_at timestamptz/);
  });

  it('creates indexes that exclude archived rows', () => {
    expect(createClientInterviewsSql).toMatch(
      /idx_client_interviews_workspace_id[\s\S]+WHERE archived_at IS NULL/,
    );
    expect(createClientInterviewsSql).toMatch(
      /idx_client_interviews_workspace_active[\s\S]+\(client_workspace_id, created_at DESC\)[\s\S]+WHERE archived_at IS NULL/,
    );
  });

  it('enables RLS', () => {
    expect(createClientInterviewsSql).toMatch(
      /ALTER TABLE client_interviews ENABLE ROW LEVEL SECURITY/,
    );
  });

  it('restricts access to staff users via is_staff(auth.uid())', () => {
    expect(createClientInterviewsSql).toMatch(
      /DROP POLICY IF EXISTS "Staff can manage client_interviews" ON client_interviews/,
    );
    expect(createClientInterviewsSql).toMatch(
      /CREATE POLICY "Staff can manage client_interviews"[\s\S]+FOR ALL[\s\S]+is_staff\(auth\.uid\(\)\)/,
    );
  });

  it('attaches a BEFORE UPDATE trigger to bump updated_at', () => {
    expect(createClientInterviewsSql).toMatch(
      /CREATE OR REPLACE FUNCTION set_client_interview_updated_at\(\)/,
    );
    expect(createClientInterviewsSql).toMatch(
      /BEFORE UPDATE ON client_interviews/,
    );
  });
});

describe('20260511_create_client_workspace_audit_log (SQL smoke checks)', () => {
  it('creates the table idempotently', () => {
    expect(createAuditLogSql).toMatch(
      /CREATE TABLE IF NOT EXISTS client_workspace_audit_log/,
    );
  });

  it('constrains `field` to the four auditable values', () => {
    expect(createAuditLogSql).toMatch(
      /CHECK \(field IN \('am_user_id','editorial_owner_name','next_refresh_due','definitive_transition'\)\)/,
    );
  });

  it('declares changed_by as NOT NULL FK with ON DELETE RESTRICT', () => {
    expect(createAuditLogSql).toMatch(
      /changed_by uuid NOT NULL REFERENCES publishers\(id\) ON DELETE RESTRICT/,
    );
  });

  it('creates a (workspace_id, changed_at DESC) index for the audit drawer', () => {
    expect(createAuditLogSql).toMatch(
      /idx_audit_log_workspace_id_changed_at[\s\S]+\(client_workspace_id, changed_at DESC\)/,
    );
  });

  it('enables RLS', () => {
    expect(createAuditLogSql).toMatch(
      /ALTER TABLE client_workspace_audit_log ENABLE ROW LEVEL SECURITY/,
    );
  });

  it('grants SELECT to staff users', () => {
    expect(createAuditLogSql).toMatch(
      /CREATE POLICY "Staff can read audit log"[\s\S]+FOR SELECT[\s\S]+is_staff\(auth\.uid\(\)\)/,
    );
  });

  it('grants INSERT to staff users', () => {
    expect(createAuditLogSql).toMatch(
      /CREATE POLICY "Staff can insert audit log"[\s\S]+FOR INSERT[\s\S]+is_staff\(auth\.uid\(\)\)/,
    );
  });

  it('does NOT declare a FOR UPDATE policy (append-only)', () => {
    expect(createAuditLogSql).not.toMatch(
      /CREATE POLICY[^\n]+FOR UPDATE/,
    );
  });

  it('does NOT declare a FOR DELETE policy (append-only)', () => {
    expect(createAuditLogSql).not.toMatch(
      /CREATE POLICY[^\n]+FOR DELETE/,
    );
  });
});

describe('20260511_extend_lens_versions_for_clients_section (SQL smoke checks)', () => {
  it('adds created_by with FK to publishers (nullable for legacy rows)', () => {
    expect(extendLensVersionsSql).toMatch(
      /ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES publishers\(id\) ON DELETE SET NULL/,
    );
  });

  it("adds lens_type as NOT NULL DEFAULT 'qa' (auto-backfills existing rows)", () => {
    expect(extendLensVersionsSql).toMatch(
      /ADD COLUMN IF NOT EXISTS lens_type text NOT NULL DEFAULT 'qa'/,
    );
  });

  it('adds the lens_type CHECK constraint via an idempotent DO block', () => {
    expect(extendLensVersionsSql).toMatch(
      /lens_versions_lens_type_check[\s\S]+CHECK \(lens_type IN \('sample','qa','master'\)\)/,
    );
    expect(extendLensVersionsSql).toMatch(
      /IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint\s*WHERE conname = 'lens_versions_lens_type_check'/,
    );
  });

  it('documents both new columns with COMMENT ON COLUMN', () => {
    expect(extendLensVersionsSql).toMatch(
      /COMMENT ON COLUMN lens_versions\.lens_type IS/,
    );
    expect(extendLensVersionsSql).toMatch(
      /COMMENT ON COLUMN lens_versions\.created_by IS/,
    );
  });
});

describe('20260511_link_lenses_to_client_workspaces (SQL smoke checks)', () => {
  it('adds client_workspace_id with FK to client_workspaces and ON DELETE CASCADE', () => {
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS client_workspace_id uuid REFERENCES client_workspaces\(id\) ON DELETE CASCADE/,
    );
  });

  it('adds lens_type as a nullable text column (legacy rows stay NULL)', () => {
    // Nullable — no NOT NULL — so existing operator-scoped lens rows are
    // unaffected by the migration.
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /ADD COLUMN IF NOT EXISTS lens_type text;/,
    );
  });

  it('adds the lens_type CHECK constraint via an idempotent DO block', () => {
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /lenses_lens_type_check[\s\S]+CHECK \(lens_type IS NULL OR lens_type IN \('sample','qa','master'\)\)/,
    );
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint WHERE conname = 'lenses_lens_type_check'/,
    );
  });

  it('creates a PARTIAL unique index on (client_workspace_id, lens_type)', () => {
    // Partial — only applies to Clients-section lenses, so legacy
    // operator-scoped rows are not constrained.
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS idx_lenses_workspace_type_unique[\s\S]+\(client_workspace_id, lens_type\)[\s\S]+WHERE client_workspace_id IS NOT NULL AND lens_type IS NOT NULL/,
    );
  });

  it('creates a (partial) lookup index on client_workspace_id', () => {
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /CREATE INDEX IF NOT EXISTS idx_lenses_workspace_id[\s\S]+\(client_workspace_id\)[\s\S]+WHERE client_workspace_id IS NOT NULL/,
    );
  });

  it('documents both new columns with COMMENT ON COLUMN', () => {
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /COMMENT ON COLUMN lenses\.client_workspace_id IS/,
    );
    expect(linkLensesToClientWorkspacesSql).toMatch(
      /COMMENT ON COLUMN lenses\.lens_type IS/,
    );
  });
});

describe('20260511_create_promote_master_to_definitive_fn (SQL smoke checks)', () => {
  it('creates the promote_master_to_definitive function via CREATE OR REPLACE (idempotent)', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(
      /CREATE OR REPLACE FUNCTION promote_master_to_definitive\(/,
    );
  });

  it('declares the three uuid parameters in order', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(
      /p_lens_id uuid,\s*p_version_id uuid,\s*p_user_id uuid/,
    );
  });

  it('returns a table with the documented status + metadata columns', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(/RETURNS TABLE \(/);
    expect(promoteMasterToDefinitiveSql).toMatch(/status text/);
    expect(promoteMasterToDefinitiveSql).toMatch(/definitive_version_id uuid/);
    expect(promoteMasterToDefinitiveSql).toMatch(/am_name text/);
    expect(promoteMasterToDefinitiveSql).toMatch(
      /previous_definitive_version_id uuid/,
    );
  });

  it('runs SECURITY DEFINER with a pinned search_path', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(/SECURITY DEFINER/);
    expect(promoteMasterToDefinitiveSql).toMatch(
      /SET search_path = public/,
    );
  });

  it('locks the target version FOR UPDATE before mutating', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(/FOR UPDATE/);
  });

  it('inserts an audit row with field=definitive_transition', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(
      /INSERT INTO client_workspace_audit_log[\s\S]+'definitive_transition'/,
    );
  });

  it('grants EXECUTE to authenticated and service_role', () => {
    expect(promoteMasterToDefinitiveSql).toMatch(
      /GRANT EXECUTE ON FUNCTION promote_master_to_definitive\(uuid, uuid, uuid\) TO authenticated/,
    );
    expect(promoteMasterToDefinitiveSql).toMatch(
      /GRANT EXECUTE ON FUNCTION promote_master_to_definitive\(uuid, uuid, uuid\) TO service_role/,
    );
  });
});

describe('20260512_delete_test_client_workspaces (SQL smoke checks)', () => {
  it('deletes from client_workspaces (not TRUNCATE, not another table)', () => {
    expect(deleteTestClientWorkspacesSql).toMatch(
      /DELETE FROM client_workspaces/,
    );
  });

  it('includes all 4 test workspace UUIDs', () => {
    expect(deleteTestClientWorkspacesSql).toContain(
      'f5755f71-4899-4558-93cd-fc87c20d2857',
    );
    expect(deleteTestClientWorkspacesSql).toContain(
      '72337ee9-2312-4585-a175-9811179280cd',
    );
    expect(deleteTestClientWorkspacesSql).toContain(
      '532fa39d-08df-46e7-8359-88f55f00039a',
    );
    expect(deleteTestClientWorkspacesSql).toContain(
      'ec7511dc-310f-4097-8bbe-afdf0efab599',
    );
  });

  it('includes the name-guard clause (AND name IN (...)) to defend against UUID seed reuse', () => {
    expect(deleteTestClientWorkspacesSql).toContain('AND name IN (');
  });

  it('includes all 4 test workspace names in the name-guard', () => {
    expect(deleteTestClientWorkspacesSql).toContain("'testing'");
    expect(deleteTestClientWorkspacesSql).toContain("'test xxx brand'");
    expect(deleteTestClientWorkspacesSql).toContain("'News site A47'");
    expect(deleteTestClientWorkspacesSql).toContain("'Test Fashion Brand'");
  });
});

describe('20260512_promote_master_to_definitive_require_am (SQL smoke checks)', () => {
  it('re-defines the function idempotently via CREATE OR REPLACE FUNCTION', () => {
    expect(promoteMasterRequireAmSql).toMatch(
      /CREATE OR REPLACE FUNCTION promote_master_to_definitive\(/,
    );
  });

  it("introduces the new 'no_am' status literal", () => {
    expect(promoteMasterRequireAmSql).toMatch(/'no_am'::text/);
  });

  it('contains the am_user_id IS NOT NULL AM-required check clause', () => {
    expect(promoteMasterRequireAmSql).toMatch(/am_user_id IS NOT NULL/);
  });

  it('returns no_am with NULL metadata when the AM is missing', () => {
    // The function emits the same 5-column shape on every status. When
    // status='no_am' the four metadata columns must be NULL so the JS
    // helper's discriminated mapping (no metadata for this variant) stays
    // honest.
    expect(promoteMasterRequireAmSql).toMatch(
      /RETURN QUERY SELECT 'no_am'::text,\s*NULL::uuid,\s*NULL::timestamptz,\s*NULL::text,\s*NULL::uuid/,
    );
  });

  it('runs SECURITY DEFINER with a pinned search_path (preserved from prior migration)', () => {
    expect(promoteMasterRequireAmSql).toMatch(/SECURITY DEFINER/);
    expect(promoteMasterRequireAmSql).toMatch(/SET search_path = public/);
  });

  it('preserves the LANGUAGE plpgsql declaration', () => {
    expect(promoteMasterRequireAmSql).toMatch(/LANGUAGE plpgsql/);
  });

  it('still locks the target version FOR UPDATE (preserved from prior migration)', () => {
    expect(promoteMasterRequireAmSql).toMatch(/FOR UPDATE/);
  });

  it('still inserts an audit row with field=definitive_transition (preserved)', () => {
    expect(promoteMasterRequireAmSql).toMatch(
      /INSERT INTO client_workspace_audit_log[\s\S]+'definitive_transition'/,
    );
  });

  it('grants EXECUTE to authenticated and service_role (preserved)', () => {
    expect(promoteMasterRequireAmSql).toMatch(
      /GRANT EXECUTE ON FUNCTION promote_master_to_definitive\(uuid, uuid, uuid\) TO authenticated/,
    );
    expect(promoteMasterRequireAmSql).toMatch(
      /GRANT EXECUTE ON FUNCTION promote_master_to_definitive\(uuid, uuid, uuid\) TO service_role/,
    );
  });

  it("updates the COMMENT to advertise the new no_am status in the status list", () => {
    expect(promoteMasterRequireAmSql).toMatch(
      /COMMENT ON FUNCTION promote_master_to_definitive\(uuid, uuid, uuid\)[\s\S]+no_am/,
    );
  });
});

// ─── DB-backed scenarios (require a Supabase test DB) ───

describe('client_workspaces extensions (requires Supabase test DB)', () => {
  it.todo('new columns exist with the correct types and defaults');
  it.todo('UPDATE on client_workspaces increments `version` by 1');
  it.todo('UPDATE on client_workspaces refreshes `updated_at`');
  it.todo('repeating the migration twice does not error');
});

describe('client_interviews behaviour (requires Supabase test DB)', () => {
  it.todo('staff user can INSERT / SELECT / UPDATE client_interviews rows');
  it.todo('non-staff authenticated user is denied SELECT and INSERT');
  it.todo('archived_at IS NULL filter works as expected');
  it.todo('updated_at bumps on UPDATE via the trigger');
});

describe('client_workspace_audit_log behaviour (requires Supabase test DB)', () => {
  it.todo('staff INSERT succeeds with all required fields');
  it.todo('staff UPDATE is denied (append-only enforcement)');
  it.todo('staff DELETE is denied (append-only enforcement)');
  it.todo('non-staff authenticated user is denied SELECT and INSERT');
  it.todo("INSERT with field='unknown_value' fails the CHECK constraint");
});

describe('lens_versions extensions (requires Supabase test DB)', () => {
  it.todo("existing rows are backfilled to lens_type = 'qa'");
  it.todo("INSERT with lens_type='invalid' fails the CHECK constraint");
  it.todo('INSERT with lens_type in {sample, qa, master} succeeds');
});

describe('lenses → client_workspaces link (requires Supabase test DB)', () => {
  it.todo('legacy operator-scoped rows keep client_workspace_id = NULL after migration');
  it.todo('partial unique index allows multiple legacy rows with NULL client_workspace_id');
  it.todo('partial unique index rejects duplicate (workspace_id, lens_type)');
  it.todo("INSERT with lens_type='invalid' fails the CHECK constraint");
  it.todo('DELETE on parent client_workspaces cascades to lenses');
});

describe('promote_master_to_definitive behaviour (requires Supabase test DB)', () => {
  // AE5 verbatim: Definitive on March 1 by Sarah → re-gen on April 15 creates
  // a new draft; prior Definitive is preserved in history; lens_id pointer
  // continues to reference the previous Definitive until the new draft is
  // promoted. Exercises the function's "clear prior + set new + audit"
  // contract end-to-end.
  it.todo('AE5: re-gen on a Definitive lens keeps the prior Definitive flag cleared and the new draft non-Definitive');
  it.todo('flips is_definitive atomically and writes one audit row with field=definitive_transition');
  it.todo('updates client_workspaces.lens_id to the lens row');
  it.todo('returns status=not_found when target version_id does not exist');
  it.todo('returns status=stale when target version is not current');
  it.todo('returns status=already_definitive when target is already promoted (idempotent no-op)');
  it.todo('Two concurrent callers: exactly one writes the new Definitive (SELECT FOR UPDATE serialises)');
});
