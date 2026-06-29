'use client'

import { useEffect, useState } from 'react'
import { LayoutGrid, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

// Per-shot motion board (experimental) — a small sketch pose-sheet built from
// THIS shot's motion prompt + the project's character/world references. When
// present it's prepended to this shot's R2V render as a movement guide.
// Presence is the opt-in: no board → render unchanged. Self-contained (own
// fetch) so it drops into a shot row / inspector without prop-threading.
// `refreshKey` lets a parent force a re-fetch (e.g. after a "Generate all motion
// boards" run updates this shot's board out-of-band) without prop-threading the URL.
// `busyExternal` disables + spins this card's buttons while a parent bulk run
// ("Generate motion boards") is generating boards, so the same shot can't be
// double-generated from both places.
export function MotionBoard({ shotId, compact = false, onChange, refreshKey, busyExternal = false }: { shotId: string; compact?: boolean; onChange?: (url: string | null) => void; refreshKey?: string | number; busyExternal?: boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoaded(false)
    fetch(`/api/story-studio/shots/${shotId}/motion-board`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled) { setUrl(d?.motionBoardUrl ?? null); setLoaded(true) } })
      .catch(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [shotId, refreshKey])

  async function generate() {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/motion-board`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? 'Failed to generate'); return }
      setUrl(json.motionBoardUrl ?? null)
      onChange?.(json.motionBoardUrl ?? null)
    } catch { setError('Network error') } finally { setBusy(false) }
  }

  async function remove() {
    setBusy(true); setError(null)
    try {
      await fetch(`/api/story-studio/shots/${shotId}/motion-board`, { method: 'DELETE' })
      setUrl(null)
      onChange?.(null)
    } finally { setBusy(false) }
  }

  if (!loaded) return null

  return (
    <div className="mt-2 rounded-md border border-border p-2">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
          <LayoutGrid className="h-3.5 w-3.5" /> Motion board
          {!compact && <span className="text-[9px] font-normal uppercase tracking-wide text-muted-foreground">experimental</span>}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <button onClick={generate} disabled={busy || busyExternal} className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px] hover:bg-muted disabled:opacity-40">
            {busy || busyExternal ? <Spinner className="h-3 w-3" /> : <RefreshCw className="h-3 w-3" />}
            {busyExternal && !url ? 'Generating…' : url ? 'Regen' : 'Generate'}
          </button>
          {url && (
            <button onClick={remove} disabled={busy || busyExternal} aria-label="Remove motion board" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-40">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      {!compact && (
        <p className="mt-0.5 text-[10px] text-muted-foreground">Sketch pose-sheet of this shot&apos;s movement, used as a render guide. 1 credit.</p>
      )}
      {error && <p className="mt-1 text-[10px] text-destructive">{error}</p>}
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Shot motion board" className="mt-1.5 w-full rounded border border-border" />
      )}
    </div>
  )
}
