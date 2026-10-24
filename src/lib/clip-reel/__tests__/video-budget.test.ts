/** ENG-1041 — the $2-per-client-per-day video cap, from RECORDED costs. */
import { describe, expect, it } from 'vitest'

import { UNKNOWN_CALL_ESTIMATE_USD, overVideoBudget, videoSpendForDay } from '../video-budget'

/* ───────────── budget ───────────── */

function budgetService(
  reels: Array<{ cost_refs: unknown[] }>,
  ledger: Array<{ provider: string; external_id: string; cost_usd: number }>,
  choices: Array<{ cost_usd: number }> = [],
) {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (c: string, v: unknown) => { filters[c] = v; return chain },
        // The choosing calls: `.in('operation', …).gte('created_at', …)`.
        gte: () => Promise.resolve({ data: choices, error: null }),
        in: (c: string, v: unknown[]) => {
          filters[c] = v
          if (c === 'operation') return chain
          const rows = ledger.filter((row) => row.provider === filters.provider && (v as string[]).includes(row.external_id))
          return Promise.resolve({ data: rows, error: null })
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ data: table === 'editorial_reels' ? reels : [], error: null }),
      }
      return chain
    },
  } as never
}

describe('videoSpendForDay — the cap reads the ledger, not the call', () => {
  it('uses the ledger figure over the in-call figure (Phase 0: $0.001 at the call, $0.0033 in the ledger)', async () => {
    const service = budgetService(
      [{ cost_refs: [{ provider: 'apify', external_id: 'run-1', cost_usd: 0.001, recorded: true }] }],
      [{ provider: 'apify', external_id: 'run-1', cost_usd: 0.0033 }],
    )
    const spend = await videoSpendForDay(service, 'ws', '2026-10-07')
    expect(spend.fromLedgerUsd).toBeCloseTo(0.0033, 6)
    expect(spend.totalUsd).toBeCloseTo(0.0033, 6)
  })

  it('a cost the ledger has not got yet counts at what the call reported; an UNKNOWN cost is never zero', async () => {
    const service = budgetService(
      [{ cost_refs: [
        { provider: 'openrouter', external_id: 'gen-1', cost_usd: 0.006, recorded: true },
        { provider: 'openrouter', external_id: null, cost_usd: null, recorded: false },
      ] }],
      [],
    )
    const spend = await videoSpendForDay(service, 'ws', '2026-10-07')
    expect(spend).toMatchObject({ reportedUsd: 0.006, unknownCalls: 1 })
    expect(spend.totalUsd).toBeCloseTo(0.006 + UNKNOWN_CALL_ESTIMATE_USD, 6)
  })

  it('the calls that CHOSE the day\'s videos count toward the cap too', async () => {
    const spend = await videoSpendForDay(budgetService([], [], [{ cost_usd: 0.002 }, { cost_usd: 0.001 }]), 'ws', '2026-10-07')
    expect(spend.totalUsd).toBeCloseTo(0.003, 6)
  })

  it('the cap is $2.50 per client per day (ENG-1617, Andre 23 Oct; was $2)', () => {
    expect(overVideoBudget({ totalUsd: 2.49 })).toBe(false)
    expect(overVideoBudget({ totalUsd: 2.5 })).toBe(true)
  })
})
