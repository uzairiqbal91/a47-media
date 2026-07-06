'use client'

import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { PlayCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { ReelHandoverPanel } from './ReelHandoverPanel'

// Review surface for a finished paper-explainer (parallel to ReelReviewPanel for UGC). Fetches
// GET /api/reels/[id] -> paper.cuts + paper.clips and plays each cut's asset in EDL order: the
// animated Seedance clip (seedance tier), the still (static tier), or a text-card placeholder.
// The local ffmpeg handover (ReelHandoverPanel) is the final step.

interface PaperCutView {
  cutId: string
  tier: string
  style: string
  startS: number
  endS: number
  stillUrl: string | null
  onScreenText: string | null
  voText: string
}
interface PaperClipView { cutId: string; state: string; url: string | null }

function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
}

export function PaperReviewPanel({ reelId }: { reelId: string }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [cuts, setCuts] = useState<PaperCutView[]>([])
  const [clips, setClips] = useState<PaperClipView[]>([])

  const openReview = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/reels/${reelId}`)
      if (!res.ok) { toast.error('Could not load this explainer'); return }
      const data = await res.json()
      setCuts(Array.isArray(data.paper?.cuts) ? data.paper.cuts : [])
      setClips(Array.isArray(data.paper?.clips) ? data.paper.clips : [])
      setOpen(true)
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setLoading(false)
    }
  }, [reelId])

  const clipByCutId = new Map(clips.map((c) => [c.cutId, c]))

  return (
    <>
      <Button variant="outline" size="sm" onClick={openReview} disabled={loading}>
        {loading ? <Spinner className="mr-2 h-4 w-4" /> : <PlayCircle className="mr-2 h-4 w-4" />}
        Review
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
          <DialogHeader>
            <DialogTitle>Review your explainer</DialogTitle>
            <DialogDescription>
              Every cut in order — the animated clips, the stills, and the text-card beats. When
              you’re happy, copy the assembly prompt to stitch the final video locally with ffmpeg.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <div className="grid grid-cols-3 gap-2">
              {cuts.map((c) => {
                const clip = clipByCutId.get(c.cutId)
                const isClip = c.tier === 'seedance' && clip?.state === 'ready' && clip.url
                return (
                  <div key={c.cutId} className="space-y-1">
                    {isClip ? (
                      <video src={clip!.url!} controls playsInline
                        className="border-editorial-rule aspect-[9/16] w-full rounded-md border bg-black object-contain" />
                    ) : c.stillUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.stillUrl} alt={c.cutId}
                        className="border-editorial-rule aspect-[9/16] w-full rounded-md border bg-muted object-contain" />
                    ) : (
                      <div className="border-editorial-rule bg-muted/40 flex aspect-[9/16] w-full flex-col items-center justify-center gap-1 rounded-md border p-2 text-center">
                        <span className="text-foreground text-xs font-serif">{c.onScreenText || 'text card'}</span>
                        <span className="text-muted-foreground text-[9px]">text card</span>
                      </div>
                    )}
                    <div className="flex items-center gap-1">
                      <span className="text-muted-foreground font-mono text-[9px]">{fmt(c.startS)}–{fmt(c.endS)}</span>
                      <span className={`rounded px-1 text-[9px] uppercase ${c.tier === 'seedance' ? 'bg-primary/10 text-primary' : c.tier === 'text' ? 'bg-secondary/10 text-secondary-foreground' : 'text-muted-foreground'}`}>
                        {c.tier === 'seedance' ? 'clip' : c.tier === 'text' ? 'card' : 'still'}
                      </span>
                    </div>
                    {c.onScreenText && c.tier !== 'text' && <p className="text-primary text-[10px] font-medium">{c.onScreenText}</p>}
                    <p className="text-muted-foreground line-clamp-2 text-[10px]">{c.voText}</p>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="border-editorial-rule flex items-center justify-between gap-3 border-t pt-3">
            <p className="text-muted-foreground text-xs">
              Final step — stitch the clips, stills, text cards &amp; voiceover into one video on your laptop.
            </p>
            <ReelHandoverPanel reelId={reelId} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
