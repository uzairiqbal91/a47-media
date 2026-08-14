'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ReelList, type ReelRow } from './ReelList'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import type { PresetAvatar } from '@/lib/ai/ai-avatar-models'

// R24 — "reachable without LOADING the builder", not merely without showing it. A
// `lg:hidden` would still mount the rail, run its uploads and pull its whole bundle
// onto a phone; a `next/dynamic` import behind the viewport hook fetches none of it.
// `ssr: false` is required and legal here: this is a Client Component (Next 16).
const ReelStudio = dynamic(() => import('./ReelStudio').then(m => m.ReelStudio), {
  ssr: false,
  loading: () => (
    <div className="flex h-[50vh] items-center justify-center text-sm text-muted-foreground">
      Loading the reel builder…
    </div>
  ),
})

interface VoiceOption { slug: string; name: string }

interface ReelsSurfaceProps {
  presets: PresetAvatar[]
  voices: VoiceOption[]
  initialReels: ReelRow[]
}

/**
 * What `/dashboard/reels` renders. Desktop gets the studio exactly as before — the
 * builder rail beside the list. A phone gets the list alone, plus a link into
 * `/dashboard/reels/new`, which is where the hand-off lives (KD3, R13, R14, R24).
 */
export function ReelsSurface({ presets, voices, initialReels }: ReelsSurfaceProps) {
  const { isPhone, isResolved } = useViewport()

  // R24 is about LOADING. `isPhone` alone reads `false` for the first render, and that
  // is long enough for the lazy `ReelStudio` to start fetching its chunk on a phone.
  if (!isResolved) {
    return <div className="py-16 text-center text-sm text-muted-foreground">Loading…</div>
  }

  if (isPhone) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="font-serif text-xl">UGC Reels</h1>
            <p className="text-muted-foreground text-xs">Watch the assets your reels have produced.</p>
          </div>
          <Button asChild size="sm" className="min-h-[44px] flex-shrink-0">
            <Link href="/dashboard/reels/new">
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              New reel
            </Link>
          </Button>
        </div>

        <ReelList initialReels={initialReels} />
      </div>
    )
  }

  return <ReelStudio presets={presets} voices={voices} initialReels={initialReels} />
}
