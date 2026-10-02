'use client'

import { useMemo, useState } from 'react'

import {
  feedStoriesLabel,
  readAudienceLine,
  readCandidateLine,
  readPickShortfallLine,
  readFeedsRead,
  readScanLines,
  readUnsearched,
} from './today-copy'

/**
 * ENG-556 (ENG-553 U3) — "What we looked at this morning".
 *
 * ─── Why this exists ───
 *
 * Andre, after two days of live cards: *"I noticed that there wasn't any research done on the
 * social media Instagram posts. What's the reason for this?"*
 *
 * He had to ask. That is the bug. The answer existed — Instagram was measured on 2026-09-03 and
 * marked unreadable because its posts are images and video behind a login — but it lived in a code
 * comment, and the card showed only what the run DID, never what it decided not to do.
 *
 * Three of the seven complaints in that round were "why did it do that?", and every answer was
 * already in the system. This block is the difference between a client trusting the card and a
 * client asking Andre.
 *
 * ─── Collapsed, and always present ───
 *
 * Always rendered, so a client knows the record exists; collapsed, because it is the reasoning
 * BEHIND the day rather than the day. The same treatment the passed-over caveat gets, for the same
 * reason: a thing shown only when it looks bad reads as an apology.
 *
 * ─── Reads the PLAN, not the routine ───
 *
 * Every line comes from `daily_plans.context`, recorded by the run itself. A client who edits their
 * feeds at lunchtime must not find that this morning's card has started explaining this morning's
 * picks with this afternoon's settings.
 */
export function TodayResearchReceipt({ context, pickCount }: { context: unknown; pickCount: number }) {
  const [open, setOpen] = useState(false)

  // Memoised on `context`: the parent polls every 15 seconds AND re-renders on every keystroke in
  // the pause-reason box, and these four walk the raw jsonb whether or not the block is open.
  const { feeds, scans, unsearched, candidateLine, audienceLine, shortfallLine } = useMemo(
    () => ({
      feeds: readFeedsRead(context),
      scans: readScanLines(context),
      unsearched: readUnsearched(context),
      candidateLine: readCandidateLine(context),
      audienceLine: readAudienceLine(context),
      shortfallLine: readPickShortfallLine(context, pickCount),
    }),
    [context, pickCount],
  )

  // A plan written before this shipped carries none of these keys. Nothing to account for is not
  // an empty state worth a heading — it is a card that predates the receipt.
  if (feeds.length === 0 && scans.length === 0 && unsearched.length === 0 && !candidateLine) {
    return null
  }

  return (
    <section className="mt-5" aria-label="What we looked at this morning">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex min-h-[44px] items-center text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground underline underline-offset-4"
      >
        What we looked at this morning
      </button>

      {open && (
        <div className="mt-2 space-y-3 rounded-lg border border-black/10 bg-background p-3">
          {audienceLine && (
            <p className="text-[12px] leading-relaxed text-muted-foreground">{audienceLine}</p>
          )}

          {candidateLine && (
            <p className="text-[12px] leading-relaxed text-muted-foreground">{candidateLine}</p>
          )}

          {shortfallLine && (
            <p className="text-[12px] leading-relaxed text-muted-foreground">{shortfallLine}</p>
          )}

          {feeds.length > 0 && (
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">
                Publications read
              </h3>
              <ul className="mt-1 space-y-0.5">
                {feeds.map((feed) => (
                  <li
                    // `slug`, not `name`: `workspace_feed_sources` is unique on the URL only, and
                    // the name is typed by the client — two "Gulf News" rows gave two identical
                    // React keys and could paint one feed's count beside the other's name.
                    key={feed.slug}
                    className="flex items-baseline justify-between gap-3 text-[12px] text-muted-foreground"
                  >
                    <span className="min-w-0 flex-1 truncate text-foreground">{feed.name}</span>
                    {/* A zero is the point of this list, not an omission from it: it is what tells
                        "the news was quiet" from "this feed gave us nothing". But a feed whose last
                        fetch FAILED gave us nothing for our own reasons, and calling that "nothing
                        new" tells the client their paper had a quiet day. */}
                    <span className="shrink-0 tabular-nums">
                      {feed.unreadable
                        ? 'could not be read'
                        : feed.articles === 0
                          ? 'nothing new'
                          : feedStoriesLabel(feed)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {scans.length > 0 && (
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">
                Trending scans
              </h3>
              <ul className="mt-1 space-y-0.5">
                {scans.map((line, index) => (
                  // Index, because two routines can produce the same sentence for two platforms.
                  <li key={index} className="text-[12px] leading-relaxed text-muted-foreground">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {unsearched.length > 0 && (
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">
                Not searched
              </h3>
              <ul className="mt-1 space-y-1.5">
                {unsearched.map((entry) => (
                  <li key={entry.label} className="text-[12px] leading-relaxed text-muted-foreground">
                    <span className="font-semibold text-foreground">{entry.label}:</span>{' '}
                    {entry.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
