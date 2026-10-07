import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  COST_REPORT_WINDOWS,
  costReportDays,
  loadVendorCostReport,
  type CostReportAction,
  type CostReportRow,
} from '@/lib/costs/vendor-cost-report'

/**
 * `/mission-control/costs` — ENG-1141, staff only: what each action really cost us in vendor fees
 * (tax included), median and 90th percentile over a window. Staff-gated like `/mission-control/archived`:
 * the `is_staff` RPC, failing closed to `/dashboard`.
 */
const SECTIONS: Array<{ action: CostReportAction; title: string; unit: string }> = [
  { action: 'piece', title: 'Per piece', unit: 'pieces' },
  { action: 'morning_run', title: 'Per morning run', unit: 'mornings' },
  { action: 'research_search', title: 'Per research search', unit: 'searches' },
  { action: 'account_read', title: 'Per account read', unit: 'reads' },
  { action: 'vendor_call', title: 'Per vendor call', unit: 'calls' },
]

function usd(value: number): string {
  if (value === 0) return '$0'
  return value < 0.01 ? `${(value * 100).toFixed(2)}¢` : `$${value.toFixed(value < 1 ? 3 : 2)}`
}

function CostTable({ rows, unit }: { rows: CostReportRow[]; unit: string }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing recorded in this window.</p>
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-muted-foreground border-b">
          <th className="py-2 pr-4 font-medium">Kind</th>
          <th className="py-2 pr-4 font-medium text-right">{unit}</th>
          <th className="py-2 pr-4 font-medium text-right">Median</th>
          <th className="py-2 pr-4 font-medium text-right">90th percentile</th>
          <th className="py-2 font-medium text-right">Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className="border-b last:border-0">
            <td className="py-2 pr-4">{row.label}</td>
            <td className="py-2 pr-4 text-right tabular-nums">{row.actions}</td>
            <td className="py-2 pr-4 text-right tabular-nums">{usd(row.medianUsd)}</td>
            <td className="py-2 pr-4 text-right tabular-nums">{usd(row.p90Usd)}</td>
            <td className="py-2 text-right tabular-nums">{usd(row.totalUsd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default async function MissionControlCostsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[] }>
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', {
    uid: user.id,
  })
  if (staffError) {
    console.error('[mission-control/costs] is_staff RPC failed:', staffError)
  }
  if (isStaff !== true) {
    redirect('/dashboard')
  }

  const days = costReportDays((await searchParams).days)
  const service = await createServiceClient()
  let rows: CostReportRow[] = []
  let loadError: string | null = null
  try {
    rows = await loadVendorCostReport(service, days)
  } catch (error) {
    console.error('[mission-control/costs] report failed:', error)
    loadError = 'The cost report could not be read. Try again in a minute.'
  }

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="space-y-3">
          <Link
            href="/mission-control"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Mission Control
          </Link>
          <div>
            <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground">Vendor costs</h1>
            <p className="text-sm text-muted-foreground mt-1">
              What each action cost us in vendor fees, tax included. A piece includes its writing and
              pictures; a morning run includes its reads, scans and searches.
            </p>
          </div>
          <nav className="flex gap-2 text-sm" aria-label="Window">
            {COST_REPORT_WINDOWS.map((window) => (
              <Link
                key={window}
                href={`/mission-control/costs?days=${window}`}
                aria-current={window === days ? 'page' : undefined}
                className={
                  window === days
                    ? 'rounded-md bg-foreground px-3 py-1 text-background'
                    : 'rounded-md border px-3 py-1 text-muted-foreground hover:text-foreground'
                }
              >
                {window === 1 ? 'Last day' : `Last ${window} days`}
              </Link>
            ))}
          </nav>
        </div>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : (
          SECTIONS.map((section) => (
            <section key={section.action} className="space-y-3">
              <h2 className="text-lg font-semibold text-foreground">{section.title}</h2>
              <CostTable rows={rows.filter((row) => row.action === section.action)} unit={section.unit} />
            </section>
          ))
        )}
      </div>
    </div>
  )
}
