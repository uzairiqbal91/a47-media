'use client'

/**
 * ENG-1178 — turn an approved carousel into a photo slideshow video (pans and zooms, the slides'
 * captions in the brand's reel style). The video appears in the feed as its own piece, with this
 * carousel's sources, for a person to watch and approve.
 */
import { useState } from 'react'
import { Film, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

export function SlideshowButton({ contentId, reviewStatus }: { contentId: string; reviewStatus: string }) {
  const [state, setState] = useState<'idle' | 'starting' | 'started'>('idle')
  if (reviewStatus !== 'approved' && reviewStatus !== 'published') return null

  async function start() {
    setState('starting')
    try {
      const res = await fetch(`/api/content-feed/${contentId}/slideshow`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) throw new Error(data.error ?? 'The slideshow could not be started. Try again.')
      toast.success(data.message ?? 'Making the slideshow. It appears in the feed as a video in about a minute.')
      setState('started')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The slideshow could not be started. Try again.')
      setState('idle')
    }
  }

  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-[12px] text-muted-foreground">
        Turn these photos into a short video: slow pans and zooms, each slide&apos;s words in your reel style. It keeps
        this carousel&apos;s sources, and you approve the video before it can post.
      </p>
      <Button type="button" size="sm" variant="outline" className="mt-2" disabled={state !== 'idle'} onClick={() => void start()}>
        {state === 'starting' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Film className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
        {state === 'started' ? 'Slideshow on its way to the feed' : 'Make a video slideshow'}
      </Button>
    </div>
  )
}
