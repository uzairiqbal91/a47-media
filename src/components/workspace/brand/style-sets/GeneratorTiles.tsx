'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { ActiveRoundSummary, StyleSetProviderKind } from '@/lib/brand/style-set-generator'
import { styleRoundEtaLabel, styleSetGeneratorHref } from '@/lib/brand/style-set-generator'
import { createStyleSetProvider } from '@/lib/brand/style-set-generator-client'
import type { StyleGeneratorRole } from '@/lib/brand/style-generation-role'

/**
 * What the Styles tile needs to show the generator, while the flag is on: for staff, and (ENG-1553) for
 * the brand's owner when the brand is billed to their own account. Absent: no generator.
 */
export interface StyleSetGeneratorAccess {
  providerKind: StyleSetProviderKind
  /** Left out by older callers and tests: staff. */
  role?: StyleGeneratorRole
}

/**
 * ENG-1544 — the generator on the Carousel styles tile: a tile for a round in progress (the
 * "still working" state; it reopens the round, and stays until a finished round's set is saved) and
 * the "+ New style set" entry. Both are gallery
 * tiles, the same 3:4 shape as a saved set, so leaving the wizard page is safe: the tile says
 * where the round stands and brings the person back.
 */
export function RunningRoundTile({ workspaceId, access }: { workspaceId: string; access: StyleSetGeneratorAccess }) {
  const provider = useMemo(() => createStyleSetProvider(access.providerKind, workspaceId), [access.providerKind, workspaceId])
  const [active, setActive] = useState<ActiveRoundSummary | null>(null)
  useEffect(() => {
    let cancelled = false
    const read = () => provider.activeRound().then((summary) => { if (!cancelled) setActive(summary) }).catch(() => {})
    void read()
    const timer = setInterval(read, 5_000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [provider])
  if (!active) return null
  const stageLine = active.stage === 'done'
    ? `${active.readyCount} ${active.readyCount === 1 ? 'set' : 'sets'} ready · pick one`
    : active.stage === 'painting'
    ? `Painting 5 sets · ${active.readyCount} of ${active.total} ready`
    : active.stage === 'awaiting_approval'
      ? 'Waiting for your approval'
      : active.mode === 'trends' ? 'Drawing your formats' : 'Reading your example'
  return (
    <Link href={styleSetGeneratorHref(workspaceId, active.id)} className="flex min-w-0 flex-col gap-1.5 text-foreground no-underline" data-testid="style-round-running">
      <span className="flex aspect-[3/4] flex-col overflow-hidden rounded-md border border-border bg-card">
        <span className="grid flex-1 grid-cols-2 gap-1 p-2" aria-hidden="true">
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className={n < active.readyCount ? 'rounded-sm bg-foreground/80' : 'rounded-sm border border-dashed border-border bg-muted/40'} />
          ))}
        </span>
        <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5">
          <span className="font-sans text-xs font-semibold">{stageLine}</span>
          <span className="block h-1 overflow-hidden rounded-full bg-border"><span className="block h-full bg-foreground" style={{ width: `${(active.readyCount / active.total) * 100}%` }} /></span>
        </span>
      </span>
      <span className="truncate font-sans text-sm font-medium">New style set</span>
      <span className="font-sans text-xs text-muted-foreground">
        {active.eta ? `${styleRoundEtaLabel(active.eta.secondsLeft)} · ` : ''}<span className="font-semibold text-primary">Open ›</span>
      </span>
    </Link>
  )
}

export function NewStyleSetTile({ workspaceId }: { workspaceId: string }) {
  return (
    <Link
      href={styleSetGeneratorHref(workspaceId)}
      className="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-border p-3 text-center font-sans text-xs text-foreground no-underline hover:border-foreground/40"
      data-testid="style-set-new"
    >
      <span className="text-2xl leading-none text-primary" aria-hidden="true">+</span>
      <span className="text-sm font-semibold">New style set</span>
      <span className="text-muted-foreground">Five sets from an example you like</span>
    </Link>
  )
}
