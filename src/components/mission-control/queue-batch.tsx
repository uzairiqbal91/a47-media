'use client'

import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  MISSION_CONTROL_BATCH_LIMIT,
  type BatchAction,
  type BatchItemOutcome,
  type BatchKind,
} from '@/lib/mission-control/batch-target'

/**
 * Select several queue rows and run one approve, reject, or reschedule.
 * Succeeded rows leave the list. Failed rows stay selected, with the reason beside them.
 */

export interface QueueBatchRow {
  id: string
  label: string
  kind?: BatchKind
  expectedVersion?: number
}

export interface QueueBatchSummary {
  done: number
  failed: number
  failures: Array<{ id: string; label: string; reason: string }>
}

export function useQueueBatch(rows: QueueBatchRow[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [cleared, setCleared] = useState<Set<string>>(new Set())
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [summary, setSummary] = useState<QueueBatchSummary | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [rescheduleOpen, setRescheduleOpen] = useState(false)
  const [scheduledFor, setScheduledFor] = useState('')

  const visible = rows.filter((row) => !cleared.has(row.id))
  const selectedRows = visible.filter((row) => selected.has(row.id))
  const allSelected = visible.length > 0 && selectedRows.length === visible.length
  const someSelected = selectedRows.length > 0 && !allSelected

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function selectAll(on: boolean) {
    setSelected(on ? new Set(visible.map((row) => row.id)) : new Set())
  }

  async function run(action: BatchAction) {
    if (selectedRows.length === 0 || busy) return
    if (selectedRows.length > MISSION_CONTROL_BATCH_LIMIT) {
      setBanner(`Select at most ${MISSION_CONTROL_BATCH_LIMIT} items.`)
      return
    }
    if (action === 'reject' && rejectReason.trim().length === 0) return
    if (action === 'reschedule') {
      const when = Date.parse(scheduledFor)
      if (!Number.isFinite(when) || when <= Date.now()) {
        setBanner('Pick a time that is still ahead.')
        return
      }
    }

    setBusy(true)
    setBanner(null)
    try {
      const res = await fetch('/api/mission-control/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action,
          items: selectedRows.map((row) => ({
            id: row.id,
            ...(row.kind ? { kind: row.kind } : {}),
            ...(row.expectedVersion !== undefined ? { expectedVersion: row.expectedVersion } : {}),
          })),
          ...(action === 'reject' ? { reason: rejectReason.trim() } : {}),
          ...(action === 'reschedule' ? { scheduledFor: new Date(scheduledFor).toISOString() } : {}),
        }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !Array.isArray(body)) {
        const message = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
          ? (body as { error: string }).error
          : 'The batch did not run.'
        setBanner(message)
        return
      }

      const outcomes = body as BatchItemOutcome[]
      const labels = new Map(rows.map((row) => [row.id, row.label]))
      const failures = outcomes.filter((outcome) => !outcome.ok)
      const succeeded = outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.id)
      setCleared((prev) => new Set([...prev, ...succeeded]))
      setSelected(new Set(failures.map((outcome) => outcome.id)))
      setReasons(Object.fromEntries(failures.map((outcome) => [outcome.id, outcome.reason ?? 'Failed'])))
      setSummary({
        done: succeeded.length,
        failed: failures.length,
        failures: failures.map((outcome) => ({
          id: outcome.id,
          label: labels.get(outcome.id) ?? outcome.id,
          reason: outcome.reason ?? 'Failed',
        })),
      })
      setRejectOpen(false)
      setRejectReason('')
      setRescheduleOpen(false)
    } catch {
      setBanner('The batch did not run.')
    } finally {
      setBusy(false)
    }
  }

  return {
    visible,
    isOpen: (id: string) => !cleared.has(id),
    selected,
    selectedCount: selectedRows.length,
    toggle,
    selectAll,
    allSelected,
    someSelected,
    reasonFor: (id: string) => reasons[id] ?? null,
    summary,
    banner,
    busy,
    rejectOpen,
    setRejectOpen,
    rejectReason,
    setRejectReason,
    rescheduleOpen,
    setRescheduleOpen,
    scheduledFor,
    setScheduledFor,
    run,
  }
}

export type QueueBatch = ReturnType<typeof useQueueBatch>

export function SelectAllCheckbox({
  checked,
  indeterminate,
  onChange,
  label = 'Select all',
}: {
  checked: boolean
  indeterminate: boolean
  onChange: (on: boolean) => void
  label?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      aria-label={label}
      className="h-4 w-4 shrink-0 accent-primary"
    />
  )
}

export function QueueBatchBar({ batch }: { batch: QueueBatch }) {
  if (batch.selectedCount === 0 && !batch.summary && !batch.banner) return null

  return (
    <div className="space-y-3 border-b border-editorial-rule px-5 py-3">
      {batch.summary && (
        <div className="space-y-2">
          <p
            role="status"
            className="inline-flex rounded-full border border-editorial-rule bg-muted px-2.5 py-0.5 font-sans text-xs tabular-nums text-foreground"
          >
            {batch.summary.done} done, {batch.summary.failed} failed
          </p>
          {batch.summary.failures.length > 0 && (
            <ul className="space-y-1">
              {batch.summary.failures.map((failure) => (
                <li key={failure.id} className="font-sans text-xs text-destructive">
                  <span className="font-medium text-foreground">{failure.label}</span>
                  {' · '}
                  {failure.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {batch.banner && (
        <p className="font-sans text-sm text-destructive" role="alert">
          {batch.banner}
        </p>
      )}

      {batch.selectedCount > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-sans text-sm tabular-nums text-muted-foreground">
            {batch.selectedCount} selected
          </span>
          <Button type="button" kind="primary" disabled={batch.busy} onClick={() => void batch.run('approve')}>
            Approve
          </Button>
          <Button
            type="button"
            kind="secondary"
            disabled={batch.busy}
            onClick={() => {
              batch.setRescheduleOpen(false)
              batch.setRejectOpen(!batch.rejectOpen)
            }}
          >
            Reject
          </Button>
          <Button
            type="button"
            kind="secondary"
            disabled={batch.busy}
            onClick={() => {
              batch.setRejectOpen(false)
              batch.setRescheduleOpen(!batch.rescheduleOpen)
            }}
          >
            Reschedule
          </Button>
        </div>
      )}

      {batch.rejectOpen && (
        <div className="space-y-2">
          <label className="block font-sans text-xs text-muted-foreground" htmlFor="queue-batch-reason">
            Reason for rejection (recorded in the audit trail)
          </label>
          <textarea
            id="queue-batch-reason"
            value={batch.rejectReason}
            onChange={(event) => batch.setRejectReason(event.target.value)}
            rows={2}
            className="w-full rounded-md border border-input bg-card px-2 py-1.5 text-sm text-foreground"
          />
          <Button
            type="button"
            kind="secondary"
            disabled={batch.busy || batch.rejectReason.trim().length === 0}
            onClick={() => void batch.run('reject')}
          >
            Confirm reject
          </Button>
        </div>
      )}

      {batch.rescheduleOpen && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block font-sans text-xs text-muted-foreground">
            New time
            <input
              type="datetime-local"
              value={batch.scheduledFor}
              onChange={(event) => batch.setScheduledFor(event.target.value)}
              className="mt-1 block rounded-md border border-input bg-card px-2 py-1.5 text-sm text-foreground"
            />
          </label>
          <Button
            type="button"
            kind="secondary"
            disabled={batch.busy || batch.scheduledFor.length === 0}
            onClick={() => void batch.run('reschedule')}
          >
            Confirm reschedule
          </Button>
        </div>
      )}
    </div>
  )
}
