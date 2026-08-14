'use client'

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ReelReviewPanel } from './ReelReviewPanel'
import { PaperContactSheet } from './PaperContactSheet'
import { PaperReviewPanel } from './PaperReviewPanel'
import type { ReelFormat } from '@/lib/ai/reel/reel-models'

const POLL_INTERVAL_MS = 8_000
const POLL_MAX_ATTEMPTS = 120 // ~16 min

/** Reel status values persisted on `ugc_reels.status`. `awaiting_review` = paper-explainer
 *  contact-sheet gate (stills done, waiting on the user before Seedance). */
export type ReelStatus = 'deriving' | 'generating_assets' | 'awaiting_review' | 'ready' | 'failed'

/** The `ugc_reels` row fields this UI reads (no shared type exists — the row is a raw DB record). */
export interface ReelRow {
  id: string
  reel_format: ReelFormat
  script: string
  status: ReelStatus
  music_track_id: string | null
  error_message: string | null
  created_at: string
  // May contain null slots (a b-roll clip that failed to submit) — kept aligned to segments.
  broll_generation_ids: (string | null)[] | null
  warnings: unknown
}

/** Response shape of GET /api/reels/[id]. */
interface ReelStatusResponse {
  reel: ReelRow
  assets: { presenterUrl: string | null; brollUrls: string[]; voiceUrl: string | null }
  warnings: string[]
}

/** Per-reel derived progress for the status panel / history. */
interface ReelProgress {
  presenterReady: boolean
  brollReady: number
  brollTotal: number
}

export const IN_PROGRESS: ReelStatus[] = ['deriving', 'generating_assets']

export interface ReelListHandle {
  /** Prepend an optimistic row the builder just submitted, and start polling it. */
  addReel: (reel: ReelRow) => void
}

/**
 * The reels list, extracted from `ReelStudio` (ENG-303 U13) so a phone can reach it
 * without the builder — the builder is a fixed 380px rail with uploads, scene chips and
 * a plan-review dialog, none of which a phone can use, and R24 asks for the list without
 * *loading* it, not merely without showing it.
 *
 * It owns the rows and the polling: the list is what a status update is *about*, so
 * leaving that state in the builder would mean the phone route could not have either.
 * The builder pushes new rows in through the imperative handle.
 *
 * Per KTD6 the list plays the individual assets that exist — presenter clip, voiceover,
 * b-roll — and offers no combined preview. There is no server-side final render on any
 * platform; the stitch runs on the user's own machine with ffmpeg.
 */
export const ReelList = forwardRef<ReelListHandle, { initialReels: ReelRow[] }>(
  function ReelList({ initialReels }, ref) {
    const [reels, setReels] = useState<ReelRow[]>(initialReels)
    const [progress, setProgress] = useState<Record<string, ReelProgress>>({})
    const pollers = useRef<Set<string>>(new Set())
    const mountedRef = useRef(true)

    useEffect(() => () => { mountedRef.current = false }, [])

    const pollJob = useCallback(async (id: string) => {
      if (pollers.current.has(id)) return
      pollers.current.add(id)
      try {
        for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
          await new Promise(r => setTimeout(r, POLL_INTERVAL_MS))
          if (!mountedRef.current) return
          const res = await fetch(`/api/reels/${id}`)
          if (!mountedRef.current) return
          if (!res.ok) continue
          const data: ReelStatusResponse = await res.json()
          setReels(prev => prev.map(r => (r.id === id ? data.reel : r)))
          // Paper-explainer returns { paper } not { assets }; guard so its poll never crashes here.
          setProgress(prev => ({
            ...prev,
            [id]: {
              presenterReady: data.reel.reel_format === 'ugc_ad' ? !!data.assets?.presenterUrl : !!data.assets?.voiceUrl,
              brollReady: data.assets?.brollUrls?.length ?? 0,
              brollTotal: data.reel.broll_generation_ids?.length ?? prev[id]?.brollTotal ?? 0,
            },
          }))
          if (data.reel.status === 'ready' || data.reel.status === 'failed') {
            if (data.reel.status === 'failed') toast.error(data.reel.error_message || 'Reel generation failed')
            else toast.success('Reel assets ready — copy the assembly prompt')
            break
          }
        }
      } finally {
        pollers.current.delete(id)
      }
    }, [])

    // Resume polling any in-progress reels after a page load/refresh.
    useEffect(() => {
      initialReels.filter(r => IN_PROGRESS.includes(r.status)).forEach(r => pollJob(r.id))
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    useImperativeHandle(ref, () => ({
      addReel: (reel: ReelRow) => {
        setReels(prev => [reel, ...prev])
        pollJob(reel.id)
      },
    }), [pollJob])

    if (reels.length === 0) {
      return (
        <div className="text-muted-foreground flex h-full items-center justify-center py-12 text-center text-sm">
          Your reels will appear here.
        </div>
      )
    }

    return (
      <div className="space-y-3">
        {reels.map(r => {
          const p = progress[r.id]
          const inProgress = IN_PROGRESS.includes(r.status)
          return (
            <div key={r.id} className="border-editorial-rule space-y-2 rounded-md border p-3">
              {/* Wraps below `lg`: the badge, the format label and the review panel's
                  own controls do not fit one 320px row. */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <StatusBadge status={r.status} />
                  <span className="text-muted-foreground text-xs">
                    {r.reel_format === 'ugc_ad' ? 'UGC Ad' : r.reel_format === 'faceless' ? 'Faceless' : 'Paper Explainer'}
                  </span>
                </div>
                {r.reel_format === 'paper_explainer' ? (
                  r.status === 'awaiting_review' ? <PaperContactSheet reelId={r.id} onApproved={() => pollJob(r.id)} />
                  : r.status === 'ready' ? <PaperReviewPanel reelId={r.id} />
                  : null
                ) : (
                  (r.status === 'ready' || r.status === 'generating_assets') && (
                    <ReelReviewPanel reelId={r.id} reelFormat={r.reel_format} status={r.status} />
                  )
                )}
              </div>
              <p className="text-muted-foreground line-clamp-2 text-xs">{r.script}</p>
              {inProgress && p && (
                <p className="text-muted-foreground text-xs">
                  {p.presenterReady ? '✓' : '…'} {r.reel_format === 'ugc_ad' ? 'Presenter' : 'Voiceover'}
                  {p.brollTotal > 0 && <> · b-roll {p.brollReady}/{p.brollTotal}</>}
                </p>
              )}
              {inProgress && !p && (
                <p className="text-muted-foreground animate-pulse text-xs">Generating…</p>
              )}
              {r.status === 'failed' && r.error_message && (
                <p className="text-xs text-red-700">{r.error_message}</p>
              )}
            </div>
          )
        })}
      </div>
    )
  }
)

function StatusBadge({ status }: { status: ReelStatus }) {
  const map: Record<ReelStatus, string> = {
    deriving: 'bg-amber-100 text-amber-800',
    generating_assets: 'bg-amber-100 text-amber-800',
    awaiting_review: 'bg-blue-100 text-blue-800',
    ready: 'bg-emerald-100 text-emerald-800',
    failed: 'bg-red-100 text-red-800',
  }
  const label = status === 'generating_assets' ? 'generating' : status === 'awaiting_review' ? 'review' : status
  return <span className={`rounded px-2 py-0.5 text-xs capitalize ${map[status] ?? ''}`}>{label}</span>
}
