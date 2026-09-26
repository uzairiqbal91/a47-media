'use client'

import Link from 'next/link'
import { ArrowLeft, Settings2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { StudioOverview } from '@/lib/studio/types'
import { formatUsd, timeAgo } from './api'
import { ui } from './theme'

/** Below this, a single Seedance clip could empty the Higgsfield account. */
const LOW_BALANCE_USD = 20

export function StudioTopBar({
  view,
  onView,
  overview,
  onOpenSettings,
}: {
  view: 'create' | 'gallery'
  onView: (v: 'create' | 'gallery') => void
  overview: StudioOverview | null
  onOpenSettings: () => void
}) {
  const busy = overview?.slots.busy ?? 0
  const waiting = overview?.slots.waiting ?? 0
  const balance = overview?.balance ?? null

  return (
    <header className={cn('flex h-[60px] shrink-0 items-center gap-5 border-b px-6', ui.line)}>
      <Link href="/mission-control" className={cn('flex items-center gap-2 rounded-lg py-2 pr-2 text-[13px]', ui.muted, 'hover:text-[#1A1714]')}>
        <ArrowLeft className="h-4 w-4" />
        <span className="hidden sm:inline">Mission Control</span>
      </Link>
      <div className="h-[22px] w-px bg-[#E6DFD3]" />
      <div className={cn(ui.display, 'text-[26px] italic')}>Studio</div>

      <div className={cn(ui.segment, 'ml-2 hidden sm:flex')}>
        <button type="button" onClick={() => onView('create')} className={view === 'create' ? ui.segmentOn : ui.segmentOff}>
          Create
        </button>
        <button type="button" onClick={() => onView('gallery')} className={view === 'gallery' ? ui.segmentOn : ui.segmentOff}>
          Gallery
        </button>
      </div>

      <div className="flex-1" />

      {balance ? (
        <div
          className={cn('hidden items-center gap-2 rounded-[10px] px-3.5 py-2 md:flex', ui.card)}
          title={`${formatUsd(balance.confirmedUsd)} confirmed on the Higgsfield console ${timeAgo(balance.confirmedAt)}, minus ${formatUsd(balance.spentSinceUsd)} of jobs since. Admins re-confirm it in Settings.`}
        >
          <div className="flex flex-col gap-0.5">
            <div className={cn(ui.label, 'text-[10px]')}>Higgsfield balance</div>
            <div className={cn('text-[11px]', ui.muted)}>confirmed {timeAgo(balance.confirmedAt)}</div>
          </div>
          <div className={cn('whitespace-nowrap text-[14px] font-semibold', balance.estimatedUsd < LOW_BALANCE_USD && 'text-[#B8451E]')}>≈ {formatUsd(balance.estimatedUsd)}</div>
        </div>
      ) : null}

      <div className={cn('flex items-center gap-2 rounded-[10px] px-3.5 py-2 text-[13px]', busy + waiting > 0 ? ui.cardActive : ui.card)}>
        <span className={cn('inline-block h-2 w-2 rounded-full', busy + waiting > 0 ? 'bg-[#A8721B]' : 'bg-[#2E7D5B]')} />
        <span>
          {busy} rendering{waiting > 0 ? ` · ${waiting} waiting` : ''}
        </span>
      </div>

      {overview?.isAdmin ? (
        <button type="button" onClick={onOpenSettings} aria-label="Studio settings" className={cn(ui.button, 'h-9 w-9 px-0')}>
          <Settings2 className="h-4 w-4" />
        </button>
      ) : null}
    </header>
  )
}
