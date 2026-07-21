'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Loader2 } from 'lucide-react'
import type { AutomationWithRelations } from '@/types/database'

/**
 * In-workspace automation create flow (dashboard-consolidation Phase 2, U11 / R12, R13).
 *
 * Replaces the retired dashboard wizard: an automation is just an instruction + a schedule. The
 * workspace's own approved brand identity IS the lens, so there is no lens/format to pick. The
 * instruction carries all intent, so it has a placeholder, an empty/min-length guard with an inline
 * error, and a max cap consistent with the agent's 10k message limit.
 */

const MAX_INSTRUCTION_LENGTH = 10000
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type ScheduleType = 'hourly' | 'daily' | 'weekly'

function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

// A small, common IANA set — plus the detected zone, so the operator's own zone is always present.
const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Kuala_Lumpur',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
]

export function WorkspaceAutomationCreateDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (automation: AutomationWithRelations) => void
}) {
  const [name, setName] = useState('')
  const [instruction, setInstruction] = useState('')
  const [scheduleType, setScheduleType] = useState<ScheduleType>('daily')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [scheduleDays, setScheduleDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [timezone, setTimezone] = useState(detectTimezone())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [instructionError, setInstructionError] = useState<string | null>(null)

  const timezoneOptions = Array.from(new Set([detectTimezone(), ...COMMON_TIMEZONES]))

  function reset() {
    setName('')
    setInstruction('')
    setScheduleType('daily')
    setScheduleTime('09:00')
    setScheduleDays([1, 2, 3, 4, 5])
    setTimezone(detectTimezone())
    setError(null)
    setInstructionError(null)
  }

  function toggleDay(day: number) {
    setScheduleDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    )
  }

  async function handleSubmit() {
    setError(null)
    setInstructionError(null)

    const trimmedInstruction = instruction.trim()
    if (!trimmedInstruction) {
      setInstructionError('An instruction is required — tell the agent what to make each run.')
      return
    }
    if (trimmedInstruction.length > MAX_INSTRUCTION_LENGTH) {
      setInstructionError(`Instruction must be ${MAX_INSTRUCTION_LENGTH.toLocaleString()} characters or less.`)
      return
    }
    if (scheduleType === 'weekly' && scheduleDays.length === 0) {
      setError('Select at least one day for a weekly automation.')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || 'Untitled automation',
          instruction: trimmedInstruction,
          schedule_type: scheduleType,
          schedule_time: scheduleType === 'hourly' ? null : `${scheduleTime}:00`,
          schedule_days: scheduleType === 'weekly' ? scheduleDays : undefined,
          timezone,
          client_workspace_id: workspaceId,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create automation')
      }
      onCreated(data.automation)
      reset()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create automation')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!submitting) { if (!o) reset(); onOpenChange(o) } }}>
      <DialogContent className="sm:max-w-lg bg-card border-border max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-xl font-bold text-foreground">New automation</DialogTitle>
          <DialogDescription className="font-sans text-muted-foreground">
            The agent runs your instruction on schedule, against this client&apos;s own brand, and drops
            one draft into the feed for review.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="auto-name">Name</Label>
            <Input
              id="auto-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Daily news roundup"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="auto-instruction">Instruction</Label>
            <Textarea
              id="auto-instruction"
              value={instruction}
              onChange={(e) => { setInstruction(e.target.value); if (instructionError) setInstructionError(null) }}
              placeholder="e.g. Write a short daily news roundup of the top 3 stories in our beat, in our house voice, as a text post ready to review."
              rows={5}
              maxLength={MAX_INSTRUCTION_LENGTH}
              aria-invalid={!!instructionError}
            />
            <div className="flex items-center justify-between">
              {instructionError ? (
                <p className="text-xs text-destructive">{instructionError}</p>
              ) : (
                <p className="text-xs text-muted-foreground">The client&apos;s brand voice is applied automatically.</p>
              )}
              <span className="text-xs text-muted-foreground tabular-nums">
                {instruction.trim().length}/{MAX_INSTRUCTION_LENGTH.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="auto-frequency">Frequency</Label>
              <Select value={scheduleType} onValueChange={(v) => setScheduleType(v as ScheduleType)}>
                <SelectTrigger id="auto-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hourly">Hourly</SelectItem>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {scheduleType !== 'hourly' && (
              <div className="space-y-1.5">
                <Label htmlFor="auto-time">Time</Label>
                <Input
                  id="auto-time"
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                />
              </div>
            )}
          </div>

          {scheduleType === 'weekly' && (
            <div className="space-y-1.5">
              <Label>Days</Label>
              <div className="flex flex-wrap gap-1.5">
                {DAY_LABELS.map((label, day) => {
                  const active = scheduleDays.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleDay(day)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                        active ? 'bg-primary text-white' : 'bg-muted text-muted-foreground hover:bg-muted/70'
                      }`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {scheduleType !== 'hourly' && (
            <div className="space-y-1.5">
              <Label htmlFor="auto-tz">Timezone</Label>
              <Select value={timezone} onValueChange={setTimezone}>
                <SelectTrigger id="auto-tz">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {timezoneOptions.map((tz) => (
                    <SelectItem key={tz} value={tz}>{tz}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => { reset(); onOpenChange(false) }} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating…</> : 'Create automation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
