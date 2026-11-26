#!/usr/bin/env node
/**
 * Static guard: no two files in supabase/migrations/ share a `YYYYMMDD_NN` number.
 *
 * WHY (ENG-2410): `20261123_05_ad_check_audit.sql` and `20261123_05_farm_watch_event_spenders.sql`
 * shared a number. Only one reached production's migration history, and the other was missed.
 *
 * The numbers that were already shared when this guard landed are listed, file by file, in
 * migration-number-baseline.json. Applied migrations are never renamed, so they stay there.
 * A new file that reuses any number fails, even a number already on that list.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const BASELINE = join(dirname(fileURLToPath(import.meta.url)), 'migration-number-baseline.json')
const NUMBERED = /^(\d{8}_\d{2}[a-z]?)_.+\.sql$/

export function findDuplicateNumbers(fileNames, baseline = {}) {
  const groups = new Map()
  for (const name of fileNames) {
    const number = NUMBERED.exec(name)?.[1]
    if (number) groups.set(number, [...(groups.get(number) ?? []), name])
  }
  const errors = []
  for (const [number, names] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    if (names.length < 2) continue
    const known = new Set(baseline[number] ?? [])
    const added = names.filter(name => !known.has(name)).sort()
    if (!added.length) continue
    const fix = known.size ? `Give ${added.join(', ')} the next free number.` : 'Give the file you added the next free number.'
    errors.push(`${number} is used by ${names.length} files: ${names.sort().join(', ')}. ${fix}`)
  }
  return errors
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
  const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')).numbers
  const errors = findDuplicateNumbers(files, baseline)
  if (errors.length) {
    console.error('Migration files must not share a YYYYMMDD_NN number:')
    for (const error of errors) console.error(`  ${error}`)
    process.exit(1)
  }
  console.log('OK: no new migration file reuses a YYYYMMDD_NN number')
}
