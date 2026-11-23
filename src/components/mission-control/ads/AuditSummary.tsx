import Link from 'next/link'
import type { AuditData } from '@/lib/ads/ad-review-data'
import { auditSummary } from '@/lib/ads/ad-review-audit'
import { cn } from '@/lib/utils'

/**
 * ENG-2265 — the audit summary at the top of Ad review: per check, how often the AI flagged it, and
 * from staff's Right / Wrong marks how often it was right, missed a real problem, or raised a false
 * alarm. One check-list version and mode at a time. Server component.
 */

const HREF = '/mission-control/ads/review'
const MODE_LABEL = { ad: 'Ad', reel: 'Reel' } as const

function Switch({ label, items }: { label: string; items: Array<{ key: string; text: string; href: string; current: boolean }> }) {
  if (items.length < 2) return null
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1 text-sm">
      <span className="mr-1 text-muted-foreground">{label}:</span>
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={it.current ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center rounded-sm border px-3 sm:min-h-8',
            it.current ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {it.text}
        </Link>
      ))}
    </nav>
  )
}

const num = 'px-2 py-2 text-right tabular-nums'

export function AuditSummary({ data, version, mode }: { data: AuditData; version: number | null; mode: 'ad' | 'reel' }) {
  if (data.state !== 'ok') {
    return (
      <section className="space-y-1" aria-labelledby="audit">
        <h2 id="audit" className="text-lg font-semibold text-foreground">
          Was the AI right?
        </h2>
        <p className="text-sm text-muted-foreground" data-testid="audit-not-set-up">
          {data.state === 'not_set_up'
            ? "The audit isn't set up yet. The videos below still work."
            : "The audit couldn't be read. Try again in a minute."}
        </p>
      </section>
    )
  }
  const s = auditSummary(data.runs, data.marks, { version, mode })
  const query = (v: number | null, m: 'ad' | 'reel') => `${HREF}?${new URLSearchParams({ ...(v != null ? { v: String(v) } : {}), mode: m })}`
  const judged = s.rows.reduce((n, r) => n + r.judged, 0)

  return (
    <section className="space-y-2" aria-labelledby="audit">
      <h2 id="audit" className="text-lg font-semibold text-foreground">
        Was the AI right?
      </h2>
      <p className="text-sm text-muted-foreground" data-testid="audit-summary-line">
        {s.version == null
          ? 'No check runs yet.'
          : `Check list version ${s.version}, ${MODE_LABEL[s.mode].toLowerCase()} checks: ${s.runs} ${s.runs === 1 ? 'run' : 'runs'}, ${judged} ${judged === 1 ? 'check' : 'checks'} marked. Mark each check Right or Wrong on a video's page.`}
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <Switch
          label="Version"
          items={s.versions.map((v) => ({ key: String(v), text: `v${v}`, href: query(v, s.mode), current: v === s.version }))}
        />
        <Switch
          label="Mode"
          items={s.modes.map((m) => ({ key: m, text: MODE_LABEL[m], href: query(null, m), current: m === s.mode }))}
        />
      </div>
      {s.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-sm border">
          <table className="w-full min-w-[34rem] text-sm" data-testid="audit-table">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2 text-left font-medium">
                  Check
                </th>
                <th scope="col" className={cn(num, 'font-medium')}>
                  AI flagged
                </th>
                <th scope="col" className={cn(num, 'font-medium')}>
                  Marked
                </th>
                <th scope="col" className={cn(num, 'font-medium')}>
                  Right
                </th>
                <th scope="col" className={cn(num, 'font-medium')}>
                  Missed
                </th>
                <th scope="col" className={cn(num, 'font-medium')}>
                  False alarm
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {s.rows.map((r) => (
                <tr key={r.id} data-testid={`audit-row-${r.id}`}>
                  <th scope="row" className="px-2 py-2 text-left font-medium text-foreground">
                    {r.label}
                  </th>
                  <td className={num}>
                    {r.flagged} of {r.runs}
                  </td>
                  <td className={num}>{r.judged}</td>
                  <td className={cn(num, r.right > 0 && 'text-success')}>{r.right}</td>
                  <td className={cn(num, r.missed > 0 && 'text-destructive')}>{r.missed}</td>
                  <td className={cn(num, r.falseAlarm > 0 && 'text-destructive')}>{r.falseAlarm}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Missed: marked wrong where the AI passed it. False alarm: marked wrong where the AI failed or warned.
      </p>
    </section>
  )
}
