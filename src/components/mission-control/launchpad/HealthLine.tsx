'use client'

import { cn } from '@/lib/utils'

/**
 * "3 live clients · 12 need you · 1,204 pieces produced" — the five-second health check.
 *
 * ─── The three states of the middle segment, and why they are three ───
 *
 * `0` and `couldn't count` are NOT the same answer, and until ENG-436 the page could not tell them
 * apart: a failed count contributed zero and rendered as "nothing needs you". That is the most
 * reassuring sentence on the page, produced by an outage. So:
 *
 *   M > 0    → rust, and a link that opens the Needs you fold
 *   M === 0  → muted, no link. There is nothing to open.
 *   partial  → muted "can't count what needs you", and STILL a link — whatever did load is worth
 *              seeing, and the fold says so itself.
 *
 * This is the one rust thing on the page (DESIGN.md §1.2). The Add client button is ink for exactly
 * that reason: if two things on a screen are rust, one of them is wrong.
 */
/**
 * This line sits inline in a sentence, so the tap target has to be built rather than inherited: a
 * 16px-tall run of underlined text is not something a thumb can hit (R20 / DESIGN.md §14). It is
 * the page's PRIMARY call to action — the one route from "12 need you" to the work — which makes it
 * the last control on the page that should be hard to press.
 */
const TAP_TARGET =
  'inline-flex min-h-[44px] items-center underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:text-foreground'

export function HealthLine({
  liveClients,
  needsYou,
  partial,
  produced,
  onOpenNeedsYou,
}: {
  liveClients: number
  /**
   * The TRUE total, before the per-lane cap — not the loaded list's length.
   *
   * It counts EVERY client's stuck items, test workspaces included, while the two numbers beside it
   * count live clients only. That asymmetry is deliberate (Andre, 2026-08-28): a failed run on a
   * sandbox is still a person's problem, the Needs you fold below already groups test clients last
   * so they are identifiable, and splitting the count would cost a second set of counted queries on
   * every page load. If you are here because the numbers look inconsistent — they are, on purpose.
   */
  needsYou: number
  partial: boolean
  produced: number
  onOpenNeedsYou: () => void
}) {
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

  return (
    <p className="font-sans text-sm text-muted-foreground">
      <span className="tabular-nums text-foreground">{liveClients.toLocaleString()}</span>{' '}
      {plural(liveClients, 'live client', 'live clients')}
      <span aria-hidden="true"> · </span>
      {partial ? (
        <button
          type="button"
          onClick={onOpenNeedsYou}
          className={TAP_TARGET}
        >
          can&rsquo;t count what needs you
        </button>
      ) : needsYou > 0 ? (
        <button
          type="button"
          onClick={onOpenNeedsYou}
          className={cn(TAP_TARGET, 'font-medium text-primary hover:text-primary/80 focus-visible:text-primary/80')}
        >
          <span className="tabular-nums">{needsYou.toLocaleString()}</span> need you
        </button>
      ) : (
        <span>nothing needs you</span>
      )}
      <span aria-hidden="true"> · </span>
      <span className="tabular-nums text-foreground">{produced.toLocaleString()}</span>{' '}
      {plural(produced, 'piece produced', 'pieces produced')}
    </p>
  )
}
