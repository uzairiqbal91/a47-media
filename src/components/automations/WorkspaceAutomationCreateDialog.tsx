'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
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
import { GuidedQuestionFlow } from '@/components/workspace/GuidedQuestionFlow'
import { Segmented } from '@/components/creation/segmented'
import type { AutomationWithRelations } from '@/types/database'
import { isEvergreenBeat } from '@/lib/automation/evergreen-beat'
import { isVariety } from '@/lib/automation/variety'
import { AD_DURATION_DEFAULT, AD_TEMPLATES } from '@/lib/ads/ad-templates'
import { AD_STYLES } from '@/lib/ads/ad-styles'

/**
 * In-workspace automation create/edit flow (dashboard-consolidation Phase 2, U11 / R12, R13).
 *
 * An automation is just an instruction + a schedule — the workspace's own approved brand identity IS
 * the lens, so there is no lens/format to pick. The instruction carries all intent, so it has a
 * placeholder, an empty/min-length guard with an inline error, and a max cap consistent with the
 * agent's 10k message limit.
 *
 * Pass `automation` to EDIT it in place (PATCH); omit it to CREATE (POST). The form is identical either
 * way; only the pre-fill, the endpoint, and the labels differ.
 *
 * ─── ENG-485: creating starts with questions, editing never does ───
 *
 * A CREATE opens on {@link GuidedQuestionFlow} — three clickable questions whose answers compose the
 * instruction — and lands on this same form with that instruction pre-filled and fully editable.
 * Nothing about an automation changes: the guided flow produces the one string the empty box always
 * wanted, and the save path below is untouched.
 *
 * An EDIT opens straight on the form, as it always did. The instruction already exists and the
 * common edit is one word; questions there would either throw the existing text away or awkwardly
 * work around it, and either is worse than the box.
 *
 * The guided step is an OFFER, never a gate. `onUnavailable` drops silently to the form, and the
 * escape link in the footer is present on every question — so an operator can always reach the box,
 * whether the model is down or they simply know what they want to type.
 */

const MAX_INSTRUCTION_LENGTH = 10000
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type ScheduleType = 'hourly' | 'daily' | 'weekly'
type OutputType = 'post' | 'ad' | 'story'

