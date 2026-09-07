import { describe, expect, it } from 'vitest'

import {
  MORNING_MODEL_ATTEMPTS,
  MORNING_MODEL_WORST_CASE_MS,
  MORNING_TIMEOUT_MS,
  MORNING_VENDOR_RETRIES,
} from '../morning-prompt'
import {
  MIN_MS_PER_ROUTINE,
  MORNING_PACK_ALLOWANCE_MS,
  SWEEP_BUDGET_MS,
} from '../morning-sweep'

/**
 * ENG-555 review — the morning's time budget, asserted as ONE chain.
 *
 * The defect this exists for: `MORNING_TIMEOUT_MS` was doubled to 240 s in one file while
 * `MIN_MS_PER_ROUTINE` stayed at 120 s in another, so the sweep would start a routine with half the
 * time one model call was allowed to take. The full suite was green at 12,189 tests.
 *
 * When that happens the cost is not one missing card. `claimPlanForDate` has already inserted the
 * row, so a killed run leaves the plan in `planning` where `(routine_id, plan_date)` UNIQUE blocks
 * every retry until the reaper frees it twenty minutes later — and the reclaim bumps `attempt`,
 * which changes the scan idempotency key and charges both trending scans again.
 *
 * The sibling sweep already had this guard (`editorial-sweep/route.test.ts` asserts its budget
 * against `maxDuration`); the morning route had no route test at all.
 */

/** `src/app/api/cron/editorial-morning/route.ts`. Asserted below against the file itself. */
const MORNING_ROUTE_MAX_DURATION_S = 300

describe('the morning run fits inside its route', () => {
  it('reserves at least what one routine can actually consume', () => {
    // The whole point: the sweep must not start work it cannot finish.
    expect(MIN_MS_PER_ROUTINE).toBeGreaterThanOrEqual(MORNING_MODEL_WORST_CASE_MS)
  })

  it('derives the worst case from the parts rather than restating a number', () => {
    expect(MORNING_MODEL_WORST_CASE_MS).toBe(
      MORNING_TIMEOUT_MS * MORNING_MODEL_ATTEMPTS * MORNING_VENDOR_RETRIES,
    )
    expect(MIN_MS_PER_ROUTINE).toBe(MORNING_MODEL_WORST_CASE_MS + MORNING_PACK_ALLOWANCE_MS)
  })

  it('leaves the whole per-routine worst case inside the route ceiling', () => {
    expect(MIN_MS_PER_ROUTINE).toBeLessThanOrEqual(MORNING_ROUTE_MAX_DURATION_S * 1_000)
  })

  it('keeps the sweep budget under the route ceiling, with room to answer', () => {
    expect(SWEEP_BUDGET_MS).toBeLessThan(MORNING_ROUTE_MAX_DURATION_S * 1_000)
  })

  it('caps the vendor client’s own retries — its default would multiply the budget by three', () => {
    // `callOpenRouter` defaults to 3 and retries any error not naming OpenRouter, which an
    // AbortSignal TimeoutError does not. Unset, one morning could spend 3 x 2 x the per-fetch
    // budget inside a 300 s route.
    expect(MORNING_VENDOR_RETRIES).toBe(1)
  })
})

describe('the route still says what this test assumes', () => {
  it('declares maxDuration = 300', async () => {
    // Read from the route, so a change there fails HERE rather than silently invalidating the
    // arithmetic above.
    const fs = await import('node:fs')
    const path = await import('node:path')
    const source = fs.readFileSync(
      path.resolve(__dirname, '../../../app/api/cron/editorial-morning/route.ts'),
      'utf8',
    )
    expect(source).toMatch(
      new RegExp(String.raw`export const maxDuration = ${MORNING_ROUTE_MAX_DURATION_S}\b`),
    )
  })
})
