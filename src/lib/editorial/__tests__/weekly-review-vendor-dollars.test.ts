import { describe, expect, it } from 'vitest'
import { withoutVendorDollars, type WeeklyReviewView } from '@/lib/editorial/weekly-review'

describe('withoutVendorDollars (ENG-1141)', () => {
  it('hides what A47 pays its vendors from a non-staff viewer and keeps the rest', () => {
    const cost = { credits: 12, vendor_usd: 3.4, ledger_usd: 1.2, runs_counted: 5, partial: false }
    const view = {
      hasRoutine: true,
      weekStart: '2026-10-05',
      generatedAt: '2026-10-07T00:00:00Z',
      report: { week: { cost, other: 1 }, cumulative: { cost: { ...cost, vendor_usd: 40 } } },
      availableWeeks: ['2026-10-05'],
      timezone: 'UTC',
    } as unknown as WeeklyReviewView

    const stripped = withoutVendorDollars(view) as unknown as {
      report: { week: { cost: typeof cost; other: number }; cumulative: { cost: typeof cost } }
    }
    expect(stripped.report.week.cost).toEqual({ ...cost, vendor_usd: 0, ledger_usd: 0 })
    expect(stripped.report.cumulative.cost.vendor_usd).toBe(0)
    expect(stripped.report.week.other).toBe(1)
    expect(withoutVendorDollars({ ...view, report: null })).toEqual({ ...view, report: null })
  })
})
