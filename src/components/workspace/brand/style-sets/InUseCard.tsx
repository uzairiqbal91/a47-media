'use client'

import { cn } from '@/lib/utils'
import { TagChipRow } from './TagPicker'

/**
 * ENG-1544 round 3 (Fish's pick B, 24 Oct) — the Styles screen opens on "In use now": one card per
 * kind (Carousels, Reels, Video carousels) saying which style new content is made in. The carousel
 * and video parts own their data; they render these cards into the board's slots, so each list is
 * fetched once.
 */

export type StylesTab = 'carousels' | 'video'
/** What each part lists: image carousel sets, video carousel looks, reel looks. */
export type StylesSource = 'imageCarousels' | 'videoCarousels' | 'reels'

/** Where a part renders into the Styles board: its in-use cards, its header actions, its count. */
export interface StylesBoardHooks {
  /** This part's tab is the one showing; only the active part renders the header actions. */
  active: boolean
  slots: {
    carousel: HTMLElement | null
    reel: HTMLElement | null
    videoCarousel: HTMLElement | null
    actions: HTMLElement | null
    /** Inside the Carousels tab, under the image carousel sets (Fish, 24 Oct: video carousels are carousels). */
    videoCarouselLibrary: HTMLElement | null
  }
  /** "Change" on an in-use card: switch to that kind's tab and bring the library into view. */
  onChange: (tab: StylesTab) => void
  /** How many styles this part lists, for the tab labels and section heads. */
  onCount: (source: StylesSource, count: number) => void
}

export function InUseCard({
  kind,
  name,
  meta,
  image,
  imageAlt,
  shape,
  onChange,
  changeLabel = 'Change default',
  tags = [],
  testId,
}: {
  kind: string
  name: string
  meta: string
  /** A picture of the style, or null for a house look with no drawing yet. */
  image: string | null
  imageAlt?: string
  /** 3:4 for carousels, 9:16 for reels, both 200 px tall so the cards line up. */
  shape: 'carousel' | 'reel'
  onChange?: () => void
  changeLabel?: string
  /** ENG-1560 — the default's topic tags, when it has any. */
  tags?: readonly string[]
  testId?: string
}) {
  return (
    // Picture beside the words on a phone (one card per row) and at 1280 px and up; picture on top in
    // between, where three cards share a laptop-width row and the words would squeeze to a strip.
    <article className="flex h-full min-w-0 flex-row gap-4 rounded-lg border border-border bg-card p-4 md:flex-col xl:flex-row" data-testid={testId}>
      <span className={cn(
        'block h-[200px] shrink-0 overflow-hidden rounded-md border-2 border-primary bg-muted md:h-[160px] xl:h-[200px]',
        shape === 'reel' ? 'w-[112px] md:w-[90px] xl:w-[112px]' : 'w-[150px] md:w-[120px] xl:w-[150px]',
      )}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed URL or a data URL drawn by the server
          <img src={image} alt={imageAlt ?? ''} className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full w-full items-end bg-foreground/90 p-2.5 font-sans text-xs text-background/80" aria-hidden="true">{name}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="font-sans text-xs font-semibold text-muted-foreground">{kind}</span>
        <span className="font-sans text-base font-semibold leading-snug text-foreground">{name}</span>
        <span className="font-sans text-sm text-muted-foreground">{meta}</span>
        <TagChipRow tags={tags} max={3} />
        <span className="flex-1" />
        {onChange && (
          <button type="button" onClick={onChange} className="self-start font-sans text-sm font-semibold text-primary hover:underline">
            {changeLabel}
          </button>
        )}
      </span>
    </article>
  )
}
