'use client'

import { useState } from 'react'

import { readUnreportedStories, type UnreportedStoryView } from './today-copy'

/**
 * ENG-606 (U10) — "Breaking on your watch list": stories the client's accounts have and nobody has
 * reported.
 *
 * ─── Why this is a section and not a pick ───
 *
 * U7 made these candidates and handed them to the editorial model. Gate G2 refused every one, in
 * three production runs — including three Deadline exclusives — and the client's card said
 * "Nothing worth posting today". Stating an exception on G2 instead broke the morning outright.
 *
 * So they never go to the model. They are not proposed, not picked, not made, and nothing here can
 * become a piece. That is also why there is no Keep, no Swap and no slot time: a control implies an
 * action, and the only honest action on this list is reading it.
 *
 * ─── ⚠ The subtitle is load-bearing, not decoration ───
 *
 * Andre chose the header "BREAKING ON YOUR WATCH LIST" over the more cautious "Nobody has reported
 * this yet", having seen the objection: *breaking* asserts the story is TRUE, and some of these are
 * rumours that never stand up. The mitigation is that the sentence underneath carries the honesty.
 *
 * So the subtitle renders unconditionally, at every width, and must never be collapsed, truncated
 * or hidden behind the disclosure. A header that appears alone is this component vouching for a
 * rumour it has just said it cannot verify.
 *
 * ─── The link is evidence, never a source ───
 *
 * `postUrl` is an instagram.com or tiktok.com permalink. Every host on `SOCIAL_HOST_SUFFIXES` is
 * refused by `sourcesForCandidate`, so this url cannot become a citation no matter what happens to
 * it downstream — it exists so a human can go and look. `rel="noopener noreferrer"` because it is a
 * third-party link, and the empty-url case renders no anchor at all rather than a dead one.
 */

/** Five visible, the rest one tap away. Andre's call: readable on a busy day, nothing hidden. */
export const UNREPORTED_STORIES_SHOWN = 5

/** `@deadline · 2h ago · 14k likes` — who, when, how big, in that order. */
function storyMeta(story: UnreportedStoryView, now: Date): string {
  const parts = [story.firstBy]
  const ago = relativeAge(story.firstPostedAt, now)
  if (ago) parts.push(ago)
  if (story.topEngagement !== null) parts.push(`${compactCount(story.topEngagement)} likes`)
  return parts.join(' · ')
}

/**
 * `2h ago`. Null when the post carried no time — an unknown age is not "just now".
 *
 * Deliberately coarse. A watch-list post's exact minute is not a fact anyone acts on, and a precise
 * clock beside an unverified rumour reads as more certainty than we have.
 */
export function relativeAge(iso: string | null, now: Date): string | null {
  if (!iso) return null
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return null
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000)
  // A future timestamp is a vendor clock disagreeing with ours, not a post from tomorrow.
  if (minutes < 0) return null
  if (minutes < 60) return `${Math.max(minutes, 1)}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

/** `14200` → `14k`. A watch-list number is an order of magnitude, not an audited figure. */
export function compactCount(value: number): string {
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${Math.round(value / 100) / 10}k`.replace('.0k', 'k')
  return `${Math.round(value / 100_000) / 10}m`.replace('.0m', 'm')
}

export function TodayUnreportedStories({
  context,
  now = new Date(),
  onDismiss,
}: {
  context: unknown
  now?: Date
  /**
   * Records "not this one" and refreshes the card. Optional so the section renders on a historical
   * card, where every other control is gone too — a button that would edit a settled day.
   */
  onDismiss?: (story: UnreportedStoryView) => Promise<void>
}) {
  const [expanded, setExpanded] = useState(false)
  /**
   * Dismissed here, before the server answers.
   *
   * The card polls every 15 seconds and refreshes after the write, so the row would go on its own —
   * but not for a second or two, and a tap that appears to do nothing gets tapped again. Keyed by
   * url rather than index so it survives the list re-ordering underneath it.
   */
  const [dismissing, setDismissing] = useState<Set<string>>(new Set())

  const stories = readUnreportedStories(context).filter((s) => !dismissing.has(s.postUrl))

  // Nothing to say. A heading over an empty list is a section that exists to look busy.
  if (stories.length === 0) return null

  const shown = expanded ? stories : stories.slice(0, UNREPORTED_STORIES_SHOWN)
  const hidden = stories.length - shown.length

  const dismiss = async (story: UnreportedStoryView) => {
    setDismissing((prev) => new Set(prev).add(story.postUrl))
    try {
      await onDismiss?.(story)
    } catch {
      // Put it back. A story that silently vanished on a failed write is worse than one that
      // reappears — the client would believe a decision was recorded that never was.
      setDismissing((prev) => {
        const next = new Set(prev)
        next.delete(story.postUrl)
        return next
      })
    }
  }

  return (
    <section className="mt-6 border-t border-black/10 pt-5" aria-label="Breaking on your watch list">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          Breaking on your watch list
        </h2>
        {/* The TOTAL, not the number drawn. A count that shrinks when five are shown of twenty-four
            is a different claim from the one this section is making. */}
        <span className="shrink-0 text-[11px] font-semibold tabular-nums text-muted-foreground">
          {stories.length}
        </span>
      </div>

      {/* ⚠ Unconditional. See the module docblock — the header alone vouches for a rumour.
          ENG-643: when the web found one of these at an outlet the client does not read, "nobody
          has reported these" would be contradicted two lines down by "Reported by Reuters". */}
      <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
        {shown.some((story) => story.reportedBy)
          ? 'None of the publications I know has these yet. I can’t make them from a site nobody has verified, but you should know they’re happening.'
          : 'Nobody has reported these yet. I can’t make them, but you should know they’re happening.'}
      </p>

      <ul className="mt-3 space-y-3">
        {shown.map((story, index) => (
          // The permalink is unique per post; the index guards the case where a vendor returns the
          // same url twice, which would otherwise give two rows one React key.
          <li key={`${story.postUrl}-${index}`} className="text-[13px] leading-relaxed">
            <p className="text-foreground">{story.title}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
              <span>{storyMeta(story, now)}</span>
              {story.postUrl && (
                <a
                  href={story.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-foreground underline underline-offset-2"
                >
                  Open the post
                </a>
              )}
              {/* ⚠ Dismisses THIS STORY. Not the account — the account keeps being read, and the
                  label says "story" so nobody has to guess which they are giving up. */}
              {onDismiss && story.postUrl && (
                <button
                  type="button"
                  onClick={() => void dismiss(story)}
                  className="min-h-[44px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  Not this story
                </button>
              )}
            </p>
            {/* Agreement is the reason this ranks where it does, so it is said rather than implied.
                One account gets no line: "1 account posted this" reads as a shortfall. */}
            {story.accounts.length > 1 && (
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                {story.accounts.length} of your accounts have this
              </p>
            )}
            {/* ENG-643 — the press has it, but not a publication this newsroom reads, so it cannot
                be made from here. Said, with the link, rather than left looking unreported. */}
            {story.reportedBy && (
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Reported by{' '}
                <a
                  href={story.reportedBy.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-foreground underline underline-offset-2"
                >
                  {story.reportedBy.publisher}
                </a>
                {' '}— not a publication I know, so I cannot make it from there.
              </p>
            )}
          </li>
        ))}
      </ul>

      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-3 inline-flex min-h-[44px] items-center text-[12px] font-semibold text-foreground underline underline-offset-4"
        >
          and {hidden} more
        </button>
      )}
    </section>
  )
}
