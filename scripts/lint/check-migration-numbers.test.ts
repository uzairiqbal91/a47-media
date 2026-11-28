import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findDuplicateNumbers } from './check-migration-numbers.mjs'

describe('migration number guard', () => {
  it('passes the current migrations folder', () => {
    const files = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
    const { numbers } = JSON.parse(readFileSync(join(__dirname, 'migration-number-baseline.json'), 'utf8'))
    expect(findDuplicateNumbers(files, numbers)).toEqual([])
  })

  it('fails a new file that reuses a number', () => {
    const errors = findDuplicateNumbers(['20261201_01_a.sql', '20261201_01_b.sql', '20261201_02_c.sql'])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('20261201_01 is used by 2 files')
  })

  it('fails a third file on a number the baseline already allows twice', () => {
    const baseline = { '20261123_05': ['20261123_05_ad_check_audit.sql', '20261123_05_farm_watch_event_spenders.sql'] }
    const files = [...baseline['20261123_05'], '20261123_05_new_thing.sql']
    expect(findDuplicateNumbers(files, baseline)).toEqual([
      expect.stringContaining('Give 20261123_05_new_thing.sql the next free number'),
    ])
  })

  it('treats a letter suffix as its own number and ignores other naming styles', () => {
    expect(findDuplicateNumbers([
      '20261030_02a_x.sql', '20261030_02b_y.sql',
      '20260715_brand_kit_ingest.sql', '20260715_agent_runtime_schema.sql',
      '20260722090000_a.sql', '20260722090000_b.sql',
      'README.md',
    ])).toEqual([])
  })
})
