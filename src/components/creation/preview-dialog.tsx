'use client'

/**
 * A47 New Direction · Preview dialog (Figma 26:611 = Preview media 26:599 + Preview panel 26:492), screen 08.
 * Goes to: src/components/creation/preview-dialog.tsx
 * Replaces: src/components/shared/ImagePreviewDialog.tsx + PreviewDialogShell.tsx for the Image studio
 *           on desktop. Built on src/components/ui/dialog (Dialog, DialogPortal, DialogOverlay, DialogTitle,
 *           DialogDescription, DialogClose) + Radix Content directly, as PreviewDialogShell already does:
 *           ui's DialogContent hard-codes its own close button, padding and width.
 * Wired by: src/components/media-library/LibraryImagePreview.tsx (rename, favourite, delete, actions) and
 *           src/components/ai-images/ImageLightbox.tsx (Edit image, Split into layers, edit status → `details`).
 *           Swap its <ImagePreviewDialog> for this; the props map 1:1 (CODE.md › Preview).
 *
 * 952 wide (fits 1024 − 2 × 32), centred over surface/overlay, radius/card, shadow/overlay, clipped.
 *   Media (surface/stage-raised, fills the rest): ← (40, stage) · media 452² (radius/card) · → · "1 of 6".
 *   Panel (356, surface/panel, padding 24 / 16, gap 12):
 *     title (title/md, 2 lines max) + rename, favourite, close (Ghost icon buttons, 40 × 40)
 *     "Image · Completed" (body/sm, muted) · hairline
 *     PROMPT (eyebrow) + field box (body/sm) · SETTINGS (eyebrow) + field box of label/value rows
 *     Create variation (Primary, the one rust button) · Regenerate / Download / Animate in Video (Secondary)
 *     hairline · Edit image / Split into layers (Ghost) · hairline · Delete (Destructive, asks to confirm)
 * A11y: role=dialog, aria-modal, labelled by the title, described by the status line. Radix traps focus.
 *   Focus returns to the card of the item being shown (it can change with ← →): the card carries
 *   data-media-key, the app's existing convention (creation-card.tsx; LibraryImagePreview does the same). ← → step through items unless focus is in a text field.
 * Motion: open = fade + scale .98 → 1, scrim fades, 220 ms ease-out. Close = fade, 200 ms ease.
 *   Reduced motion: fades only. (tailwindcss-animate, already a dependency.)
 *
 * TBC (Fish): Delete confirm. README: "Confirm dialog first (not drawn)". Built as today's app does it
 *   (PreviewDeleteControl): an inline "Delete image?" step in the same spot. Cancel = Ghost, Delete = Destructive.
 * TBC: non-square media. The drawn media is square and cover-cropped; this uses `object-contain` inside the
 *   452 box so people's work is never cropped in the preview.
 * TBC: ← / → at the ends. Drawn always visible; here they're disabled (40%) when there's nothing that way.
 * TBC: the favourite "on" look isn't drawn: filled heart in accent/brand, as today's LibraryImagePreview.
 * TBC: Edit image / Split into layers ship on 30 Sep? (README open question 3). Pass no `toolActions` to hide the row.
 */

import { useEffect, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronLeft, ChevronRight, Heart, Pencil, Trash2, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { a47Button, a47IconButton } from '@/components/creation/button-types'
import { cn } from '@/lib/utils'

export type PreviewAction = {
  label: string
  icon: LucideIcon
  onSelect: () => void
  disabled?: boolean
}

export type PreviewSetting = { label: string; value: string }

/** What the dialog shows. Audio (sound scene, voiceover, music) passes its player through `media`. */
export type PreviewNoun = 'image' | 'video' | 'audio'

const VIEWER_LABEL: Record<PreviewNoun, string> = { image: 'Image viewer', video: 'Video viewer', audio: 'Audio viewer' }

export interface PreviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The item shown. Resets the panel's local state and finds the card to return focus to. */
  itemKey: string
  noun: PreviewNoun
  title: string
  /** "Image · Completed" */
  status: string
  /** Default media: the image. Pass `media` instead for a video / audio player. */
  src?: string | null
  alt?: string
  media?: ReactNode
  /** Shown when there's no src and no media (failed / processing items). */
  mediaFallback?: ReactNode
  /** 0-based index and total, for "1 of 6". */
  index: number
  total: number
  onPrevious?: () => void
  onNext?: () => void
  prompt?: string | null
  settings: PreviewSetting[]
  /** Create variation. */
  primaryAction: PreviewAction
  /** Regenerate, Download, Animate in Video. */
  secondaryActions: PreviewAction[]
  /** Edit image, Split into layers. */
  toolActions?: PreviewAction[]
  favourite: boolean
  onFavouriteChange: (next: boolean) => void
  onRename?: () => void
  /** Replaces the title while renaming (LibraryImagePreview's inline editor). */
  titleContent?: ReactNode
  /** Extra panel content under the actions (ImageLightbox's edit status, layers panel). */
  details?: ReactNode
  error?: string | null
  onDelete: () => Promise<void>
  onEscapeKeyDown?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onEscapeKeyDown']
}

