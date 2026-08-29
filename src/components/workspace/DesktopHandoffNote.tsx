'use client'

import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'

/**
 * A note, not a wall (ENG-439 U13, R21).
 *
 * The onboarding wizard is the one surface the product owner put in a third bucket: readable on a
 * phone, WITH a hand-off — not replaced by one. Someone checking how far a client has got should be
 * able to read the board from a phone; only the editing is better at a desk. `DesktopOnly` would
 * take the reading away to protect the writing.
 */
export function DesktopHandoffNote({ children }: { children: React.ReactNode }) {
  const isPhone = useIsPhoneViewport()
  if (!isPhone) return null

  return (
    <div className="mb-4 rounded-lg border border-black/10 bg-muted/40 px-4 py-3 text-[12.5px] leading-snug text-muted-foreground">
      {children}
    </div>
  )
}
