'use client'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { RefreshCw } from 'lucide-react'
import { MAX_EPISODE_SECONDS, SHOT_DURATION_MAX, VIN_ROLES, type Beat, type VinRole } from '@/types/story-studio'

const VIN_LABELS: Record<VinRole, string> = {
  open_loop: 'Hook',
  credibility: 'Proof',
  escalation: 'Build',
  payoff: 'Payoff',
}

interface Step2BeatsProps {
  beats: Beat[] | null
  generating: boolean
  error: string | null
  onGenerate: () => void
  onBeatsChange: (beats: Beat[]) => void
  onApprove: () => void
  approving: boolean
}

export function Step2Beats({ beats, generating, error, onGenerate, onBeatsChange, onApprove, approving }: Step2BeatsProps) {
  const totalSec = beats?.reduce((s, b) => s + b.durationSec, 0) ?? 0
  const overCap = totalSec > MAX_EPISODE_SECONDS

  function updateBeat(index: number, patch: Partial<Beat>) {
    if (!beats) return
    onBeatsChange(beats.map((b, i) => (i === index ? { ...b, ...patch } : b)))
  }

  if (!beats) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <p className="max-w-md text-sm text-muted-foreground">
          The AI breaks your idea into story beats — each with a narrative role, emotional intensity, and screen time. Free to generate and regenerate.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={onGenerate} disabled={generating}>
          {generating ? <Spinner className="mr-2 h-4 w-4" /> : null}
          {generating ? 'Writing beats…' : 'Generate beat sheet'}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-4 px-5 py-5">
      <div className="flex items-center justify-between">
        <p className={`text-sm ${overCap ? 'text-destructive' : 'text-muted-foreground'}`}>
          {beats.length} beats · {totalSec}s total {overCap && `— over the ${MAX_EPISODE_SECONDS}s cap`}
        </p>
        <Button variant="outline" size="sm" onClick={onGenerate} disabled={generating}>
          {generating ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
          Regenerate
        </Button>
      </div>

      <ol className="space-y-3">
        {beats.map((beat, i) => (
          <li key={beat.beatNumber} className="rounded-lg border border-border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-muted-foreground">Beat {beat.beatNumber}</span>
              <Input
                value={beat.title}
                maxLength={200}
                className="h-8 flex-1 min-w-40 font-medium"
                onChange={e => updateBeat(i, { title: e.target.value })}
              />
              <Select value={beat.vinRole} onValueChange={v => updateBeat(i, { vinRole: v as VinRole })}>
                <SelectTrigger className="h-8 w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VIN_ROLES.map(r => (
                    <SelectItem key={r} value={r}>{VIN_LABELS[r]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="flex items-center gap-1">
                <Input
                  type="number"
                  min={4}
                  max={60}
                  value={beat.durationSec}
                  className="h-8 w-16"
                  onChange={e => updateBeat(i, { durationSec: Math.max(4, Math.min(60, Number(e.target.value) || 4)) })}
                />
                <span className="text-xs text-muted-foreground">s</span>
              </div>
              {beat.durationSec > SHOT_DURATION_MAX && (
                <span
                  className="whitespace-nowrap text-[11px] text-muted-foreground"
                  title={`Clips render at most ${SHOT_DURATION_MAX}s each, so this beat is split into multiple shots at the storyboard step.`}
                >
                  ≈ {Math.ceil(beat.durationSec / SHOT_DURATION_MAX)} shots
                </span>
              )}
              <Badge variant="outline">intensity {beat.emotionalIntensity}/10</Badge>
            </div>
            <Textarea
              value={beat.summary}
              rows={2}
              maxLength={2000}
              className="mt-2 text-sm"
              onChange={e => updateBeat(i, { summary: e.target.value })}
            />
          </li>
        ))}
      </ol>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button onClick={onApprove} disabled={generating || approving || overCap}>
          {approving ? <Spinner className="mr-2 h-4 w-4" /> : null}
          Approve beats — write the script
        </Button>
      </div>
    </div>
  )
}
