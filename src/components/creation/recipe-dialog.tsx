'use client'

/**
 * A47 New Direction · Recipe dialog. ENG-1064, ENG-1046.
 * Design: the example dialog on the UGC template options page (Option A, Fish, 5 Oct).
 *
 * RecipeDialogFrame is the one dialog frame for New Direction media (Fish, 6 Oct: "it should all follow this
 * style"): recipes (RecipeDialog below) and the Image / Video / Audio previews (creation/preview-dialog.tsx).
 *   Full screen. The media sits centred on the left, over a blurred, darkened copy of its own poster.
 *   The panel (400, surface/stage-raised) sits on the right, lifted off the media by a soft shadow, no
 *   outline (Fish, 6 Oct). Below lg the two stack: media on top (capped at 55dvh), panel underneath.
 *   Close: the cross alone, top right of the media side, with a quarter turn on hover / focus
 *   (none with reduced motion). A soft shadow keeps it legible on any poster.
 *   ← → (stage icon buttons) sit on the media's sides when there is more than one item; the arrow keys
 *   step too, unless focus is in a text field or a player.
 * `panelTone="light"` keeps a light panel on the same frame (the legacy previews and the Seedream editor).
 * Radix: focus is trapped, Esc closes, focus returns to the card (`returnFocus`) when there is one.
 * It opens with focus on the close button, so no ring lands on the player.
 */

import { useEffect, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { RecipePanel, type RecipePanelProps } from '@/components/creation/recipe-panel'
import { cn } from '@/lib/utils'

const TEXT_ENTRY =
  "input, textarea, select, video, audio, [contenteditable='true'], [role='slider'], [role='textbox'], [role='combobox'], [role='listbox']"

export interface RecipeDialogFrameProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The clip, image or audio player. */
  media: ReactNode
  /** Poster or image used for the blurred backdrop. Optional. */
  backdropSrc?: string | null
  /** "Video viewer" */
  mediaLabel?: string
  /** Under the media: "1 of 6". */
  mediaFooter?: ReactNode
  onPrevious?: () => void
  onNext?: () => void
  previousLabel?: string
  nextLabel?: string
  /** The card to focus when the dialog closes (looked up at close time, in the browser). */
  returnFocus?: () => HTMLElement | null
  onEscapeKeyDown?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onEscapeKeyDown']
  /** Runs first on close; if it prevents default, `returnFocus` is skipped. */
  onCloseAutoFocus?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onCloseAutoFocus']
  /** "Close", or "Close video preview". */
  closeLabel?: string
  /**
   * Phone: keep the panel's footer on screen and scroll the panel body.
   * Desktop already does this. Other dialogs keep the full-page scroll.
   */
  pinPanelActions?: boolean
  /** A selector inside the dialog to focus on open instead of the close button (falls back to it). */
  initialFocus?: string
  /**
   * The panel surface. `stage` (default) is the dark recipe / preview panel. `light` keeps a light-token
   * panel on the same frame: the legacy image / video previews and the Seedream editor, which moved here
   * from `shared/PreviewDialogShell` (design system Phase 3, Dialog step two) and go in Phase 6.
   */
  panelTone?: 'stage' | 'light'
  /** Names the panel landmark ("Video details"). */
  panelLabel?: string
  /** The panel. It renders DialogTitle and DialogDescription. */
  children: ReactNode
}

