import { describe, expect, it } from 'vitest'

import {
  MORNING_MAX_TOKENS,
  MORNING_MODEL,
  MORNING_MODEL_ATTEMPTS,
  MORNING_MODEL_WORST_CASE_MS,
  MORNING_REASONING,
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

/**
 * The 2026-09-08 outage, pinned.
 *
 * Every routine failed all three attempts and no client got a card, because the model's THINKING is
 * unbounded by default and spends the same budget as the answer: 15,331 of 16,000 tokens, leaving a
 * truncated JSON that fails the schema. The two budgets the file above guards were both fine — the
 * one nobody was watching was the third.
 *
 * These assertions are cheap and they are not decoration: dropping `MORNING_REASONING` restores the
 * outage exactly, and it is one deletion away at all times because it reads like a tuning knob.
 */
describe('the morning bounds the model’s thinking, not just its clock', () => {
  it('sends a reasoning bound at all — without one the run spends its whole budget thinking', () => {
    expect(MORNING_REASONING).toBeDefined()
    expect(MORNING_REASONING.effort).toBeDefined()
  })

  it('keeps that bound low enough to leave the answer room inside the token budget', () => {
    // Measured on the real 80-candidate prompt: 'low' spent 453–1,128 reasoning tokens across three
    // samples and finished in 39–50 s. Unbounded spent 15,331 and never finished at all.
    expect(['none', 'low']).toContain(MORNING_REASONING.effort)
  })

  it('leaves the answer the larger share of the completion budget', () => {
    // The answer is ~4,000–5,500 tokens (3 picks, 5 backups, 8 rejections, seven scores each).
    // A budget that cannot hold that plus its thinking is the trap, whatever the clock says.
    expect(MORNING_MAX_TOKENS).toBeGreaterThanOrEqual(16_000)
  })

  it('still names a model whose reasoning behaviour was actually measured', () => {
    // Per-MODEL, never per-family: "Anthropic emits no reasoning tokens" was true until Sonnet 5 and
    // is what let the outage through. A swap here needs its own measurement, not this one.
    expect(MORNING_MODEL).toBe('anthropic/claude-sonnet-5')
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
