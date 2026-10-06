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
import {
  FOOTAGE_TOTAL_BUDGET_MS,
  WATCHED_POSTS_PER_ACCOUNT,
  WATCHED_TOTAL_BUDGET_MS,
} from '../morning-pack'
import {
  ACCOUNT_POSTS_TIMEOUT_SECS,
  ACCOUNT_POSTS_WAIT_MS,
} from '@/lib/ingest/instagram-account-posts'
import {
  TIKTOK_ACCOUNT_POSTS_TIMEOUT_SECS,
  TIKTOK_ACCOUNT_POSTS_WAIT_MS,
} from '@/lib/ingest/tiktok-account-posts'
import { WATCHED_ACCOUNTS_MAX, WATCHED_ACCOUNTS_READ_PER_MORNING } from '../types'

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

/**
 * ENG-599 — doubling the accounts a morning reads must not cost it its own time.
 *
 * Andre raised `WATCHED_ACCOUNTS_READ_PER_MORNING` from 5 to 10 on 2026-09-10, on the measurement
 * that reading 5 leaves one morning in 8 with nothing on the card. That doubles the VENDOR SPEND,
 * which was the decision. It must not also double the WALL CLOCK, and the only reason it does not
 * is that `withCap` races all accounts in parallel against one timer.
 *
 * This is exactly the shape the file's original defect had: two constants in two files that must
 * agree, where the suite stays green while they do not.
 */
describe('the watched-account step still fits after the read cap doubled (ENG-599)', () => {
  it('gives the whole step less time than one routine is guaranteed', () => {
    // The step is bounded by ONE timer regardless of how many accounts it polls, so raising the
    // account count cannot push it past this. If someone ever makes the reads sequential, this
    // fails — which is the point.
    expect(WATCHED_TOTAL_BUDGET_MS).toBeLessThan(MIN_MS_PER_ROUTINE)
  })

  it('leaves room for the model call after the accounts are read', () => {
    // Reading accounts and then thinking about them happen in series inside one routine.
    expect(WATCHED_TOTAL_BUDGET_MS + MORNING_MODEL_WORST_CASE_MS).toBeLessThanOrEqual(
      MORNING_PACK_ALLOWANCE_MS + MORNING_MODEL_WORST_CASE_MS,
    )
    expect(WATCHED_TOTAL_BUDGET_MS).toBeLessThanOrEqual(MORNING_PACK_ALLOWANCE_MS)
  })

  it('holds the read cap Andre set, against the storage cap it now equals', () => {
    // 10 and 10. The gap between what a client may STORE and what a morning READS is what the
    // setup screen had to apologise for in ENG-596; it now only opens for A47's 11 legacy accounts.
    // ENG-1025 (5 Oct): 25 and 25, once the watch list started leading the morning.
    // Andre, 6 Oct: 16 and 16 — each read is a 4 GB Apify run, all at once, under a 64 GB account limit.
    expect(WATCHED_ACCOUNTS_READ_PER_MORNING).toBe(16)
    expect(WATCHED_ACCOUNTS_READ_PER_MORNING).toBeLessThanOrEqual(WATCHED_ACCOUNTS_MAX)
  })

  it('bounds the worst-case posts the bar has to judge', () => {
    // 10 accounts x 8 posts = 80 read, before the bar. Judging is a filter over an array, not a
    // vendor call, so this is a sanity ceiling rather than a budget — it exists so that raising
    // either constant makes someone look at this number.
    // ENG-1025: 25 x 8 = 200. Andre, 6 Oct 2026: every post of the last 24 hours, up to 150 an
    // account, so (since the 16-account cap) 16 x 150 = 2,400 raw posts at worst. The bar (more than 500 likes or 5,000 views)
    // cleared 13–37% of a busy account's day when measured, and the two judges after it (beat filter,
    // news screen) still cap at 120 STORIES — clusters of posts that cleared the bar.
    expect(WATCHED_ACCOUNTS_READ_PER_MORNING * WATCHED_POSTS_PER_ACCOUNT).toBeLessThanOrEqual(2_400)
  })
})

/**
 * ENG-607 — the vendor-timeout chain, for BOTH readers.
 *
 * The bug this exists for, found by reading production logs on 2026-09-11:
 *
 *   [instagram-account-posts] run did not succeed { handle: 'variety', status: 'TIMED-OUT' }
 *
 * Apify was killing the run at the 45 s WE asked for, and the morning reported the account as one
 * it "could not be read". A different account failed each run because 45 s sat on the edge — a cold
 * actor spends much of it booting. The failures looked random and account-specific; they were
 * neither.
 *
 * And the TikTok reader had drifted the other way: a 100 s poll deadline inside a 60 s step budget,
 * so `withCap` cut every slow run before the reader's own patience was ever tested. Two constants
 * describing a wait the caller would never grant, green the whole time.
 *
 * This is the same shape as the file's original defect — constants in separate files that must
 * agree, where the suite stays green while they do not.
 */
describe('the watched-account vendor timeouts agree with the step that runs them (ENG-607)', () => {
  const readers = [
    { name: 'instagram', timeoutSecs: ACCOUNT_POSTS_TIMEOUT_SECS, waitMs: ACCOUNT_POSTS_WAIT_MS },
    { name: 'tiktok', timeoutSecs: TIKTOK_ACCOUNT_POSTS_TIMEOUT_SECS, waitMs: TIKTOK_ACCOUNT_POSTS_WAIT_MS },
  ]

  it('⚠ lets APIFY give up before we stop listening', () => {
    // The other order leaves a run still executing and still charging after we walk away, which is
    // `indeterminate` — an unknown external effect somebody has to chase, not a failure.
    for (const reader of readers) {
      expect(reader.timeoutSecs * 1_000).toBeLessThan(reader.waitMs)
    }
  })

  it('⚠ lets the READER give up before the step abandons it', () => {
    // TikTok's 100 s wait against a 60 s step budget was unreachable: `withCap` cut the run first
    // and the account was counted unreadable when it was merely slow.
    for (const reader of readers) {
      expect(reader.waitMs).toBeLessThan(WATCHED_TOTAL_BUDGET_MS)
    }
  })

  it('still fits the pack, and costs it no wall clock', () => {
    // The footage step runs in PARALLEL with this one, so the pack's duration is the larger of the
    // two — not their sum. Staying under it means raising this budget was free.
    expect(WATCHED_TOTAL_BUDGET_MS).toBeLessThanOrEqual(FOOTAGE_TOTAL_BUDGET_MS)
    expect(WATCHED_TOTAL_BUDGET_MS).toBeLessThanOrEqual(MORNING_PACK_ALLOWANCE_MS)
  })

  it('gives a cold actor room — 45 seconds was measured too short', () => {
    // Not a round number for its own sake: below about a minute the boot time dominates and the
    // scrape is what gets cut. If someone lowers this, the TIMED-OUT mornings come back.
    for (const reader of readers) expect(reader.timeoutSecs).toBeGreaterThanOrEqual(60)
  })
})

describe('the watch list fits the Apify account memory limit (Andre, 6 Oct 2026)', () => {
  it('never reads more accounts at once than 64 GB holds at 4 GB a read', () => {
    const APIFY_ACCOUNT_MEMORY_MB = 65_536
    const ACCOUNT_READ_MEMORY_MB = 4_096
    expect(WATCHED_ACCOUNTS_READ_PER_MORNING * ACCOUNT_READ_MEMORY_MB).toBeLessThanOrEqual(APIFY_ACCOUNT_MEMORY_MB)
    expect(WATCHED_ACCOUNTS_MAX).toBe(16)
  })
})
