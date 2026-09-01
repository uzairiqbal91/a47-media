'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import type { LucideIcon } from 'lucide-react'
import { ChevronLeft, ChevronRight, Ellipsis, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ProviderMark } from '@/components/shared/ProviderMark'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export type ImagePreviewAction = {
  label: string
  icon: LucideIcon
  onSelect: () => void
  disabled?: boolean
}

export type ImagePreviewData = {
  src?: string | null
  alt: string
  title: string
  prompt?: string | null
  createdAt: string
  model?: { label: string; provider: string } | null
  size?: string | null
  quality?: string | null
  references?: string[]
}

export type ImagePreviewDialogProps = {
  open: boolean
  identityKey: string
  image: ImagePreviewData
  onOpenChange: (open: boolean) => void
  onPrevious?: () => void
  onNext?: () => void
  previousLabel?: string
  nextLabel?: string
  primaryAction: ImagePreviewAction
  secondaryActions: ImagePreviewAction[]
  moreActions?: ImagePreviewAction[]
  headerActions?: ReactNode
  titleContent?: ReactNode
  mediaFallback?: ReactNode
  error?: string | null
  onDelete: () => Promise<void>
  onCloseAutoFocus?: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onCloseAutoFocus']
  onEscapeKeyDown?: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>['onEscapeKeyDown']
}

function ActionButton({ action, variant }: { action: ImagePreviewAction; variant: 'default' | 'outline' }) {
  const Icon = action.icon
  return (
    <Button
      type="button"
      variant={variant}
      disabled={action.disabled}
      onClick={action.onSelect}
      className="min-h-11 min-w-0 w-full whitespace-normal rounded-[14px] px-4 text-center leading-tight"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {action.label}
    </Button>
  )
}

