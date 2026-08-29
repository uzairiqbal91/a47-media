'use client'

import type { SlopTellsModel } from '@/lib/mission-control/slop-tells'

/**
 * ENG-447 U8 (R17, R19) — AI tells per 1,000 words in the output stored for review.
 *
 * PLACEMENT: the by-the-numbers strip at the bottom, beside the other totals — not above the client
 * grid. The dashboard's documented order exists so an account manager reaches the client list
 * without scrolling past stat cards, and F4's check ("is the number falling?") is one scroll to the
 * strip, which is where they already go for detail.
 *
 * R19 — NOTHING ABOUT INDIVIDUAL PIECES. The per-run record is the only trace of what the filter
 * edited, and it is what staff read when a client complains. A tile that named pieces would turn a
 * background quality metric into a review queue nobody asked for.
 */

const SEAM_LABELS: Record<string, string> = {
  'pipeline-text': 'Articles',
  'pipeline-audio': 'Audio scripts',
  carousel: 'Carousels',
  'graphic-storyboard': 'Graphics',
  'agent-video-script': 'Video scripts',
  'podcast-script': 'Podcasts',
  'story-studio-script': 'Story Studio',
  'reels-voiceover': 'Reels',
}

/** One decimal below 10, none above: "0.4 per 1,000" reads; "0.42" pretends to a precision n≈30 has not got. */
function formatRate(rate: number): string {
  return rate >= 10 ? Math.round(rate).toLocaleString() : rate.toFixed(1)
}

export function SlopTellsTile({ model }: { model: SlopTellsModel }) {
  // `!totals` is checked beside `failed` rather than trusted away with a non-null assertion. The
  // loader only ever produces one without the other, but the failure card is the honest render for
  // "no numbers to show" however that state arose — and an assertion here would turn a loader change
  // into a blank Mission Control instead of a card that says what happened.
  if (model.failed || !model.totals) {
    // Mirrors the dashboard's "Couldn't load clients" card, deliberately. An outage must never
    // render as a clean workspace: zero tells and no data look identical in a headline figure, and
    // this tile's whole job is to be believed when it says zero.
    return (
      <section aria-labelledby="ai-tells-heading" className="rounded-lg border border-border bg-card p-5">
        <h2 id="ai-tells-heading" className="font-display text-sm font-semibold text-foreground">
          AI tells
        </h2>
        <p className="mt-2 max-w-prose text-sm text-muted-foreground">
          Couldn&rsquo;t read the filter records. This is a display problem, not a content one —
          nothing has changed about what shipped.
        </p>
      </section>
    )
  }

  const totals = model.totals
  const since = model.since
    ? `since ${new Date(model.since).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : `last ${model.windowDays} days`

  return (
    <section aria-labelledby="ai-tells-heading">
      <h2 id="ai-tells-heading" className="font-display text-sm font-semibold text-foreground">
        AI tells
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Per 1,000 words in output stored for review, {since}. Live clients only.
      </p>

      {totals.pieces === 0 ? (
        <p className="mt-3 rounded-lg border border-border bg-card p-5 text-sm text-muted-foreground">
          No live pieces yet. A piece appears here once the filter has run on it with the live
          configuration.
        </p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="font-display text-3xl font-bold tabular-nums text-foreground">
                {formatRate(totals.per1000)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">Tells per 1,000 words</div>
            </div>
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="font-display text-3xl font-bold tabular-nums text-foreground">
                {totals.leftIn.toLocaleString()}
              </div>
              {/* Beside the headline rather than inside it, per R17: an unsafe-to-fix tell is still
                  a tell a reader meets, and folding it into the rate would let the number fall
                  while the thing it measures did not. */}
              <div className="mt-1 text-xs text-muted-foreground">Left in, unsafe to fix</div>
            </div>
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="font-display text-3xl font-bold tabular-nums text-foreground">
                {totals.pieces.toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">Pieces filtered</div>
            </div>
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="font-display text-3xl font-bold tabular-nums text-foreground">
                {totals.words.toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">Words measured</div>
            </div>
          </div>

          <ul className="mt-4 rounded-lg border border-border bg-card">
            {totals.bySeam.map((row) => (
              <li
                key={row.seam}
                className="flex items-center gap-4 border-b border-border px-5 py-3 last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {SEAM_LABELS[row.seam] ?? row.seam}
                </span>
                <span className="hidden gap-6 text-xs tabular-nums text-muted-foreground sm:flex">
                  <span className="w-16 text-right">{row.pieces}</span>
                  <span className="w-16 text-right">{row.leftIn}</span>
                </span>
                <span className="w-16 text-right font-display text-sm font-semibold tabular-nums text-foreground">
                  {formatRate(row.per1000)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
