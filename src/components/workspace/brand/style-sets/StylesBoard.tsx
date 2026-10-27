'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LayoutGrid, Film } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BrandSources } from '@/components/workspace/BrandSources'
import { VideoStylesSection } from '@/components/workspace/brand/VideoStylesSection'
import type { StyleSetGeneratorAccess } from './GeneratorTiles'
import type { StylesBoardHooks, StylesSource, StylesTab } from './InUseCard'
import { StyleSetTagsProvider } from './style-set-tags-context'

/**
 * ENG-1544 round 3 (Fish's pick B, 24 Oct) — Brand Setup › Styles. "In use now" on top answers
 * what new content is made in; "All styles" below holds the library, one kind at a time behind a
 * Carousels | Video switch.
 *
 * Fish, 24 Oct (after testing): video carousels are carousels. The Carousels tab holds image
 * carousel sets and video carousel looks as two sections; the Video tab holds reels only.
 *
 * All parts stay mounted and keep their own data; the switch hides the other tab, so switching is
 * instant and the video looks (whose previews take a moment to draw) are fetched once.
 *
 * ENG-1560 (Fish's picks, 26 Oct): the top row is "Defaults", one per kind, each used when no tag
 * matches a story (Defaults A). The tags come from the gallery contract (ENG-1546) and are shared
 * through `StyleSetTagsProvider`.
 */
export function StylesBoard({ workspaceId, canEdit, generator }: {
  workspaceId: string
  canEdit: boolean
  generator: StyleSetGeneratorAccess | null
}) {
  const [tab, setTab] = useState<StylesTab>('carousels')
  // The generator's Reel choice lands here with `#learn-reels`: open on the Video tab. Read after
  // mount: a client-side navigation renders before the URL changes, and a hard load would mismatch
  // the server's HTML.
  useEffect(() => {
    if (window.location.hash === '#learn-reels') setTab('video')
  }, [])
  const [counts, setCounts] = useState<Record<StylesSource, number | null>>({ imageCarousels: null, videoCarousels: null, reels: null })
  const [carouselSlot, setCarouselSlot] = useState<HTMLElement | null>(null)
  const [reelSlot, setReelSlot] = useState<HTMLElement | null>(null)
  const [videoCarouselSlot, setVideoCarouselSlot] = useState<HTMLElement | null>(null)
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null)
  const [videoCarouselLibrarySlot, setVideoCarouselLibrarySlot] = useState<HTMLElement | null>(null)
  const libraryRef = useRef<HTMLElement>(null)

  const onChange = useCallback((next: StylesTab) => {
    setTab(next)
    libraryRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [])
  const onCount = useCallback((source: StylesSource, count: number) => {
    setCounts((prev) => (prev[source] === count ? prev : { ...prev, [source]: count }))
  }, [])
  const slots = useMemo(
    () => ({ carousel: carouselSlot, reel: reelSlot, videoCarousel: videoCarouselSlot, actions: actionsSlot, videoCarouselLibrary: videoCarouselLibrarySlot }),
    [carouselSlot, reelSlot, videoCarouselSlot, actionsSlot, videoCarouselLibrarySlot],
  )
  const hooks = (kind: StylesTab): StylesBoardHooks => ({ active: tab === kind, slots, onChange, onCount })

  const tabCount: Record<StylesTab, number | null> = {
    carousels: counts.imageCarousels === null && counts.videoCarousels === null ? null : (counts.imageCarousels ?? 0) + (counts.videoCarousels ?? 0),
    video: counts.reels,
  }
  const tabs: Array<{ id: StylesTab; label: string; Icon: typeof LayoutGrid }> = [
    { id: 'carousels', label: 'Carousels', Icon: LayoutGrid },
    { id: 'video', label: 'Video', Icon: Film },
  ]

  return (
    <StyleSetTagsProvider workspaceId={workspaceId} enabled={canEdit}>
    <div className="flex w-full max-w-[1440px] flex-col gap-6" data-testid="styles-board">
      <section aria-labelledby="styles-in-use" className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="styles-in-use" className="font-sans text-base font-semibold text-foreground">Defaults</h2>
          <span className="font-sans text-sm text-muted-foreground">Each story gets the set its tags match. No match: the default for its kind.</span>
        </div>
        {/* Carousels first (image, then video), reels last: the same order as the library. */}
        <div className="grid gap-4 md:grid-cols-3">
          <div ref={setCarouselSlot} className="min-w-0" data-testid="in-use-carousels" />
          <div ref={setVideoCarouselSlot} className="min-w-0" data-testid="in-use-video-carousels" />
          <div ref={setReelSlot} className="min-w-0" data-testid="in-use-reels" />
        </div>
      </section>

      <section ref={libraryRef} aria-labelledby="styles-library" className="flex scroll-mt-6 flex-col gap-5 rounded-lg border border-border bg-card p-6" data-testid="styles-library">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <h2 id="styles-library" className="font-sans text-lg font-semibold text-foreground">All styles</h2>
          <div role="tablist" aria-label="Kind" className="inline-flex rounded-md bg-muted p-[3px]">
            {tabs.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`styles-tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`styles-panel-${id}`}
                onClick={() => setTab(id)}
                className={cn(
                  'inline-flex h-[34px] items-center gap-2 rounded px-3.5 font-sans text-sm transition-colors',
                  tab === id ? 'bg-card font-semibold text-foreground shadow-sm' : 'font-medium text-muted-foreground hover:text-foreground',
                )}
                data-testid={`styles-tab-${id}`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
                {tabCount[id] !== null && <span className="font-medium text-muted-foreground">{tabCount[id]}</span>}
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <div ref={setActionsSlot} className="flex flex-wrap items-center gap-4" data-testid="styles-actions" />
        </div>

        {/* `hidden` alone loses to `flex` (Fish, 24 Oct: Video showed under Carousels), so the
            hidden panel also gets the `hidden` class. */}
        <div role="tabpanel" id="styles-panel-carousels" aria-labelledby="styles-tab-carousels" hidden={tab !== 'carousels'} className={cn('flex flex-col gap-6', tab !== 'carousels' && 'hidden')}>
          <section className="flex flex-col gap-3" aria-labelledby="styles-image-carousels" data-testid="image-carousel-library">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 id="styles-image-carousels" className="font-sans text-base font-semibold text-foreground">
                Image carousels {counts.imageCarousels !== null && <span className="font-medium text-muted-foreground">{counts.imageCarousels}</span>}
              </h3>
              <span className="font-sans text-sm text-muted-foreground">Slides for Instagram carousels and graphics.</span>
            </div>
            <BrandSources workspaceId={workspaceId} canEdit={canEdit} view="styles" generator={generator} layout="board" board={hooks('carousels')} />
          </section>
          {/* The video carousel looks render here from the video part, which owns their data. */}
          <div ref={setVideoCarouselLibrarySlot} className="min-w-0" />
        </div>
        <div role="tabpanel" id="styles-panel-video" aria-labelledby="styles-tab-video" hidden={tab !== 'video'} className={cn(tab !== 'video' && 'hidden')}>
          <VideoStylesSection workspaceId={workspaceId} canEdit={canEdit} layout="board" board={hooks('video')} />
        </div>
      </section>
    </div>
    </StyleSetTagsProvider>
  )
}
