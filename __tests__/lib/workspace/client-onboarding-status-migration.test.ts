/**
 * O1 — client onboarding lifecycle state + grandfather backfill.
 *
 * The columns and the backfill live in Postgres, so the load-bearing behaviour (existing rows
 * flip to 'onboarded', new rows default to 'onboarding') is a DB fact. These SQL-string smoke
 * tests are the runnable guard that the migration file still carries the pieces the release
 * depends on — most critically the grandfather UPDATE, whose removal would lock every live
 * client (incl. berita ks) the moment the O6 gate ships.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  ONBOARDING_STATUSES,
  type OnboardingStatus,
} from '@/lib/workspace/workspace-types'

const MIGRATION_PATH = path.resolve(
  __dirname,
  '../../../supabase/migrations/20260716_client_onboarding_status.sql',
)
const migrationSql = readFileSync(MIGRATION_PATH, 'utf8')

describe('20260716_client_onboarding_status migration (SQL smoke checks)', () => {
  it('adds onboarding_status NOT NULL DEFAULT onboarding with a CHECK, idempotently', () => {
    expect(migrationSql).toMatch(
      /ADD COLUMN IF NOT EXISTS onboarding_status text NOT NULL DEFAULT 'onboarding'/,
    )
    expect(migrationSql).toMatch(
      /CHECK \(onboarding_status IN \('onboarding', 'onboarded'\)\)/,
    )
  })

  it('adds onboarded_at, onboarded_by and content_language (all nullable, idempotent)', () => {
    expect(migrationSql).toMatch(/ADD COLUMN IF NOT EXISTS onboarded_at timestamptz/)
    expect(migrationSql).toMatch(/ADD COLUMN IF NOT EXISTS onboarded_by uuid/)
    expect(migrationSql).toMatch(/ADD COLUMN IF NOT EXISTS content_language text/)
  })

  it('grandfathers every existing client to onboarded — the single hardest rule', () => {
    // Without this UPDATE the O6 gate locks every live workspace. It must set 'onboarded' and
    // stamp onboarded_at from the row's own created_at.
    expect(migrationSql).toMatch(
      /UPDATE public\.client_workspaces[\s\S]+SET onboarding_status = 'onboarded'/,
    )
    expect(migrationSql).toMatch(/onboarded_at = COALESCE\(onboarded_at, created_at, now\(\)\)/)
  })

  it('runs the ADD COLUMN + backfill atomically (BEGIN/COMMIT) so no row is observably onboarding', () => {
    expect(migrationSql).toMatch(/BEGIN;/)
    expect(migrationSql).toMatch(/COMMIT;/)
    // The UPDATE must sit between BEGIN and COMMIT.
    const begin = migrationSql.indexOf('BEGIN;')
    const update = migrationSql.indexOf('UPDATE public.client_workspaces')
    const commit = migrationSql.indexOf('COMMIT;')
    expect(begin).toBeGreaterThanOrEqual(0)
    expect(update).toBeGreaterThan(begin)
    expect(commit).toBeGreaterThan(update)
  })

  it('documents the run-BEFORE-O6 ordering contract', () => {
    expect(migrationSql).toMatch(/BEFORE the O6 hard-gate/i)
  })

  it('does not seed any specific user UUIDs (approver attribution is runtime, not baked in)', () => {
    const uuidPattern = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i
    // The berita ks id appears only inside a commented verify query, never in executable DDL.
    const executable = migrationSql
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n')
    expect(executable).not.toMatch(uuidPattern)
  })
})

describe('ONBOARDING_STATUSES constant', () => {
  it('is exactly the two lifecycle states, matching the CHECK constraint', () => {
    expect(ONBOARDING_STATUSES).toEqual(['onboarding', 'onboarded'])
  })

  it('the type derives from the constant', () => {
    const onboarding: OnboardingStatus = 'onboarding'
    const onboarded: OnboardingStatus = 'onboarded'
    expect([onboarding, onboarded]).toEqual(ONBOARDING_STATUSES)
  })
})
