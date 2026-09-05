import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  TODAY_DATE_PARAM,
  isPlanDate,
  readTodayDate,
  todayHref,
  todaySetupHref,
} from '../today-date-param'

/**
 * ENG-533 (ENG-529 U3) — modelled on `first-piece-param-has-a-reader.test.ts`, and for its reason.
 *
 * `OnboardingReceipt` shipped a "Write my first piece" button pointing at `?prompt=first-piece`.
 * Nothing read it. The string occurred exactly once in `src/` — at the link emitting it — so the
 * button had never done anything, for anyone, since the day it shipped.
 *
 * The history strip on the morning card is the same shape: a row of dates that each add a query
 * string, and one page that has to choose a plan from it. Naming the constant does not fix that —
 * a named constant with no consumer is the same dead link with better spelling. So the first block
 * asserts the WIRING: a real reader exists, in files OTHER than the one that emits the link.
 */

const SRC = join(process.cwd(), 'src')
const read = (relative: string) => readFileSync(join(SRC, relative), 'utf8')

describe('the ?date= param has readers, and they are not the emitter', () => {
  it('the page reads it — a consumer that is not the emitter', () => {
    const page = read('app/w/[workspaceId]/today/page.tsx')

    expect(page).toContain('readTodayDate')
    expect(page).toContain('TODAY_DATE_PARAM')
    // Imported AND invoked, and the result actually reaches the card. An import alone would satisfy
    // a grep and do nothing at runtime.
    expect(page).toMatch(/readTodayDate\(query\[TODAY_DATE_PARAM\]\)/)
    expect(page).toMatch(/<TodayCard[\s\S]*date=\{date\}/)
  })

  it('the GET route reads it too, so a deep link answers with the right day', () => {
    const route = read('app/api/w/[workspaceId]/today/route.ts')

    expect(route).toContain('readTodayDate')
    // `getAll`, not `get`: `get` returns the FIRST of a repeated param, which would silently pick
    // one where the reader is built to refuse. The whole fail-closed rule rides on this line.
    expect(route).toMatch(/searchParams\.getAll\(TODAY_DATE_PARAM\)/)
    expect(route).toMatch(/loadTodayView\([\s\S]*date[\s\S]*\)/)
  })

  it('the emitter is the history strip, and it uses the shared href builder', () => {
    const card = read('components/workspace/today/TodayCard.tsx')

    expect(card).toContain('todayHref')
    // A hand-built `/w/${id}/today?date=…` would round-trip today and break the day the param is
    // renamed — the failure this module exists to make impossible.
    expect(card).toMatch(/todayHref\(workspaceId, entry\.planDate\)/)
    expect(card).not.toMatch(/\?date=\$\{/)
  })

  it('the no-routine state links at the setup interview through the same module', () => {
    // U7 builds `/w/[id]/today/setup`. The link is emitted here, so the two cannot disagree about
    // where "set up my newsroom" goes even though they ship separately.
    const card = read('components/workspace/today/TodayCard.tsx')
    expect(card).toContain('todaySetupHref')
    expect(todaySetupHref('ws-1')).toBe('/w/ws-1/today/setup')
  })
})

describe('the param helpers fail closed', () => {
  it('builds an href the reader recognises — a round trip, not two hand-written strings', () => {
    const href = todayHref('ws-1', '2026-09-05')
    const value = new URL(href, 'https://example.com').searchParams.get(TODAY_DATE_PARAM)

    expect(readTodayDate(value ?? undefined)).toBe('2026-09-05')
  })

  it('omits the param entirely for the live card rather than emitting an empty one', () => {
    // `?date=` is a value the reader would need an opinion about. The bare route already means
    // "today", so there is nothing for an empty param to say.
    expect(todayHref('ws-1')).toBe('/w/ws-1/today')
    expect(todayHref('ws-1', null)).toBe('/w/ws-1/today')
    expect(todayHref('ws-1', '  ')).toBe('/w/ws-1/today')
  })

  it('drops a date it could not read rather than putting it in the URL', () => {
    expect(todayHref('ws-1', 'yesterday')).toBe('/w/ws-1/today')
  })

  it('refuses a repeated param rather than picking one arbitrarily', () => {
    expect(readTodayDate(['2026-09-05', '2026-09-04'])).toBeNull()
  })

  it('refuses anything that is not a real calendar date', () => {
    expect(readTodayDate('2026-13-01')).toBeNull()
    expect(readTodayDate('2026-09-00')).toBeNull()
    expect(readTodayDate('05-09-2026')).toBeNull()
    expect(readTodayDate('2026-9-5')).toBeNull()
    expect(readTodayDate('')).toBeNull()
    expect(readTodayDate(undefined)).toBeNull()
  })

  it('refuses 31 February, which the regex alone accepts', () => {
    // Left in, this reaches PostgREST as a `plan_date` filter and comes back as a 22007 — a 500
    // for what is a mistyped URL.
    expect(isPlanDate('2026-02-31')).toBe(false)
    expect(readTodayDate('2026-02-31')).toBeNull()
    // …and a real leap day still passes, so the check is a date check and not a month-length guess.
    expect(isPlanDate('2028-02-29')).toBe(true)
    expect(isPlanDate('2026-02-29')).toBe(false)
  })

  it('encodes a workspace id that would otherwise break the path', () => {
    expect(todayHref('ws/../other')).toBe('/w/ws%2F..%2Fother/today')
  })
})
