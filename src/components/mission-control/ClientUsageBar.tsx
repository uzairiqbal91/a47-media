/**
 * ENG-1144 — staff see the client's weekly usage under the workspace header: a % bar, and a warning
 * from 75%. Server-rendered from a read-only load; it refreshes on the next navigation.
 */
import {
  clientUsageHeadline,
  clientUsageWarning,
  type ClientUsageDisplay,
} from '@/lib/usage/client-usage-display'

export function ClientUsageBar({ usage, now }: { usage: ClientUsageDisplay; now?: number }) {
  const headline = clientUsageHeadline(usage, now)
  const warning = clientUsageWarning(usage)
  const percent = usage.state === 'client' ? usage.percentUsed : 0
  const tone = usage.state !== 'client'
    ? 'muted'
    : usage.outOfUsage ? 'out' : usage.warning ? 'warn' : 'ok'

  return (
    <div
      className="flex-shrink-0 border-b border-black/10 bg-card px-4 py-2 lg:px-8"
      data-testid="client-usage-bar"
      data-tone={tone}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className={`font-sans text-xs ${tone === 'out' ? 'font-semibold text-destructive' : tone === 'warn' ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
          {headline}
        </p>
        {usage.state === 'client' && (
          <div
            className="h-1.5 w-full max-w-[200px] overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Client usage this week"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className={`h-full rounded-full ${tone === 'out' ? 'bg-destructive' : tone === 'warn' ? 'bg-amber-500' : 'bg-primary'}`}
              style={{ width: `${Math.max(2, percent)}%` }}
            />
          </div>
        )}
      </div>
      {warning && <p className="mt-0.5 font-sans text-[11px] text-muted-foreground">{warning}</p>}
    </div>
  )
}
