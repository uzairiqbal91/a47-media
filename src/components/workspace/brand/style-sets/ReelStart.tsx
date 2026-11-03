'use client'

import { useEffect, useState } from 'react'
import { Check, Link2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { ReelRoundStartInfo } from '@/lib/brand/reel-style-round-contract'
import { reelLinkProblem, reelLinkUrl, reelPlatform } from '@/lib/brand/reel-round-client'
import { styleRoundUsageLabel, styleRoundsLeftLabel } from '@/lib/brand/style-set-generator'
import { REEL_ROUNDS_PER_BRAND_PER_WEEK } from '@/lib/usage/prices'

/**
 * ENG-1563 / ENG-1855 — Start › Reel › "Make one from a reel": ONE example reel (Andre, 3 Nov: one
 * reel is the template, never a blend), checked as it is pasted (Instagram, TikTok or X; YouTube is
 * refused), then "Make 3 samples" with the price. A brand with no kept clip still starts: its samples
 * play on stock footage, and the screen says so. A screenshot instead of a link goes to Styles' "Learn
 * a look from a picture".
 */
export function ReelStart({
  loadInfo,
  busy,
  onStart,
  onOpenRound,
  pictureHref,
}: {
  loadInfo: () => Promise<ReelRoundStartInfo>
  busy: boolean
  onStart: (links: string[]) => void
  /** Opens the reel round already running for this brand. */
  onOpenRound: (roundId: string) => void
  /** Styles › Learn a look from a picture (a screenshot of a reel). */
  pictureHref?: string
}) {
  const [link, setLink] = useState('')
  const [info, setInfo] = useState<ReelRoundStartInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    loadInfo()
      .then((next) => { if (live) setInfo(next) })
      .catch((error) => { if (live) setInfoError(error instanceof Error ? error.message : 'The price could not be read.') })
    return () => { live = false }
  }, [loadInfo])

  const problem = reelLinkProblem(link)
  const platform = link.trim() && !problem ? reelPlatform(link) : null
  const blockedReason = info?.blocked ?? null
  // Sent as a full link (`https://` added): the engine refuses a bare `instagram.com/reel/…`.
  const canStart = Boolean(link.trim()) && !problem && !busy && info !== null && !blockedReason
  const running = info?.active ?? null

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6" data-testid="reel-start">
      <div className="flex flex-col gap-1">
        <h3 className="type-title-md m-0 text-foreground">Or make one from a reel you like</h3>
        <p className="m-0 font-sans text-sm text-muted-foreground">We watch the whole reel, learn its screens and where everything sits, and make three samples in this brand. It joins the gallery for every brand.</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="relative min-w-0 flex-[1_1_320px]">
          <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            kind="field"
            type="url"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder="Paste a reel link"
            aria-label="Example reel"
            aria-invalid={problem ? true : undefined}
            className={cn('h-12 pl-10', problem && 'border-destructive')}
            data-testid="reel-link-1"
          />
        </div>
        {platform && (
          <span className="type-caption inline-flex items-center gap-1.5 text-muted-foreground">
            <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-pill bg-foreground text-background"><Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /></span>
            {platform}
          </span>
        )}
        {problem && <span className="type-caption text-destructive" role="alert" data-testid="reel-link-problem-1">{problem}</span>}
      </div>
      {pictureHref && (
        <a href={pictureHref} className="type-body-sm self-start text-muted-foreground underline" data-testid="reel-picture-link">Have a screenshot instead? Learn a look from a picture</a>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-4">
        <Button kind="primary" onClick={() => onStart([reelLinkUrl(link.trim())])} disabled={!canStart} data-testid="reel-start-button">
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          Make 3 samples
        </Button>
        {info && !blockedReason && (
          <span className="type-body-sm text-muted-foreground" data-testid="reel-price">
            {styleRoundUsageLabel(info.quote.usageCents)} · {styleRoundsLeftLabel(info.quote.roundsLeftThisWeek, REEL_ROUNDS_PER_BRAND_PER_WEEK)}
          </span>
        )}
        {info && !info.hasSampleClip && !blockedReason && (
          <span className="type-body-sm text-muted-foreground" data-testid="reel-stock-note">This brand has no kept clip yet: the samples play on stock footage.</span>
        )}
        {blockedReason && <span className="type-body-sm text-muted-foreground" data-testid="reel-blocked">{blockedReason}</span>}
        {infoError && <span className="type-body-sm text-destructive">{infoError}</span>}
        {running && (
          <Button kind="secondary" className="h-9" onClick={() => onOpenRound(running.id)} disabled={running.kind !== 'reel'} data-testid="reel-open-running">
            {running.kind === 'reel' ? 'Open the reel round in progress' : 'A carousel round is running'}
          </Button>
        )}
      </div>
    </section>
  )
}
