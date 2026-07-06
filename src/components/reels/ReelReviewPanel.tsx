'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { PlayCircle, Loader2, ImageOff, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { ReelHandoverPanel } from './ReelHandoverPanel'
import type { ReelFormat } from '@/lib/ai/reel/reel-models'

// Review / progressive-preview surface for a reel. Fetches GET /api/reels/[id] — the plan
// (reel_spec.segments), the asset URLs, AND per-clip states (brollClips) are all returned there.
// Openable DURING generation: each b-roll slot shows a live state (queued → rendering → video,
// or a held-frame marker on failure) and the panel polls until the reel is ready. The local
// ffmpeg assembly handover is the FINAL step, shown only once the reel is ready.

interface OverlayCard { kind: string; text: string; emphasisText?: string }
interface BrollShot { prompt: string; shotSize: string; angle: string; shotType: string; movement: string }
interface ReelSegment {
  kind: 'aroll' | 'broll'
  vinRole: string
  startSec: number
  endSec: number
  brollShot?: BrollShot
  overlay?: OverlayCard
  captionText: string
}
interface ReelSpec { segments: ReelSegment[] }
type ClipState = 'ready' | 'pending' | 'failed'
interface BrollClip { id: string; state: ClipState; url: string | null }

interface ReviewData {
  status: string
  reelSpec: ReelSpec | null
  presenterUrl: string | null
  voiceUrl: string | null
  brollClips: BrollClip[]
  expectedBrollCount: number
}

const POLL_MS = 5000
const TERMINAL = ['ready', 'failed']

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
}