const TEXT_ENTRY =
  "input, textarea, select, video, audio, [contenteditable='true'], [role='slider'], [role='textbox'], [role='combobox'], [role='listbox']"

export function PreviewDialog(props: PreviewDialogProps) {
  const {
    open,
    onOpenChange,
    itemKey,
    noun,
    title,
    status,
    src,
    alt = '',
    media,
    mediaFallback,
    index,
    total,
    onPrevious,
    onNext,
    prompt,
    settings,
    primaryAction,
    secondaryActions,
    toolActions = [],
    favourite,
    onFavouriteChange,
    onRename,
    titleContent,
    details,
    error,
    onDelete,
    onEscapeKeyDown,
  } = props

  // ← → between items (README › States). Ignored while typing (rename field, etc.).
  useEffect(() => {
    if (!open) return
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogOverlay
          className={cn(
            // Portalled to <body>, outside the page's .theme-creator: carry the theme so --overlay resolves
            // (without it `bg-overlay` is transparent and replaces ui/dialog's own bg-black/60).
            'theme-creator theme-a47 bg-overlay',
            'data-[state=open]:[animation-duration:220ms] data-[state=open]:ease-out data-[state=closed]:duration-200 data-[state=closed]:[animation-timing-function:ease]',
          )}
        />
        <DialogPrimitive.Content
          aria-modal="true"
          onEscapeKeyDown={onEscapeKeyDown}
          onCloseAutoFocus={(event) => {
            const card = document.querySelector<HTMLElement>(`[data-media-key="${CSS.escape(itemKey)}"]`)
            if (card) {
              event.preventDefault()
              card.focus()
            }
          }}
          className={cn(
            // Centred with inset + auto margins, not translate: the enter keyframes own `transform`.
            'theme-creator theme-a47 fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-4rem)] w-[min(952px,calc(100vw-4rem))] overflow-hidden rounded-card bg-card shadow-overlay outline-none',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:[animation-duration:220ms] data-[state=open]:ease-out',
            'motion-safe:data-[state=open]:zoom-in-[.98]',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-200 data-[state=closed]:[animation-timing-function:ease]',
          )}
        >
          {/* ── Media ── */}
          <div role="group" aria-label={VIEWER_LABEL[noun]} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-6 bg-stage-card px-4 py-6">
            <div className="flex w-full items-center justify-center gap-4">
              <Button
                type="button"
                size="icon"
                aria-label="Previous"
                disabled={!onPrevious}
                onClick={onPrevious}
                className={a47IconButton({ style: 'stage' })}
              >
                <ChevronLeft strokeWidth={1.75} aria-hidden="true" />
              </Button>
              <div className="relative flex aspect-square w-full min-w-0 max-w-[452px] items-center justify-center overflow-hidden rounded-card">
                {media ??
                  (src ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={src} alt={alt} decoding="async" className="size-full object-contain" />
                  ) : (
                    mediaFallback
                  ))}
              </div>
              <Button
                type="button"
                size="icon"
                aria-label="Next"
                disabled={!onNext}
                onClick={onNext}
                className={a47IconButton({ style: 'stage' })}
              >
                <ChevronRight strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </div>
            <p aria-live="polite" className="type-body-sm text-stage-muted">
              {index + 1} of {total}
            </p>
          </div>

          {/* ── Panel ── */}
          <div className="flex w-[356px] shrink-0 flex-col gap-3 overflow-y-auto bg-card px-4 py-6">
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                {titleContent ? (
                  <>
                    <DialogTitle className="sr-only">{title}</DialogTitle>
                    {titleContent}
                  </>
                ) : (
                  <DialogTitle className="type-title-md line-clamp-2 text-foreground">{title}</DialogTitle>
                )}
              </div>
              {onRename && (
                <Button type="button" size="icon" aria-label="Rename" onClick={onRename} className={a47IconButton({ style: 'ghost' })}>
                  <Pencil strokeWidth={1.75} aria-hidden="true" />
                </Button>
              )}
              <Button
                type="button"
                size="icon"
                aria-label="Favourite"
                aria-pressed={favourite}
                onClick={() => onFavouriteChange(!favourite)}
                className={cn(a47IconButton({ style: 'ghost' }), favourite && 'text-primary hover:text-primary')}
              >
                <Heart strokeWidth={1.75} aria-hidden="true" className={cn(favourite && 'fill-current')} />
              </Button>
              <DialogClose asChild>
                <Button type="button" size="icon" aria-label="Close" className={a47IconButton({ style: 'ghost' })}>
                  <X strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </DialogClose>
            </div>

            <DialogDescription className="type-body-sm text-muted-foreground">{status}</DialogDescription>
            <PanelDivider />

            {prompt && (
              <section className="flex flex-col gap-2">
                <h3 className="type-eyebrow text-muted-foreground">Prompt</h3>
                <p className="type-body-sm whitespace-pre-wrap break-words rounded-control bg-muted p-3 text-foreground">{prompt}</p>
              </section>
            )}

            {settings.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="type-eyebrow text-muted-foreground">Settings</h3>
                <dl className="type-body-sm flex flex-col gap-2 rounded-control bg-muted p-3">
                  {settings.map((row) => (
                    <div key={row.label} className="flex items-start justify-between gap-3">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="text-right text-foreground">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <div className="flex flex-col gap-2">
              <Button type="button" disabled={primaryAction.disabled} onClick={primaryAction.onSelect} className={cn(a47Button({ type: 'primary' }), 'w-full')}>
                <primaryAction.icon strokeWidth={1.75} aria-hidden="true" />
                {primaryAction.label}
              </Button>
              {secondaryActions.map((action) => (
                <Button
                  key={action.label}
                  type="button"
                  disabled={action.disabled}
                  onClick={action.onSelect}
                  className={cn(a47Button({ type: 'secondary' }), 'w-full')}
                >
                  <action.icon strokeWidth={1.75} aria-hidden="true" />
                  {action.label}
                </Button>
              ))}
            </div>

            {details}

            {error && (
              <p role="alert" className="type-body-sm text-destructive">
                {error}
              </p>
            )}

            {toolActions.length > 0 && (
              <>
                <PanelDivider />
                <div className="flex items-start justify-between">
                  {toolActions.map((action) => (
                    <ToolButton key={action.label} action={action} />
                  ))}
                </div>
              </>
            )}

            <PanelDivider />
            <DeleteControl key={itemKey} noun={noun} onDelete={onDelete} />
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}

function PanelDivider() {
  return <div aria-hidden="true" className="h-px w-full shrink-0 bg-border" />
}

/** Edit image / Split into layers: Button › Ghost. */
function ToolButton({ action }: { action: PreviewAction }) {
  return (
    <Button type="button" disabled={action.disabled} onClick={action.onSelect} className={a47Button({ type: 'ghost' })}>
      <action.icon strokeWidth={1.75} aria-hidden="true" />
      {action.label}
    </Button>
  )
}

/** Same flow as PreviewDeleteControl (shared/PreviewDialogShell.tsx): ask, then delete; errors stay in the panel.
 *  Keyed by item, so moving ← → resets it. */
function DeleteControl({ noun, onDelete }: { noun: PreviewNoun; onDelete: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const confirm = async () => {
    if (deleting) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await onDelete()
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : `Could not delete ${noun}.`)
      setConfirming(false)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {deleteError && (
        <p role="alert" className="type-body-sm text-destructive">
          {deleteError}
        </p>
      )}
      {confirming ? (
        <div className="flex items-center justify-between gap-2">
          <p className="type-label-md text-destructive">Delete {noun}?</p>
          <div className="flex items-center gap-1">
            <Button type="button" disabled={deleting} onClick={() => setConfirming(false)} className={a47Button({ type: 'ghost' })}>
              Cancel
            </Button>
            <Button type="button" disabled={deleting} onClick={() => void confirm()} className={a47Button({ type: 'destructive' })}>
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" onClick={() => setConfirming(true)} className={cn(a47Button({ type: 'destructive' }), 'w-full')}>
          <Trash2 strokeWidth={1.75} aria-hidden="true" />
          Delete
        </Button>
      )}
    </div>
  )
}
