import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { UNCANCELLABLE_EXECUTION_STATUSES } from '../types'

/**
 * ENG-552 item 1 — the archive trigger and its TypeScript twin must spare the same states.
 *
 * ── Why a source test ──
 *
 * Same reason as `migration-source.test.ts`: this migration is hand-applied and no CI runs SQL, so
 * the window in which a mistake is discoverable is "when someone reads the file".
 *
 * ── Why the list is IMPORTED ──
 *
 * `UNCANCELLABLE_EXECUTION_STATUSES` is the production constant the TypeScript half uses. Hardcoding
 * the four strings here would let the two drift apart again in exactly the way that produced this
 * migration: `IN_FLIGHT_EXECUTION_STATUSES` gained `publishing`, and the SQL never heard about it.
 * A ninth execution state added to that array fails HERE until the SQL learns it too.
 */
const MIGRATION = path.resolve(
  __dirname,
  '../../../../supabase/migrations/20260907_02_archive_spares_publishing.sql',
)
const SQL = fs.readFileSync(MIGRATION, 'utf8')

describe('20260907_02_archive_spares_publishing.sql', () => {
  it('spares every state the TypeScript twin refuses to cancel', () => {
    const clause = /AND i\.execution_status NOT IN \(([^)]*)\);/.exec(SQL)
    expect(clause, 'the daily_plan_items predicate is missing').not.toBeNull()

    const spared = clause![1]
      .split(',')
      .map((entry) => entry.trim().replace(/^'|'$/g, ''))
      .sort()

    expect(spared).toEqual([...UNCANCELLABLE_EXECUTION_STATUSES].sort())
  })

  it('spares `publishing` by name — the state this migration exists for', () => {
    // Named explicitly as well as by the set above: the set test would still pass if someone
    // "simplified" both sides to the same wrong list.
    expect(UNCANCELLABLE_EXECUTION_STATUSES).toContain('publishing')
    expect(SQL).toMatch(/NOT IN \('published', 'failed', 'cancelled', 'publishing'\);/)
  })

  it('reproduces the rest of the function rather than paraphrasing it', () => {
    // CREATE OR REPLACE rewrites the WHOLE body, so anything omitted here is silently deleted from
    // the live definition. These are the other three things the function does.
    expect(SQL).toMatch(/UPDATE public\.automations\s+SET status = 'paused',/)
    expect(SQL).toMatch(/UPDATE public\.editorial_routines\s+SET status = 'archived',/)
    expect(SQL).toMatch(
      /UPDATE public\.daily_plans\s+SET status = 'cancelled',[\s\S]*?AND status NOT IN \('completed', 'cancelled', 'empty', 'failed'\);/,
    )
  })

  it('re-asserts the function is out of the Data API after the REPLACE', () => {
    // CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project, so a replacement that
    // forgets these hands a browser-scoped key a SECURITY DEFINER function.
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

  it('keeps SECURITY DEFINER and a pinned search_path', () => {
    expect(SQL).toMatch(/LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;/)
  })

  it('runs in one transaction and carries its own verify footer', () => {
    expect(SQL).toMatch(/^BEGIN;$/m)
    expect(SQL).toMatch(/^COMMIT;$/m)
    expect(SQL).toMatch(/─── Verify \(prod, after hand-apply\) ───/)
  })
})
