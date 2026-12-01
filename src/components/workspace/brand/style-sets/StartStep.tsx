'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Film, LayoutGrid, Loader2, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { StartRoundInput, TrendLibrary } from '@/lib/brand/style-set-generator'
import { STYLE_ROUND_MINUTES, styleRoundUsageLabel, styleRoundsLeftLabel } from '@/lib/brand/style-set-generator'
import type { StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'
import { TrendPicker } from './TrendPicker'
import { StartBlockedNote } from './StartBlockedNote'
import { ReelStart } from './ReelStart'
import { TemplateGallery } from './TemplateGallery'
import type { ReelRoundStartInfo } from '@/lib/brand/reel-style-round-contract'

/**
 * ENG-1544 step 1 — Start, round 2 (Fish, 23 Oct, after testing the preview): one question on the
 * screen. Carousel or Reel, nothing else. Picking Carousel reveals one row: paste a link (the main
 * field) or upload files (secondary). Reel goes to today's "Learn a look" on Styles until the reel
 * generator lands in Phase 3. The "Use as is" switch is gone; saving an example as-is stays in
 * Sources & pictures.
 *
 * ENG-1767 — no "What we read" stop (Fish's pick A, 29 Oct): "Read and paint 5 sets" reads the
 * example and paints straight away, so the click is the go-ahead to charge. The price, the time and
 * the rounds left sit beside it before the click, as on Reel and Trends (`startInfo`, ENG-1782); the
 * button is off, with the reason, when the week's rounds are used up or another round is running.
 *
 * ENG-1565 — with the trend library, Carousel asks "Start from": an example (as above) or trending
 * formats (`TrendPicker`, Fish's pick A, 28 Oct). A trends round has no reading, so its Paint button
 * carries the price.
 *
 * ENG-1563 — with the reel generator, Reel opens its own row: 2 to 6 example reel links (`ReelStart`).
 *
 * ENG-2510 — a brand with no approved post cannot paint a picture round (it is previewed on one):
 * Paint is greyed out with "Approve a post first" and a link to Approvals. Reel rounds do not need one.
 */
export function StartStep({
  reelHref,
  busy,
  onContinue,
  loadStartInfo,
  loadTrends,
  reel,
  templates,
  approvalsHref,
}: {
  /** Where Reel goes today: Styles › Video styles › Learn a look, opened on reels. */
  reelHref: string
  busy: boolean
  onContinue: (input: StartRoundInput) => void
  /** ENG-1767 — the price and rounds left before Start (ENG-1782). */
  loadStartInfo: () => Promise<StyleRoundStartInfo>
  /** ENG-1565 — the trend library. Left out, Carousel starts from an example only. */
  loadTrends?: () => Promise<TrendLibrary>
  /** ENG-1563 — the reel generator. Left out, Reel goes to Learn a look on Styles as before. */
  reel?: { loadInfo: () => Promise<ReelRoundStartInfo>; onStart: (links: string[]) => void; onOpenRound: (roundId: string) => void }
  /** ENG-1854 — the reel template gallery for this brand. Left out, Reel shows only learning from a reel. */
  templates?: { workspaceId: string }
  /** ENG-2510 — where "Go to Approvals" leads when the brand has no approved post to preview on. */
  approvalsHref?: string
}) {
  const [format, setFormat] = useState<'carousel' | 'reel' | null>(null)
  const [source, setSource] = useState<'example' | 'trends'>('example')
  const [link, setLink] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const linkInput = useRef<HTMLInputElement>(null)
  const [info, setInfo] = useState<StyleRoundStartInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)

  const previews = useMemo(
    () => files.map((file) => ({ name: file.name, url: file.type.startsWith('image/') && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null })),
    [files],
  )
  useEffect(() => () => { previews.forEach((p) => { if (p.url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(p.url) }) }, [previews])
  useEffect(() => { if (format === 'carousel' && source === 'example') linkInput.current?.focus() }, [format, source])
  // Read once Carousel is picked; the price never changes while the page is open.
  const wantsInfo = format === 'carousel'
  useEffect(() => {
    if (!wantsInfo) return
    let live = true
    loadStartInfo()
      .then((next) => { if (live) { setInfo(next); setInfoError(null) } })
      .catch((error) => { if (live) setInfoError(error instanceof Error ? error.message : 'The price could not be read.') })
    return () => { live = false }
  }, [wantsInfo, loadStartInfo])

  const ready = link.trim().length > 0 || files.length > 0
  // No paid click without the price on screen first.
  const canStart = ready && !busy && info !== null && !info.blocked

  function addFiles(list: FileList | null) {
    if (!list) return
    const picked = Array.from(list).filter((file) => file.type.startsWith('image/') || file.type === 'application/pdf')
    if (picked.length === 0) return
    setFiles((prev) => [...prev, ...picked].slice(0, 12))
    setLink('')
  }

  function submit() {
    if (!canStart) return
    onContinue({
      kind: 'image_carousel',
      mode: 'make_it_mine',
      source: files.length > 0 ? { files } : { instagramPostUrl: link.trim() },
      paintAfterReading: true,
    })
  }

  const choice = 'flex flex-col items-start gap-3 rounded-lg border bg-card p-6 text-left transition-colors'

  return (
    <div className={cn('mx-auto flex w-full flex-col gap-6', source === 'trends' && format === 'carousel' ? 'max-w-[1060px]' : 'max-w-[880px]')} data-testid="style-set-start">
      <h2 className="font-sans text-base font-semibold text-foreground">What are you making a style for?</h2>

      <div role="radiogroup" aria-label="Format" className="grid gap-4 md:grid-cols-2">
        <button
          type="button"
          role="radio"
          aria-checked={format === 'carousel'}
          onClick={() => setFormat('carousel')}
          className={cn(choice, format === 'carousel' ? 'border-primary ring-[3px] ring-primary/10' : 'border-border hover:border-foreground/40')}
          data-testid="start-carousel"
        >
          <span className={cn('flex h-11 w-11 items-center justify-center rounded-md', format === 'carousel' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}>
            <LayoutGrid className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-sans text-lg font-semibold text-foreground">Carousel</span>
          <span className="font-sans text-sm text-muted-foreground">Slides for Instagram carousels and graphics.</span>
        </button>
        {reel ? (
          <Button
            variant="ghost"
            role="radio"
            aria-checked={format === 'reel'}
            onClick={() => setFormat('reel')}
            className={cn(choice, 'h-auto justify-start whitespace-normal font-normal hover:bg-card hover:text-foreground', format === 'reel' ? 'border-primary ring-[3px] ring-primary/10' : 'border-border hover:border-foreground/40')}
            data-testid="start-reel"
          >
            <span className={cn('flex h-11 w-11 items-center justify-center rounded-md [&_svg]:size-5', format === 'reel' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}>
              <Film aria-hidden="true" />
            </span>
            <span className="font-sans text-lg font-semibold text-foreground">Reel</span>
            <span className="font-sans text-sm text-muted-foreground">One upright video. Pick a template, or make one from a reel you like.</span>
          </Button>
        ) : (
          <Link
            href={reelHref}
            className={cn(choice, 'border-border text-foreground no-underline hover:border-foreground/40')}
            data-testid="start-reel"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-md bg-muted text-foreground">
              <Film className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="font-sans text-lg font-semibold">Reel</span>
            <span className="font-sans text-sm text-muted-foreground">One upright video. Pick a template, or make one from a reel you like.</span>
          </Link>
        )}
      </div>

      {format === 'reel' && templates && <TemplateGallery workspaceId={templates.workspaceId} />}

      {format === 'reel' && reel && (
        <ReelStart loadInfo={reel.loadInfo} busy={busy} onStart={reel.onStart} onOpenRound={reel.onOpenRound} pictureHref={reelHref} />
      )}

      {format === 'carousel' && (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6" data-testid="start-source">
          {loadTrends ? (
            <>
              <h3 className="type-title-md m-0 text-foreground">Start from</h3>
              <div role="group" aria-label="Start from" className="inline-flex gap-0.5 self-start rounded-control bg-muted p-[3px]">
                {(['example', 'trends'] as const).map((item) => (
                  <Button
                    key={item}
                    variant="ghost"
                    aria-pressed={source === item}
                    onClick={() => setSource(item)}
                    className={cn('type-label-md h-[34px] rounded-md px-4', source === item ? 'bg-card font-semibold text-foreground shadow-sm hover:bg-card hover:text-foreground' : 'text-muted-foreground hover:bg-transparent hover:text-foreground')}
                    data-testid={`start-from-${item}`}
                  >
                    {item === 'example' ? 'An example I like' : 'Trending formats'}
                  </Button>
                ))}
              </div>
            </>
          ) : (
          <h3 className="font-sans text-base font-semibold text-foreground">Show us a carousel you like</h3>
          )}
          {source === 'trends' && loadTrends ? (
            <>
            <TrendPicker
              loadTrends={loadTrends}
              busy={busy}
              info={info}
              onPaint={(trendFormatIds) => onContinue({ kind: 'image_carousel', mode: 'trends', source: { trendFormatIds } })}
              approvalsHref={approvalsHref}
            />
            {infoError && <span className="type-body-sm text-destructive" role="alert">{infoError}</span>}
            </>
          ) : (
          <>
          {files.length === 0 ? (
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                ref={linkInput}
                type="url"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
                placeholder="Paste an Instagram post link"
                aria-label="Instagram post link"
                className="h-12 min-w-0 flex-1 rounded-md border border-border bg-card px-4 font-sans text-base text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-md border border-border bg-card px-4 font-sans text-sm font-medium text-foreground hover:border-foreground"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload files
              </button>
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-1.5">
                {previews.map((preview, index) => (
                  <span key={`${preview.name}-${index}`} className="relative block h-28 w-[84px] overflow-hidden rounded border border-border bg-muted">
                    {preview.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={preview.url} alt={`Example slide ${index + 1}`} className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center p-1 text-center font-sans text-xs text-muted-foreground">PDF</span>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-3 font-sans text-sm text-muted-foreground">
                <span>{files.length} file{files.length === 1 ? '' : 's'}</span>
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => setFiles([])}>Remove</button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-4">
            <Button kind="primary" onClick={submit} disabled={!canStart} data-testid="start-continue">
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Read and paint 5 sets
            </Button>
            {info && !info.blocked && (
              <div className="flex flex-col gap-0.5">
                <span className="type-body-sm text-muted-foreground" data-testid="start-price">
                  {styleRoundUsageLabel(info.quote.usageCents)} · about {info.quote.minutes || STYLE_ROUND_MINUTES} min · {styleRoundsLeftLabel(info.quote.roundsLeftThisWeek)}
                </span>
                <span className="type-caption text-muted-foreground">Charged when painting starts. A set that fails is refunded.</span>
              </div>
            )}
            {info?.blocked && <StartBlockedNote info={info} approvalsHref={approvalsHref} className="type-body-sm text-muted-foreground" testId="start-blocked" />}
            {infoError && <span className="type-body-sm text-destructive" role="alert">{infoError}</span>}
          </div>
          </>
          )}
        </section>
      )}
    </div>
  )
}
