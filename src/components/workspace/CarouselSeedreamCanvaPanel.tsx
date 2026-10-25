'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Download, LayoutGrid, Loader2, Pencil, RefreshCw, ScanText, Sparkles, Square, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { downloadFile } from '@/components/ai-videos/utils'
import { useSignedLinkRefresh } from '@/hooks/use-signed-link-refresh'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'
import { cn } from '@/lib/utils'
import { SEEDREAM_EDIT_CENTS, SEEDREAM_LAYER_CENTS_PER_LAYER, SEEDREAM_LAYER_RESERVE_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import { UsageCostHint, useCostPreview } from '@/components/usage/UsageCostHint'

type SlideStatus =
  | 'checking' | 'flagged' | 'fixing' | 'fix_review' | 'layering' | 'scanning' | 'ready' | 'blocked' | 'failed' | 'provider_unknown'

type SeedreamFixView = { imageUrl: string; beforeImageUrl: string; changes: string[]; reason?: 'copyright' | 'unprocessable' }

export interface SeedreamCanvaSlideView {
  position: number
  status: SlideStatus
  method?: 'seedream' | 'gpt_image_2'
  copyrightFlags?: Array<{ label: string; reason: string }>
  copyrightOverride?: boolean
  fixReason?: 'copyright' | 'unprocessable'
  pendingFix?: SeedreamFixView
  approvedFix?: SeedreamFixView
  layerCount?: number
  textLayerCount?: number
  textKeptAsImage?: Array<'text_on_shape' | 'stylised_text' | 'no_matching_copy' | 'not_measurable' | 'not_checked'>
  error?: string
  errorKind?: 'seedream_unprocessable' | 'insufficient_credits' | 'edit_busy' | 'unexpected'
  /** Still marked as working long after a normal run would have finished. */
  overdue?: boolean
}

type Action = 'prepare' | 'fix' | 'regenerate' | 'approve_fix' | 'reject_fix' | 'continue_anyway' | 'scan'

const ACTIVE: SlideStatus[] = ['checking', 'fixing', 'layering', 'scanning']
const NEEDS_CHOICE: SlideStatus[] = ['flagged', 'blocked', 'fix_review', 'failed', 'provider_unknown']
/** Shown before the operator starts paid Seedream work. */
const COST_NOTE = `Seedream layers hold up to ${formatUsageDollars(SEEDREAM_LAYER_RESERVE_CENTS)} per slide and charge ${formatUsageDollars(SEEDREAM_LAYER_CENTS_PER_LAYER)} a layer. An automatic fix or redraw costs ${formatUsageDollars(SEEDREAM_EDIT_CENTS)}. Preparing a slide again reuses layers you already paid for.`
const BLOCKED_MESSAGE = "Seedream blocked this slide for copyright but didn't say which part."

const KEPT_AS_IMAGE_LABEL = {
  text_on_shape: 'text on a shape',
  stylised_text: 'styled lettering',
  no_matching_copy: "wording didn't match the slide copy",
  not_measurable: "text couldn't be fitted",
} as const

/** Why worded layers went to Canva as pictures, so the count is never a silent zero. */
function keptAsImageNote(reasons: SeedreamCanvaSlideView['textKeptAsImage']): string | null {
  if (!reasons?.length) return null
  if (reasons.includes('not_checked')) return "The text check didn't finish, so all text stays as pictures. Prepare again to retry."
  const counts = new Map<keyof typeof KEPT_AS_IMAGE_LABEL, number>()
  for (const reason of reasons) {
    if (reason !== 'not_checked') counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }
  const parts = [...counts].map(([reason, count]) => `${KEPT_AS_IMAGE_LABEL[reason]}${count > 1 ? ` (${count})` : ''}`)
  return `${reasons.length} text ${reasons.length === 1 ? 'layer stays a picture' : 'layers stay pictures'}: ${parts.join(', ')}.`
}

const spinner = <Loader2 aria-hidden className="h-3 w-3 animate-spin" />
const warning = <AlertTriangle aria-hidden className="h-3 w-3" />

/** Badge text, colours and the progress-bar segment for each slide state. */
const STATUS_META: Record<SlideStatus | 'idle', { label: string; badge: string; card: string; bar: string; icon: ReactNode }> = {
  idle: { label: 'Not started', badge: 'bg-white/90 text-foreground', card: 'border-border/60', bar: 'bg-black/10', icon: null },
  checking: { label: 'Checking', badge: 'bg-sky-100 text-sky-800', card: 'border-sky-200', bar: 'bg-sky-400 animate-pulse', icon: spinner },
  layering: { label: 'Layering', badge: 'bg-sky-100 text-sky-800', card: 'border-sky-200', bar: 'bg-sky-400 animate-pulse', icon: spinner },
  scanning: { label: 'Scanning', badge: 'bg-sky-100 text-sky-800', card: 'border-sky-200', bar: 'bg-sky-400 animate-pulse', icon: spinner },
  fixing: { label: 'Fixing', badge: 'bg-sky-100 text-sky-800', card: 'border-sky-200', bar: 'bg-sky-400 animate-pulse', icon: spinner },
  flagged: { label: 'Copyright risk', badge: 'bg-amber-100 text-amber-900', card: 'border-amber-300', bar: 'bg-amber-400', icon: warning },
  blocked: { label: 'Blocked', badge: 'bg-amber-100 text-amber-900', card: 'border-amber-300', bar: 'bg-amber-400', icon: warning },
  fix_review: { label: 'Review fix', badge: 'bg-violet-100 text-violet-900', card: 'border-violet-300', bar: 'bg-violet-400', icon: <Wand2 aria-hidden className="h-3 w-3" /> },
  provider_unknown: { label: 'Outcome unknown', badge: 'bg-amber-100 text-amber-900', card: 'border-amber-300', bar: 'bg-amber-400', icon: warning },
  failed: { label: 'Needs a choice', badge: 'bg-red-100 text-destructive', card: 'border-destructive/30', bar: 'bg-red-400', icon: warning },
  ready: { label: 'Ready', badge: 'bg-emerald-100 text-emerald-800', card: 'border-emerald-300', bar: 'bg-emerald-500', icon: <CheckCircle2 aria-hidden className="h-3 w-3" /> },
}

const SCAN_EXPLAINED = 'Skips Seedream and rebuilds this slide with the GPT Image 2.5 Flare 5-step scan instead (a few minutes).'

/** A button with one plain sentence under it saying what pressing it will do. */
function explained(control: ReactNode, description: string) {
  return (
    <div className="space-y-0.5">
      {control}
      <p className="px-0.5 text-[10px] leading-snug text-muted-foreground">{description}</p>
    </div>
  )
}

function labels(flags: SeedreamCanvaSlideView['copyrightFlags']) {
  return (flags ?? []).map((flag) => flag.label).join(', ')
}

/**
 * ENG-698 — "Prepare for Canva" with Seedream layers, one slide at a time.
 *
 * Every slide shows where it is, and every step that changes pixels waits for the operator:
 * a copyright warning offers Auto-fix / Edit / GPT Image 2.5 Flare, and an auto-fix shows before/after
 * with the list of changes before anything is split into layers.
 */
export function CarouselSeedreamCanvaPanel({
  contentId,
  variantId,
  imageUrls,
  method = 'seedream',
  onMethodChange,
  onEditSlide,
}: {
  contentId: string
  variantId: string
  imageUrls: string[]
  /** Which preparation "Prepare" starts: Seedream layers, or the GPT Image 2.5 Flare five-step scan. */
  method?: 'seedream' | 'gpt_image_2'
  onMethodChange?: (method: 'seedream' | 'gpt_image_2') => void
  onEditSlide: (position: number, url: string) => void
}) {
  const endpoint = `/api/content-feed/${contentId}/render-variants/${variantId}/seedream-canva`
  const [slides, setSlides] = useState<SeedreamCanvaSlideView[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [layout, setLayout] = useState<'grid' | 'single'>('grid')
  const single = layout === 'single'
  const fixPreview = useCostPreview(SEEDREAM_EDIT_CENTS)

  const refresh = useCallback(async () => {
    const response = await fetch(endpoint)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Canva preparation status could not be loaded')
    // ENG-588 — the fix pictures come signed for an hour: keep one link per picture across polls.
    setSlides(Array.isArray(data.slides) ? keepSignedLinks(data.slides) : [])
    setLoaded(true)
  }, [endpoint])

  useEffect(() => {
    refresh().catch(() => setLoaded(true))
  }, [refresh])

  // ENG-588 — and read again before those links die, when the panel is left open.
  useSignedLinkRefresh(slides, () => refresh().catch(() => undefined))

  const anyActive = slides.some((slide) => ACTIVE.includes(slide.status))
  useEffect(() => {
    if (!anyActive) return
    const timer = window.setInterval(() => { refresh().catch(() => undefined) }, 3_000)
    return () => window.clearInterval(timer)
  }, [anyActive, refresh])

  async function run(action: Action, positions?: number[]) {
    const key = `${action}:${positions?.join(',') ?? 'all'}`
    setBusy(key)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(positions ? { positions } : {}) }),
      })
      const data = await response.json().catch(() => ({}))
      if (Array.isArray(data.slides)) setSlides(keepSignedLinks(data.slides))
      if (response.status === 409) toast.info('That slide is already busy or has moved on. Status refreshed.')
      else if (!response.ok) throw new Error(data.error || 'Could not start that step')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not start that step')
    } finally {
      setBusy(null)
    }
  }

  async function download(positions: number[]) {
    const key = positions.join(',')
    setDownloading(key)
    try {
      const response = await fetch(
        `/api/content-feed/${contentId}/render-variants/${variantId}/export-canva?allowPartial=1&slides=${key}`,
        { method: 'POST', headers: { Accept: 'application/json' } },
      )
      const data = await response.json().catch(() => ({}))
      if (!response.ok || typeof data.downloadUrl !== 'string') {
        throw new Error(data.error || 'Canva file could not be created')
      }
      const filename = typeof data.filename === 'string' ? data.filename : 'carousel-canva-editable.pptx'
      await downloadFile(data.downloadUrl, filename)
      toast.success('Canva file download started')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Canva file could not be created')
    } finally {
      setDownloading(null)
    }
  }

  const byPosition = new Map(slides.map((slide) => [slide.position, slide]))
  const readyPositions = slides.filter((slide) => slide.status === 'ready').map((slide) => slide.position)
  // "Prepare all" starts the slides that aren't done yet; once every slide is ready it prepares them all again.
  // It never skips past a copyright choice the operator owes or restarts a running slide.
  const allPositions = imageUrls.map((_, index) => index + 1)
  const unfinishedPositions = allPositions.filter((position) => {
    const slide = byPosition.get(position)
    // A picture Seedream could not split fails the same way again; that slide needs its own choice.
    return slide === undefined || (slide.status === 'failed' && slide.errorKind !== 'seedream_unprocessable')
  })
  const prepareAgain = unfinishedPositions.length === 0
    && allPositions.some((position) => byPosition.get(position)?.status === 'ready')
  const startablePositions = prepareAgain
    ? allPositions.filter((position) => byPosition.get(position)?.status === 'ready')
    : unfinishedPositions
  const gpt = method === 'gpt_image_2'
  const prepareAction: Action = gpt ? 'scan' : 'prepare'
  const disabled = busy !== null
  const total = imageUrls.length
  const workingCount = slides.filter((slide) => ACTIVE.includes(slide.status)).length
  const choiceCount = slides.filter((slide) => NEEDS_CHOICE.includes(slide.status)).length
  const summary = [
    `${readyPositions.length} of ${total} ready`,
    workingCount > 0 ? `${workingCount} working` : null,
    choiceCount > 0 ? `${choiceCount} need${choiceCount === 1 ? 's' : ''} your choice` : null,
  ].filter(Boolean).join(' · ')

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border/60 bg-background p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold">Prepare for Canva</p>
            <p className="text-[11px] text-muted-foreground">
              {loaded ? summary : 'Loading slide status…'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onMethodChange && (
              <Select value={method} onValueChange={(value) => onMethodChange(value as 'seedream' | 'gpt_image_2')}>
                <SelectTrigger aria-label="Prepare for Canva method" className="h-8 w-auto min-w-[11.5rem] gap-2 rounded-md bg-background px-3 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" className="theme-creator theme-a47 min-w-[15rem]">
                  <SelectItem value="seedream" className="text-xs">Seedream layers (recommended)</SelectItem>
                  <SelectItem value="gpt_image_2" className="text-xs">GPT Image 2.5 Flare 5-step scan</SelectItem>
                </SelectContent>
              </Select>
            )}
            <Button
              size="sm"
              className="h-8 px-3 text-xs"
              disabled={disabled || !loaded || startablePositions.length === 0}
              onClick={() => run(prepareAction, startablePositions)}
            >
              {busy?.startsWith(`${prepareAction}:`) ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
              {prepareAgain ? 'Prepare all slides again' : 'Prepare all slides'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 bg-background px-3 text-xs"
              disabled={readyPositions.length === 0 || downloading !== null}
              onClick={() => download(readyPositions)}
            >
              {downloading === readyPositions.join(',') && readyPositions.length > 0
                ? <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                : <Download className="mr-1 h-3 w-3" />}
              Download ready slides ({readyPositions.length}/{total})
            </Button>
          </div>
        </div>
        <div className="mt-3 flex gap-1" aria-hidden>
          {imageUrls.map((_, index) => (
            <span key={index} className={cn('h-1.5 flex-1 rounded-full', STATUS_META[byPosition.get(index + 1)?.status ?? 'idle'].bar)} />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] text-muted-foreground">
            PowerPoint file (.pptx) · import into Canva{gpt ? '' : ` · ${COST_NOTE}`}
          </p>
          {/* ENG-1142 (b): preparing every startable slide holds up to this much of the week. Prepare
              never starts a Seedream edit itself — Auto-fix and Start again are separate operator
              actions — so their charge is previewed on its own line. */}
          {!gpt && startablePositions.length > 0 && (
            <UsageCostHint cents={SEEDREAM_LAYER_RESERVE_CENTS * startablePositions.length} upTo className="text-[10px]" />
          )}
          {!gpt && fixPreview && (
            <p data-testid="usage-cost-hint" className="text-[10px] text-muted-foreground">
              Each automatic fix or redraw: {fixPreview}
            </p>
          )}
          <div role="radiogroup" aria-label="Slide layout" className="flex overflow-hidden rounded-md border border-border text-[11px]">
            {([
              ['grid', 'Grid', <LayoutGrid key="grid" aria-hidden className="h-3 w-3" />],
              ['single', 'One by one', <Square key="single" aria-hidden className="h-3 w-3" />],
            ] as const).map(([value, label, icon]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={layout === value}
                className={cn(
                  'inline-flex items-center gap-1 px-2.5 py-1',
                  layout === value ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:text-foreground',
                )}
                onClick={() => setLayout(value)}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <ul className={cn('grid items-start gap-3', single ? 'mx-auto max-w-[520px] grid-cols-1 gap-5' : 'grid-cols-2 md:grid-cols-3')}>
        {imageUrls.map((url, index) => {
          const position = index + 1
          const slide = byPosition.get(position)
          const status = slide?.status ?? 'idle'
          const keptAsImage = keptAsImageNote(slide?.textKeptAsImage)
          const meta = STATUS_META[status]
          const active = slide ? ACTIVE.includes(slide.status) : false
          const pendingFix = status === 'fix_review' ? slide?.pendingFix : undefined
          const reviewing = pendingFix !== undefined
          const rowBusy = (action: Action) => busy === `${action}:${position}`
          const button = (action: Action, label: string, icon: ReactNode, variant: 'default' | 'outline' = 'outline') => (
            <Button
              key={action}
              size="sm"
              variant={variant}
              className={cn('h-8 w-full justify-start px-2.5 text-[11px]', variant === 'outline' && 'bg-background')}
              disabled={disabled}
              onClick={() => run(action, [position])}
            >
              {rowBusy(action) ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : icon}
              {label}
            </Button>
          )
          const editButton = (
            <Button
              key="edit"
              size="sm"
              variant="outline"
              className="h-8 w-full justify-start bg-background px-2.5 text-[11px]"
              onClick={() => onEditSlide(position, url)}
            >
              <Pencil className="mr-1.5 h-3 w-3" />
              Edit slide
            </Button>
          )
          // "Try again" repeats the whole preparation, but skips the copyright check once the operator already decided.
          const retryExplained = gpt
            ? 'Starts over: runs the GPT Image 2.5 Flare 5-step scan on this slide again (a few minutes).'
            : slide?.approvedFix || slide?.copyrightOverride
            ? 'Starts over: Seedream splits the slide into layers again (about 2 minutes).'
            : 'Starts over: Gemini checks the slide for copyright again, then Seedream splits it into layers (about 2 minutes).'
          const copyrightChoices = [
            button('fix', 'Auto-fix with Seedream', <Wand2 className="mr-1.5 h-3 w-3" />, 'default'),
            editButton,
            button('scan', 'Export with GPT Image 2.5 Flare', <ScanText className="mr-1.5 h-3 w-3" />),
          ]

          return (
            <li
              key={position}
              className={cn(
                'flex flex-col overflow-hidden rounded-xl border bg-background',
                meta.card,
                reviewing && !single && 'col-span-2',
              )}
            >
              <div className={cn('flex flex-1 flex-col', reviewing && !single && 'sm:flex-row')}>
                <div className={cn('relative', reviewing && !single && 'sm:w-1/2')}>
                  {pendingFix ? (
                    <div className="grid grid-cols-2 gap-1 bg-muted/40 p-1">
                      <figure className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={pendingFix.beforeImageUrl} alt={`Slide ${position} before`} className="h-auto w-full rounded-md" />
                        <figcaption className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">Before</figcaption>
                      </figure>
                      <figure className="relative">
                        <a href={pendingFix.imageUrl} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={pendingFix.imageUrl} alt={`Slide ${position} after`} className="h-auto w-full rounded-md" />
                        </a>
                        <figcaption className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">After · click to enlarge</figcaption>
                      </figure>
                    </div>
                  ) : (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="" className={cn('h-auto w-full', active && 'opacity-60')} />
                      {active && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                          <Loader2 aria-hidden className="h-7 w-7 animate-spin text-white drop-shadow" />
                        </div>
                      )}
                    </>
                  )}
                  <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    Slide {position}
                  </span>
                  <span className={cn('absolute right-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium', meta.badge)}>
                    {meta.icon}
                    {meta.label}
                  </span>
                </div>

                <div className={cn('flex flex-1 flex-col gap-2 p-2.5 text-[11px] leading-snug', reviewing && !single && 'sm:w-1/2', single && 'p-3 text-xs')}>
                  {status === 'idle' && (
                    <>
                      <p className="text-muted-foreground">Not prepared yet.</p>
                      <div className="grid gap-1.5">
                        {gpt
                          ? button('scan', 'Prepare', <ScanText className="mr-1.5 h-3 w-3" />, 'default')
                          : button('prepare', 'Prepare', <Sparkles className="mr-1.5 h-3 w-3" />, 'default')}
                      </div>
                    </>
                  )}

                  {active && slide?.overdue && (
                    <>
                      <p className="text-amber-800">
                        This is taking much longer than usual, so it has probably stopped (for example if the app restarted).
                      </p>
                      {explained(
                        status === 'scanning'
                          ? button('scan', 'Start again', <RefreshCw className="mr-1.5 h-3 w-3" />, 'default')
                          : status === 'fixing'
                            ? button(slide.fixReason === 'unprocessable' ? 'regenerate' : 'fix', 'Start again', <RefreshCw className="mr-1.5 h-3 w-3" />, 'default')
                            : button('prepare', 'Start again', <RefreshCw className="mr-1.5 h-3 w-3" />, 'default'),
                        'Restarts this step from the beginning. If the old one does finish, its result is ignored.',
                      )}
                    </>
                  )}
                  {status === 'checking' && <p className="text-muted-foreground">Checking for copyright risks…</p>}
                  {status === 'layering' && <p className="text-muted-foreground">Splitting into layers with Seedream (about 2 minutes)…</p>}
                  {status === 'scanning' && <p className="text-muted-foreground">Running the GPT Image 2.5 Flare 5-step scan…</p>}
                  {status === 'fixing' && slide?.fixReason === 'unprocessable' && (
                    <p className="text-muted-foreground">Seedream is redrawing the picture so it can be split into layers (about 1 minute)…</p>
                  )}
                  {status === 'fixing' && slide?.fixReason !== 'unprocessable' && (
                    <p className="text-muted-foreground">
                      Seedream is replacing: {labels(slide?.copyrightFlags) || 'the artwork it considered copyrighted'}…
                    </p>
                  )}

                  {status === 'flagged' && (
                    <>
                      <p className="text-amber-800">
                        Possible copyright issue: <span className="font-medium">{labels(slide?.copyrightFlags)}</span>.
                        Seedream may refuse this slide. Nothing changes until you approve.
                      </p>
                      <div className="grid gap-1.5">
                        {copyrightChoices}
                        {button('continue_anyway', 'Prepare anyway', <RefreshCw className="mr-1.5 h-3 w-3" />)}
                      </div>
                    </>
                  )}

                  {status === 'blocked' && (
                    <>
                      <p className="text-amber-800">{slide?.error || BLOCKED_MESSAGE}</p>
                      <div className="grid gap-1.5">{copyrightChoices}</div>
                    </>
                  )}

                  {pendingFix && (
                    <>
                      <p className="font-medium">Check Seedream’s changes before the slide is split into layers.</p>
                      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                        {pendingFix.changes.map((change) => (
                          <li key={change}>{pendingFix.reason === 'unprocessable' ? change : `Replaced: ${change}`}</li>
                        ))}
                      </ul>
                      {pendingFix.reason === 'unprocessable' && (
                        <p className="text-muted-foreground">Compare the text, logo and picture. Discard it if anything important changed.</p>
                      )}
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        {button('approve_fix', 'Approve & prepare', <CheckCircle2 className="mr-1.5 h-3 w-3" />, 'default')}
                        {button('reject_fix', 'Discard fix', <RefreshCw className="mr-1.5 h-3 w-3" />)}
                      </div>
                    </>
                  )}

                  {status === 'failed' && slide?.errorKind === 'seedream_unprocessable' && (
                    <>
                      <p className="text-destructive">{slide.error}</p>
                      <div className="grid gap-1.5">
                        {explained(
                          button('regenerate', 'Regenerate with Seedream', <Wand2 className="mr-1.5 h-3 w-3" />, 'default'),
                          'Seedream redraws the picture with clearer, separate parts. You see before and after, and nothing is used until you approve. Then it splits it into layers.',
                        )}
                        {explained(
                          button('scan', 'Export with GPT Image 2.5 Flare', <ScanText className="mr-1.5 h-3 w-3" />),
                          SCAN_EXPLAINED,
                        )}
                        {explained(editButton, 'Opens the slide editor so you can change the picture, then prepare it again.')}
                      </div>
                    </>
                  )}

                  {status === 'provider_unknown' && (
                    <>
                      <p className="text-amber-800">{slide?.error}</p>
                      <div className="grid gap-1.5">
                        {explained(button('scan', 'Export with GPT Image 2.5 Flare', <ScanText className="mr-1.5 h-3 w-3" />), SCAN_EXPLAINED)}
                      </div>
                    </>
                  )}

                  {status === 'failed' && slide?.errorKind !== 'seedream_unprocessable' && (
                    <>
                      <p className="text-destructive">{slide?.error || 'This slide could not be prepared.'}</p>
                      <div className="grid gap-1.5">
                        {explained(button(prepareAction, 'Try again', <RefreshCw className="mr-1.5 h-3 w-3" />, 'default'), retryExplained)}
                        {gpt
                          ? explained(
                              button('prepare', 'Use Seedream layers instead', <Sparkles className="mr-1.5 h-3 w-3" />),
                              'Gemini checks the slide for copyright, then Seedream splits it into layers (about 2 minutes).',
                            )
                          : explained(button('scan', 'Export with GPT Image 2.5 Flare', <ScanText className="mr-1.5 h-3 w-3" />), SCAN_EXPLAINED)}
                      </div>
                    </>
                  )}

                  {!['flagged', 'blocked'].includes(status) && !(status === 'failed' && slide?.errorKind === 'seedream_unprocessable') && !reviewing && (
                    <div className="order-last grid gap-1.5">{editButton}</div>
                  )}

                  {status === 'ready' && (
                    <>
                      <p className="text-muted-foreground">
                        {slide?.layerCount ?? 0} layers · {slide?.textLayerCount ?? 0} editable text
                        {slide?.method === 'gpt_image_2' ? ' · GPT Image 2.5 Flare scan' : ' · Seedream'}
                        {slide?.approvedFix ? (slide.approvedFix.reason === 'unprocessable' ? ' · redrawn by Seedream' : ' · copyright fix applied') : ''}
                      </p>
                      {keptAsImage && <p className="text-amber-700">{keptAsImage}</p>}
                      <div className="grid gap-1.5">
                        <Button
                          size="sm"
                          className="h-8 w-full justify-start px-2.5 text-[11px]"
                          disabled={downloading !== null}
                          onClick={() => download([position])}
                        >
                          {downloading === String(position)
                            ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
                            : <Download className="mr-1.5 h-3 w-3" />}
                          Download
                        </Button>
                        {button(prepareAction, 'Prepare again', <RefreshCw className="mr-1.5 h-3 w-3" />)}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
