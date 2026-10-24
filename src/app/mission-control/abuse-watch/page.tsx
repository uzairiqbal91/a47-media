import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canOpenAbuseWatch, ABUSE_WATCH_HREF } from '@/lib/abuse-watch/reviewers'
import { loadAbuseWatch } from '@/lib/abuse-watch/load'
import {
  ABUSE_FLAG_LABELS,
  ABUSE_WATCH_WINDOWS,
  abuseWatchWindowDays,
  minutesToFirstGeneration,
  rateBuckets,
  type AbuseWatchWindowDays,
} from '@/lib/abuse-watch/flags'
import { AbuseWatchTagForm } from '@/components/dashboard/AbuseWatchTagForm'
import { AbuseWatchPlay } from '@/components/dashboard/AbuseWatchPlay'

export const metadata = { title: 'Abuse watch | A47', robots: { index: false, follow: false } }

const WINDOW_LABEL: Record<AbuseWatchWindowDays, string> = { 1: '24h', 7: '7d', 30: '30d' }

function when(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function age(iso: string, now: number): string {
  const hours = (now - Date.parse(iso)) / 3_600_000
  return hours < 48 ? `${Math.max(0, Math.round(hours))}h` : `${Math.round(hours / 24)}d`
}

export default async function AbuseWatchPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  if (!canOpenAbuseWatch(user)) redirect('/dashboard')

  const days = abuseWatchWindowDays((await searchParams).days)
  const now = new Date()
  const { accounts, hourly, log } = await loadAbuseWatch(await createServiceClient(), days, now)
  const rate = rateBuckets(hourly, days)
  const peak = Math.max(1, ...rate.map((r) => r.generations))
  const emailById = new Map(accounts.map((a) => [a.publisher_id, a.email ?? a.publisher_id]))
  const flagged = accounts.filter((a) => a.flags.length > 0).length
  const suspected = accounts.filter((a) => a.tag_status === 'suspected').length
  const videos = accounts.reduce((n, a) => n + a.videos, 0)
  const images = accounts.reduce((n, a) => n + a.images, 0)
  const blocked = accounts.reduce((n, a) => n + a.blocked, 0)

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <Link
        href="/mission-control"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Mission Control
      </Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Abuse watch</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Who is generating, how fast, and what they ask for. Non-staff accounts only. Tags are notes: they never ban, block, limit or refund anyone.
          </p>
        </div>
        <nav className="flex gap-1" aria-label="Window">
          {ABUSE_WATCH_WINDOWS.map((d) => (
            <Link
              key={d}
              href={`${ABUSE_WATCH_HREF}?days=${d}`}
              aria-current={d === days ? 'page' : undefined}
              className={`rounded-full px-3 py-1 text-xs ${d === days ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground hover:text-foreground'}`}
            >
              {WINDOW_LABEL[d]}
            </Link>
          ))}
        </nav>
      </div>

      <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-6">
        {[
          ['Accounts', accounts.length],
          ['Flagged', flagged],
          ['Suspected', suspected],
          ['Videos', videos],
          ['Images', images],
          ['Blocked prompts', blocked],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-3">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

      <section className="mb-8">
        <h2 className="text-sm font-semibold">Generations per {days === 1 ? 'hour' : 'day'}</h2>
        <p className="text-xs text-muted-foreground">Darker part: from accounts under 7 days old. Times are Dubai time; days are UTC days.</p>
        {rate.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">Nothing generated in this window.</p>
        ) : (
          <div className="mt-2 flex h-24 items-end gap-px rounded-lg border border-border p-2">
            {rate.map((r) => (
              <div
                key={r.start}
                title={`${when(r.start)}: ${r.generations} (${r.from_new_accounts} from new accounts)`}
                className="flex min-w-[2px] flex-1 flex-col justify-end bg-muted"
                style={{ height: `${(r.generations / peak) * 100}%` }}
              >
                <div className="bg-foreground/70" style={{ height: `${(r.from_new_accounts / Math.max(1, r.generations)) * 100}%` }} />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mb-8">
        <h2 className="text-sm font-semibold">Accounts</h2>
        <p className="text-xs text-muted-foreground">Suspected first, then the most flags, then the latest activity.</p>
        <div className="mt-2 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-2 py-2 font-medium">Account</th>
                <th className="px-2 py-2 font-medium">Signed up</th>
                <th className="px-2 py-2 font-medium">Plan</th>
                <th className="px-2 py-2 font-medium">Made</th>
                <th className="px-2 py-2 font-medium">Peak/h</th>
                <th className="px-2 py-2 font-medium">Flags</th>
                <th className="px-2 py-2 font-medium">Tag</th>
              </tr>
            </thead>
            <tbody>
              {accounts.length === 0 ? (
                <tr><td colSpan={7} className="px-2 py-6 text-center text-muted-foreground">No non-staff generations in this window.</td></tr>
              ) : accounts.map((a) => {
                const firstMinutes = minutesToFirstGeneration(a)
                return (
                  <tr key={a.publisher_id} className="border-t border-border align-top">
                    <td className="px-2 py-2">
                      <p className="font-medium">{a.email ?? a.publisher_id}</p>
                      <p className="text-muted-foreground">
                        {a.display_name ?? '—'} · {a.sign_in_provider}
                        {a.email_confirmed ? '' : ' · unconfirmed'}
                        {a.domain_allowlisted ? ' · known domain' : ''}
                        {a.banned ? ' · banned' : ''}
                      </p>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      {age(a.account_created_at, now.getTime())} ago
                      {firstMinutes !== null ? <p className="text-muted-foreground">1st in {Math.round(firstMinutes)} min</p> : null}
                    </td>
                    <td className="px-2 py-2">
                      {a.plan ?? '—'}
                      <p className="text-muted-foreground">{a.free_plan_eligible ? 'free-eligible' : 'not free-eligible'}</p>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap tabular-nums">
                      {a.videos} video · {a.images} image
                      {a.failed > 0 ? <p className="text-muted-foreground">{a.failed} failed</p> : null}
                    </td>
                    <td className="px-2 py-2 tabular-nums">{a.max_per_hour ?? 0}</td>
                    <td className="px-2 py-2">
                      <div className="flex flex-wrap gap-1">
                        {a.flags.map((f) => (
                          <span key={f} className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                            {ABUSE_FLAG_LABELS[f]}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      {a.tag_status ? (
                        <p className="mb-1">
                          <span className={a.tag_status === 'suspected' ? 'font-semibold text-destructive' : 'font-semibold'}>
                            {a.tag_status === 'suspected' ? 'Suspected' : 'Cleared'}
                          </span>
                          <span className="text-muted-foreground"> · {a.tagged_by_name ?? 'reviewer'}, {when(a.tagged_at)}</span>
                          {a.tag_note ? <span className="block text-muted-foreground">{a.tag_note}</span> : null}
                        </p>
                      ) : null}
                      <AbuseWatchTagForm publisherId={a.publisher_id} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold">Generation log</h2>
        <p className="text-xs text-muted-foreground">The newest {log.length} videos and images from the accounts above.</p>
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
          {log.map((g) => (
            <li key={`${g.kind}-${g.id}`} className="grid gap-2 p-3 text-xs md:grid-cols-[160px_1fr_auto]">
              <div>
                <p className="font-medium">{when(g.created_at)}</p>
                <p className="break-all text-muted-foreground">{emailById.get(g.publisher_id)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">
                  {g.kind} · {g.model ?? '—'} · {g.status}
                  {g.duration_sec ? ` · ${g.duration_sec}s` : ''}
                  {g.credit_cost ? ` · ${g.credit_cost} credits` : ''}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words font-mono">{g.prompt || '—'}</p>
                {g.error_message ? <p className="mt-1 text-destructive">{g.error_message}</p> : null}
              </div>
              <div>{g.playable ? <AbuseWatchPlay kind={g.kind} id={g.id} /> : null}</div>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}
