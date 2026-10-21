'use client'

import { useState } from 'react'

import type { TodayVideoHunt } from '@/lib/editorial/today-view'

/**
 * ENG-1171 — the morning's videos are watched against the brand before they are chosen, so for a
 * few minutes the card has its stories but not yet its videos. This says so, and afterwards says
 * which trending videos were passed over and why — including the case where none fit the brand,
 * which is a valid morning (Andre, 9 Oct: fewer is better than a poor fit).
 *
 * ENG-1503 (Amna, 20 Oct: "use this for the reel", asked twice) — a passed-over clip the hunt watched
 * can be made into the day's video from here, when there is exactly one video story to make it into.
 */
export function TodayVideoHuntNote({
  hunt,
  onUseForReel,
}: {
  hunt: TodayVideoHunt
  onUseForReel?: (candidateId: string) => Promise<{ ok: boolean; error?: string }>
}) {
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [used, setUsed] = useState<string | null>(null)
  if (!hunt.done) {
    return (
      <p className="rounded-md border border-black/10 bg-muted/40 p-2.5 text-[12px] leading-relaxed text-foreground">
        Finding today’s videos: {hunt.watching > 0 ? `watching ${hunt.watching} trending ${hunt.watching === 1 ? 'video' : 'videos'}` : 'choosing'} to check
        {' '}they fit your brand. They appear here in a few minutes.
      </p>
    )
  }
  if (!hunt.note && hunt.passed.length === 0) return null
  const clipFor = (postUrl: string) => hunt.clips?.find((clip) => clip.postUrl === postUrl)
  const use = async (candidateId: string) => {
    if (!onUseForReel) return
    setBusy(candidateId)
    setError(null)
    const result = await onUseForReel(candidateId)
    setBusy(null)
    if (result.ok) setUsed(candidateId)
    else setError(result.error || 'That did not go through.')
  }
  return (
    <div className="rounded-md border border-black/10 bg-muted/40 p-2.5 text-[12px] leading-relaxed text-foreground">
      {hunt.note && <p>{hunt.note}</p>}
      {hunt.passed.length > 0 && (
        <>
          <button
            type="button"
            className="mt-1 text-[12px] font-semibold text-foreground underline-offset-2 hover:underline"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? 'Hide' : 'Show'} the {hunt.passed.length} trending {hunt.passed.length === 1 ? 'video' : 'videos'} passed over
          </button>
          {expanded && (
            <ul className="mt-1.5 space-y-1.5">
              {hunt.passed.map((video) => {
                const clip = onUseForReel ? clipFor(video.postUrl) : undefined
                return (
                  <li key={video.postUrl}>
                    <a href={video.postUrl} target="_blank" rel="noreferrer" className="font-semibold underline-offset-2 hover:underline">
                      {video.account.startsWith('@') ? video.account : `@${video.account}`}
                    </a>
                    : <span className="text-muted-foreground">{video.reason}</span>
                    {clip && (
                      used === clip.candidateId
                        ? <span className="ml-1.5 font-semibold">Making the video from it.</span>
                        : (
                          <button
                            type="button"
                            disabled={busy !== null || used !== null}
                            onClick={() => void use(clip.candidateId)}
                            className="ml-1.5 min-h-[32px] rounded-md border border-black/15 bg-card px-2 text-[11.5px] font-semibold disabled:opacity-50"
                          >
                            {busy === clip.candidateId ? 'Starting…' : 'Use this for the reel'}
                          </button>
                        )
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {error && <p role="alert" className="mt-1.5 rounded-md border border-red-500/30 bg-red-500/5 p-2 text-[11.5px] text-red-700">{error}</p>}
        </>
      )}
    </div>
  )
}
