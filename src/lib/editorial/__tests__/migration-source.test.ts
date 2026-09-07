import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { EDITORIAL_NOTIFICATION_TYPES, EDITORIAL_TABLES } from '../types'

/**
 * ENG-531 — the migration's SECURITY POSTURE, asserted against the file that will be hand-applied.
 *
 * ── Why a source test and not a database test ──
 * This migration is applied by hand to staging and then to production; there is no CI that runs it.
 * The window in which a missing `REVOKE` is discoverable is therefore "when someone reads the file",
 * and these six tables carry a client's whole editorial decision record — every story their agent
 * passed over, with reasons. `REVOKE ALL … FROM anon, authenticated` is what stops a browser-scoped
 * key reading another workspace's audit trail through PostgREST, and RLS alone does not do it
 * (RLS does not police TRUNCATE, and a table grant without a policy is still a grant).
 *
 * ── Why the table list is imported ──
 * `EDITORIAL_TABLES` comes from production code, so a seventh table added to the migration without
 * its policy fails HERE rather than shipping. A hardcoded list in this file would keep passing
 * while the migration grew past it — the shape that turns a source test into a tautology.
 *
 * Every assertion is a `toMatch` on the WHOLE statement, never `toContain` on a fragment: an
 * inverted or re-scoped policy contains all the same words. Identifiers are matched with an
 * optional-quote group and a word boundary, so `daily_plans` cannot satisfy an assertion about
 * `daily_plans_items` and a later `"quoted"` rename does not silently stop being checked.
 *
 * ── Why this reads SEVERAL files (ENG-560) ──
 * It read one. That was true while every editorial table was created in one migration, and it
 * stopped being true the moment a seventh arrived in its own file: the table would be added to
 * `EDITORIAL_TABLES`, the walker would look for it in `20260905_01` alone, and the failure would
 * read as "your policy is missing" when the policy was fine and the file list was wrong. Worse is
 * the tempting fix — dropping the table from `EDITORIAL_TABLES` to make the red go away, which
 * silently removes it from every security assertion below.
 *
 * So the SQL under test is every editorial migration, concatenated. A new editorial table adds its
 * file here and stays covered.
 */
const MIGRATION_PATHS = [
  '20260905_01_editorial_routines.sql',
  '20260907_01_editorial_routine_events.sql',
].map((file) => path.resolve(__dirname, '../../../../supabase/migrations/', file))

const SQL = MIGRATION_PATHS.map((file) => fs.readFileSync(file, 'utf8')).join('\n')

/** `foo` or `"foo"`, and nothing that merely starts with it. */
const ident = (name: string) => String.raw`"?${name}"?\b`

