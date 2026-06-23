'use client'

/**
 * FeedBoard (Phase C / U8) — the daily ideation feed for a workspace.
 *
 * Fetches GET /api/feed/[workspaceId] and lays the returned cards out across the
 * four lanes (Trending, Local angle, Calendar / seasonal, Evergreen). Surfaces
 * the server's degraded states verbatim:
 *   - empty        → nothing for the day yet
 *   - all_filtered → everything hidden by the compliance pre-screen (+ count)
 *   - no_source    → fresh / unregulated workspace, no source wired
 *   - ok           → cards, with any filteredCount shown as a quiet note
 *
 * On-brand: hairline borders, single rust accent, Fraunces headings, no shadows.
 */

import { useCallback, useEffect, useState } from 'react'
import { IdeaCard, type FeedIdeaCard, type FeedLane } from './IdeaCard'

type FeedState = 'ok' | 'empty' | 'all_filtered' | 'no_source'

interface FeedResponse {
  state: FeedState
  workspaceId: string
  forDate: string
  filteredCount: number
  lanes: Record<FeedLane, FeedIdeaCard[]>
  message?: string
}

interface FeedBoardProps {
  workspaceId: string
  /** Optional draft handler; defaults to a no-op so the board renders standalone. */
  onDraft?: (card: FeedIdeaCard) => void | Promise<void>
}

const LANE_LABELS: Record<FeedLane, string> = {
  trending: 'Trending',
  local_angle: 'Local angle',
  calendar: 'Calendar / seasonal',
  evergreen: 'Evergreen',
}

const LANE_ORDER: FeedLane[] = ['trending', 'local_angle', 'calendar', 'evergreen']

function emptyLanes(): Record<FeedLane, FeedIdeaCard[]> {
  return { trending: [], local_angle: [], calendar: [], evergreen: [] }
}

export function FeedBoard({ workspaceId, onDraft }: FeedBoardProps) {
  const [data, setData] = useState<FeedResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [draftingId, setDraftingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/feed/${workspaceId}`)
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`)
      const json = (await res.json()) as FeedResponse
      setData(json)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  const handleDraft = useCallback(
    async (card: FeedIdeaCard) => {
      if (!onDraft) return
      setDraftingId(card.id)
      try {
        await onDraft(card)
      } finally {
        setDraftingId(null)
      }
    },
    [onDraft],
  )

  if (loading) return <p className="text-sm text-neutral-500">Loading the daily feed…</p>

  if (error) {
    return (
      <div className="space-y-3">
        <div className="rounded-md border border-[#B8451E]/40 bg-[#B8451E]/5 px-3 py-2 text-sm text-[#B8451E]">{error}</div>
        <button onClick={() => void load()} className="text-sm text-neutral-500 hover:text-neutral-900">
          Retry
        </button>
      </div>
    )
  }

  const lanes = data?.lanes ?? emptyLanes()
  const filteredCount = data?.filteredCount ?? 0
  const state = data?.state ?? 'empty'

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 className="font-[Fraunces,serif] text-xl text-neutral-900">Daily ideas</h2>
          {data?.forDate && <p className="mt-0.5 text-xs text-neutral-500">{data.forDate}</p>}
        </div>
        <button onClick={() => void load()} className="text-sm text-neutral-500 hover:text-neutral-900">
          Refresh
        </button>
      </div>

      {/* Degraded states — shown explicitly, never a silent blank board. */}
      {state === 'no_source' && (
        <DegradedNotice
          title="No source wired yet"
          body={data?.message ?? 'This workspace has no jurisdiction configured, so the ideation feed has no source.'}
        />
      )}
      {state === 'empty' && (
        <DegradedNotice
          title="No ideas for today"
          body={data?.message ?? 'The feed builds daily from clustered sources — check back later.'}
        />
      )}
      {state === 'all_filtered' && (
        <DegradedNotice
          title="All ideas hidden by the compliance pre-screen"
          body={
            data?.message ??
            `All ${filteredCount} idea${filteredCount === 1 ? '' : 's'} for today were hidden by the compliance pre-screen.`
          }
        />
      )}

      {state === 'ok' && (
        <>
          {filteredCount > 0 && (
            <p className="text-xs text-neutral-500">
              {filteredCount} idea{filteredCount === 1 ? '' : 's'} hidden by the compliance pre-screen.
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {LANE_ORDER.map((lane) => (
              <section key={lane} className="space-y-3">
                <header className="flex items-center justify-between border-b border-neutral-200 pb-1.5">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-neutral-700">{LANE_LABELS[lane]}</h3>
                  <span className="text-xs text-neutral-400">{lanes[lane].length}</span>
                </header>
                {lanes[lane].length === 0 ? (
                  <p className="text-xs text-neutral-400">No ideas in this lane.</p>
                ) : (
                  <div className="space-y-3">
                    {lanes[lane].map((card) => (
                      <IdeaCard key={card.id} card={card} onDraft={handleDraft} busy={draftingId === card.id} />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function DegradedNotice({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-md border border-neutral-200 bg-neutral-50 px-4 py-6 text-center">
      <p className="font-[Fraunces,serif] text-base text-neutral-900">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-neutral-500">{body}</p>
    </div>
  )
}
