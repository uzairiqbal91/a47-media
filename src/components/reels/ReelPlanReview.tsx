'use client'

import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { maxScriptChars, type ReelFormat, type ReelSegment, type ReelSpec } from '@/lib/ai/reel/reel-models'

// Editable segment-list review for a brief-parsed ReelSpec (R7). The user paste a full
// production brief -> the plan route honors its timecodes into a ReelSpec -> this surface
// lets them tweak the VO / overlay / shot per segment before spending credits, then approves.
// A-roll/B-roll kind is shown as a read-only badge in v1 (toggling would need to re-derive a
// dropped brollShot — deferred).

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
}

/** The spoken script for the reel = the segments' captions, de-duplicated across the
 *  consecutive sub-clips that a split b-roll span produces (they share one caption). */
export function scriptFromSegments(segments: readonly ReelSegment[]): string {
  const parts: string[] = []
  let last: string | null = null
  for (const seg of segments) {
    const t = seg.captionText.trim()
    if (t && t !== last) parts.push(t)
    last = t
  }
  return parts.join(' ')
}

interface ReelPlanReviewProps {
  spec: ReelSpec | null
  reelFormat: ReelFormat
  onApprove: (spec: ReelSpec, script: string) => void
  onCancel: () => void
}

export function ReelPlanReview({ spec, reelFormat, onApprove, onCancel }: ReelPlanReviewProps) {
  const [segments, setSegments] = useState<ReelSegment[]>(spec?.segments ?? [])

  useEffect(() => { setSegments(spec?.segments ?? []) }, [spec])

  const script = useMemo(() => scriptFromSegments(segments), [segments])
  // Per-format voiceover cap: ugc_ad 900 (avatar limit), faceless 3000 (ElevenLabs).
  const cap = maxScriptChars(reelFormat)
  const overLimit = script.length > cap

  function patch(i: number, next: Partial<ReelSegment>) {
    setSegments(prev => prev.map((s, j) => (j === i ? { ...s, ...next } : s)))
  }

  return (
    <Dialog open={spec !== null} onOpenChange={(o) => { if (!o) onCancel() }}>
      <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle>Review the plan</DialogTitle>
          <DialogDescription>
            We read your brief and honored its timing. Tweak the voiceover, on-screen text, or shot
            for any segment, then approve — nothing is generated until you do.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {segments.map((seg, i) => (
            <div key={i} className="border-editorial-rule space-y-2 rounded-md border p-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground font-mono">
                  {fmtTime(seg.startSec)}–{fmtTime(seg.endSec)}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                    seg.kind === 'aroll' ? 'bg-secondary/10 text-secondary-foreground' : 'bg-primary/10 text-primary'
                  }`}
                >
                  {seg.kind === 'aroll' ? 'Presenter' : 'B-roll'}
                </span>
                <span className="text-muted-foreground text-[10px]">{seg.vinRole.replace('_', ' ')}</span>
              </div>

              <div className="space-y-1">
                <label className="text-muted-foreground text-[10px] font-medium">Voiceover</label>
                <Textarea
                  value={seg.captionText}
                  onChange={e => patch(i, { captionText: e.target.value })}
                  minRows={2}
                  maxRows={10}
                  expandLabel="Edit voiceover"
                  className="text-xs"
                />
              </div>

              {seg.overlay && (
                <div className="grid grid-cols-[1fr,auto] gap-2">
                  <div className="space-y-1">
                    <label className="text-muted-foreground text-[10px] font-medium">On-screen text</label>
                    <input
                      value={seg.overlay.text}
                      onChange={e => patch(i, { overlay: { ...seg.overlay!, text: e.target.value } })}
                      className="border-editorial-rule w-full rounded-md border bg-background px-2 py-1 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-muted-foreground text-[10px] font-medium">Emphasis</label>
                    <input
                      value={seg.overlay.emphasisText ?? ''}
                      onChange={e => {
                        const v = e.target.value.trim()
                        patch(i, { overlay: { ...seg.overlay!, ...(v ? { emphasisText: v } : { emphasisText: undefined }) } })
                      }}
                      placeholder="—"
                      className="border-editorial-rule w-20 rounded-md border bg-background px-2 py-1 text-xs"
                    />
                  </div>
                </div>
              )}

              {seg.brollShot && (
                <div className="space-y-1">
                  <label className="text-muted-foreground text-[10px] font-medium">B-roll shot</label>
                  <Textarea
                    value={seg.brollShot.prompt}
                    onChange={e => patch(i, { brollShot: { ...seg.brollShot!, prompt: e.target.value } })}
                    minRows={2}
                    maxRows={10}
                    expandLabel="Edit b-roll shot"
                    className="text-xs"
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="border-editorial-rule space-y-2 border-t pt-3">
          <div className="text-muted-foreground flex items-center justify-between text-xs">
            <span>{segments.length} segments · {fmtTime(segments.at(-1)?.endSec ?? 0)} total</span>
            <span className={overLimit ? 'text-amber-700' : ''}>
              voiceover {script.length}/{cap} chars
            </span>
          </div>
          {overLimit && (
            <p className="text-xs text-amber-700">
              {reelFormat === 'ugc_ad'
                ? 'The presenter speaks the whole voiceover'
                : 'This voiceover'}{' '}
              is over the {cap}-character limit — trim a few segments to generate.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
            <Button
              size="sm"
              disabled={overLimit || segments.length === 0}
              onClick={() => onApprove({ reelFormat: spec!.reelFormat, segments }, script)}
            >
              Approve &amp; use this plan
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