export function RecipeDialogFrame({
  open, onOpenChange, media, backdropSrc, mediaLabel = 'Example', mediaFooter, onPrevious, onNext,
  previousLabel = 'Previous', nextLabel = 'Next', returnFocus, onEscapeKeyDown, onCloseAutoFocus, closeLabel = 'Close', pinPanelActions = false, initialFocus, panelTone = 'stage', panelLabel, children,
}: RecipeDialogFrameProps) {
  // ← → between items. Ignored while typing (rename field) or using a player.
  useEffect(() => {
    if (!open || (!onPrevious && !onNext)) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.target instanceof Element && event.target.closest(TEXT_ENTRY)) return
      if (event.key === 'ArrowLeft' && onPrevious) {
        event.preventDefault()
        onPrevious()
      }
      if (event.key === 'ArrowRight' && onNext) {
        event.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onPrevious, onNext])

  const stepping = Boolean(onPrevious || onNext)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogPrimitive.Content
          aria-modal="true"
          onEscapeKeyDown={onEscapeKeyDown}
          onOpenAutoFocus={(event) => {
            // Start on the close button, not the player: no focus ring on the clip, Esc / Enter close.
            // `initialFocus` overrides it (ENG-1312: audio opens on Play, so one Enter or Space plays).
            const root = event.target as HTMLElement | null
            const target = (initialFocus && root?.querySelector<HTMLElement>(initialFocus)) || root?.querySelector<HTMLElement>('[data-recipe-close]')
            if (target) {
              event.preventDefault()
              target.focus()
            }
          }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event)
            if (event.defaultPrevented) return
            const card = returnFocus?.()
            if (card) {
              event.preventDefault()
              card.focus()
            }
          }}
          className={cn(
            'theme-creator theme-a47 fixed inset-0 z-50 flex flex-col bg-stage-deep text-stage-foreground outline-none lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:overflow-hidden',
            pinPanelActions ? 'h-dvh overflow-hidden' : 'overflow-y-auto',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:[animation-duration:220ms] data-[state=open]:ease-out',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-200',
          )}
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-0 overflow-hidden lg:fixed">
            {backdropSrc && (
              <div
                className="absolute -inset-[10%] scale-110 bg-cover bg-center opacity-55 blur-[48px] saturate-[1.1]"
                style={{ backgroundImage: `url("${backdropSrc}")` }}
              />
            )}
            <div className="absolute inset-0 bg-[rgba(10,10,10,0.55)]" />
          </div>

          <div role="group" aria-label={mediaLabel} className={cn('relative flex min-w-0 flex-col items-center justify-center gap-4 px-4 pb-6 pt-16 lg:h-dvh lg:max-h-none lg:overflow-visible lg:px-[72px] lg:py-8', pinPanelActions ? 'max-h-[42dvh] min-h-0 shrink-0 overflow-hidden' : 'min-h-[40dvh]')}>
            <div className="flex min-h-0 w-full flex-1 items-center justify-center max-lg:max-h-[55dvh] [&>*]:max-h-full [&>*]:max-w-full">
              {media}
            </div>
            {mediaFooter && <div aria-live="polite" className="type-body-sm shrink-0 text-stage-muted">{mediaFooter}</div>}
            {stepping && (
              <>
                <Button
                  type="button"
                  size="icon"
                  aria-label={previousLabel}
                  disabled={!onPrevious}
                  onClick={onPrevious}
                  kind="icon-stage" className={cn('absolute left-3 top-1/2 -translate-y-1/2 lg:left-4')}
                >
                  <ChevronLeft strokeWidth={1.75} aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  aria-label={nextLabel}
                  disabled={!onNext}
                  onClick={onNext}
                  kind="icon-stage" className={cn('absolute right-3 top-1/2 -translate-y-1/2 lg:right-4')}
                >
                  <ChevronRight strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </>
            )}
            <DialogPrimitive.Close
              data-recipe-close
              aria-label={closeLabel}
              className="group absolute right-3 top-3 grid size-10 place-items-center rounded-control text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent lg:right-5 lg:top-5"
            >
              <X
                strokeWidth={1.75}
                aria-hidden="true"
                className="size-6 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)] motion-safe:transition-transform motion-safe:[transition-duration:240ms] motion-safe:[transition-timing-function:cubic-bezier(.2,.8,.2,1)] motion-safe:group-hover:rotate-90 motion-safe:group-focus-visible:rotate-90 motion-safe:group-active:rotate-90 motion-safe:group-active:scale-90"
              />
            </DialogPrimitive.Close>
          </div>

          <aside aria-label={panelLabel} className={cn('relative flex flex-col shadow-[0_-16px_40px_-8px_rgba(0,0,0,0.55)] lg:h-dvh lg:min-h-0 lg:shrink lg:shadow-[-24px_0_56px_-8px_rgba(0,0,0,0.6)]', panelTone === 'light' ? 'bg-card text-foreground' : 'bg-stage-card', pinPanelActions ? 'min-h-0 flex-1 overflow-hidden' : 'shrink-0')}>
            {children}
          </aside>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}

export interface RecipeDialogProps extends Omit<RecipePanelProps, 'tone' | 'titleAs' | 'descriptionAs'> {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The clip, image or audio player. */
  media: ReactNode
  /** Poster or image used for the blurred backdrop. Optional. */
  backdropSrc?: string | null
  /** "Video viewer" */
  mediaLabel?: string
  /** The card to focus when the dialog closes (looked up at close time, in the browser). */
  returnFocus?: () => HTMLElement | null
}

export function RecipeDialog({ open, onOpenChange, media, backdropSrc, mediaLabel = 'Example', returnFocus, description, ...panel }: RecipeDialogProps) {
  return (
    <RecipeDialogFrame open={open} onOpenChange={onOpenChange} media={media} backdropSrc={backdropSrc} mediaLabel={mediaLabel} returnFocus={returnFocus}>
      <RecipePanel
        {...panel}
        tone="stage"
        titleAs={DialogTitle}
        description={description}
        descriptionAs={description ? DialogDescription : undefined}
      />
      {!description && <DialogDescription className="sr-only">Prompt, settings and how to use this recipe.</DialogDescription>}
    </RecipeDialogFrame>
  )
}
