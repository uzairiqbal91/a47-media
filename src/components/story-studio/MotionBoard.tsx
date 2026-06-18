'use client'

import { useEffect, useState } from 'react'
import { LayoutGrid, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

// Motion board (experimental) — a sketch storyboard sheet generated from this
// episode's shots + the project's character/world references. When one exists
// it's passed to every shot's R2V render as a leading reference to bias motion
// and staging. Presence is the opt-in: no board → renders unchanged. Self-
// contained (own fetch) so it drops in without prop-threading.
export function MotionBoard({ episodeId }: { episodeId: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/story-studio/episodes/${episodeId}/motion-board`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) { setUrl(d?.motionBoardUrl ?? null); setLoaded(true) } })
      .catch(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [episodeId])

  async function generate() {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/story-studio/episodes/${episodeId}/motion-board`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? 'Failed to generate motion board'); return }
      setUrl(json.motionBoardUrl ?? null)
    } catch { setError('Network error — please try again') } finally { setBusy(false) }
  }

  async function remove() {
    setBusy(true); setError(null)
    try {
      await fetch(`/api/story-studio/episodes/${episodeId}/motion-board`, { method: 'DELETE' })
      setUrl(null)
    } finally { setBusy(false) }
  }

  if (!loaded) return null

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <LayoutGrid className="h-4 w-4" /> Motion board <span className="text-[10px] font-normal uppercase tracking-wide text-muted-foreground">experimental</span>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            A sketch storyboard built from your shots + character/world references. When present, it&apos;s passed to every render as a motion/staging guide. 1 credit.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={generate} disabled={busy}>
            {busy ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
            {url ? 'Regenerate' : 'Generate'}
          </Button>
          {url && (
            <Button variant="ghost" size="icon" onClick={remove} disabled={busy} aria-label="Remove motion board">
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Motion board" className="mt-3 w-full rounded-md border border-border" />
      )}
    </div>
  )
}