export function ReelReviewPanel({ reelId, reelFormat, status }: { reelId: string; reelFormat: ReelFormat; status: string }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<ReviewData | null>(null)
  // position → the clip id being replaced. The slot shows "re-rendering…" until a DIFFERENT clip
  // id lands at that position (swap done — success or a fresh failure), then normal state governs.
  const [rerendering, setRerendering] = useState<Map<number, string>>(new Map())
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const refresh = useCallback(async (): Promise<string | null> => {
    const res = await fetch(`/api/reels/${reelId}`)
    if (!res.ok) return null
    const json = await res.json()
    if (!mounted.current) return null
    setData({
      status: json.reel?.status ?? 'generating_assets',
      reelSpec: (json.reel?.reel_spec as ReelSpec | null) ?? null,
      presenterUrl: json.assets?.presenterUrl ?? null,
      voiceUrl: json.assets?.voiceUrl ?? null,
      brollClips: Array.isArray(json.assets?.brollClips) ? json.assets.brollClips : [],
      expectedBrollCount: json.assets?.expectedBrollCount ?? 0,
    })
    return json.reel?.status ?? null
  }, [reelId])

  const openReview = useCallback(async () => {
    setLoading(true)
    try {
      const s = await refresh()
      if (s === null) { toast.error('Could not load this reel'); return }
      setOpen(true)
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setLoading(false)
    }
  }, [refresh])

  const rerenderClip = useCallback(async (position: number, oldClipId: string) => {
    setRerendering(prev => new Map(prev).set(position, oldClipId))
    try {
      const res = await fetch(`/api/reels/${reelId}/rerender-broll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ position }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast.error(j.error ?? 'Could not re-render that clip')
        setRerendering(prev => { const n = new Map(prev); n.delete(position); return n })
        return
      }
      toast.success('Re-rendering that clip…')
      await refresh() // reel is back to generating_assets → polling resumes
    } catch {
      toast.error('Network error — please retry')
      setRerendering(prev => { const n = new Map(prev); n.delete(position); return n })
    }
  }, [reelId, refresh])

  // Poll while open and the reel is still generating — OR while a re-render is in flight (its
  // swap can land after the reel has otherwise gone terminal), so clips fill in live.
  useEffect(() => {
    if (!open || !data) return
    if (TERMINAL.includes(data.status) && rerendering.size === 0) return
    const t = setInterval(() => { refresh() }, POLL_MS)
    return () => clearInterval(t)
  }, [open, data, rerendering, refresh])

  // A re-render's swap has landed once a DIFFERENT clip id appears at that position — clear it so
  // the new clip's real state (rendering → video, or failed → Re-render button) governs the slot.
  useEffect(() => {
    if (!data || rerendering.size === 0) return
    const clips = data.brollClips
    let changed = false
    const next = new Map(rerendering)
    for (const [pos, oldId] of rerendering) {
      if (clips[pos] && clips[pos].id !== oldId) { next.delete(pos); changed = true }
    }
    if (changed) setRerendering(next)
  }, [data, rerendering])

  const segments = data?.reelSpec?.segments ?? []
  const isReady = data?.status === 'ready'
  const expected = data?.expectedBrollCount ?? 0
  const clips = data?.brollClips ?? []
  const readyCount = clips.filter(c => c.state === 'ready').length
  const failedCount = clips.filter(c => c.state === 'failed').length
  // One slot per expected b-roll clip; not-yet-recorded clips show as "queued".
  const slots: BrollClip[] = Array.from({ length: Math.max(expected, clips.length) }, (_unused, i) => clips[i] ?? { state: 'pending', url: null })

  return (
    <>
      <Button variant="outline" size="sm" onClick={openReview} disabled={loading}>
        {loading ? <Spinner className="mr-2 h-4 w-4" /> : <PlayCircle className="mr-2 h-4 w-4" />}
        {status === 'ready' ? 'Review' : 'Preview'}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
          <DialogHeader>
            <DialogTitle>{isReady ? 'Review your reel' : 'Preview — generating…'}</DialogTitle>
            <DialogDescription>
              {isReady
                ? 'Play each clip and check the plan. When you’re happy, copy the assembly prompt to stitch the final reel locally.'
                : 'Your clips appear here as they finish rendering. You can leave this open and watch it fill in.'}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pr-1">
            {/* ---- Clips ---- */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Generated clips</h3>
                {expected > 0 && (
                  <span className="text-muted-foreground text-xs">
                    b-roll {readyCount}/{expected} ready{failedCount > 0 ? ` · ${failedCount} held-frame` : ''}
                  </span>
                )}
              </div>

              {reelFormat === 'ugc_ad' && (
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs">Presenter</p>
                  {data?.presenterUrl
                    ? <video src={data.presenterUrl} controls playsInline className="border-editorial-rule aspect-[9/16] w-[200px] rounded-md border bg-black object-contain" />
                    : <ClipSkeleton wide label="rendering presenter…" />}
                </div>
              )}

              {reelFormat === 'faceless' && (
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs">Voiceover</p>
                  {data?.voiceUrl
                    ? <audio src={data.voiceUrl} controls className="w-full max-w-md" />
                    : <span className="text-muted-foreground text-xs">synthesizing…</span>}
                </div>
              )}

              {slots.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs">B-roll</p>
                  <div className="grid grid-cols-3 gap-2">
                    {slots.map((clip, i) => {
                      const swapping = rerendering.get(i) === clip.id // still showing the clip being replaced
                      return (
                        <div key={i} className="space-y-1">
                          {clip.state === 'ready' && clip.url ? (
                            <video src={clip.url} controls playsInline aria-label={`B-roll clip ${i + 1}`}
                              className="border-editorial-rule aspect-[9/16] w-full rounded-md border bg-black object-contain" />
                          ) : swapping ? (
                            <ClipSkeleton label="re-rendering…" />
                          ) : clip.state === 'failed' ? (
                            <FailedClipSlot onRerender={() => rerenderClip(i, clip.id)} />
                          ) : (
                            <ClipSkeleton label="rendering…" />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* ---- Plan ---- */}
            {segments.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-sm font-medium">Plan ({segments.length} segments)</h3>
                <ol className="space-y-2">
                  {segments.map((seg, i) => (
                    <li key={i} className="border-editorial-rule rounded-md border p-2.5 text-xs">
                      <div className="mb-1 flex items-center gap-2">
                        <span className="text-muted-foreground font-mono">{fmtTime(seg.startSec)}–{fmtTime(seg.endSec)}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${seg.kind === 'aroll' ? 'bg-secondary/10 text-secondary-foreground' : 'bg-primary/10 text-primary'}`}>
                          {seg.kind === 'aroll' ? 'Presenter' : 'B-roll'}
                        </span>
                        <span className="text-muted-foreground text-[10px]">{seg.vinRole.replace('_', ' ')}</span>
                      </div>
                      <p className="text-foreground">{seg.captionText}</p>
                      {seg.overlay && (
                        <p className="text-muted-foreground mt-1">
                          <span className="font-medium">On-screen:</span>{' '}
                          {seg.overlay.emphasisText && <span className="text-primary font-medium">{seg.overlay.emphasisText} </span>}
                          {seg.overlay.text}
                        </p>
                      )}
                      {seg.brollShot && <p className="text-muted-foreground mt-1 italic">{seg.brollShot.prompt}</p>}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>

          {/* ---- Final step: local assembly handover (only once ready) ---- */}
          {isReady ? (
            <div className="border-editorial-rule flex items-center justify-between gap-3 border-t pt-3">
              <p className="text-muted-foreground text-xs">Final step — stitch presenter, b-roll &amp; voiceover into one reel on your laptop.</p>
              <ReelHandoverPanel reelId={reelId} />
            </div>
          ) : (
            <div className="border-editorial-rule flex items-center gap-2 border-t pt-3 text-muted-foreground text-xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Still generating — the assembly prompt appears when every clip is done.
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function FailedClipSlot({ onRerender }: { onRerender: () => void }) {
  return (
    <div
      className="border-editorial-rule bg-muted/40 flex aspect-[9/16] w-full flex-col items-center justify-center gap-2 rounded-md border p-2 text-center"
      title="This b-roll clip couldn't render (often a face was detected). The final reel shows a still frame here instead — re-render to try for motion."
    >
      <ImageOff className="text-muted-foreground h-5 w-5" />
      <span className="text-muted-foreground text-[10px] leading-tight">Clip didn’t render — a still frame will show here</span>
      <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={onRerender}>
        <RefreshCw className="mr-1 h-3 w-3" /> Re-render
      </Button>
    </div>
  )
}

function ClipSkeleton({ label, wide }: { label: string; wide?: boolean }) {
  return (
    <div className={`border-editorial-rule bg-muted/40 flex aspect-[9/16] ${wide ? 'w-[200px]' : 'w-full'} flex-col items-center justify-center gap-1.5 rounded-md border`}>
      <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
      <span className="text-muted-foreground text-[10px]">{label}</span>
    </div>
  )
}
