import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { ReviewTabs } from '@/components/mission-control/ads/ReviewTabs'
import { Button } from '@/components/ui/button'
import { pct, slopSummary, type CheckRate, type GroupRates, type SlopSummary } from '@/lib/ads/ad-slop'
import { SLOP_MAX_RUNS, loadSlopRuns } from '@/lib/ads/ad-slop-data'
import { AD_CHECK_LABELS } from '@/lib/ads/ad-review-checks'
import { SPEND_RANGES, resolveSpendWindow } from '@/lib/ops/spend/spend-model'
import { cn } from '@/lib/utils'
import { requireStaff } from '../../require-staff'

/**
 * `/mission-control/ads/review/slop` — ENG-2266, staff only: how often each AI ad check fails, overall,
 * by video AI and by ad template, for a date range (last 30 days by default). Built only from saved
 * `ad_check_runs`, so opening it makes no paid call. A warning is shown apart from a fail.
 */
export const dynamic = 'force-dynamic'

const HREF = '/mission-control/ads/review/slop'
const num = 'px-2 py-2 text-right tabular-nums'
const head = 'px-2 py-2 font-medium'

function Rate({ c }: { c: CheckRate | undefined }) {
  if (!c) return <span className="text-muted-foreground">–</span>
  return (
    <span className={cn(c.fails > 0 && 'text-destructive')} title={`${c.fails} of ${c.runs} failed, ${c.warns} warned`}>
      {pct(c.fails, c.runs)}
    </span>
  )
}

function ChecksTable({ s }: { s: SlopSummary }) {
  return (
    <div className="overflow-x-auto rounded-sm border">
      <table className="w-full min-w-[30rem] text-sm" data-testid="slop-checks">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={cn(head, 'text-left')}>Check</th>
            <th scope="col" className={cn(head, 'text-right')}>Runs</th>
            <th scope="col" className={cn(head, 'text-right')}>Failed</th>
            <th scope="col" className={cn(head, 'text-right')}>Fail rate</th>
            <th scope="col" className={cn(head, 'text-right')}>Warned</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {s.checks.map((c) => (
            <tr key={c.id} data-testid={`slop-check-${c.id}`}>
              <th scope="row" className="px-2 py-2 text-left font-medium text-foreground">{c.label}</th>
              <td className={num}>{c.runs}</td>
              <td className={num}>{c.fails}</td>
              <td className={num}><Rate c={c} /></td>
              <td className={num}>{pct(c.warns, c.runs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GroupTable({ title, groups, s, testId }: { title: string; groups: GroupRates[]; s: SlopSummary; testId: string }) {
  return (
    <div className="overflow-x-auto rounded-sm border">
      <table className="w-full min-w-[40rem] text-sm" data-testid={testId}>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={cn(head, 'text-left')}>{title}</th>
            <th scope="col" className={cn(head, 'text-right')}>Runs</th>
            <th scope="col" className={cn(head, 'text-right')}>Any fail</th>
            {s.checkIds.map((id) => (
              <th key={id} scope="col" className={cn(head, 'text-right')}>{AD_CHECK_LABELS[id]}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {groups.map((g) => (
            <tr key={g.name} data-testid={`${testId}-${g.name}`}>
              <th scope="row" className="px-2 py-2 text-left font-medium text-foreground break-words">{g.name}</th>
              <td className={num}>{g.runs}</td>
              <td className={num}>{pct(g.failedRuns, g.runs)}</td>
              {s.checkIds.map((id) => (
                <td key={id} className={num}><Rate c={g.checks.find((c) => c.id === id)} /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

export default async function MissionControlAdSlopPage({
  searchParams,
}: { searchParams?: Promise<{ range?: string; from?: string; to?: string }> } = {}) {
  await requireStaff('mission-control/ads/review/slop')
  const params = (await searchParams) ?? {}
  const range = resolveSpendWindow({ range: params.range ?? '30d', from: params.from, to: params.to })

  const service = await createServiceClient()
  const data = await loadSlopRuns(service, range.fromDay, range.toDay)
  const s = slopSummary(data.runs)

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="space-y-3">
          <Link href="/mission-control/ads" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="h-4 w-4" />
            Ad library
          </Link>
          <div>
            <h1 className="type-heading-sm lg:type-heading-md text-foreground">Ad review</h1>
            <p className="text-sm text-muted-foreground mt-1">
              How often each AI check fails, overall, by video AI and by ad template. Read from saved check runs, so this page costs nothing. Staff only.
            </p>
          </div>
          <ReviewTabs current="slop" />
        </div>

        <div className="space-y-2">
          <nav aria-label="Date range" className="flex flex-wrap items-center gap-1 text-sm">
            {SPEND_RANGES.map((r) => (
              <Link
                key={r.key}
                href={`${HREF}?range=${r.key}`}
                aria-current={range.key === r.key ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-sm border px-3 sm:min-h-8',
                  range.key === r.key ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {r.label}
              </Link>
            ))}
          </nav>
          <form action={HREF} method="get" className="flex flex-wrap items-end gap-2 text-sm" aria-label="Choose dates">
            <label className="space-y-1">
              <span className="block text-xs text-muted-foreground">From</span>
              <input type="date" name="from" defaultValue={range.fromDay} className="h-11 rounded-sm border bg-background px-2 sm:h-8" />
            </label>
            <label className="space-y-1">
              <span className="block text-xs text-muted-foreground">To</span>
              <input type="date" name="to" defaultValue={range.toDay} className="h-11 rounded-sm border bg-background px-2 sm:h-8" />
            </label>
            <Button type="submit" kind="secondary" className="px-3 sm:h-8">
              Show
            </Button>
          </form>
          <p className="text-sm text-muted-foreground" data-testid="slop-line">
            {range.fromDay} to {range.toDay} (UTC):{' '}
            {data.state === 'not_set_up'
              ? "check runs aren't set up here yet."
              : data.state === 'error'
                ? "the check runs couldn't be read. Try again in a minute."
                : s.runs === 0
                  ? 'no check runs in this range.'
                  : `${s.runs} ${s.runs === 1 ? 'run' : 'runs'}, ${pct(s.failedRuns, s.runs)} failed at least one check.`}
            {data.truncated ? ` Only the newest ${SLOP_MAX_RUNS} runs are counted; choose a shorter range.` : ''}
            {s.unreadable ? ` ${s.unreadable} unreadable ${s.unreadable === 1 ? 'run is' : 'runs are'} left out.` : ''}
          </p>
        </div>

        {s.runs > 0 ? (
          <>
            <Section title="By check">
              <ChecksTable s={s} />
              <p className="text-xs text-muted-foreground">
                A run counts only the checks of its own check-list version, so a newer check has fewer runs. A warning is not a fail.
              </p>
            </Section>
            <Section title="By video AI">
              <GroupTable title="Video AI" groups={s.byModel} s={s} testId="slop-models" />
            </Section>
            <Section title="By ad template">
              <GroupTable title="Template" groups={s.byTemplate} s={s} testId="slop-templates" />
            </Section>
          </>
        ) : null}
      </div>
    </div>
  )
}
