'use client'

import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { LayoutGrid, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'

// Contact-sheet review (U6/U9 H-checkpoint): a paper-explainer reel pauses at awaiting_review after
// its stills render. The user eyeballs the stills (do they read as paper-explainer?) and approves —
// only then do the Seedance hero clips spend. Reads GET /api/reels/[id] -> paper.cuts.

interface PaperCutView {
  cutId: string
  tier: string
  style: string
  stillUrl: string | null
  onScreenText: string | null
  voText: string
}

export function PaperContactSheet({ reelId, onApproved }: { reelId: string; onApproved: () => void }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [cuts, setCuts] = useState<PaperCutView[]>([])
  const [approving, setApproving] = useState(false)

  const openSheet = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/reels/${reelId}`)
      if (!res.ok) { toast.error('Could not load the stills'); return }
      const data = await res.json()
      setCuts(Array.isArray(data.paper?.cuts) ? data.paper.cuts : [])
      setOpen(true)
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setLoading(false)
    }
  }, [reelId])

  const approve = useCallback(async () => {
    setApproving(true)
    try {
      const res = await fetch(`/api/reels/${reelId}/approve-stills`, { method: 'POST' })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast.error(j.error ?? 'Could not approve')
        return
      }
      toast.success('Approved — rendering the hero clips')
      setOpen(false)
      onApproved()
    } catch {
      toast.error('Network error — please retry')
    } finally {
      setApproving(false)
    }
  }, [reelId, onApproved])

  const stillCount = cuts.filter(c => c.stillUrl).length

  return (
    <>
      <Button variant="outline" size="sm" onClick={openSheet} disabled={loading}>
        {loading ? <Spinner className="mr-2 h-4 w-4" /> : <LayoutGrid className="mr-2 h-4 w-4" />}
        Review stills
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
          <DialogHeader>
            <DialogTitle>Approve the stills</DialogTitle>
            <DialogDescription>
              Do these read as A47 paper-explainer (ink + collage, no faces, no warped text)? Approve to
              animate the hero beats with Seedance — nothing else spends until you do.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <div className="grid grid-cols-3 gap-2">
              {cuts.map((c) => (
                <div key={c.cutId} className="space-y-1">
                  {c.stillUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.stillUrl} alt={c.cutId} className="border-editorial-rule aspect-[9/16] w-full rounded-md border bg-muted object-contain" />
                  ) : (
                    <div className="border-editorial-rule bg-muted/40 flex aspect-[9/16] w-full flex-col items-center justify-center gap-1 rounded-md border">
                      <span className="text-muted-foreground text-[10px]">{c.tier === 'text' ? 'text card' : 'no still'}</span>
                    </div>
                  )}
                  {c.onScreenText && <p className="text-primary text-[10px] font-medium">{c.onScreenText}</p>}
                  <p className="text-muted-foreground line-clamp-2 text-[10px]">{c.voText}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="border-editorial-rule flex items-center justify-between gap-3 border-t pt-3">
            <span className="text-muted-foreground text-xs">{stillCount} stills · {cuts.filter(c => c.tier === 'seedance').length} will animate</span>
            <Button size="sm" onClick={approve} disabled={approving}>
              {approving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Approve &amp; render clips
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
