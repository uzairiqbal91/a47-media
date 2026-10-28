'use client'

import Link from 'next/link'
import { AlertTriangle, Bot, CircleStop, Eye, RadioTower, ShieldCheck, Wrench, ArrowRight, BellOff } from 'lucide-react'
import type { ExceptionKind, WorkspaceException } from '@/lib/mission-control/exceptions'
import { QueueBatchBar, SelectAllCheckbox, useQueueBatch } from '@/components/mission-control/queue-batch'

/**
 * What needs a human, across every client, oldest and most urgent first.
 *
 * This is the thesis of the product rendered as a list: one operator runs many clients by
 * looking at what is stuck, not at what is fine.
 *
 * Every row links to a surface gated on the same predicate that gated this list, so a row
 * that appears here always opens. The alternative — a list and a detail page that disagree
 * about who is allowed in — is a bug this repo has already shipped once.
 */

export const KIND_META: Record<
  ExceptionKind,
  { icon: typeof AlertTriangle; label: string; className: string }
> = {
  compliance_approval: {
    icon: ShieldCheck,
    label: 'Approval',
    className: 'text-primary',
  },
  content_review: {
    icon: Eye,
    label: 'Review',
    className: 'text-warning',
  },
  failed_run: {
    icon: AlertTriangle,
    label: 'Failed',
    className: 'text-destructive',
  },
  failed_task: {
    icon: AlertTriangle,
    label: 'Failed',
    className: 'text-destructive',
  },
  // Its own icon and word on purpose. This lane exists because a barren run looks EXACTLY like a
  // healthy one from outside, so labelling it 'Failed' beside the runs that genuinely errored would
  // re-merge the distinction the lane was added to draw.
  automation_barren: {
    icon: BellOff,
    label: 'Silent',
    className: 'text-destructive',
  },
  agent_dispatch_stuck: {
    icon: RadioTower,
    label: 'Agent',
    className: 'text-destructive',
  },
  agent_wait_stuck: {
    icon: Bot,
    label: 'Agent',
    className: 'text-primary',
  },
  agent_effect_indeterminate: {
    icon: AlertTriangle,
    label: 'Effect',
    className: 'text-destructive',
  },
  agent_cancel_pending: {
    icon: CircleStop,
    label: 'Cancel',
    className: 'text-warning',
  },
  agent_partial_publish: {
    icon: AlertTriangle,
    label: 'Publish',
    className: 'text-destructive',
  },
  agent_configuration_failed: {
    icon: Wrench,
    label: 'Config',
    className: 'text-destructive',
  },
}

export function ExceptionQueue({
  exceptions,
  total,
}: {
  exceptions: WorkspaceException[]
  /**
   * The true total across all lanes, BEFORE the per-lane cap.
   *
   * The list is capped so a client with a thousand failed runs cannot make this page unusable.
   * But a truncated queue that reports its own length as the total tells the operator they have
   * cleared everything when they have not — so when the two differ, say so.
   */
  total: number
}) {
  const batch = useQueueBatch(
    exceptions.map((exception) => ({
      id: exception.id,
      label: `${exception.workspaceName}: ${exception.title}`,
    })),
  )
  const shown = exceptions.filter((exception) => batch.isOpen(exception.id))

  if (exceptions.length === 0) {
    return (
      <section className="rounded-lg border border-editorial-rule bg-card p-6">
        <h2 className="type-title-lg text-foreground mb-1">
          Nothing needs you
        </h2>
        <p className="font-sans text-sm text-muted-foreground">
          No approvals pending, no content waiting on review, no failed runs. Every client is
          moving on its own.
        </p>
      </section>
    )
  }

  return (
    <section className="rounded-lg border border-editorial-rule bg-card">
      <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-editorial-rule">
        <div className="flex items-center gap-3">
          {shown.length > 0 && (
            <SelectAllCheckbox
              checked={batch.allSelected}
              indeterminate={batch.someSelected}
              onChange={batch.selectAll}
            />
          )}
          <h2 className="type-title-lg text-foreground">Needs you</h2>
        </div>
        <span className="font-sans text-sm text-muted-foreground tabular-nums">
          {/* Never report the capped length as the total — that reads as "you are done". */}
          {total > exceptions.length
            ? `showing the ${exceptions.length} oldest of ${total}`
            : `${shown.length} across ${new Set(shown.map((e) => e.workspaceId)).size} client${
                new Set(shown.map((e) => e.workspaceId)).size === 1 ? '' : 's'
              }`}
        </span>
      </div>

      <QueueBatchBar batch={batch} />

      {shown.length === 0 ? (
        <p className="px-6 py-4 font-sans text-sm text-muted-foreground">
          No approvals pending, no content waiting on review, no failed runs. Every client is
          moving on its own.
        </p>
      ) : (
        <ul>
          {shown.map((exception) => (
            <ExceptionRow
              key={exception.id}
              exception={exception}
              selected={batch.selected.has(exception.id)}
              onSelectedChange={(on) => batch.toggle(exception.id, on)}
              failureReason={batch.reasonFor(exception.id)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * One exception, as a row.
 *
 * Extracted so the launchpad's Needs you fold renders the SAME row rather than a second copy that
 * drifts. The two surfaces differ in how they GROUP these — this queue lists them flat, the fold
 * nests them under their client — but a row that shows a different destination or a different kind
 * label depending on which page you are on is a bug waiting to be reported as two bugs.
 *
 * `showClientName` is the one difference: inside a fold the client's name is already the row above.
 */
export function ExceptionRow({
  exception,
  showClientName = true,
  className,
  selected = false,
  onSelectedChange,
  failureReason = null,
}: {
  exception: WorkspaceException
  showClientName?: boolean
  className?: string
  selected?: boolean
  onSelectedChange?: (on: boolean) => void
  failureReason?: string | null
}) {
  const meta = KIND_META[exception.kind]
  const Icon = meta.icon

  return (
    <li className={`border-b border-editorial-rule last:border-b-0 ${className ?? ''}`}>
      <div className="flex items-stretch">
        {onSelectedChange && (
          <label className="flex items-center pl-4">
            <input
              type="checkbox"
              checked={selected}
              onChange={(event) => onSelectedChange(event.target.checked)}
              aria-label={`Select ${exception.workspaceName}: ${exception.title}`}
              className="h-4 w-4 accent-primary"
            />
          </label>
        )}
        <Link
          href={exception.href}
          className="group flex min-w-0 flex-1 items-center gap-4 px-6 py-4 hover:bg-muted/40 transition-colors"
        >
          <Icon className={`h-4 w-4 shrink-0 ${meta.className}`} aria-hidden />

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              {showClientName && (
                <span className="font-sans text-sm font-medium text-foreground truncate">
                  {exception.workspaceName}
                </span>
              )}
              <span
                className={
                  showClientName
                    ? 'font-sans text-xs text-muted-foreground'
                    : 'font-sans text-sm font-medium text-foreground truncate'
                }
              >
                {exception.title}
              </span>
            </div>
            <p className="font-sans text-xs text-muted-foreground truncate mt-0.5">
              {exception.detail}
            </p>
            {failureReason && (
              <p className="mt-1 font-sans text-xs text-destructive">{failureReason}</p>
            )}
          </div>

          <ArrowRight
            className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity"
            aria-hidden
          />
        </Link>
      </div>
    </li>
  )
}
