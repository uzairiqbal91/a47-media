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
 * inverted or re-scoped policy contains all the same words.
 */
const MIGRATION_PATH = path.resolve(
  __dirname,
  '../../../../supabase/migrations/20260905_01_editorial_routines.sql',
)
const SQL = fs.readFileSync(MIGRATION_PATH, 'utf8')

describe('20260905_01_editorial_routines.sql', () => {
  it('creates every table this unit owns, re-runnably', () => {
    for (const table of EDITORIAL_TABLES) {
      expect(SQL).toMatch(new RegExp(String.raw`CREATE TABLE IF NOT EXISTS public\.${table} \(`))
    }
  })

  it.each(EDITORIAL_TABLES)('%s has row level security enabled', (table) => {
    expect(SQL).toMatch(new RegExp(String.raw`ALTER TABLE public\.${table} ENABLE ROW LEVEL SECURITY;`))
  })

  it.each(EDITORIAL_TABLES)('%s has ONE creator-or-staff SELECT policy, scoped through its workspace', (table) => {
    // The whole statement, including the USING clause. A policy that dropped `archived_at IS NULL`,
    // or scoped `w.id` to the wrong column, or widened `FOR SELECT` to `FOR ALL`, contains every
    // word a fragment match would look for.
    expect(SQL).toMatch(
      new RegExp(
        String.raw`CREATE POLICY ${table}_creator_or_staff_select\s*` +
          String.raw`ON public\.${table} FOR SELECT TO authenticated\s*` +
          String.raw`USING \(\s*` +
          String.raw`EXISTS \(\s*` +
          String.raw`SELECT 1 FROM public\.client_workspaces w\s*` +
          String.raw`WHERE w\.id = ${table}\.client_workspace_id\s*` +
          String.raw`AND w\.archived_at IS NULL\s*` +
          String.raw`AND \(w\.created_by = \(SELECT auth\.uid\(\)\) OR public\.is_staff\(\(SELECT auth\.uid\(\)\)\)\)\s*` +
          String.raw`\)\s*\);`,
        'm',
      ),
    )
  })

  it.each(EDITORIAL_TABLES)('%s is revoked from anon and authenticated', (table) => {
    expect(SQL).toMatch(new RegExp(String.raw`REVOKE ALL ON TABLE public\.${table} FROM anon, authenticated;`))
  })

  it.each(EDITORIAL_TABLES)('%s has no INSERT, UPDATE or DELETE policy', (table) => {
    // RLS denies by default and every write here is on the service client. A write policy would
    // hand a browser-scoped key the ability to confirm its own plan.
    const policies = [...SQL.matchAll(new RegExp(String.raw`CREATE POLICY \w+\s*ON public\.${table} FOR (\w+)`, 'g'))]
    expect(policies.map((m) => m[1])).toEqual(['SELECT'])
  })

  it('drops each policy by name before creating it, so a re-run is a clean no-op', () => {
    for (const table of EDITORIAL_TABLES) {
      expect(SQL).toMatch(
        new RegExp(String.raw`DROP POLICY IF EXISTS ${table}_creator_or_staff_select ON public\.${table};`),
      )
    }
  })

  it('declares the three unique claims the crons insert against', () => {
    // Each of these IS a claim mechanism, not a data-integrity nicety: the code inserts and reads
    // 23505 rather than asking whether a row exists.
    expect(SQL).toMatch(/client_workspace_id uuid NOT NULL UNIQUE REFERENCES public\.client_workspaces\(id\)/)
    expect(SQL).toMatch(/CONSTRAINT daily_plans_routine_date_unique UNIQUE \(routine_id, plan_date\)/)
    expect(SQL).toMatch(/CONSTRAINT editorial_weekly_reviews_routine_week_unique UNIQUE \(routine_id, week_start\)/)
  })

  it('indexes the two sweeps and the reaper', () => {
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plans_deadline_sweep_idx\s*ON public\.daily_plans \(status, deadline_at\)\s*WHERE status = 'proposed';/,
    )
    expect(SQL).toMatch(
      /CREATE INDEX IF NOT EXISTS daily_plans_stale_planning_idx\s*ON public\.daily_plans \(created_at\)\s*WHERE status = 'planning';/,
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

  it('reuses the baseline updated_at trigger function on the three mutable tables', () => {
    for (const table of ['editorial_routines', 'daily_plans', 'daily_plan_items']) {
      expect(SQL).toMatch(new RegExp(String.raw`DROP TRIGGER IF EXISTS set_${table}_updated_at ON public\.${table};`))
      expect(SQL).toMatch(
        new RegExp(
          String.raw`CREATE TRIGGER set_${table}_updated_at\s*` +
            String.raw`BEFORE UPDATE ON public\.${table}\s*` +
            String.raw`FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at_column\(\);`,
        ),
      )
    }
    // Reused, never redeclared: a second copy of `NEW.updated_at = now()` is how two tables'
    // timestamps start meaning different things.
    expect(SQL).not.toMatch(/CREATE (OR REPLACE )?FUNCTION public\.update_updated_at_column/)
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

  it('never grants to anon or authenticated', () => {
    // Paired with the REVOKE assertions above so this is not a negative-only test: those establish
    // what the file DOES do, and this catches a GRANT added later that would undo them.
    expect([...SQL.matchAll(/GRANT .* TO (anon|authenticated)/g)]).toEqual([])
  })
})
