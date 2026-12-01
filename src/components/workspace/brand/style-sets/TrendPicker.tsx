'use client'

import { useEffect, useState } from 'react'
import { Eye, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { TrendFormatView, TrendLibrary } from '@/lib/brand/style-set-generator'
import { STYLE_ROUND_MINUTES, TREND_PICKS_PER_ROUND, fillTrendPicks, styleRoundUsageLabel, styleRoundsLeftLabel } from '@/lib/brand/style-set-generator'
import type { StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'
import { StartBlockedNote } from './StartBlockedNote'

/**
 * ENG-1565 — Start › Carousel › "Trending formats" (Fish's pick A, 28 Oct; style sets canvas, row
 * "trend library"). The nine carousel formats as cards: tick up to five, numbered in the order
 * picked; "Suggest 5 for me" fills the rest the way the engine does, with its reason on each card
 * it added. "See all 3 slides" opens a format. The bar says how many the round adds and carries the
 * price, because a trends round has no reading step: Paint starts and charges it.
 *
 * ENG-1791 — the bar reads the same `startInfo` as the example path: price, minutes and rounds left,
 * and Paint stays greyed out with the reason while the brand has no round left this week.
 */
export function TrendPicker({
  loadTrends,
  busy,
  info,
  onPaint,
  approvalsHref,
}: {
  loadTrends: () => Promise<TrendLibrary>
  busy: boolean
  /** `null` until it is read; Paint waits for it, as on the example path. */
  info: StyleRoundStartInfo | null
  onPaint: (formatIds: string[]) => void
  /** ENG-2510 — where "Go to Approvals" leads when the brand has no approved post yet. */
  approvalsHref?: string
}) {
  const [library, setLibrary] = useState<TrendLibrary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [suggested, setSuggested] = useState<ReadonlySet<string>>(() => new Set())
  const [message, setMessage] = useState<string | null>(null)
  const [open, setOpen] = useState<TrendFormatView | null>(null)

  useEffect(() => {
    let live = true
    loadTrends()
      .then((next) => { if (live) setLibrary(next) })
      .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : 'The trend library could not be read.') })
    return () => { live = false }
  }, [loadTrends])

  if (error) return <p role="alert" className="type-body-sm m-0 text-destructive">{error}</p>
  if (!library) {
    return (
      <p role="status" className="type-body-sm m-0 flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading the formats
      </p>
    )
  }

  const formats = library.formats.filter((format) => format.kind === 'image_carousel')
  const full = picked.length >= TREND_PICKS_PER_ROUND
  const toAdd = TREND_PICKS_PER_ROUND - picked.length

  function toggle(id: string) {
    if (picked.includes(id)) {
      setPicked(picked.filter((item) => item !== id))
      setSuggested((prev) => { const next = new Set(prev); next.delete(id); return next })
      setMessage(null)
      return
    }
    if (full) {
      setMessage('Five is the most for one round. Untick one to swap it.')
      return
    }
    setPicked([...picked, id])
    setMessage(null)
  }

  function suggest() {
    if (!library) return
    const filled = fillTrendPicks(picked, library)
    setSuggested((prev) => new Set([...prev, ...filled.filter((id) => !picked.includes(id))]))
    setPicked(filled)
    setMessage(null)
  }

  return (
    <div className="flex flex-col gap-4" data-testid="trend-picker">
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1.5">
        <h4 className="type-title-md m-0 text-foreground">Pick up to 5 formats</h4>
        <span className="type-body-sm text-muted-foreground">Each one becomes a set in your colours, fonts and photos.</span>
        <span className="flex-1" />
        <Button kind="secondary" className="h-8 px-3" onClick={suggest} disabled={full} data-testid="trend-suggest">
          {picked.length === 0 ? 'Suggest 5 for me' : 'Fill the rest for me'}
        </Button>
      </div>
      {message && <p role="alert" className="type-body-sm m-0 rounded-md border border-border bg-background px-3 py-2.5 text-foreground" data-testid="trend-message">{message}</p>}

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
        {formats.map((format) => {
          const at = picked.indexOf(format.id)
          const on = at >= 0
          return (
            <div
              key={format.id}
              className={cn('flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card', on ? 'border-primary ring-[3px] ring-primary/10' : 'border-border')}
              data-testid={`trend-card-${format.id}`}
            >
              <Button
                variant="ghost"
                aria-pressed={on}
                aria-label={on ? `${format.name}, picked ${at + 1}` : format.name}
                onClick={() => toggle(format.id)}
                className="flex h-auto flex-col items-stretch justify-start gap-2.5 whitespace-normal rounded-none p-2.5 pb-2 text-left font-normal text-foreground hover:bg-transparent hover:text-foreground"
              >
                <span className="relative block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={format.wireframeUrls[0]} alt="" className="block aspect-[3/4] w-full rounded-sm border border-border object-cover" />
                  <span
                    className={cn(
                      'type-label-sm absolute left-2 top-2 inline-flex h-[26px] w-[26px] items-center justify-center rounded-pill font-bold ring-2 ring-card',
                      on ? 'bg-primary text-primary-foreground' : 'border-[1.5px] border-input bg-card/90',
                    )}
                    aria-hidden="true"
                  >
                    {on ? at + 1 : ''}
                  </span>
                </span>
                <span className="type-label-md font-semibold">{format.name}</span>
                <span className="type-caption text-muted-foreground">{format.description}</span>
                <span className="flex flex-wrap gap-1.5">
                  {format.suggestedTags.map((tag) => (
                    <span key={tag} className="type-micro inline-flex h-[22px] items-center rounded-pill bg-muted px-2 text-muted-foreground">{tag}</span>
                  ))}
                </span>
                {suggested.has(format.id) && library.suggested.why[format.id] && (
                  <span className="type-caption flex gap-1.5 text-muted-foreground" data-testid={`trend-why-${format.id}`}>
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    Suggested: {library.suggested.why[format.id]}
                  </span>
                )}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setOpen(format)}
                className="type-caption mx-2.5 mb-2.5 h-[30px] gap-1.5 self-start px-2 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
              >
                <Eye aria-hidden="true" />
                See all {format.wireframeUrls.length} slides
              </Button>
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-border bg-card px-5 py-4" data-testid="trend-bar">
        <span className="flex gap-1.5" aria-hidden="true">
          {Array.from({ length: TREND_PICKS_PER_ROUND }, (_, index) => (
            <span key={index} className={cn('h-2 w-7 rounded-pill', index < picked.length ? 'bg-primary' : 'bg-border')} />
          ))}
        </span>
        <span className="type-label-md font-semibold text-foreground">{picked.length} of {TREND_PICKS_PER_ROUND} picked</span>
        {!info?.blocked && (
          <span className="type-body-sm text-muted-foreground" data-testid="trend-fill">
            {toAdd > 0 ? `We add ${toAdd} that suit your brand.` : 'Ready to paint.'}
          </span>
        )}
        <span className="flex-1" />
        {info?.blocked ? (
          <StartBlockedNote info={info} approvalsHref={approvalsHref} className="type-caption text-muted-foreground" testId="trend-blocked" />
        ) : info ? (
          <span className="flex flex-col gap-0.5">
            <span className="type-caption text-muted-foreground" data-testid="trend-price">
              {styleRoundUsageLabel(info.quote.usageCents)} · about {info.quote.minutes || STYLE_ROUND_MINUTES} min · {styleRoundsLeftLabel(info.quote.roundsLeftThisWeek)}
            </span>
            <span className="type-caption text-muted-foreground">Charged when you press Paint. A set that fails is refunded.</span>
          </span>
        ) : null}
        <Button kind="primary" onClick={() => onPaint(picked)} disabled={busy || !info || Boolean(info.blocked)} data-testid="trend-paint">
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          Paint {TREND_PICKS_PER_ROUND} sets
        </Button>
      </div>

      <Dialog open={open !== null} onOpenChange={(next) => { if (!next) setOpen(null) }}>
        <DialogContent kind="form" className="theme-creator theme-a47 max-w-[760px]">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>{open.name}</DialogTitle>
                <DialogDescription>{open.description}</DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-3 gap-3.5">
                {open.wireframeUrls.map((url, index) => (
                  <figure key={url} className="m-0 flex flex-col gap-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={`${open.name}, ${open.slides[index]?.label ?? `slide ${index + 1}`}`} className="block aspect-[3/4] w-full rounded-sm border border-border object-cover" />
                    <figcaption className="type-caption text-muted-foreground">{open.slides[index]?.label}</figcaption>
                  </figure>
                ))}
              </div>
              <p className="type-caption m-0 text-muted-foreground">A format is only a layout: the round paints it in your colours, fonts and photos.</p>
              <DialogFooter>
                <Button kind="secondary" onClick={() => setOpen(null)}>Close</Button>
                <Button kind="primary" onClick={() => { toggle(open.id); setOpen(null) }} data-testid="trend-dialog-pick">
                  {picked.includes(open.id) ? `Untick ${open.name}` : `Pick ${open.name}`}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
