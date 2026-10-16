'use client'

/**
 * A47 New Direction · Preview dialog for a creation (Image, Video, Audio). ENG-1046, ENG-1064.
 * Goes to: src/components/creation/preview-dialog.tsx
 * Wired by: ai-images/ImageLightbox.tsx (Image Studio), media-library/NewDirectionMediaPreview.tsx (Library
 *   images + audio) and shared/VideoPreviewDialog.tsx (Video Studio "Creations" + Library video, New Direction).
 *
 * Same frame as the recipe dialog (RecipeDialogFrame, Fish 6 Oct: "it should all follow this style"):
 *   full screen, the media over a blurred copy of itself, ← → on its sides, "1 of 6" under it, the bare close
 *   cross top right. Panel (400, surface/stage-raised, padding 28 / 24, no outlines):
 *     title (heading/md, Fraunces, 2 lines max) + rename, favourite (ghost stage icon buttons)
 *     status ("Image · Completed", body/sm, muted)
 *     Prompt + Settings: the shared recipe pieces, stage tone (prompt box with copy and See more, chips)
 *     `extra` (negative prompt, references), then the actions: one rust Primary, Secondaries as soft fills
 *     `details` (edit status, notes) · tool row (Edit image) · Delete (asks to confirm)
 * Earlier this was a 952 light card (Figma 26:611). Shi Wei's ENG-1046: it read as the old orange look next
 *   to the new recipe dialogs, so it moved to the dark frame.
 * A11y: role=dialog, aria-modal, labelled by the title, described by the status line. Radix traps focus and
 *   opens on the close button. Focus returns to the card of the item shown (data-media-key, the app's
 *   convention), unless the caller passes `returnFocus`.
 * Delete on the dark panel uses a lighter red than status/destructive (#B42318 is 2.6:1 on #141414).
 *   TBC (Fish): the on-stage destructive colour.
 */

import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import type * as DialogPrimitive from '@radix-ui/react-dialog'
import { Heart, Pencil, Trash2, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { a47Button, a47IconButton } from '@/components/creation/button-types'
import { RecipeDialogFrame } from '@/components/creation/recipe-dialog'
import { RECIPE_STAGE_SECONDARY, RecipePrompt, RecipeSettings } from '@/components/creation/recipe-panel'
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
  /** Image for the blurred backdrop. Defaults to `src`. */
  backdropSrc?: string | null
  /** 0-based index and total, for "1 of 6". Leave out when there's no list. */
  index?: number
  total?: number
  onPrevious?: () => void
  onNext?: () => void
  prompt?: string | null
  /** "Prompt" by default; voiceovers say "Script". */
  promptLabel?: string
  settings: PreviewSetting[]
  /** Create variation, Download. Left out when nothing fits (a failed video shows Try again instead). */
  primaryAction?: PreviewAction | null
  /** Regenerate, Download, Animate in Video. */
  secondaryActions: PreviewAction[]
  /** Edit image. Split into layers is hidden on the B2C image page (ENG-908). */
  toolActions?: PreviewAction[]
  favourite: boolean
  onFavouriteChange: (next: boolean) => void
  onRename?: () => void
  /** Replaces the title while renaming (LibraryImagePreview's inline editor). */
  titleContent?: ReactNode
  /** Panel content between Settings and the actions (negative prompt, references). */
  extra?: ReactNode
  /** Extra panel content under the actions (ImageLightbox's edit status, a promote note). */
  details?: ReactNode
  error?: string | null
  /** Leave out to hide Delete (a video that is still generating). */
  onDelete?: () => Promise<void>
  onEscapeKeyDown?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onEscapeKeyDown']
  /** Focus this on open instead of the close button, e.g. the audio Play button. */
  initialFocus?: string
  /** Overrides the data-media-key lookup for where focus goes on close. */
  returnFocus?: () => HTMLElement | null
  /** Radix's own close-focus handler, for callers that already have one (VideoPreviewDialog). */
  onCloseAutoFocus?: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onCloseAutoFocus']
  previousLabel?: string
  nextLabel?: string
}

