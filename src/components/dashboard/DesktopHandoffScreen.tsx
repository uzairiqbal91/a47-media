'use client'

import { useState } from 'react'
import { Check, Copy, Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface DesktopHandoffScreenProps {
  /** Names the deferred action, e.g. "Story editing needs a bigger screen". */
  title: string
  /** Says plainly what happens next and why. Honest, not apologetic. */
  body: React.ReactNode
  /** Path or URL to the thing being deferred; resolved against the current origin. */
  resumeHref: string
  /** Label for the copy control. Defaults to the generic wording. */
  copyLabel?: string
  /** Optional secondary action — usually "back to the list". */
  footer?: React.ReactNode
}

/**
 * What a phone gets instead of the Story Studio wizard/canvas and the Reels builder
 * (KD3, R14, R15). Both are mouse-shaped surfaces — a drag-and-drop node graph and a
 * fixed rail — and rebuilding either for touch is a separate project. A designed
 * hand-off is honest; a broken canvas is not.
 *
 * The resume action copies a link (KTD14): it needs no new plumbing and it is what
 * people already do to move something between devices.
 */
export function DesktopHandoffScreen({
  title,
  body,
  resumeHref,
  copyLabel = 'Copy link to finish on desktop',
  footer,
}: DesktopHandoffScreenProps) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)

  const handleCopy = async () => {
    const url = new URL(resumeHref, window.location.origin).toString()
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setCopyFailed(false)
      // R15 wants a VISIBLE confirmation. It clears on its own so a second copy
      // reads as a second confirmation rather than a stuck badge.
      setTimeout(() => setCopied(false), 4000)
    } catch {
      // Clipboard access can be refused outright (an insecure context, a locked-down
      // browser). Saying so beats a control that looks like it worked.
      setCopyFailed(true)
    }
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-2 py-10 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
        <Monitor className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
      </div>

      <h2 className="mt-5 font-serif text-xl text-foreground">{title}</h2>
      <div className="mt-2 text-sm text-muted-foreground">{body}</div>

      <Button onClick={handleCopy} className="mt-6 min-h-[44px] w-full">
        {copied ? (
          <>
            <Check className="mr-2 h-4 w-4" aria-hidden="true" /> Link copied
          </>
        ) : (
          <>
            <Copy className="mr-2 h-4 w-4" aria-hidden="true" /> {copyLabel}
          </>
        )}
      </Button>

      {/* `role="status"` so the confirmation reaches a screen reader too, not only
          the button's own label change. */}
      <p role="status" className="mt-2 min-h-[1.25rem] text-xs text-muted-foreground">
        {copied && 'Link copied — open it on a computer to carry on.'}
        {copyFailed && 'Could not reach the clipboard. Copy this page’s address from the browser instead.'}
      </p>

      {footer && <div className="mt-4">{footer}</div>}
    </div>
  )
}
