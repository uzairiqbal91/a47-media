import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  EDITORIAL_NOTIFICATION_TYPES,
  HELD_REASONS,
  ITEM_BUCKETS,
  ITEM_DECISIONS,
  ITEM_EXECUTION_STATUSES,
  ITEM_FORMATS,
  ITEM_KINDS,
  OFF_LIMITS_KEYS,
  PLAN_STATUSES,
  ROUTINE_DEFAULTS,
  ROUTINE_STATUSES,
  clearedFootageAccountSchema,
  formatPreferencesSchema,
  itemFootageSchema,
  itemMaterialSchema,
  offLimitsSchema,
  planContextSchema,
  planItemDraftSchema,
  planSourceSchema,
  routinePatchSchema,
  routineStatusSchema,
  weeklyReviewReportSchema,
} from '../types'

const MIGRATION = fs.readFileSync(
  path.resolve(__dirname, '../../../../supabase/migrations/20260905_01_editorial_routines.sql'),
  'utf8',
)

/**
 * ENG-531 — the vocabulary, and the one thing that can silently disagree with the database.
 *
 * The enum tests are cheap. The tests that earn their place are the ones comparing
 * `ROUTINE_DEFAULTS` and each status list against the MIGRATION TEXT, because those two copies live
 * in different languages and nothing else compares them: a `max_pieces` default of 3 here and 2 in
 * the SQL would produce a routine whose behaviour depended on whether the setup interview sent the
 * column, and nobody would notice until a client counted their posts.
 */
describe('editorial vocabulary', () => {
  it('accepts every default the routine ships with', () => {
    expect(formatPreferencesSchema.parse(ROUTINE_DEFAULTS.format_preferences)).toEqual({
      prefer_clip_reel: true,
    })
    expect(offLimitsSchema.parse(ROUTINE_DEFAULTS.off_limits)).toEqual({
      war_conflict: true,
      politics_elections: true,
      religion_beyond_practical: true,
      private_individuals_crime: true,
    })
    expect(routineStatusSchema.parse('active')).toBe('active')
    expect(planContextSchema.parse({})).toEqual({})
    expect(itemMaterialSchema.parse({})).toEqual({})
  })

  it('applies the four off-limits defaults when the object is empty', () => {
    // The four topic classes are off BY DEFAULT (D9). An empty object arriving from an older row
    // must mean "all four on", never "nothing is off limits".
    expect(offLimitsSchema.parse({})).toEqual({
      war_conflict: true,
      politics_elections: true,
      religion_beyond_practical: true,
      private_individuals_crime: true,
    })
  })

  it('rejects a value that is not in an enum', () => {
    expect(routineStatusSchema.safeParse('sleeping').success).toBe(false)
    expect(planItemDraftSchema.safeParse({ headline: 'h', reason: 'r', bucket: 'sports' }).success).toBe(false)
    expect(planItemDraftSchema.safeParse({ headline: 'h', reason: 'r', format: 'tweet' }).success).toBe(false)
    expect(itemFootageSchema.safeParse({ status: 'borrowed' }).success).toBe(false)
    expect(clearedFootageAccountSchema.safeParse({ platform: 'tiktok', handle: 'x' }).success).toBe(false)
  })

  it('refuses a pick with no reason — the reason IS the card', () => {
    expect(planItemDraftSchema.safeParse({ headline: 'Parking rules change', reason: '' }).success).toBe(false)
    expect(planItemDraftSchema.safeParse({ headline: '', reason: 'because' }).success).toBe(false)
  })

  it('defaults a draft pick to not-risky with empty sources', () => {
    const parsed = planItemDraftSchema.parse({ headline: 'h', reason: 'r' })
    expect(parsed.risk_flag).toBe(false)
    expect(parsed.sources).toEqual([])
    expect(parsed.material).toEqual({})
  })

  it('rejects an unknown key on a routine patch instead of ignoring it', () => {
    // `.strict()` matters more than it looks: a patch is a partial write, so a key the schema
    // stripped would be a setting the client believes they changed and nothing changed.
    expect(routinePatchSchema.safeParse({ max_pieces: 3 }).success).toBe(true)
    expect(routinePatchSchema.safeParse({ maxPieces: 3 }).success).toBe(false)
    expect(routinePatchSchema.safeParse({ max_pieces: 9 }).success).toBe(false)
    expect(routinePatchSchema.safeParse({ silence_cap: -1 }).success).toBe(false)
    expect(routinePatchSchema.safeParse({ morning_time: '8:30am' }).success).toBe(false)
    expect(routinePatchSchema.safeParse({ morning_time: '08:30' }).success).toBe(true)
    expect(routinePatchSchema.safeParse({ morning_time: '08:30:00' }).success).toBe(true)
    expect(routinePatchSchema.safeParse({ slot_times: [] }).success).toBe(false)
  })

  it('keeps unknown keys on the record-shaped jsonb columns', () => {
    // `context`, `report` and `material` are RECORDS of what a run saw. A schema that stripped
    // unknown keys would quietly delete a field a later unit added the moment an older reader
    // round-tripped the row.
    const context = planContextSchema.parse({ weekday: 'Saturday', something_new: 42 })
    expect(context).toMatchObject({ weekday: 'Saturday', something_new: 42 })
    const report = weeklyReviewReportSchema.parse({ days_planned: 5, future_metric: 'x' })
    expect(report).toMatchObject({ days_planned: 5, future_metric: 'x', reach_available: false })
  })

  it('defaults the weekly review to reach NOT available', () => {
    // Post for Me exposes no analytics. A report that omitted reach would read as zero reach.
    expect(weeklyReviewReportSchema.parse({}).reach_available).toBe(false)
  })

  it('accepts a source with a feed article id and one without', () => {
    expect(planSourceSchema.safeParse({ title: 't', url: 'https://kt.example/a' }).success).toBe(true)
    expect(
      planSourceSchema.safeParse({
        title: 't',
        url: 'https://kt.example/a',
        publisher: 'Khaleej Times',
        feed_article_id: '4e6d9e2a-1111-4222-8333-444444444444',
      }).success,
    ).toBe(true)
    expect(planSourceSchema.safeParse({ url: 'https://kt.example/a' }).success).toBe(false)
  })
})

