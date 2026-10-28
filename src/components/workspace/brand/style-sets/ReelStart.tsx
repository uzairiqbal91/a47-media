'use client'

import { useEffect, useState } from 'react'
import { Check, Link2, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { ReelRoundStartInfo } from '@/lib/brand/reel-style-round-contract'
import { REEL_ROUND_LINKS_MAX, REEL_ROUND_LINKS_MIN, reelLinkProblem, reelLinkUrl, reelPlatform } from '@/lib/brand/reel-round-client'
import { styleRoundUsageLabel, styleRoundsLeftLabel } from '@/lib/brand/style-set-generator'
import { REEL_ROUNDS_PER_BRAND_PER_WEEK } from '@/lib/usage/prices'

/**
 * ENG-1563 — Start › Reel (Fish's ENG-1557 design, 28 Oct): 2 to 6 example reel links, one per
 * row, each checked as it is pasted (Instagram, TikTok or X; YouTube is refused), then "Make 5
 * sample reels" with the price. The button is off, with the reason, when the brand has no kept clip
 * to render the samples on or has used its rounds this week.
 */
export function ReelStart({
  loadInfo,
  busy,
  onStart,
  onOpenRound,
}: {
  loadInfo: () => Promise<ReelRoundStartInfo>
  busy: boolean
  onStart: (links: string[]) => void
  /** Opens the reel round already running for this brand. */
  onOpenRound: (roundId: string) => void
}) {
  const [rows, setRows] = useState<string[]>(['', ''])
  const [info, setInfo] = useState<ReelRoundStartInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    loadInfo()
      .then((next) => { if (live) setInfo(next) })
      .catch((error) => { if (live) setInfoError(error instanceof Error ? error.message : 'The price could not be read.') })
    return () => { live = false }
  }, [loadInfo])

  // Sent as full links (`https://` added): the engine refuses a bare `instagram.com/reel/…`.
  const links = [...new Set(rows.map((row) => row.trim()).filter((row) => row && !reelLinkProblem(row)).map(reelLinkUrl))]
  const blockedReason = info?.blocked ?? (info && !info.hasSampleClip ? 'Keep a clip first: the samples play on one of your own clips.' : null)
  const canStart = links.length >= REEL_ROUND_LINKS_MIN && !busy && info !== null && !blockedReason
  const running = info?.active ?? null

  function setRow(index: number, value: string) {
    setRows((prev) => prev.map((row, i) => (i === index ? value : row)))
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-card p-6" data-testid="reel-start">
      <h3 className="type-title-md m-0 text-foreground">Show us {REEL_ROUND_LINKS_MIN} to {REEL_ROUND_LINKS_MAX} reels you like</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row, index) => {
          const problem = reelLinkProblem(row)
          const platform = row.trim() && !problem ? reelPlatform(row) : null
          return (
            <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="relative min-w-0 flex-[1_1_320px]">
                <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  kind="field"
                  type="url"
                  value={row}
                  onChange={(event) => setRow(index, event.target.value)}
                  placeholder="Paste a reel link"
                  aria-label={`Example reel ${index + 1}`}
                  aria-invalid={problem ? true : undefined}
                  className={cn('h-12 pl-10', problem && 'border-destructive')}
                  data-testid={`reel-link-${index + 1}`}
                />
              </div>
              {platform && (
                <span className="type-caption inline-flex items-center gap-1.5 text-muted-foreground">
                  <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-pill bg-foreground text-background"><Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /></span>
                  {platform}
                </span>
              )}
              {problem && <span className="type-caption text-destructive" role="alert" data-testid={`reel-link-problem-${index + 1}`}>{problem}</span>}
              {rows.length > REEL_ROUND_LINKS_MIN && (
                <Button kind="icon-ghost" aria-label={`Remove link ${index + 1}`} onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}>
                  <X aria-hidden="true" />
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {rows.length < REEL_ROUND_LINKS_MAX && (
        <Button kind="ghost" className="self-start border border-dashed border-input" onClick={() => setRows((prev) => [...prev, ''])} data-testid="reel-add-link">
          + Add another link
        </Button>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border pt-4">
        <Button kind="primary" onClick={() => onStart(links)} disabled={!canStart} data-testid="reel-start-button">
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          Make 5 sample reels
        </Button>
        {info && !blockedReason && (
          <span className="type-body-sm text-muted-foreground" data-testid="reel-price">
            {styleRoundUsageLabel(info.quote.usageCents)} · {styleRoundsLeftLabel(info.quote.roundsLeftThisWeek, REEL_ROUNDS_PER_BRAND_PER_WEEK)}
          </span>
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
