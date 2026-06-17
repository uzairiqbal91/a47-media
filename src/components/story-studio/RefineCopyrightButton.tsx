'use client'

import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

interface Change { from: string; to: string; reason: string }

// Recovery affordance for a shot the video model rejected for copyright/IP.
// Calls the refine-copyright route, which rewrites the motion prompt to strip
// recognizable IP and re-queues the render. Self-contained (own fetch) so it
// drops into both Step 6 and the canvas inspector; the parent's status poll
// reflects the re-queued render. onRequeued lets the parent refresh prompts.
export function RefineCopyrightButton({ shotId, onRequeued }: {
  shotId: string
  onRequeued?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<Change[] | null>(null)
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
      setChanges(json.changes ?? [])
      onRequeued?.()
    } catch {
      setError('Network error — please try again')
    } finally {
      setBusy(false)
    }
  }

  if (changes) {
    return (
      <div className="mt-1.5 rounded-md border border-border p-2">
        <p className="text-[11px] font-medium text-foreground">Prompt rewritten — re-rendering now.</p>
        {changes.length > 0 ? (
          <ul className="mt-1 space-y-1">
            {changes.map((c, i) => (
              <li key={i} className="text-[11px] text-muted-foreground">
                <span className="line-through">{c.from}</span> → <span className="text-foreground">{c.to}</span>
                <span className="block text-[10px] opacity-70">{c.reason}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[11px] text-muted-foreground">No named IP found — the prompt was lightly generalized and resubmitted.</p>
        )}
      </div>
    )
  }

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
