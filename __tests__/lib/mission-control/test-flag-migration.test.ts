/**
 * ENG-436 U1 — the `is_test` column and its one-off backfill.
 *
 * The column and the backfill live in Postgres, so the load-bearing behaviour is a DB fact. These
 * tests are the runnable guard on the two things about this file that a later edit could quietly
 * break:
 *
 *  1. The backfill predicate. It decides which of today's workspaces disappear from the launchpad
 *     grid on the day this is applied. The regex is lifted OUT of the SQL file rather than copied
 *     into the test, so what is asserted below is the predicate that actually ships — a test with
 *     its own copy of the pattern passes happily while the file says something else.
 *  2. `is_test` staying OUT of `client_workspaces_block_client_writes()` (KTD4). Every other flag
 *     added to this table went INTO that guard, so the odd one out needs an assertion saying the
 *     omission is the decision. Adding it there would break the Add Client insert, which writes
 *     under a user JWT.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../../..')

// The file starts staged in `prepared/` and is graduated into `migrations/` once an operator has
// hand-run it against production. Both locations are legitimate; exactly one must hold the file, or
// the hand-run record in prepared/README.md has lost track of it.
const STAGED = path.join(REPO_ROOT, 'supabase/prepared/PREPARED_20260828_client_workspaces_test_flag.sql')
const GRADUATED = path.join(REPO_ROOT, 'supabase/migrations/20260828_02_client_workspaces_test_flag.sql')

function readTestFlagSql(): string {
  const present = [STAGED, GRADUATED].filter(existsSync)
  expect(present, 'the is_test migration must live in exactly one of prepared/ or migrations/').toHaveLength(1)
  return readFileSync(present[0], 'utf8')
}

const sql = readTestFlagSql()

/**
 * Postgres `~*` and a JavaScript `/i` regex agree on this pattern: under case-insensitivity both
 * read `[^a-z]` as "not a letter", so the word boundary behaves identically. That equivalence is
 * what makes the mirror below a real proof of the shipped predicate rather than an approximation.
 */
function backfillPredicate(): RegExp {
  const match = sql.match(/name\s+~\*\s+'([^']+)'/)
  expect(match, 'the backfill must match names with a `name ~* \'…\'` predicate').not.toBeNull()
  return new RegExp(match![1], 'i')
}

describe('is_test column migration (SQL smoke checks)', () => {
  it('adds is_test as a NOT NULL boolean defaulting to false, idempotently', () => {
    expect(sql).toMatch(
      /ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false/,
    )
    expect(sql).toMatch(/COMMENT ON COLUMN public\.client_workspaces\.is_test/)
  })

  it('runs the column change and the backfill in one transaction', () => {
    expect(sql).toMatch(/BEGIN;/)
    expect(sql).toMatch(/COMMIT;/)
  })

  it('leaves is_test out of the server-managed write guard (KTD4)', () => {
    // Adding is_test to this function would reject the Add Client insert, which runs under a user
    // JWT. The flag is a staff display preference with no authority attached — the opposite kind of
    // column from is_personal and the onboarding-gate columns that guard does cover.
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION public\.client_workspaces_block_client_writes/)
  })

  it('scopes the backfill to non-archived, non-personal, not-already-flagged rows', () => {
    const backfill = sql.slice(sql.indexOf('UPDATE public.client_workspaces'))
    expect(backfill).toMatch(/archived_at IS NULL/)
    expect(backfill).toMatch(/is_personal = false/)
    // The re-run guard. Without it, a second hand-run re-flags workspaces staff have unflagged
    // through the edit dialog — silently undoing a human decision.
    expect(backfill).toMatch(/is_test = false/)
  })
})

describe('backfill predicate (AE15 — the names it must and must not flag)', () => {
  const predicate = backfillPredicate()

  it.each([
    'xyz-2 (test)',
    'test xxxx',
    'Daman markets 2 (test)',
    'andre-trungphan (test)',
    'Daman Markets — QA Asad (test)',
  ])('flags %s', (name) => {
    expect(predicate.test(name)).toBe(true)
  })

  it('does not flag Daman Markets_Amna', () => {
    // AE15's named counter-example: a real client whose name has no "test" in it at all.
    expect(predicate.test('Daman Markets_Amna')).toBe(false)
  })

  it.each([
    ['Testament Media', 'a real word that merely starts with "test"'],
    ['testing ground', '"test" as a prefix of a longer word'],
    ['Latest Media', '"test" buried inside another word'],
    ['Protest Daily', '"test" as a suffix of another word'],
  ])('does not flag %s (%s)', (name) => {
    expect(predicate.test(name)).toBe(false)
  })

  it.each([
    ['Asad_test', 'underscore counts as a word boundary'],
    ['TEST client', 'uppercase'],
    ['ZZ Gate Test 5 Aug', 'mixed case, mid-name'],
  ])('flags %s (%s)', (name) => {
    expect(predicate.test(name)).toBe(true)
  })
})
