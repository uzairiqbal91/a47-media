import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  isPlanDate,
  readReviewWeek,
  todayReviewHref,
  TODAY_REVIEW_PARAM,
} from '../today-date-param'

/**
 * ENG-539 (ENG-529 U8) — modelled on `today-date-param-has-a-reader.test.ts`, and for its reason.
 *
 * `OnboardingReceipt` shipped a button pointing at `?prompt=first-piece` and NOTHING EVER READ IT.
 * The string occurred exactly once in `src/` — at the link that emitted it — so the button had never
 * done anything, for anyone, since the day it shipped.
 *
 * `?review=` has three emitters and two readers spread over a cron, a bell, a page and a route, and
 * they ship in one change but live in five files. So the first block asserts the WHOLE CHAIN: the
 * notification builds the href from the shared builder, the page reads the param, the value reaches
 * `TodayCard` as `reviewWeek`, the card hands it to the section, and the section sends it to the
 * route that answers it. Naming the constant proves none of that.
 */

const SRC = join(process.cwd(), 'src')
const read = (relative: string) => readFileSync(join(SRC, relative), 'utf8')

describe('the ?review= param is read, all the way from the bell to the store', () => {
  it('the page reads it and hands it to the card', () => {
    const page = read('app/w/[workspaceId]/today/page.tsx')

    expect(page).toContain('readReviewWeek')
    expect(page).toContain('TODAY_REVIEW_PARAM')
    // Imported AND invoked, AND the result reaches the component. An import alone satisfies a grep
    // and does nothing at runtime.
    expect(page).toMatch(/readReviewWeek\(query\[TODAY_REVIEW_PARAM\]\)/)
    expect(page).toMatch(/<TodayCard[\s\S]*reviewWeek=\{reviewWeek\}/)
  })

  it('the card passes it to the review section rather than dropping it', () => {
    const card = read('components/workspace/today/TodayCard.tsx')

    expect(card).toMatch(/reviewWeek\?:\s*string \| null/)
    expect(card).toMatch(/<TodayWeeklyReview[\s\S]*week=\{reviewWeek\}/)
  })

  it('the section sends it to the route under the ROUTE’s own param name', () => {
    const section = read('components/workspace/today/TodayWeeklyReview.tsx')

    // The page's param is `?review=` and the route's is `?week=` — two names for one value, both
    // spelled in `today-date-param.ts` and both read by the same validator. The rename is exactly
    // where a hand-built string would break, so the whole query branch is asserted rather than the
    // constant's name: a `toContain('REVIEW_WEEK_PARAM')` would still pass if the param were built
    // and then never appended to the URL.
    expect(section).toContain('REVIEW_WEEK_PARAM')
    expect(section).toMatch(
      /week \? `\?\$\{REVIEW_WEEK_PARAM\}=\$\{encodeURIComponent\(week\)\}` : ''/,
    )
    expect(section).toMatch(/fetch\(`\/api\/w\/\$\{workspaceId\}\/today\/review\$\{query\}`/)
  })

  it('the GET route reads that same name, and refuses a repeated one', () => {
    const route = read('app/api/w/[workspaceId]/today/review/route.ts')

    expect(route).toContain('readReviewWeek')
    // `getAll`, not `get`: `get` returns the FIRST of a repeated param, which would silently pick
    // one where the reader is built to refuse.
    expect(route).toMatch(/searchParams\.getAll\(REVIEW_WEEK_PARAM\)/)
    expect(route).toMatch(/loadWeeklyReviewView\([\s\S]*weekStart[\s\S]*\)/)
  })

  it('both spellings are read by ONE validator, so they cannot mean two things', () => {
    const module = read('components/workspace/today/today-date-param.ts')
    expect(module).toMatch(/export const TODAY_REVIEW_PARAM = 'review'/)
    expect(module).toMatch(/export const REVIEW_WEEK_PARAM = 'week'/)
    // One reader, one date check. Two parsers is how `?review=` and `?week=` start disagreeing
    // about whether 29 February 2026 exists.
    expect(read('app/api/w/[workspaceId]/today/review/route.ts')).toContain('readReviewWeek')
    expect(read('app/w/[workspaceId]/today/page.tsx')).toContain('readReviewWeek')
  })

  it('the notification links here through the shared href builder, not a hand-built string', () => {
    const store = read('lib/editorial/weekly-review.ts')

    expect(store).toContain('todayReviewHref')
    expect(store).toMatch(/href: todayReviewHref\(routine\.client_workspace_id, weekStart\)/)
    // A hand-built `/w/${id}/today?review=…` would round-trip today and break the day the param is
    // renamed — the failure this module exists to make impossible.
    expect(store).not.toMatch(/\?review=\$\{/)
  })

  it('the section links earlier weeks through the same builder', () => {
    const section = read('components/workspace/today/TodayWeeklyReview.tsx')
    expect(section).toMatch(/todayReviewHref\(workspaceId, value\)/)
    expect(section).not.toMatch(/\?review=\$\{/)
  })
})

describe('the review param fails closed', () => {
  it('round-trips a week the reader recognises', () => {
    const href = todayReviewHref('ws-1', '2026-08-31')
    const value = new URL(href, 'https://example.com').searchParams.get(TODAY_REVIEW_PARAM)

    expect(readReviewWeek(value ?? undefined)).toBe('2026-08-31')
  })

  it('omits the param entirely for "the latest", rather than emitting an empty one', () => {
    expect(todayReviewHref('ws-1')).toBe('/w/ws-1/today')
    expect(todayReviewHref('ws-1', null)).toBe('/w/ws-1/today')
    expect(todayReviewHref('ws-1', '   ')).toBe('/w/ws-1/today')
  })

  it('drops a week it could not read rather than putting it in the URL', () => {
    expect(todayReviewHref('ws-1', 'last week')).toBe('/w/ws-1/today')
  })

  it('refuses a repeated param rather than picking one arbitrarily', () => {
    expect(readReviewWeek(['2026-08-31', '2026-08-24'])).toBeNull()
  })

  it('refuses anything that is not a real calendar date', () => {
    expect(readReviewWeek('2026-13-01')).toBeNull()
    expect(readReviewWeek('2026-02-31')).toBeNull()
    expect(readReviewWeek('31-08-2026')).toBeNull()
    expect(readReviewWeek('')).toBeNull()
    expect(readReviewWeek(undefined)).toBeNull()
  })

  it('shares ONE validator with ?date=, rather than a second copy of it', () => {
    // Two date validators on one page is how `?date=` and `?review=` start disagreeing about
    // whether 29 February 2026 exists.
    expect(isPlanDate('2028-02-29')).toBe(true)
    expect(readReviewWeek('2028-02-29')).toBe('2028-02-29')
    expect(isPlanDate('2026-02-29')).toBe(false)
    expect(readReviewWeek('2026-02-29')).toBeNull()
  })

  it('encodes a workspace id that would otherwise break the path', () => {
    expect(todayReviewHref('ws/../other', '2026-08-31')).toBe('/w/ws%2F..%2Fother/today?review=2026-08-31')
  })
})
