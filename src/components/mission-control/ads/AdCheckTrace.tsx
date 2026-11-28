import type { SaveCheckVerdictState } from '@/app/mission-control/(staff)/ads/review/[videoId]/actions'
import { CheckVerdictButtons } from '@/components/mission-control/ads/CheckVerdictButtons'
import { markKey } from '@/lib/ads/ad-review-audit'
import type { AdCheckRuns, CheckMarks, CheckRunSource } from '@/lib/ads/ad-review-data'
import { pointOutcomes, reviewPoints, type PointOutcome } from '@/lib/ads/ad-review-points'
import { parseRunInput } from '@/lib/ads/ad-review-trace'
import {
  aiHumanAgreement,
  aiHumanLine,
  fmtUsd,
  parseAiCheck,
  type AdCheckStatus,
  type AdVerdict,
  type ParsedAiCheck,
  type ParsedAiCheckItem,
} from '@/lib/ads/ad-review-view'
import { cn } from '@/lib/utils'

/**
 * ENG-2015 — the AI check's trace on one Ad review video: every saved run, newest first, with each
 * check's evidence, what the checker was given, the check-list version, the model's full answer and
 * the time, plus a line comparing the AI verdict with the human review. ENG-2264 adds the reviewer's
 * points on each run. ENG-2265 adds where the run came from and Right / Wrong on each check.
 * Server component.
 */

const TAG = 'inline-flex items-center rounded-sm px-2 py-0.5 text-xs font-medium'
const STATUS_CLASS: Record<AdCheckStatus, string> = {
  pass: 'bg-success/10 text-success',
  warn: 'bg-warning/15 text-foreground',
  fail: 'bg-destructive/10 text-destructive',
  skipped: 'border text-muted-foreground',
}
const STATUS_LABEL: Record<AdCheckStatus, string> = { pass: 'Pass', warn: 'Warn', fail: 'Fail', skipped: 'Skipped' }

const dateFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'Asia/Dubai',
})

export function CheckStatusBadge({ status, className }: { status: AdCheckStatus; className?: string }) {
  return <span className={cn(TAG, STATUS_CLASS[status], className)}>{STATUS_LABEL[status]}</span>
}

