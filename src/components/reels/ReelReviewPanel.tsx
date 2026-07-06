'use client'

import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { PlayCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { ReelHandoverPanel } from './ReelHandoverPanel'
import type { ReelFormat } from '@/lib/ai/reel/reel-models'

// Review-before-handover surface for a finished reel. Fetches the same GET /api/reels/[id]
// the studio polls — the plan (reel_spec.segments) and the permanent asset URLs are already
// returned there — then plays each generated clip and shows the derived timeline. The local
// ffmpeg assembly prompt (ReelHandoverPanel) is the FINAL step, gated behind this review.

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

interface ReviewData {
  reelSpec: ReelSpec | null
  presenterUrl: string | null
  brollUrls: string[]
  voiceUrl: string | null
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
}

export function ReelReviewPanel({ reelId, reelFormat }: { reelId: string; reelFormat: ReelFormat }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<ReviewData | null>(null)

  const openReview = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/reels/${reelId}`)
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast.error(j.error ?? 'Could not load this reel')
        return
      }
      const json = await res.json()
      setData({
        reelSpec: (json.reel?.reel_spec as ReelSpec | null) ?? null,
        presenterUrl: json.assets?.presenterUrl ?? null,
        brollUrls: Array.isArray(json.assets?.brollUrls) ? json.assets.brollUrls : [],
        voiceUrl: json.assets?.voiceUrl ?? null,
      })
      setOpen(true)
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setLoading(false)
    }
  }, [reelId])

  const segments = data?.reelSpec?.segments ?? []

  return (
    <>
      <Button variant="outline" size="sm" onClick={openReview} disabled={loading}>
        {loading ? <Spinner className="mr-2 h-4 w-4" /> : <PlayCircle className="mr-2 h-4 w-4" />}
        Review
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
          <DialogHeader>
            <DialogTitle>Review your reel</DialogTitle>
            <DialogDescription>
              Play each generated clip and check the plan. When you’re happy, copy the assembly
              prompt to stitch the final reel locally with ffmpeg.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pr-1">
            {/* ---- Clips ---- */}
            <section className="space-y-3">
              <h3 className="text-sm font-medium">Generated clips</h3>

              {reelFormat === 'ugc_ad' && data?.presenterUrl && (
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs">Presenter</p>
                  <video
                    src={data.presenterUrl}
                    controls
                    playsInline
                    className="border-editorial-rule aspect-[9/16] w-[200px] rounded-md border bg-black object-contain"
                  />
                </div>
              )}

              {reelFormat === 'faceless' && data?.voiceUrl && (
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs">Voiceover</p>
                  <audio src={data.voiceUrl} controls className="w-full max-w-md" />
                </div>
              )}

              {data && data.brollUrls.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs">B-roll ({data.brollUrls.length})</p>
                  <div className="grid grid-cols-3 gap-2">
                    {data.brollUrls.map((url, i) => (
                      <video
                        key={url}
                        src={url}
                        controls
                        playsInline
                        aria-label={`B-roll clip ${i + 1}`}
                        className="border-editorial-rule aspect-[9/16] w-full rounded-md border bg-black object-contain"
                      />
                    ))}
                  </div>
                </div>
              )}

              {data && !data.presenterUrl && !data.voiceUrl && data.brollUrls.length === 0 && (
                <p className="text-muted-foreground text-xs">No playable clips found for this reel.</p>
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
                        <span className="text-muted-foreground font-mono">
                          {fmtTime(seg.startSec)}–{fmtTime(seg.endSec)}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                            seg.kind === 'aroll'
                              ? 'bg-secondary/10 text-secondary-foreground'
                              : 'bg-primary/10 text-primary'
                          }`}
                        >
                          {seg.kind === 'aroll' ? 'Presenter' : 'B-roll'}
                        </span>
                        <span className="text-muted-foreground text-[10px]">{seg.vinRole.replace('_', ' ')}</span>
                      </div>
                      <p className="text-foreground">{seg.captionText}</p>
                      {seg.overlay && (
                        <p className="text-muted-foreground mt-1">
                          <span className="font-medium">On-screen:</span>{' '}
                          {seg.overlay.emphasisText && (
                            <span className="text-primary font-medium">{seg.overlay.emphasisText} </span>
                          )}
                          {seg.overlay.text}
                        </p>
                      )}
                      {seg.brollShot && (
                        <p className="text-muted-foreground mt-1 italic">{seg.brollShot.prompt}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>

          {/* ---- Final step: local assembly handover ---- */}
          <div className="border-editorial-rule flex items-center justify-between gap-3 border-t pt-3">
            <p className="text-muted-foreground text-xs">
              Final step — stitch presenter, b-roll &amp; voiceover into one reel on your laptop.
            </p>
            <ReelHandoverPanel reelId={reelId} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