/** Text and red for Delete on the dark panel (see the header note). */
const STAGE_DESTRUCTIVE = 'text-[#F97066] hover:text-[#F97066] hover-fine:bg-stage-control'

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
    backdropSrc,
    index,
    total,
    onPrevious,
    onNext,
    prompt,
    promptLabel = 'Prompt',
    settings,
    primaryAction,
    secondaryActions,
    toolActions = [],
    favourite,
    onFavouriteChange,
    onRename,
    titleContent,
    extra,
    details,
    error,
    onDelete,
    onEscapeKeyDown,
    initialFocus,
    returnFocus,
    onCloseAutoFocus,
    previousLabel,
    nextLabel,
  } = props

  const showCount = typeof index === 'number' && typeof total === 'number' && total > 1

  return (
    <RecipeDialogFrame
      open={open}
      onOpenChange={onOpenChange}
      mediaLabel={VIEWER_LABEL[noun]}
      backdropSrc={backdropSrc === undefined ? src : backdropSrc}
      onPrevious={onPrevious}
      onNext={onNext}
      previousLabel={previousLabel}
      nextLabel={nextLabel}
      onEscapeKeyDown={onEscapeKeyDown}
      initialFocus={initialFocus}
      onCloseAutoFocus={onCloseAutoFocus}
      returnFocus={returnFocus ?? (() => document.querySelector<HTMLElement>(`[data-media-key="${CSS.escape(itemKey)}"]`))}
      mediaFooter={showCount ? `${index + 1} of ${total}` : undefined}
      media={
        media ??
        (src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={alt} decoding="async" className="max-h-full max-w-full rounded-card object-contain" />
        ) : (
          <div className="grid aspect-square w-full max-w-[452px] place-items-center overflow-hidden rounded-card bg-stage-card">{mediaFallback}</div>
        ))
      }
    >
      <div className="flex flex-col gap-6 px-6 pb-6 pt-7 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
        <header className="flex flex-col gap-2">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              {titleContent ? (
                <>
                  <DialogTitle className="sr-only">{title}</DialogTitle>
                  {titleContent}
                </>
              ) : (
                <DialogTitle className="type-heading-md line-clamp-2 break-words text-stage-foreground">{title}</DialogTitle>
              )}
            </div>
            {onRename && (
              <Button type="button" size="icon" aria-label="Rename" onClick={onRename} className={a47IconButton({ style: 'ghostStage' })}>
                <Pencil strokeWidth={1.75} aria-hidden="true" />
              </Button>
            )}
            <Button
              type="button"
              size="icon"
              aria-label="Favourite"
              aria-pressed={favourite}
              onClick={() => onFavouriteChange(!favourite)}
              className={cn(a47IconButton({ style: 'ghostStage' }), favourite && 'text-stage-accent hover:text-stage-accent')}
            >
              <Heart strokeWidth={1.75} aria-hidden="true" className={cn(favourite && 'fill-current')} />
            </Button>
          </div>
          <DialogDescription className="type-body-sm text-stage-muted">{status}</DialogDescription>
        </header>

        {prompt && <RecipePrompt prompt={prompt} label={promptLabel} tone="stage" />}
        <RecipeSettings settings={settings} tone="stage" />
        {extra}

        {(primaryAction || secondaryActions.length > 0) && (
          <div className="flex flex-col gap-2">
            {primaryAction && (
              <Button type="button" disabled={primaryAction.disabled} onClick={primaryAction.onSelect} className={cn(a47Button({ type: 'primary' }), 'w-full')}>
                <primaryAction.icon strokeWidth={1.75} aria-hidden="true" />
                {primaryAction.label}
              </Button>
            )}
            {secondaryActions.map((action) => (
              <Button
                key={action.label}
                type="button"
                disabled={action.disabled}
                onClick={action.onSelect}
                className={cn(a47Button({ type: 'outline' }), RECIPE_STAGE_SECONDARY, 'h-11 w-full')}
              >
                <action.icon strokeWidth={1.75} aria-hidden="true" />
                {action.label}
              </Button>
            ))}
          </div>
        )}

        {details}

        {error && (
          <p role="alert" className="type-body-sm text-[#F97066]">
            {error}
          </p>
        )}

        {(toolActions.length > 0 || onDelete) && (
          <div className="flex flex-col gap-1">
            {toolActions.map((action) => (
              <ToolButton key={action.label} action={action} />
            ))}
            {onDelete && <DeleteControl key={itemKey} noun={noun} onDelete={onDelete} />}
          </div>
        )}
      </div>
    </RecipeDialogFrame>
  )
}

/** Edit image: Button › Ghost, on the stage. */
const STAGE_GHOST = 'justify-start text-stage-foreground hover:bg-transparent hover:text-stage-foreground hover-fine:bg-stage-control'

function ToolButton({ action }: { action: PreviewAction }) {
  return (
    <Button type="button" disabled={action.disabled} onClick={action.onSelect} className={cn(a47Button({ type: 'ghost' }), STAGE_GHOST, 'w-full')}>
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
        <p role="alert" className="type-body-sm text-[#F97066]">
          {deleteError}
        </p>
      )}
      {confirming ? (
        <div className="flex items-center justify-between gap-2">
          <p className="type-label-md text-[#F97066]">Delete {noun}?</p>
          <div className="flex items-center gap-1">
            <Button type="button" disabled={deleting} onClick={() => setConfirming(false)} className={cn(a47Button({ type: 'ghost' }), STAGE_GHOST)}>
              Cancel
            </Button>
            <Button type="button" disabled={deleting} onClick={() => void confirm()} className={cn(a47Button({ type: 'destructive' }), STAGE_DESTRUCTIVE)}>
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" onClick={() => setConfirming(true)} className={cn(a47Button({ type: 'destructive' }), STAGE_DESTRUCTIVE, 'w-full justify-start px-3')}>
          <Trash2 strokeWidth={1.75} aria-hidden="true" />
          Delete
        </Button>
      )}
    </div>
  )
}
