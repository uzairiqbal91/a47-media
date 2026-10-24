'use client'

import { useState, useTransition } from 'react'
import { abuseWatchPlayLink, type AbuseWatchPlayResult } from '@/app/mission-control/abuse-watch/actions'

/** Asks for a fresh 10-minute private link only when a reviewer presses Play. */
export function AbuseWatchPlay({ kind, id }: { kind: 'video' | 'image'; id: string }) {
  const [isPending, startTransition] = useTransition()
  const [result, setResult] = useState<AbuseWatchPlayResult | null>(null)

  if (result?.ok) {
    return (
      <div className="mt-2 max-w-xs">
        {result.kind === 'video' ? (
          <video className="w-full rounded-md bg-black" src={result.url} controls autoPlay playsInline />
        ) : (
          // A short-lived signed link; next/image would cache it past its expiry.
          // eslint-disable-next-line @next/next/no-img-element
          <img className="w-full rounded-md bg-black object-contain" src={result.url} alt="" />
        )}
        <p className="mt-1 text-[11px] text-muted-foreground">Private link, expires in 10 minutes.</p>
      </div>
    )
  }

  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        disabled={isPending}
        onClick={() => startTransition(async () => setResult(await abuseWatchPlayLink(kind, id)))}
        className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground hover:bg-muted/70 disabled:opacity-50"
      >
        {isPending ? 'Opening…' : kind === 'video' ? 'Play' : 'View'}
      </button>
      {result && !result.ok ? <span className="mt-1 text-[11px] text-destructive">{result.error}</span> : null}
    </span>
  )
}
