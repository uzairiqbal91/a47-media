/**
 * The preview cron driver stands in for a scheduler Vercel will not run, so the two things worth
 * pinning are the two ways it could silently stop standing in:
 *
 *  1. Going stale. If the path list were kept in the script, a newly added cron would be missing
 *     from every sweep — and the newest cron is the one most likely to be under test.
 *  2. Passing on rejection. If a 401 counted as anything other than a failure, a sweep in which
 *     every single call was refused would print a clean run. That is the failure mode the repo has
 *     already recorded for the cron routes themselves ("Bearer undefined"), seen from the other end.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'

import { cronPaths, isPass, isProductionOrigin } from '../../scripts/drive-preview-crons'

describe('cronPaths', () => {
  it('returns every cron declared in vercel.json, read at call time', () => {
    const declared = (JSON.parse(readFileSync('vercel.json', 'utf8')) as {
      crons: { path: string }[]
    }).crons.map((cron) => cron.path)

    expect(cronPaths().sort()).toEqual([...declared].sort())
    expect(cronPaths().length).toBeGreaterThan(0)
  })

  /**
   * Not about the driver — about the sweep meaning something. A cron path with no route behind it
   * 404s on every tick, and 404 is not 401, so it would show up as a FAIL line pointing at the
   * deployment rather than at `vercel.json`. Catching it here says which file is wrong.
   */
  it('every declared cron path has a route file on disk', () => {
    const missing = cronPaths().filter((path) => !existsSync(`src/app${path}/route.ts`))
    expect(missing).toEqual([])
  })
})

describe('isPass', () => {
  it('treats 2xx as a pass', () => {
    expect(isPass(200)).toBe(true)
    expect(isPass(204)).toBe(true)
  })

  it('treats 401 as a FAILURE, never a skip', () => {
    expect(isPass(401)).toBe(false)
  })

  it('treats other error statuses as failures', () => {
    expect(isPass(404)).toBe(false)
    expect(isPass(500)).toBe(false)
  })

  it('treats a timeout as a pass, because a tick is a poke and not a wait', () => {
    // Several of these routes declare `maxDuration = 300` because they do genuinely long work.
    // Failing the sweep on that would make a working graphics render look like a broken cron.
    expect(isPass('timeout')).toBe(true)
  })

  it('treats a transport error as a failure', () => {
    expect(isPass('error')).toBe(false)
  })
})

describe('isProductionOrigin (ENG-2221)', () => {
  it('refuses the production hosts, where Vercel already ticks every cron', () => {
    expect(isProductionOrigin('https://a47media.com')).toBe(true)
    expect(isProductionOrigin('https://www.a47media.com')).toBe(true)
    expect(isProductionOrigin('https://WWW.A47MEDIA.COM')).toBe(true)
  })

  it('allows staging, which the runbook and this script tell you to drive', () => {
    expect(isProductionOrigin('https://stg.a47media.com')).toBe(false)
  })

  it('allows preview deployments', () => {
    expect(isProductionOrigin('https://a47-newsroom-platform-andre-abc123-a47-media.vercel.app')).toBe(false)
  })
})
