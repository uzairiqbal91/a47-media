'use client'

/**
 * ENG-1179 — put one of the workspace's recent reels in front of a carousel as slide 1
 * (cut to 4:5). The video carousel appears in the feed as its own piece; a person watches and
 * approves it before it can post (Instagram only).
 */
import { useState } from 'react'
import { Clapperboard, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { CAN_TAKE_VIDEO } from '@/lib/clip-reel/video-carousel-source'

type ReelOption = { id: string; headline: string; thumbnailUrl: string | null; createdAt: string }

export function VideoCarouselButton({ contentId, reviewStatus }: { contentId: string; reviewStatus: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'choosing' | 'starting' | 'started'>('idle')
  const [reels, setReels] = useState<ReelOption[]>([])
  const [chosen, setChosen] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  // ENG-1215 — a carousel waiting for review too: one approval of the video carousel covers both.
  if (!CAN_TAKE_VIDEO.includes(reviewStatus)) return null

  async function open() {
    setState('loading')
    try {
      const res = await fetch(`/api/content-feed/${contentId}/video-carousel`)
      const data = (await res.json().catch(() => ({}))) as { error?: string; refusal?: string | null; reels?: ReelOption[] }
      if (!res.ok) throw new Error(data.error ?? 'The reels could not be loaded. Try again.')
      if (data.refusal) {
        setNote(data.refusal)
        setState('idle')
        return
      }
      const list = data.reels ?? []
      setReels(list)
      setChosen(list[0]?.id ?? null)
      setNote(list.length === 0 ? 'No finished reels from the last 14 days in this workspace yet.' : null)
      setState(list.length === 0 ? 'idle' : 'choosing')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The reels could not be loaded. Try again.')
      setState('idle')
    }
  }

  async function start() {
    if (!chosen) return
    setState('starting')
    try {
      const res = await fetch(`/api/content-feed/${contentId}/video-carousel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reelId: chosen }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) throw new Error(data.error ?? 'The video carousel could not be started. Try again.')
      toast.success(data.message ?? 'Making the video carousel. It appears in the feed in about a minute.')
      setState('started')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The video carousel could not be started. Try again.')
      setState('choosing')
    }
  }

  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-[12px] text-muted-foreground">
        Put a reel in front of these slides: the reel becomes slide 1 (cut to 3:4), then these slides. Posts to
        Instagram only, and you approve it before it can post.
      </p>
      {note && <p className="mt-2 text-[12px] text-foreground/80">{note}</p>}
      {state === 'choosing' || state === 'starting' ? (
        <div className="mt-2 space-y-2">
          <fieldset className="max-h-56 space-y-1 overflow-y-auto">
            <legend className="sr-only">Choose the reel for slide 1</legend>
            {reels.map((reel) => (
              <label key={reel.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-2 text-[13px] has-[:checked]:border-foreground">
                <input type="radio" name={`video-carousel-${contentId}`} value={reel.id} checked={chosen === reel.id} onChange={() => setChosen(reel.id)} />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {reel.thumbnailUrl && <img src={reel.thumbnailUrl} alt="" className="h-12 w-7 shrink-0 rounded object-cover" />}
                <span className="min-w-0 flex-1 truncate">{reel.headline}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{new Date(reel.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </label>
            ))}
          </fieldset>
          <Button type="button" size="sm" variant="outline" disabled={!chosen || state === 'starting'} onClick={() => void start()}>
            {state === 'starting' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            Make the video carousel
          </Button>
        </div>
      ) : (
        <Button type="button" size="sm" variant="outline" className="mt-2" disabled={state !== 'idle'} onClick={() => void open()}>
          {state === 'loading' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Clapperboard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
          {state === 'started' ? 'Video carousel on its way to the feed' : 'Add a reel as slide 1'}
        </Button>
      )}
    </div>
  )
}