describe('the editorial migrations', () => {
  it('creates every table this unit owns, re-runnably', () => {
    for (const table of EDITORIAL_TABLES) {
      expect(SQL).toMatch(new RegExp(String.raw`CREATE TABLE IF NOT EXISTS public\.${ident(table)} \(`))
    }
  })

  it.each(EDITORIAL_TABLES)('%s has row level security enabled', (table) => {
    expect(SQL).toMatch(
      new RegExp(String.raw`ALTER TABLE public\.${ident(table)} ENABLE ROW LEVEL SECURITY;`),
    )
  })

  it.each(EDITORIAL_TABLES)('%s has ONE creator-or-staff SELECT policy, scoped through its workspace', (table) => {
    // The whole statement, including the USING clause. A policy that dropped `archived_at IS NULL`,
    // or scoped `w.id` to the wrong column, or widened `FOR SELECT` to `FOR ALL`, contains every
    // word a fragment match would look for. `FOR\s+SELECT` spans the line break the formatter puts
    // between the policy name and its target.
    expect(SQL).toMatch(
      new RegExp(
        String.raw`CREATE POLICY ${ident(`${table}_creator_or_staff_select`)}\s+` +
          String.raw`ON public\.${ident(table)}\s+FOR\s+SELECT\s+TO\s+authenticated\s+` +
          String.raw`USING \(\s*` +
          String.raw`EXISTS \(\s*` +
          String.raw`SELECT 1 FROM public\.client_workspaces w\s+` +
          String.raw`WHERE w\.id = ${ident(table)}\.client_workspace_id\s+` +
          String.raw`AND w\.archived_at IS NULL\s+` +
          String.raw`AND \(w\.created_by = \(SELECT auth\.uid\(\)\) OR public\.is_staff\(\(SELECT auth\.uid\(\)\)\)\)\s*` +
          String.raw`\)\s*\);`,
        'm',
      ),
    )
  })

  it.each(EDITORIAL_TABLES)('%s is revoked from anon and authenticated', (table) => {
    expect(SQL).toMatch(
      new RegExp(String.raw`REVOKE ALL ON TABLE public\.${ident(table)} FROM anon, authenticated;`),
    )
  })

  it.each(EDITORIAL_TABLES)('%s has no INSERT, UPDATE or DELETE policy', (table) => {
    // RLS denies by default and every write here is on the service client. A write policy would
    // hand a browser-scoped key the ability to confirm its own plan.
    const policies = [
      ...SQL.matchAll(
        new RegExp(String.raw`CREATE POLICY [\w"]+\s+ON public\.${ident(table)}\s+FOR\s+(\w+)`, 'g'),
      ),
    ]
    expect(policies.map((m) => m[1])).toEqual(['SELECT'])
  })

  it('drops each policy by name before creating it, so a re-run is a clean no-op', () => {
    for (const table of EDITORIAL_TABLES) {
      expect(SQL).toMatch(
        new RegExp(
          String.raw`DROP POLICY IF EXISTS ${ident(`${table}_creator_or_staff_select`)} ON public\.${ident(table)};`,
        ),
      )
    }
  })

  it.each(MIGRATION_PATHS)('%s records that its SELECT policies are intentionally inert', (file) => {
    // Otherwise the next reader "fixes" the apparent contradiction by adding a grant.
    //
    // PER FILE. Asserted against the concatenated corpus this was a tautology the moment a second
    // migration arrived: the new file words the note differently and does not match, but the test
    // was green because `20260905_01`'s text satisfied it. The guard the docblock says protects the
    // seventh table protected only the first six.
    const text = fs.readFileSync(file, 'utf8')
    expect(text).toMatch(/INTENTIONALLY INERT|intentionally INERT/)
  })

  it('declares the three unique claims the crons insert against', () => {
    // Each of these IS a claim mechanism, not a data-integrity nicety: the code inserts and reads
    // 23505 rather than asking whether a row exists.
    expect(SQL).toMatch(/client_workspace_id uuid NOT NULL UNIQUE REFERENCES public\.client_workspaces\(id\)/)
    expect(SQL).toMatch(/CONSTRAINT daily_plans_routine_date_unique UNIQUE \(routine_id, plan_date\)/)
    expect(SQL).toMatch(/CONSTRAINT editorial_weekly_reviews_routine_week_unique UNIQUE \(routine_id, week_start\)/)
  })

  it('indexes the two sweeps and the reaper', () => {
    // `status` is the PARTIAL PREDICATE, not a leading key column: every row in the index already
    // has that value, so including it would only widen the tuple and stop `deadline_at` ordering
    // the scan.
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plans_deadline_sweep_idx\s*ON public\.daily_plans \(deadline_at\)\s*WHERE status = 'proposed';/,
    )
    // Keyed on `updated_at`, because a plan can ENTER `planning` more than once (a reclaimed
    // attempt) and on `created_at` the second attempt inherits the first one's age.
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plans_stale_planning_idx\s*ON public\.daily_plans \(updated_at\)\s*WHERE status = 'planning';/,
    )
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plan_items_execution_slot_idx\s*ON public\.daily_plan_items \(execution_status, slot_at\)/,
    )
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plan_items_plan_kind_position_idx\s*ON public\.daily_plan_items \(plan_id, kind, position\);/,
    )
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plan_events_plan_created_idx\s*ON public\.daily_plan_events \(plan_id, created_at\);/,
    )
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS editorial_routine_runs_routine_started_idx\s*ON public\.editorial_routine_runs \(routine_id, started_at DESC\);/,
    )
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plans_workspace_date_idx\s*ON public\.daily_plans \(client_workspace_id, plan_date DESC\);/,
    )
  })

  it('gives the morning run a bounded retry instead of losing the day', () => {
    // `(routine_id, plan_date)` UNIQUE is permanent, so a crashed run would otherwise hold the
    // claim forever and the client would simply get no card for that date.
    expect(SQL).toMatch(/attempt int NOT NULL DEFAULT 1 CHECK \(attempt BETWEEN 1 AND 3\)/)
  })

  it("stores post_id as TEXT — Post for Me's ids are not uuids", () => {
    expect(SQL).toMatch(/^\s*post_id text,$/m)
  })

  it('keeps the audit trail when its item is deleted', () => {
    // SET NULL, not CASCADE. "The client dropped this pick" is a fact about a day; deleting the
    // item it names must not delete the record that it happened.
    expect(SQL).toMatch(
      /item_id uuid REFERENCES public\.daily_plan_items\(id\) ON DELETE SET NULL,/,
    )
  })

  it('reuses the baseline updated_at trigger function on the three mutable tables', () => {
    for (const table of ['editorial_routines', 'daily_plans', 'daily_plan_items']) {
      expect(SQL).toMatch(
        new RegExp(String.raw`DROP TRIGGER IF EXISTS set_${table}_updated_at ON public\.${ident(table)};`),
      )
      expect(SQL).toMatch(
        new RegExp(
          String.raw`CREATE TRIGGER set_${table}_updated_at\s+` +
            String.raw`BEFORE UPDATE ON public\.${ident(table)}\s+` +
            String.raw`FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at_column\(\);`,
        ),
      )
    }
    // Reused, never redeclared: a second copy of `NEW.updated_at = now()` is how two tables'
    // timestamps start meaning different things.
    expect(SQL).not.toMatch(/CREATE (OR REPLACE )?FUNCTION public\.update_updated_at_column/)
  })

  it('extends the archive trigger to stop routines, keeping its automation body', () => {
    // `archived_at` has MORE THAN ONE WRITER (20260830_01's own reason for putting the rule in a
    // trigger), and a routine that keeps running does not merely spend credits — it PUBLISHES to a
    // client's live Instagram account after the relationship has ended.
    expect(SQL).toMatch(
      /CREATE OR REPLACE FUNCTION public\.client_workspaces_pause_automations_on_archive\(\)/,
    )
    // The 20260830_01 body, verbatim: extending must not drop the pause it already did.
    expect(SQL).toMatch(
      /UPDATE public\.automations\s+SET status = 'paused',\s+updated_at = now\(\)\s+WHERE client_workspace_id = NEW\.id\s+AND status <> 'paused';/,
    )
    expect(SQL).toMatch(
      /UPDATE public\.editorial_routines\s+SET status = 'archived',\s+paused_at = now\(\),\s+pause_reason = 'workspace archived',\s+updated_at = now\(\)\s+WHERE client_workspace_id = NEW\.id\s+AND status <> 'archived';/,
    )
    // The SQL twin of `cancelUnexecutedItems`: pick/backup only, terminal states left alone.
    //
    // ✅ DIVERGENCE CLOSED (ENG-552). This assertion used to pin the OPPOSITE — it asserted the
    // absence of `publishing` and carried a ⚠ KNOWN DIVERGENCE note naming the migration that would
    // fix it. `20260907_02_archive_spares_publishing.sql` is that migration, and
    // `migration-source-archive-trigger.test.ts` asserts the replacement body.
    //
    // What stays here is the ORIGINAL file's text, unchanged, because this file is the record of
    // what `20260905_01` says and that migration is applied in production. The effective definition
    // is the later one; a reader who only gets this far is sent there by the comment rather than
    // left believing the old predicate is live.
    expect(SQL).toMatch(
      /UPDATE public\.daily_plan_items i[\s\S]*?AND i\.kind IN \('pick', 'backup'\)\s+AND i\.execution_status NOT IN \('published', 'failed', 'cancelled'\);/,
    )
    expect(SQL).toMatch(
      /UPDATE public\.daily_plans\s+SET status = 'cancelled',[\s\S]*?failure_reason = COALESCE\(failure_reason, 'workspace archived'\),[\s\S]*?AND status NOT IN \('completed', 'cancelled', 'empty', 'failed'\);/,
    )
  })

  it('re-asserts the archive function is out of the Data API after the CREATE OR REPLACE', () => {
    // CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project, which re-grants
    // anon/authenticated. Replacing the function without re-revoking would quietly publish it.
    for (const role of ['PUBLIC', 'anon', 'authenticated']) {
      expect(SQL).toMatch(
        new RegExp(
          String.raw`REVOKE ALL ON FUNCTION public\.client_workspaces_pause_automations_on_archive\(\) FROM ${role};`,
        ),
      )
    }
    expect(SQL).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.client_workspaces_pause_automations_on_archive\(\) TO service_role;/,
    )
  })

  it('widens notifications.type by dropping the baseline constraint BY NAME and re-adding it', () => {
    expect(SQL).toMatch(
      /ALTER TABLE public\.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;/,
    )
    // The three original types must survive the widening — dropping one would break the automation
    // notifications that four other features already write.
    for (const type of ['automation_complete', 'automation_failed', 'system']) {
      expect(SQL).toMatch(new RegExp(String.raw`'${type}'::text,?`))
    }
    for (const type of EDITORIAL_NOTIFICATION_TYPES) {
      expect(SQL).toMatch(new RegExp(String.raw`'${type}'::text,?`))
    }
    expect(SQL).toMatch(/ADD CONSTRAINT notifications_type_check\s*CHECK \(type = ANY \(ARRAY\[/)
  })

  it('is wrapped in one transaction and ends with the verify footer', () => {
    expect(SQL).toMatch(/^BEGIN;$/m)
    expect(SQL).toMatch(/^COMMIT;$/m)
    expect(SQL).toMatch(/^-- ─── Verify \(prod, after hand-apply\) ───$/m)
  })

  it('never grants a table to anon or authenticated', () => {
    // Paired with the REVOKE assertions above so this is not a negative-only test: those establish
    // what the file DOES do, and this catches a GRANT added later that would undo them. The regex
    // spans newlines because a GRANT is routinely wrapped across two lines.
    expect([...SQL.matchAll(/GRANT[\s\S]{0,200}?\sTO\s+(anon|authenticated)\b/g)]).toEqual([])
  })
})
