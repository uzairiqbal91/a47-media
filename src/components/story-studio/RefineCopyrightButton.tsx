'use client'

import { useState } from 'react'
import { Sparkles, ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

interface Change { from: string; to: string; reason: string }

// Recovery flow for a shot the video model rejected for copyright/IP. Two modes
// driven by the shot's copyright_refined flag:
//   • not yet refined → "Refine prompt & retry": rewrites the motion prompt to
//     strip recognizable IP (consistency-safe — refs/keyframe untouched) and
//     re-queues. If the agent judges the IP is a visual likeness, it warns that
//     the image may need regenerating too.
//   • already refined, still blocked → the prompt is clean, so the KEYFRAME or a
//     REFERENCE IMAGE is the trigger. We stop offering prompt rewrites and point
//     the user at regenerating the image (the only thing left that can fix it).
// Self-contained (own fetch); the parent's status poll reflects the re-queue.
export function RefineCopyrightButton({ shotId, refined, onRequeued }: {
  shotId: string
  refined?: boolean
  onRequeued?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ changes: Change[]; likelyNeedsImageChange: boolean; imageAssessment: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function refine() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/refine-copyright`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error ?? 'Could not refine the prompt')
        return
      }
      setResult({ changes: json.changes ?? [], likelyNeedsImageChange: !!json.likelyNeedsImageChange, imageAssessment: json.imageAssessment ?? null })
      onRequeued?.()
    } catch {
      setError('Network error — please try again')
    } finally {
      setBusy(false)
    }
  }

  // Escalation: prompt already rewritten and it's STILL blocked → it's the image.
  if (refined && !result) {
    return (
      <div className="mt-1.5 rounded-md border border-border p-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
          <ImageOff className="h-3.5 w-3.5 shrink-0" /> The prompt is clean — the image is the trigger.
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          The motion prompt was already rewritten and it&apos;s still blocked, so the keyframe or a reference image
          shows recognizable IP. Edit the keyframe prompt to remove the IP and <strong>regenerate the keyframe</strong>,
          or swap the offending reference, then render again. (This changes that character/object&apos;s look once, then
          stays consistent across the series.)
        </p>
      </div>
    )
  }

  // Just refined this session — show what changed + any image heads-up.
  if (result) {
    return (
      <div className="mt-1.5 rounded-md border border-border p-2">
        <p className="text-[11px] font-medium text-foreground">Prompt rewritten — re-rendering now.</p>
        {result.changes.length > 0 ? (
          <ul className="mt-1 space-y-1">
            {result.changes.map((c, i) => (
              <li key={i} className="text-[11px] text-muted-foreground">
                <span className="line-through">{c.from}</span> → <span className="text-foreground">{c.to}</span>
                <span className="block text-[10px] opacity-70">{c.reason}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[11px] text-muted-foreground">No named IP found — the prompt was lightly generalized and resubmitted.</p>
        )}
        {result.likelyNeedsImageChange && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <ImageOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {result.imageAssessment || 'This IP is a visual likeness, so if it fails again you&apos;ll likely need to regenerate the keyframe/reference too.'}
          </p>
        )}
      </div>
    )
  }

  // First copyright failure — offer the prompt rewrite.
  return (
    <div className="mt-1.5">
      <Button variant="outline" size="sm" onClick={refine} disabled={busy}>
        {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <Sparkles className="mr-2 h-3.5 w-3.5" />}
        Refine prompt &amp; retry
      </Button>
      {error && <p className="mt-1 text-[11px] text-destructive">{error}</p>}
    </div>
  )
}
