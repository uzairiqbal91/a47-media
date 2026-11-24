import { FAIL_ACTION_LABELS, FIX_ROUTE_LABELS, type FixLoopView } from '@/lib/ads/ad-fix-loop-view'

/**
 * ENG-2267 — "Fails and fixes" on one Ad review video: each automatic check run, what failed, where
 * each fail is fixed and what was done. Server component.
 */
export function FixLoop({ loop }: { loop: { available: boolean; view: FixLoopView | null } }) {
  if (!loop.available) {
    return <p className="text-sm text-muted-foreground">The automatic check isn&apos;t set up on this database yet.</p>
  }
  const view = loop.view
  if (!view) return <p className="text-sm text-muted-foreground">This video was not checked automatically.</p>
  return (
    <div className="space-y-4 rounded-sm border p-4" data-testid="fix-loop">
      <p className="text-sm text-foreground">
        Status: {view.status} · Remakes: {view.remakes} · Captions burned again: {view.reburns}
      </p>
      {view.flagReason && <p className="text-sm text-foreground">Handed to a person: {view.flagReason}</p>}
      {view.runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No check has run yet.</p>
      ) : (
        <ol className="space-y-3">
          {view.runs.map((run, index) => (
            <li key={`${run.generationId}-${index}`} className="space-y-1 text-sm">
              <p className="text-foreground">
                Run {index + 1} · {run.attempt === 0 ? 'the ad' : `remake ${run.attempt}`} · {run.overall ?? 'no result'}
                {run.checkedAt ? ` · ${new Date(run.checkedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC` : ''}
              </p>
              {run.fails.length > 0 && (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {run.fails.map((fail) => (
                    <li key={fail.check}>
                      {fail.label} failed → {fail.route ? FIX_ROUTE_LABELS[fail.route] : 'A person decides'}
                    </li>
                  ))}
                </ul>
              )}
              {run.action && <p className="text-muted-foreground">Done: {FAIL_ACTION_LABELS[run.action]}</p>}
            </li>
          ))}
        </ol>
      )}
      {view.remakeReasons.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {view.remakeReasons.map((remake) => `Remake ${remake.attempt}: ${remake.checks.join(', ') || 'no reason saved'}`).join(' · ')}
        </p>
      )}
    </div>
  )
}