/** One check: its result, reason, and (ENG-2015) where it happens and why a warning is not a fail. */
export function CheckItem({ c, children }: { c: ParsedAiCheckItem; children?: React.ReactNode }) {
  return (
    <li className="space-y-0.5" data-testid={`check-${c.id}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{c.label}</span>
        <CheckStatusBadge status={c.status} className="shrink-0" />
      </div>
      <p className="text-muted-foreground break-words">
        {c.reason}
        {c.at ? <span className="text-foreground"> · at {c.at}</span> : null}
      </p>
      {c.whyNotFail ? <p className="text-xs text-muted-foreground break-words">Not a fail: {c.whyNotFail}</p> : null}
      {children}
    </li>
  )
}

export function AiHumanLine({ check, verdict }: { check: ParsedAiCheck | null; verdict: AdVerdict | null }) {
  const agreement = aiHumanAgreement(check, verdict)
  return (
    <p
      className={cn(
        'rounded-sm border px-3 py-2 text-sm break-words',
        agreement === 'agree' && 'border-success/40 bg-success/5',
        agreement === 'disagree' && 'border-destructive/40 bg-destructive/5',
      )}
      data-testid="ai-vs-human"
    >
      {aiHumanLine(check, verdict)}
    </p>
  )
}

const POINT_STATUS: Record<'fail' | 'warn', string> = { fail: 'failed', warn: 'warned' }

function outcomeText(o: PointOutcome): string {
  if (o.kind === 'uncovered') return 'No check covers this.'
  if (o.kind === 'caught') return o.by.map((c) => `${c.label} ${POINT_STATUS[c.status]}`).join(' · ')
  return `${o.checks.map((c) => c.label).join(' · ')} passed: no check caught it.`
}

/**
 * ENG-2264 — the reviewer's critical points, each beside what the matching check said in this run.
 * Matched by keywords: a guide for staff, not a verdict.
 */
export function ReviewerPoints({ check, comment, reviewer }: { check: ParsedAiCheck | null; comment: string | null; reviewer: string | null }) {
  const outcomes = pointOutcomes(reviewPoints(comment), check)
  if (!check || outcomes.length === 0) return null
  const missed = outcomes.filter((o) => o.kind !== 'caught').length
  return (
    <div className="space-y-1 text-sm" data-testid="reviewer-points">
      <p className="font-medium text-foreground">
        {reviewer ?? 'The reviewer'}&apos;s points: {outcomes.length - missed} of {outcomes.length} caught by a check
      </p>
      <ul className="space-y-1">
        {outcomes.map((o, n) => (
          <li
            key={n}
            className={cn('rounded-sm border-l-2 pl-2 break-words', o.kind === 'caught' ? 'border-success' : 'border-destructive')}
            data-testid={`point-${o.kind}`}
          >
            <span className="text-foreground">&ldquo;{o.point.text}&rdquo;</span>
            <span className="block text-xs text-muted-foreground">{outcomeText(o)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Points are matched to checks by keywords, so read them yourself.</p>
    </div>
  )
}

function Given({ input }: { input: unknown }) {
  const given = parseRunInput(input)
  if (!given) return <p className="text-sm text-muted-foreground">Not recorded.</p>
  const plan = given.plan
  return (
    <dl className="grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-[10rem_1fr] sm:gap-x-4">
      <dt className="text-muted-foreground">Sound</dt>
      <dd className="text-foreground">
        {given.hasAudio === false ? 'Measured: no audio track' : given.hasAudio ? 'Measured: has an audio track' : 'Not measured'}
        {given.durationSeconds != null ? ` · ${given.durationSeconds.toFixed(1)} s · ${given.platform}` : ''}
      </dd>
      <dt className="text-muted-foreground">Plan hook line</dt>
      <dd className="text-foreground break-words">{plan?.hookLine ?? 'None given'}</dd>
      <dt className="text-muted-foreground">Plan shots</dt>
      <dd className="text-foreground">
        {plan && plan.shots.length > 0 ? (
          <ol className="list-decimal space-y-1 pl-5">
            {plan.shots.map((s, i) => (
              <li key={i} className="break-words">
                {s.startSec}–{s.endSec} s: {s.action ?? 'no description'}
                {s.onScreen ? ` (on screen: ${s.onScreen})` : ''}
              </li>
            ))}
          </ol>
        ) : (
          'None given'
        )}
      </dd>
      <dt className="text-muted-foreground">Plan captions</dt>
      <dd className="text-foreground">
        {plan && plan.captions.length > 0 ? (
          <ul className="space-y-1">
            {plan.captions.map((c, i) => (
              <li key={i} className="break-words">
                {c.startSec}–{c.endSec} s: {c.text}
              </li>
            ))}
          </ul>
        ) : (
          'None given'
        )}
      </dd>
      <dt className="text-muted-foreground">Lessons in force</dt>
      <dd className="text-foreground break-words">{given.lessons.length ? given.lessons.join(' · ') : 'None given to the checker'}</dd>
      <dt className="text-muted-foreground">Brand bans</dt>
      <dd className="text-foreground break-words">{plan?.bans?.length ? plan.bans.join(' · ') : 'None given to the checker'}</dd>
      <dt className="text-muted-foreground">Never list</dt>
      <dd className="text-foreground break-words">
        {given.neverList?.length ? given.neverList.join(' · ') : 'None given to the checker'}
      </dd>
      <dt className="text-muted-foreground">Close-up frames</dt>
      <dd className="text-foreground break-words">
        {given.motion
          ? `${given.motion.sheets} picture${given.motion.sheets === 1 ? '' : 's'} of 8 frames, ${given.motion.fps} a second`
          : 'None given to the checker'}
      </dd>
      <dt className="text-muted-foreground">Product photos</dt>
      <dd className="text-foreground break-words">
        {given.productPhotos.length ? given.productPhotos.join(', ') : 'None given to the checker'}
      </dd>
    </dl>
  )
}

const SOURCE_LABEL: Record<CheckRunSource, string> = {
  rerun: 'Re-run script',
  mcp: 'check_ad (MCP)',
  auto: 'Automatic check after make_ad',
}

function MarksNote({ marks }: { marks: CheckMarks | null }) {
  if (!marks || marks.state === 'ok') return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="audit-not-set-up">
      {marks.state === 'not_set_up'
        ? "The audit isn't set up yet, so checks can't be marked right or wrong here."
        : "The right / wrong marks couldn't be read. Try again in a minute."}
    </p>
  )
}

export function AdCheckTrace({
  runs,
  verdict,
  comment = null,
  reviewer = null,
  marks = null,
  verdictAction,
}: {
  runs: AdCheckRuns
  verdict: AdVerdict | null
  comment?: string | null
  reviewer?: string | null
  /** ENG-2265 — the Right / Wrong marks; null leaves the buttons out. */
  marks?: CheckMarks | null
  verdictAction?: (prev: SaveCheckVerdictState, form: FormData) => Promise<SaveCheckVerdictState>
}) {
  if (!runs.available) {
    return <p className="text-sm text-muted-foreground">The check history can&apos;t be read here yet.</p>
  }
  if (runs.runs.length === 0) {
    return <p className="text-sm text-muted-foreground">No check runs are recorded for this video yet.</p>
  }
  const canMark = marks?.state === 'ok' && verdictAction ? { marks: marks.marks, action: verdictAction } : null
  return (
    <>
      <MarksNote marks={marks} />
      <ol className="space-y-4" aria-label="AI check runs" data-testid="check-trace">
        {runs.runs.map((run, i) => {
          const check = parseAiCheck(run.result)
          return (
            <li key={run.id} className="space-y-3 rounded-sm border p-4" data-testid={`check-run-${run.id}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-medium text-foreground">
                  {i === 0 ? 'Latest run' : `Run ${runs.runs.length - i}`} · {dateFmt.format(new Date(run.createdAt))}
                </span>
                {check ? <CheckStatusBadge status={check.overall === 'pass' ? 'pass' : 'fail'} /> : null}
              </div>
              <p className="text-xs text-muted-foreground break-words">
                Check list version {run.checkVersion}
                {run.promptHash ? ` · questions ${run.promptHash}` : ''} · {run.model ?? 'model unknown'} · {fmtUsd(run.costUsd)} ·{' '}
                {run.attempts} {run.attempts === 1 ? 'call' : 'calls'}
                {run.source ? ` · ${SOURCE_LABEL[run.source]}` : ''}
              </p>
              <AiHumanLine check={check} verdict={verdict} />
              <ReviewerPoints check={check} comment={comment} reviewer={reviewer} />
              {check ? (
                <ul className="space-y-3 text-sm">
                  {check.checks.map((c) => (
                    <CheckItem key={c.id} c={c}>
                      {canMark ? (
                        <CheckVerdictButtons
                          runId={run.id}
                          checkId={c.id}
                          label={c.label}
                          mark={canMark.marks.get(markKey(run.id, c.id)) ?? null}
                          action={canMark.action}
                        />
                      ) : null}
                    </CheckItem>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">This run&apos;s result could not be read.</p>
              )}
              <details className="text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground sm:min-h-0">
                  What the checker was given
                </summary>
                <div className="mt-2">
                  <Given input={run.input} />
                </div>
              </details>
              <details className="text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground sm:min-h-0">
                  The AI&apos;s full answer ({run.rawAnswers.length} {run.rawAnswers.length === 1 ? 'answer' : 'answers'})
                </summary>
                <div className="mt-2 space-y-2">
                  {run.rawAnswers.length === 0 ? <p className="text-muted-foreground">No answer was recorded.</p> : null}
                  {run.rawAnswers.map((raw, n) => (
                    <pre
                      key={n}
                      className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-muted p-3 text-xs text-foreground"
                    >
                      {raw}
                    </pre>
                  ))}
                </div>
              </details>
            </li>
          )
        })}
      </ol>
    </>
  )
}