describe('the enums match the migration this repo will apply', () => {
  const checkFor = (column: string): string => {
    // Grabs `CHECK (<column> IN ( … ))` including a multi-line list.
    const match = new RegExp(String.raw`CHECK\s*\(\s*${column}\s+IN\s*\(([^)]*)\)`, 'm').exec(MIGRATION)
    expect(match, `no CHECK found for ${column} in the migration`).not.toBeNull()
    return match![1]
  }

  const assertListed = (column: string, values: readonly string[]) => {
    const body = checkFor(column)
    const inSql = [...body.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect(new Set(inSql)).toEqual(new Set(values))
  }

  it('routine status', () => assertListed('status', ROUTINE_STATUSES))
  it('plan status', () => {
    const body = MIGRATION.slice(MIGRATION.indexOf('CREATE TABLE IF NOT EXISTS public.daily_plans'))
    const match = /CHECK \(status IN \(([^)]*)\)/.exec(body)
    expect(match).not.toBeNull()
    const inSql = [...match![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect(new Set(inSql)).toEqual(new Set(PLAN_STATUSES))
  })
  // `daily_plan_items.kind` is the FIRST `CHECK (kind IN (…))` in the file; `editorial_routine_runs`
  // has one too, which is why this asserts a set rather than "the file contains these words".
  it('item kind', () => assertListed('kind', ITEM_KINDS))
  it('item decision', () => assertListed('decision', ITEM_DECISIONS))
  it('item execution status', () => assertListed('execution_status', ITEM_EXECUTION_STATUSES))
  it('item bucket', () => assertListed('bucket', ITEM_BUCKETS))
  it('item format', () => assertListed('format', ITEM_FORMATS))

  it('the four new notification types are all in the widened CHECK', () => {
    for (const type of EDITORIAL_NOTIFICATION_TYPES) {
      expect(MIGRATION).toMatch(new RegExp(String.raw`'${type}'::text`))
    }
  })

  it('the routine defaults are the column defaults', () => {
    // ⚠ The pair that can silently disagree. `upsertRoutine` sends an explicit row built from
    // ROUTINE_DEFAULTS, and the migration's DEFAULT covers anything it does not send. Two different
    // answers here means a routine's behaviour depends on which path created it.
    expect(MIGRATION).toMatch(/timezone text NOT NULL DEFAULT 'Asia\/Dubai'/)
    expect(MIGRATION).toMatch(/morning_time time NOT NULL DEFAULT '08:30'/)
    expect(MIGRATION).toMatch(/deadline_time time NOT NULL DEFAULT '11:00'/)
    expect(MIGRATION).toMatch(/slot_times time\[\] NOT NULL DEFAULT '\{13:00,17:00,21:00\}'/)
    expect(MIGRATION).toMatch(/max_pieces int NOT NULL DEFAULT 3 CHECK \(max_pieces BETWEEN 1 AND 4\)/)
    expect(MIGRATION).toMatch(/silence_cap int NOT NULL DEFAULT 3 CHECK \(silence_cap BETWEEN 0 AND 4\)/)
    expect(MIGRATION).toMatch(/weekend_max_pieces int NOT NULL DEFAULT 2/)
    expect(MIGRATION).toMatch(/publish_enabled boolean NOT NULL DEFAULT true/)
    expect(MIGRATION).toMatch(/platforms text\[\] NOT NULL DEFAULT '\{instagram\}'/)
    expect(MIGRATION).toMatch(/scan_platforms text\[\] NOT NULL DEFAULT '\{x,reddit\}'/)

    expect(ROUTINE_DEFAULTS.timezone).toBe('Asia/Dubai')
    expect(ROUTINE_DEFAULTS.morning_time).toBe('08:30')
    expect(ROUTINE_DEFAULTS.deadline_time).toBe('11:00')
    expect([...ROUTINE_DEFAULTS.slot_times]).toEqual(['13:00', '17:00', '21:00'])
    expect(ROUTINE_DEFAULTS.max_pieces).toBe(3)
    expect(ROUTINE_DEFAULTS.silence_cap).toBe(3)
    expect(ROUTINE_DEFAULTS.weekend_max_pieces).toBe(2)
    expect(ROUTINE_DEFAULTS.publish_enabled).toBe(true)
    expect([...ROUTINE_DEFAULTS.platforms]).toEqual(['instagram'])
    expect([...ROUTINE_DEFAULTS.scan_platforms]).toEqual(['x', 'reddit'])
    expect([...ROUTINE_DEFAULTS.cleared_footage_accounts]).toEqual([])
    for (const key of OFF_LIMITS_KEYS) {
      expect(ROUTINE_DEFAULTS.off_limits[key]).toBe(true)
      expect(MIGRATION).toMatch(new RegExp(`"${key}":true`))
    }
  })

  it('names both hold reasons the confirmation can write', () => {
    expect(HELD_REASONS.riskFlaggedOnSilence).toBe('risk_flagged_on_silence')
    expect(HELD_REASONS.silenceCap).toBe('silence_cap')
  })
})