export function ImagePreviewDialog({
  open,
  identityKey,
  image,
  onOpenChange,
  onPrevious,
  onNext,
  previousLabel = 'Previous image',
  nextLabel = 'Next image',
  primaryAction,
  secondaryActions,
  moreActions = [],
  headerActions,
  titleContent,
  mediaFallback,
  error,
  onDelete,
  onCloseAutoFocus,
  onEscapeKeyDown,
}: ImagePreviewDialogProps) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deletingRef = useRef(false)

  useEffect(() => {
    setConfirmDelete(false)
    setDeleting(false)
    setDeleteError(null)
    deletingRef.current = false
  }, [identityKey])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && (
        target.matches('input, textarea, select') || target.isContentEditable
      )) return
      if (event.key === 'ArrowLeft') onPrevious?.()
      if (event.key === 'ArrowRight') onNext?.()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onNext, onPrevious, open])

  const deleteImage = async () => {
    if (deletingRef.current) return
    deletingRef.current = true
    setDeleting(true)
    setDeleteError(null)
    try {
      await onDelete()
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : 'Could not delete image.')
      setConfirmDelete(false)
    } finally {
      deletingRef.current = false
      setDeleting(false)
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/30 backdrop-blur-sm" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={onEscapeKeyDown}
          className="fixed inset-0 z-50 flex min-h-dvh flex-col overflow-hidden bg-background text-foreground outline-none lg:inset-[3vh] lg:min-h-0 lg:flex-row lg:rounded-[28px] lg:border lg:border-border/70 lg:shadow-[0_24px_80px_rgba(20,20,20,0.18)]"
        >
          <header data-testid="image-preview-mobile-header" className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border/70 px-3 lg:hidden">
            <p className="min-w-0 truncate text-sm font-semibold">{image.title}</p>
            <DialogPrimitive.Close
              aria-label="Close image viewer"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </DialogPrimitive.Close>
          </header>

          <main
            role="region"
            aria-label="Image viewer"
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/25 p-4 lg:p-8"
          >
            <div
              data-testid="image-preview-media"
              className="relative flex max-h-full w-full max-w-4xl items-center justify-center overflow-hidden rounded-[20px]"
            >
              {image.src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image.src} alt={image.alt} className="max-h-full max-w-full object-contain" />
              ) : mediaFallback}
            </div>

            {onPrevious && (
              <button
                type="button"
                aria-label={previousLabel}
                onClick={onPrevious}
                className="absolute left-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            {onNext && (
              <button
                type="button"
                aria-label={nextLabel}
                onClick={onNext}
                className="absolute right-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </main>

          <aside
            aria-label="Image details"
            className="max-h-[48dvh] shrink-0 overflow-y-auto border-t border-border/70 bg-card p-5 font-sans lg:max-h-none lg:w-[23rem] lg:border-l lg:border-t-0 lg:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                {titleContent ? (
                  <>
                    <DialogPrimitive.Title className="sr-only !font-sans">{image.title}</DialogPrimitive.Title>
                    {titleContent}
                  </>
                ) : (
                  <DialogPrimitive.Title className="!font-sans text-2xl font-semibold tracking-[-0.02em]">
                    {image.title}
                  </DialogPrimitive.Title>
                )}
                <div className="mt-1 text-sm text-muted-foreground">{new Date(image.createdAt).toLocaleDateString()}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {headerActions}
                <DialogPrimitive.Close
                  aria-label="Close image preview"
                  className="hidden h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </DialogPrimitive.Close>
              </div>
            </div>

            {image.prompt && (
              <section className="mt-6">
                <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Prompt</h2>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">{image.prompt}</p>
              </section>
            )}

            {(image.model || image.size || image.quality) && (
              <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-border/70 pt-5 text-xs">
                {image.model && (
                  <div>
                    <dt className="text-muted-foreground">Model</dt>
                    <dd className="mt-2 flex items-center gap-2 font-medium text-foreground">
                      <ProviderMark provider={image.model.provider} className="rounded-[10px]" />
                      <span>{image.model.label}</span>
                    </dd>
                  </div>
                )}
                {image.size && <div><dt className="text-muted-foreground">Size</dt><dd className="mt-1 font-medium text-foreground">{image.size}</dd></div>}
                {image.quality && <div><dt className="text-muted-foreground">Quality</dt><dd className="mt-1 font-medium capitalize text-foreground">{image.quality}</dd></div>}
              </dl>
            )}

            {image.references && image.references.length > 0 && (
              <section className="mt-5 border-t border-border/70 pt-5">
                <h2 className="!font-sans text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">References</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {image.references.map((url, index) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={url} src={url} alt={`Source reference ${index + 1}`} className="h-10 w-10 rounded-[12px] border border-border object-cover" />
                  ))}
                </div>
              </section>
            )}

            {(deleteError ?? error) && <p role="alert" className="mt-5 rounded-[14px] border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{deleteError ?? error}</p>}

            <div className="mt-6 border-t border-border/70 pt-5">
              <ActionButton action={primaryAction} variant="default" />
              <div className="mt-2 flex items-stretch gap-2">
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-2">
                  {secondaryActions.map(action => (
                    <ActionButton key={action.label} action={action} variant="outline" />
                  ))}
                </div>
                {moreActions.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="More actions"
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Ellipsis className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-44 rounded-[14px]">
                      {moreActions.map((action) => {
                        const Icon = action.icon
                        return (
                          <DropdownMenuItem key={action.label} disabled={action.disabled} onSelect={action.onSelect} className="min-h-11 rounded-[10px]">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                            {action.label}
                          </DropdownMenuItem>
                        )
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>

            <div className="mt-6 border-t border-border/70 pt-4">
              {confirmDelete ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-medium text-destructive">Delete image?</p>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="ghost" disabled={deleting} onClick={() => setConfirmDelete(false)} className="min-h-11 rounded-[14px]" aria-label="Cancel delete">Cancel</Button>
                    <Button type="button" variant="destructive" disabled={deleting} onClick={() => void deleteImage()} className="min-h-11 rounded-[14px]" aria-label="Confirm delete">{deleting ? 'Deleting…' : 'Delete'}</Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-11 w-full justify-center rounded-[14px] px-3 text-destructive hover:bg-destructive/5 hover:text-destructive"
                  aria-label="Delete image"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete
                </Button>
              )}
            </div>
          </aside>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
