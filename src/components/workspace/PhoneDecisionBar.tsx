'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { isStyledVideoContent } from '@/lib/content/agent-media-kinds'
import { reviewAffordances } from './review-affordances'
import type { SaveFirst } from './caption-editor'

/**
 * Approve and Reject, pinned above the tab bar while a piece is open on a phone (ENG-439 U7, R13).
 *
 * ─── Why this is not part of AttentionPanel ───
 *
 * `AttentionPanel` returns `null` for a piece with no attention lines, and it is called from ONE of
 * `DetailBody`'s four format branches — the text one. So on a phone a carousel, a graphic or a
 * video awaiting review offered no decision at all, and an unflagged article offered none either.
 * This renders from the panel's SHELL, outside every format branch, so no format can be missed.
 *
 * It is also the ONLY decision surface on a phone: `AttentionPanel` suppresses its own
 * `Approve as OK` / `Reject` pair below `lg`. Two Approve buttons on one flagged article — one
 * pinned, one scrolled away inside the body, and the inner one 28px against the 44px floor — is
 * worse than either alone, and nothing in the markup says which is the real one.
 *
 * Desktop has its own: `AttentionPanel`'s inline pair on a flagged article, `PieceDecisionRow` on an
 * open carousel (ENG-1009), and the feed card's buttons.
 *
 * ─── Why `fixed`, and not the last flex child it started as ───
 *
 * In flow, the bar's position depended on every ancestor's padding — and the page column carries
 * `mobile-nav-clearance`, whose `+ 1rem` shrank the panel and left the bar hovering a visible strip
 * above the tab bar. `position: fixed` at rung 4 decouples it from that chain entirely, which is
 * what `above-mobile-nav-flush` was written for in the first place; it was declared, documented in
 * the old design notes, asserted in a test, and then never applied to anything.
 */

/**
 * Rung 2 of the mobile floating stack, raised to clear this bar (KTD6).
 *
 * `--toaster-offset-bottom` is declared once on `:root` and consumed by `AppToaster`, which portals
 * to `<body>` — so no stylesheet rule scoped to this component can move it, and "while a bar is
 * present" is runtime state a media query cannot express. The bar therefore sets it while mounted
 * and gives it back on unmount. Without this a refusal toast stacks underneath the bar that caused
 * it, which is exactly the failure the rung system exists to prevent.
 *
 * 5.5rem is the stylesheet's own below-`lg` value; the bar's own height comes from
 * `--phone-decision-bar-h` rather than a second copy of the number.
 */
const RAISED_TOASTER_OFFSET =
  'calc(var(--mobile-tab-bar-h) + var(--safe-bottom) + var(--phone-decision-bar-h) + 5.5rem)'

