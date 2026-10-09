'use client'

import { useState } from 'react'

import type { TodayVideoHunt } from '@/lib/editorial/today-view'

/**
 * ENG-1171 — the morning's videos are watched against the brand before they are chosen, so for a
 * few minutes the card has its stories but not yet its videos. This says so, and afterwards says
 * which trending videos were passed over and why — including the case where none fit the brand,
 * which is a valid morning (Andre, 9 Oct: fewer is better than a poor fit).
 */
export function TodayVideoHuntNote({ hunt }: { hunt: TodayVideoHunt }) {
  const [expanded, setExpanded] = useState(false)
  if (!hunt.done) {
    return (
      <p className="rounded-md border border-black/10 bg-muted/40 p-2.5 text-[12px] leading-relaxed text-foreground">
        Finding today’s videos: {hunt.watching > 0 ? `watching ${hunt.watching} trending ${hunt.watching === 1 ? 'video' : 'videos'}` : 'choosing'} to check
        {' '}they fit your brand. They appear here in a few minutes.
      </p>
    )
  }
  if (!hunt.note && hunt.passed.length === 0) return null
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
            <ul className="mt-1.5 space-y-1">
              {hunt.passed.map((video) => (
                <li key={video.postUrl}>
                  <a href={video.postUrl} target="_blank" rel="noreferrer" className="font-semibold underline-offset-2 hover:underline">
                    {video.account.startsWith('@') ? video.account : `@${video.account}`}
                  </a>
                  : <span className="text-muted-foreground">{video.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