const VIDEO_TEMPLATES = AD_TEMPLATES.filter((template) => template.id !== 'image')
const LENGTHS = ['6', '15', '30'] as const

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
  onSaved,
  automation,
}: {
  workspaceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the created OR updated automation. */
  onSaved: (automation: AutomationWithRelations) => void
  /** When set, the dialog edits this automation in place (PATCH) instead of creating a new one. */
  automation?: AutomationWithRelations | null
}) {
  const isEdit = !!automation

  const [name, setName] = useState('')
  const [instruction, setInstruction] = useState('')
  const [scheduleType, setScheduleType] = useState<ScheduleType>('daily')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [scheduleDays, setScheduleDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [timezone, setTimezone] = useState(detectTimezone())
  /** ENG-1359 — "Evergreen beat": older dated sources allowed, and the piece is background, never news. */
  const [evergreenBeat, setEvergreenBeat] = useState(false)
  /** ENG-2396 — "Variety": generate a fresh idea/episode each run instead of repeating the same concept. */
  const [variety, setVariety] = useState(false)
  const [outputType, setOutputType] = useState<OutputType>('post')
  const [productUrl, setProductUrl] = useState('')
  const [template, setTemplate] = useState('')
  const [style, setStyle] = useState('')
  const [durationSec, setDurationSec] = useState('')
  const [priceLine, setPriceLine] = useState<string | null>(null)
  const [priceError, setPriceError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [instructionError, setInstructionError] = useState<string | null>(null)
  /**
   * `guided` while the questions are on screen; `form` once there is an instruction to look at.
   *
   * Editing never enters `guided`, and any failure inside the flow leaves it — so `form` is the
   * state this dialog can always reach, which is what makes the questions safe to put first.
   */
  const [mode, setMode] = useState<'guided' | 'form'>('form')
  /** False once the question-writer has declined. Hides a "Back to questions" that leads nowhere. */
  const [guidedAvailable, setGuidedAvailable] = useState(true)

  const timezoneOptions = Array.from(new Set([detectTimezone(), ...COMMON_TIMEZONES, ...(automation?.timezone ? [automation.timezone] : [])]))

  // Pre-fill when the dialog opens: from the automation (edit) or defaults (create). Keyed on the
  // automation id so it runs once per open and does not clobber the user's in-progress edits.
  useEffect(() => {
    if (!open) return
    if (automation) {
      setName(automation.name ?? '')
      setInstruction(automation.selection_criteria?.instruction ?? '')
      setScheduleType((automation.schedule_type as ScheduleType) ?? 'daily')
      setScheduleTime((automation.schedule_time ?? '09:00:00').slice(0, 5))
      setScheduleDays(automation.schedule_days?.length ? automation.schedule_days : [1, 2, 3, 4, 5])
      setTimezone(automation.timezone ?? detectTimezone())
      setEvergreenBeat(isEvergreenBeat(automation.selection_criteria))
      setVariety(isVariety(automation.selection_criteria))
      setOutputType(automation.output_type === 'story' ? 'story' : automation.output_type === 'ad' ? 'ad' : 'post')
      setProductUrl(automation.ad_product_url ?? '')
      setTemplate(automation.ad_template ?? '')
      setStyle(automation.ad_style ?? '')
      setDurationSec(automation.ad_duration_sec ? String(automation.ad_duration_sec) : '')
    } else {
      setName('')
      setInstruction('')
      setScheduleType('daily')
      setScheduleTime('09:00')
      setScheduleDays([1, 2, 3, 4, 5])
      setTimezone(detectTimezone())
      setEvergreenBeat(false)
      setVariety(false)
      setOutputType('post')
      setProductUrl('')
      setTemplate('')
      setStyle('')
      setDurationSec('')
    }
    setPriceLine(null)
    setPriceError(null)
    setError(null)
    setInstructionError(null)
    setMode(automation ? 'form' : 'guided')
    setGuidedAvailable(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, automation?.id])

  useEffect(() => {
    if (!open || (outputType !== 'ad' && outputType !== 'story')) {
      setPriceLine(null)
      setPriceError(null)
      return
    }
    const controller = new AbortController()
    const params = new URLSearchParams()
    if (template) params.set('template', template)
    if (style) params.set('style', style)
    if (durationSec) params.set('duration_sec', durationSec)
    if (outputType === 'story') params.set('story', '1')
    setPriceLine(null)
    fetch(`/api/automations/ad-quote?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json() as { line?: unknown; error?: unknown }
        if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not load the price.')
        setPriceLine(typeof data.line === 'string' ? data.line : null)
        setPriceError(null)
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return
        setPriceLine(null)
        setPriceError(err instanceof Error ? err.message : 'Could not load the price.')
      })
    return () => controller.abort()
  }, [open, outputType, template, style, durationSec])

  function toggleDay(day: number) {
    setScheduleDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    )
  }

  async function handleSubmit() {
    setError(null)
    setInstructionError(null)

    const trimmedInstruction = instruction.trim()
    if (outputType === 'post' && !trimmedInstruction) {
      setInstructionError('An instruction is required — tell the agent what to make each run.')
      return
    }
    if ((outputType === 'ad' || outputType === 'story') && !priceLine) {
      setError(priceError || 'The price is still loading.')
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
      const schedule = {
        schedule_type: scheduleType,
        schedule_time: scheduleType === 'hourly' ? null : `${scheduleTime}:00`,
        schedule_days: scheduleType === 'weekly' ? scheduleDays : null,
        timezone,
      }

      const outputFields = outputType === 'story'
        ? {
            output_type: 'story' as const,
            template: template || null,
            style: style || null,
            duration_sec: durationSec ? Number(durationSec) : null,
            confirm_spend: true,
          }
        : outputType === 'ad'
          ? {
              output_type: 'ad' as const,
              product_url: productUrl.trim(),
              template: template || null,
              style: style || null,
              duration_sec: durationSec ? Number(durationSec) : null,
              confirm_spend: true,
            }
          : { output_type: 'post' as const }
      const res = isEdit
        ? await fetch(`/api/automations/${automation!.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: name.trim() || 'Untitled automation',
              selection_criteria: {
                ...(trimmedInstruction ? { instruction: trimmedInstruction } : {}),
                ...(outputType === 'post' && evergreenBeat ? { evergreen_beat: true } : {}),
                ...(outputType === 'story' || variety ? { variety: true } : {}),
              },
              ...schedule,
              ...outputFields,
            }),
          })
        : await fetch('/api/automations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: name.trim() || 'Untitled automation',
              ...(trimmedInstruction ? { instruction: trimmedInstruction } : {}),
              ...(outputType === 'post' && evergreenBeat ? { evergreen_beat: true } : {}),
              ...(outputType === 'story' || variety ? { variety: true } : {}),
              ...schedule,
              client_workspace_id: workspaceId,
              ...outputFields,
            }),
          })

      const data = await res.json()
      if (data?.needs_confirm === true) {
        if (typeof data.line === 'string') setPriceLine(data.line)
        setError('Look at the price, then save again.')
        return
      }
      if (!res.ok) {
        throw new Error(data.error || `Failed to ${isEdit ? 'update' : 'create'} automation`)
      }
      onSaved(data.automation)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${isEdit ? 'update' : 'create'} automation`)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!submitting) onOpenChange(o) }}>
      <DialogContent className="theme-creator theme-a47 sm:max-w-lg bg-card border-border max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold text-foreground">
            {isEdit ? 'Edit automation' : 'New automation'}
          </DialogTitle>
          <DialogDescription className="font-sans text-muted-foreground">
            {outputType === 'story'
              ? 'Each run finds a fresh story concept from your instruction and creates a character-driven video using the brand\u2019s characters, voices, and photos. Nothing is posted.'
              : outputType === 'ad'
                ? 'Each run makes one video from a product page, or from the brand website when the product link is left empty, and saves it in the library. Nothing is posted.'
                : mode === 'guided'
                  ? 'Answer a few questions and we\u2019ll write the instruction. You can edit it before it saves.'
                  : 'The agent runs your instruction on schedule, against this client\u2019s own brand, and drops one draft into the feed for review.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label>What it makes</Label>
          <Segmented
            label="What it makes"
            options={[
              { value: 'post', label: 'Post' },
              { value: 'ad', label: 'Ad' },
              { value: 'story', label: 'Story video' },
            ]}
            value={outputType}
            onChange={(value) => {
              setOutputType(value)
              if (value === 'ad' || value === 'story') setMode('form')
              // Story videos have variety on by default
              if (value === 'story' && !automation) setVariety(true)
            }}
          />
        </div>

        {mode === 'guided' ? (
          <>
            <GuidedQuestionFlow
              workspaceId={workspaceId}
              surface="automation_instruction"
              onComposed={(text) => { setInstruction(text); setMode('form') }}
              onUnavailable={() => { setGuidedAvailable(false); setMode('form') }}
              footer={
                <button
                  type="button"
                  onClick={() => setMode('form')}
                  className="justify-self-start text-xs text-muted-foreground underline
                    decoration-border underline-offset-[3px] transition-colors hover:text-primary
                    hover:decoration-primary"
                >
                  I&apos;ll write the instruction myself &rarr;
                </button>
              }
            />
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
            </DialogFooter>
          </>
        ) : (
        <>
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
            <Label htmlFor="auto-instruction">
              {outputType === 'story' ? 'Series theme' : outputType === 'ad' ? 'Instruction (optional)' : 'Instruction'}
            </Label>
            <Textarea
              id="auto-instruction"
              value={instruction}
              onChange={(e) => { setInstruction(e.target.value); if (instructionError) setInstructionError(null) }}
              placeholder={
                outputType === 'story'
                  ? 'e.g. Daily character adventures from this brand\u2019s world — fresh episode each run, soft share line at the end'
                  : 'e.g. Write a short daily news roundup of the top 3 stories in our beat, in our house voice, as a text post ready to review.'
              }
              minRows={5}
              maxRows={14}
              expandLabel="Edit instructions"
              maxLength={MAX_INSTRUCTION_LENGTH}
              aria-invalid={!!instructionError}
            />
            <div className="flex items-center justify-between">
              {instructionError ? (
                <p className="text-xs text-destructive">{instructionError}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {outputType === 'story'
                    ? 'Sets the series theme. Each run finds a fresh story concept.'
                    : 'The client\u2019s brand voice is applied automatically.'}
                </p>
              )}
              <span className="text-xs text-muted-foreground tabular-nums">
                {instruction.trim().length}/{MAX_INSTRUCTION_LENGTH.toLocaleString()}
              </span>
            </div>
          </div>

          {(outputType === 'ad' || outputType === 'story') && (
            <div className="space-y-3">
              {outputType === 'ad' && (
                <div className="space-y-1.5">
                  <Label htmlFor="auto-product">Product link</Label>
                  <Input
                    id="auto-product"
                    value={productUrl}
                    onChange={(e) => setProductUrl(e.target.value)}
                    placeholder="https://example.com/product"
                    inputMode="url"
                  />
                  <p className="text-xs text-muted-foreground">
                    A product page is best. Leave this empty to use the brand website. If the brand has neither, it is not saved and nothing is charged.
                  </p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="auto-template">{outputType === 'story' ? 'Template (optional)' : 'Template'}</Label>
                <Select value={template || 'default'} onValueChange={(value) => setTemplate(value === 'default' ? '' : value)}>
                  <SelectTrigger id="auto-template">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="theme-creator theme-a47">
                    <SelectItem value="default">Smart default</SelectItem>
                    {VIDEO_TEMPLATES.map((item) => (
                      <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
                <div className="space-y-1.5">
                  <Label htmlFor="auto-style">Style</Label>
                  <Select value={style || 'default'} onValueChange={(value) => setStyle(value === 'default' ? '' : value)}>
                    <SelectTrigger id="auto-style">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="theme-creator theme-a47">
                      <SelectItem value="default">Smart default</SelectItem>
                      {AD_STYLES.map((item) => (
                        <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="auto-length">Length</Label>
                <Select value={durationSec || 'default'} onValueChange={(value) => setDurationSec(value === 'default' ? '' : value)}>
                  <SelectTrigger id="auto-length">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="theme-creator theme-a47">
                    <SelectItem value="default">Default ({AD_DURATION_DEFAULT} seconds)</SelectItem>
                    {(durationSec && !LENGTHS.includes(durationSec as typeof LENGTHS[number]) ? [durationSec, ...LENGTHS] : [...LENGTHS]).map((seconds) => (
                      <SelectItem key={seconds} value={seconds}>{seconds} seconds</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="text-sm text-foreground" data-testid="ad-run-price">
                {priceLine || priceError || 'Checking the price…'}
              </p>
            </div>
          )}

          <div className="space-y-3">
            {outputType === 'post' && (
              <div className="flex items-start justify-between gap-4 rounded-md border border-border p-3">
                <div className="space-y-1">
                  <Label htmlFor="auto-evergreen">Evergreen beat (not daily news)</Label>
                  <p className="text-xs text-muted-foreground">
                    On: each run may use sources from the past year, and the piece is written as background or an
                    explainer, never as today&apos;s news. Off: only this week&apos;s news.
                  </p>
                </div>
                <Switch id="auto-evergreen" checked={evergreenBeat} onCheckedChange={setEvergreenBeat} />
              </div>
            )}

            {outputType !== 'story' && (
              <div className="flex items-start justify-between gap-4 rounded-md border border-border p-3">
                <div className="space-y-1">
                  <Label htmlFor="auto-variety">Variety (fresh idea each run)</Label>
                  <p className="text-xs text-muted-foreground">
                    On: generate a fresh idea or episode concept on each run, taking recent runs into account to avoid
                    repetition. Off: repeat the same concept each run.
                  </p>
                </div>
                <Switch id="auto-variety" checked={variety} onCheckedChange={setVariety} />
              </div>
            )}

            {outputType === 'story' && (
              <div className="rounded-md border border-border bg-muted/30 p-3">
                <p className="text-sm text-muted-foreground">
                  <strong>Story videos</strong> automatically generate a fresh concept on each run. The series theme you provide above guides each episode.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="auto-frequency">Frequency</Label>
              <Select value={scheduleType} onValueChange={(v) => setScheduleType(v as ScheduleType)}>
                <SelectTrigger id="auto-frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="theme-creator theme-a47">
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
                        active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/70'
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
                <SelectContent className="theme-creator theme-a47">
                  {timezoneOptions.map((tz) => (
                    <SelectItem key={tz} value={tz}>{tz}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {/* Re-asking writes a NEW set of questions and replaces the instruction, so it sits at the
              opposite end from Create — the two must not be adjacent 44px targets. */}
          {!isEdit && guidedAvailable ? (
            <button
              type="button"
              onClick={() => setMode('guided')}
              disabled={submitting}
              className="justify-self-start text-xs text-muted-foreground underline
                decoration-border underline-offset-[3px] transition-colors hover:text-primary
                hover:decoration-primary disabled:opacity-50"
            >
              &larr; Back to the questions
            </button>
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={submitting || ((outputType === 'ad' || outputType === 'story') && !priceLine)}>
              {submitting ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{isEdit ? 'Saving…' : 'Creating…'}</>
              ) : (
                isEdit ? 'Save changes' : 'Create automation'
              )}
            </Button>
          </span>
        </DialogFooter>
        </>
        )}
      </DialogContent>
    </Dialog>
  )
}