export function PhoneDecisionBar({
  detail,
  workspaceId,
  approveBlockedReason,
  onApproved,
  onRequestReject,
  saveFirst,
  confirmLeave = () => true,
}: {
  detail: { id: string; reviewStatus: string; regulated?: boolean; content?: unknown }
  /**
   * Required, not read from context: R14's compliance link cannot be built without it, and an
   * optional id would make the link a feature that quietly disappears wherever a caller forgot.
   * Passing it also keeps this component renderable on its own in a test.
   */
  workspaceId: string
  /**
   * Why Approve is not available yet, when the piece itself is otherwise reviewable — today, a
   * video whose playback has not started (U9/R16). Present means blocked, and the string is shown
   * to the viewer, so it has to read as a reason rather than a code.
   */
  approveBlockedReason?: string
  onApproved: () => void
  onRequestReject?: (id: string) => void
  /** ENG-2325 — present while a caption edit is unsaved: saved first, and approved only if that worked. */
  saveFirst?: SaveFirst
  /** ENG-2325 — asks before unsaved edits are left behind by the compliance link. */
  confirmLeave?: () => boolean
}) {
  const isPhone = useIsPhoneViewport()
  const [approving, setApproving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)

  const { awaitingDecision, canApprove, canReject } = reviewAffordances(detail)
  // ENG-1271 — a style-matched video is decided on its own card, which carries its own buttons.
  const visible = isPhone && awaitingDecision && !isStyledVideoContent(detail.content)

  useEffect(() => {
    if (!visible) return
    const root = document.documentElement
    const previous = root.style.getPropertyValue('--toaster-offset-bottom')
    root.style.setProperty('--toaster-offset-bottom', RAISED_TOASTER_OFFSET)
    return () => {
      if (previous) root.style.setProperty('--toaster-offset-bottom', previous)
      else root.style.removeProperty('--toaster-offset-bottom')
    }
  }, [visible])

  /**
   * Publish the bar's REAL height, so the clearance under it is never a guess.
   *
   * `--phone-decision-bar-h`'s static `4.5rem` fits only the plain two-button row. This bar has
   * four taller states — a refusal alert above the buttons, the `approveBlockedReason` line below
   * them (a video whose playback has not started, which is exactly when someone is reading to the
   * bottom of the piece), the regulated two-line branch, and any of those with text wrapped at
   * 320px. A stylesheet cannot measure them, so in every one of those states a fixed number
   * under-reserves and the last lines of the piece sit behind the bar with no way to scroll them
   * out. It also cannot know that the bar grew AFTER layout, which a refusal always does.
   *
   * Both consumers — `.phone-decision-bar-clearance` and the raised toaster offset — read this one
   * variable, so measuring here fixes both at once. The static value stays as the pre-measurement
   * default and as the desktop/SSR value.
   */
  useEffect(() => {
    const el = barRef.current
    if (!visible || !el || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const publish = () => {
      const { height } = el.getBoundingClientRect()
      if (height > 0) root.style.setProperty('--phone-decision-bar-h', `${height}px`)
    }
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(el)
    return () => {
      observer.disconnect()
      // An unconditional handback, which is safe ONLY because one bar exists at a time:
      // `ContentDetailPanel` is its sole renderer and one panel is mounted per route. Two
      // overlapping bars would make this last-writer-wins, and the first to unmount would wipe the
      // height the survivor had published. Refcount it before allowing a second.
      root.style.removeProperty('--phone-decision-bar-h')
    }
  }, [visible])

  // A new piece is a new decision: a refusal about the last one must not survive into it.
  useEffect(() => setRefusal(null), [detail.id])

  if (!visible) return null

  async function approve() {
    setApproving(true)
    setRefusal(null)
    try {
      const saved = saveFirst ? await saveFirst() : null
      if (saved && !saved.ok) {
        setRefusal(saved.message)
        return
      }
      const res = await fetch(`/api/content-feed/${detail.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      })
      if (!res.ok) {
        // R19 — the reason renders HERE, where the piece it is about is still on
        // screen and the on-screen keyboard cannot cover it. A toast is the desktop path: on a
        // phone it auto-dismisses over the very control the viewer is about to press again.
        const data = await res.json().catch(() => ({}))
        setRefusal(data.error || 'Could not approve this piece.')
        return
      }
      onApproved()
    } catch {
      setRefusal('Could not reach the server. Check your connection and try again.')
    } finally {
      setApproving(false)
    }
  }

  return (
    /*
     * No `safe-bottom-inset` here. `above-mobile-nav-flush` already sets `bottom` to
     * `tab-bar-h + safe-bottom`, so this bar sits ON TOP of the tab bar and has no home indicator
     * beneath it — the tab bar is the element flush with the screen edge, and it carries the inset.
     * Adding it here counted the safe area twice: ~34px of dead space inside the bar on a notched
     * iPhone, and a bar taller than its own clearance said it was.
     */
    <div
      ref={barRef}
      className="fixed inset-x-0 z-30 above-mobile-nav-flush border-t border-border bg-card px-4 pb-3 pt-2.5 lg:hidden"
    >
      {refusal && (
        <p role="alert" className="mb-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-snug text-destructive">
          {refusal}
        </p>
      )}

      {detail.regulated ? (
        // R14 — say why, and point at the route that actually decides, rather than showing a
        // control the server would 403.
        <div className="flex flex-col gap-1.5 py-1 text-xs text-muted-foreground">
          <span>Approval for this client happens through the compliance gate.</span>
          <Link
            href={`/dashboard/clients/${workspaceId}/approvals`}
            onClick={(event) => { if (!confirmLeave()) event.preventDefault() }}
            className="inline-flex min-h-[44px] items-center font-semibold text-foreground underline underline-offset-2"
          >
            Open compliance approvals
          </Link>
        </div>
      ) : (
        <>
          <div className="flex gap-2.5">
            {canReject && (
              <button
                type="button"
                onClick={() => onRequestReject?.(detail.id)}
                disabled={approving}
                className="flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-border bg-card type-label-sm text-foreground disabled:opacity-50"
              >
                Reject
              </button>
            )}
            {canApprove && (
              <button
                type="button"
                onClick={approve}
                disabled={approving || Boolean(approveBlockedReason)}
                aria-describedby={approveBlockedReason ? 'approve-blocked-reason' : undefined}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-primary type-label-sm text-primary-foreground disabled:opacity-50"
              >
                {approving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {saveFirst ? 'Save and approve' : 'Approve'}
              </button>
            )}
          </div>
          {approveBlockedReason && (
            // Tied to the control with `aria-describedby`, not merely placed near it: a screen
            // reader landing on a disabled button otherwise hears only "Approve, dimmed".
            <p id="approve-blocked-reason" className="mt-1.5 text-center type-micro text-muted-foreground">
              {approveBlockedReason}
            </p>
          )}
        </>
      )}
    </div>
  )
}
