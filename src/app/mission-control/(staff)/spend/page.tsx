import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AlertTriangle, ArrowLeft, CircleAlert } from 'lucide-react'
import { DailySpendChart } from '@/components/mission-control/spend/DailySpendChart'
import { isOwner } from '@/lib/auth/owner'
import { SPEND_RANGES, resolveSpendWindow } from '@/lib/ops/spend/spend-model'
import { loadSpendReport, type SpendReport } from '@/lib/ops/spend/spend-report'
import type { WalletRead } from '@/lib/ops/vendor-wallets'
import { createClient, createServiceClient } from '@/lib/supabase/server'

/**
 * `/mission-control/spend` — ENG-1242, Andre and Ken only: what every AI vendor actually bills us,
 * per day, with alerts and the balances left. `isOwner()` gates the page and the
 * limit action; everyone else, other staff included, is sent back to Mission Control. Read-only
 * towards vendors: nothing here pays, tops up or caps anything.
 */
export const dynamic = 'force-dynamic'

function usd(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function longDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function stamp(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'
}

function SourceNote({ source }: { source: 'vendor_bill' | 'our_records' }) {
  return source === 'vendor_bill' ? (
    <span>From the vendor&apos;s own bill</span>
  ) : (
    <span>Estimate from our own records (no billing API connected)</span>
  )
}

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function WalletLine({ name, wallet }: { name: string; wallet: WalletRead }) {
  return (
    <div className="rounded-lg border bg-card p-4" data-testid={`wallet-${wallet.provider}`}>
      <p className="text-sm text-muted-foreground">{name} money left</p>
      {wallet.ok ? (
        <p className="text-2xl font-semibold tabular-nums">{usd(wallet.remaining)}</p>
      ) : (
        <p className="text-sm text-destructive mt-1">Couldn&apos;t read: {wallet.detail}</p>
      )}
    </div>
  )
}

/**
 * Apify has no wallet, only a monthly spending cap: `readApifyWallet` gives remaining = cap − this
 * month's use and lastTopup = cap. Shown as use against the cap, and never as a negative balance.
 */
function ApifyCapLine({ wallet }: { wallet: WalletRead }) {
  if (!wallet.ok || wallet.lastTopup == null) return <WalletLine name="Apify" wallet={wallet} />
  const cap = wallet.lastTopup
  const used = cap - wallet.remaining
  return (
    <div className="rounded-lg border bg-card p-4" data-testid="wallet-apify">
      <p className="text-sm text-muted-foreground">Apify monthly cap</p>
      <p className="text-2xl font-semibold tabular-nums">
        {usd(used)} used of {usd(cap)} monthly cap
      </p>
      {wallet.remaining < 0 && (
        <p className="text-sm text-warning mt-1">
          Over the monthly cap by {usd(-wallet.remaining)}: Instagram/TikTok reads may fail until the cap is raised
        </p>
      )}
    </div>
  )
}

function SpendBody({ report }: { report: SpendReport }) {
  return (
    <>
      {report.alerts.length > 0 && (
        <section aria-label="Alerts" className="space-y-2">
          {report.alerts.map((alert) => (
            <div
              key={`${alert.vendor}-${alert.kind}-${alert.message}`}
              role="alert"
              className={
                alert.level === 'critical'
                  ? 'flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground'
                  : 'flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground'
              }
            >
              {alert.level === 'critical' ? (
                <CircleAlert className="h-4 w-4 mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-warning" aria-hidden="true" />
              )}
              <span>
                <strong>{alert.level === 'critical' ? 'Alert' : 'Warning'}:</strong> {alert.message}
              </span>
            </div>
          ))}
        </section>
      )}

      <Section title="Total per vendor">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {report.vendors.map((vendor) => (
            <div key={vendor.vendor} className="rounded-lg border bg-card p-4 space-y-1" data-testid={`vendor-${vendor.vendor}`}>
              <p className="text-sm text-muted-foreground">{vendor.label}</p>
              <p className="text-2xl font-semibold tabular-nums">{usd(vendor.totalUsd)}</p>
              <p className="text-xs text-muted-foreground">
                <SourceNote source={vendor.source} /> · Last updated {stamp(report.generatedAt)}
              </p>
              {vendor.error && <p className="text-xs text-destructive">Couldn&apos;t fetch all of it: {vendor.error}</p>}
            </div>
          ))}
        </div>
      </Section>

      <Section title="BytePlus accounts" hint="Read-only from BytePlus billing. Credit line = Account 1's pay-later limit.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-4 font-medium">Account</th>
                <th className="py-2 pr-4 font-medium text-right">Spent in window</th>
                <th className="py-2 pr-4 font-medium text-right">Unpaid</th>
                <th className="py-2 pr-4 font-medium text-right">Credit line used</th>
                <th className="py-2 font-medium text-right">Available</th>
              </tr>
            </thead>
            <tbody>
              {report.byteplusAccounts.map((account) => (
                <tr key={account.accountId} className="border-b last:border-0" data-testid={`byteplus-${account.accountId}`}>
                  <td className="py-2 pr-4">
                    {account.label} <span className="text-muted-foreground">({account.accountId})</span>
                    {account.error && <p className="text-xs text-destructive">Couldn&apos;t fetch: {account.error}</p>}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">{account.totalUsd == null ? '—' : usd(account.totalUsd)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{account.balance ? usd(account.balance.arrearsUsd) : '—'}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {account.balance?.creditUsedUsd != null
                      ? `${usd(account.balance.creditUsedUsd)} of ${usd(account.balance.creditLimitUsd)}`
                      : account.balance ? 'No credit line' : '—'}
                  </td>
                  <td className="py-2 text-right tabular-nums">{account.balance ? usd(account.balance.availableUsd) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Money left">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <WalletLine name="FAL" wallet={report.wallets.fal} />
          <WalletLine name="OpenRouter" wallet={report.wallets.openrouter} />
          <ApifyCapLine wallet={report.wallets.apify} />
          <WalletLine name="Monid" wallet={report.wallets.monid} />
          <WalletLine name="Topaz" wallet={report.wallets.topaz} />
        </div>
      </Section>

      <Section title="Spend per day">
        <DailySpendChart rows={report.chart} />
      </Section>

    </>
  )
}

export default async function MissionControlSpendPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string | string[]; from?: string | string[]; to?: string | string[] }>
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  if (!isOwner(user)) redirect('/mission-control')

  const spendWindow = resolveSpendWindow(await searchParams)
  const service = await createServiceClient()
  let report: SpendReport | null = null
  try {
    report = await loadSpendReport(service, spendWindow)
  } catch (error) {
    console.error('[mission-control/spend] report failed:', error)
  }

  return (
    <div className="p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="space-y-3">
          <Link
            href="/mission-control"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Mission Control
          </Link>
          <div>
            <h1 className="text-3xl lg:text-4xl font-heading font-bold text-foreground">Spending</h1>
            <p className="text-sm text-muted-foreground mt-1">
              What every AI vendor charges us, {longDay(spendWindow.fromDay)} to {longDay(spendWindow.toDay)}. Only Andre and Ken can see this page.
            </p>
          </div>
          <nav className="flex flex-wrap gap-2 text-sm" aria-label="Window">
            {SPEND_RANGES.map((range) => (
              <Link
                key={range.key}
                href={`/mission-control/spend?range=${range.key}`}
                aria-current={range.key === spendWindow.key ? 'page' : undefined}
                className={
                  range.key === spendWindow.key
                    ? 'rounded-md bg-foreground px-3 py-1 text-background'
                    : 'rounded-md border px-3 py-1 text-muted-foreground hover:text-foreground'
                }
              >
                {range.label}
              </Link>
            ))}
          </nav>
        </div>

        {report ? (
          <SpendBody report={report} />
        ) : (
          <p className="text-sm text-destructive">The spending report could not be built. Try again in a minute.</p>
        )}
      </div>
    </div>
  )
}
