'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Download, Heart, ImageIcon, Pencil, RotateCcw, Video, WandSparkles } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import { GenerationStatePanel } from '@/components/shared/GenerationStatePanel'
import { ImagePreviewDialog, type ImagePreviewAction } from '@/components/shared/ImagePreviewDialog'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'
import { imageModelDisplay } from '@/lib/ai/ai-image-models'
import { PlainButton } from '@/components/ui/plain-button'

type Metadata = Pick<MediaLibraryItem, 'title' | 'isFavorite'>

type Props = {
  open: boolean
  item: MediaLibraryItem
  items: MediaLibraryItem[]
  onOpenChange: (open: boolean) => void
  onOpenItem?: (item: MediaLibraryItem) => void
  onUpdate: (item: MediaLibraryItem, update: Partial<Metadata>) => Promise<void>
  onDelete: (item: MediaLibraryItem) => Promise<void>
  onCreate: (item: MediaLibraryItem, mode?: MediaLibraryItem['type']) => void
  onRegenerate?: (item: MediaLibraryItem) => void
  focusReturnKey?: string | null
  additionalSecondaryActions?: ImagePreviewAction[]
  detailsContent?: ReactNode
}

function filename(item: MediaLibraryItem) {
  return `image-${item.id.slice(0, 8)}.png`
}

export function LibraryImagePreview({
  open,
  item,
  items,
  onOpenChange,
  onOpenItem,
  onUpdate,
  onDelete,
  onCreate,
  onRegenerate,
  focusReturnKey,
  additionalSecondaryActions = [],
  detailsContent,
}: Props) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(item.title)
  const [titleError, setTitleError] = useState<string | null>(null)
  const [favorite, setFavorite] = useState(item.isFavorite)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setTitle(item.title)
    setFavorite(item.isFavorite)
    setEditing(false)
    setTitleError(null)
    setError(null)
  }, [item.key, item.isFavorite, item.title])

  const index = items.findIndex(candidate => candidate.key === item.key)
  const previous = index > 0 ? items[index - 1] : null
  const next = index >= 0 && index < items.length - 1 ? items[index + 1] : null

  const cancelEditing = () => {
    setEditing(false)
    setTitle(item.title)
    setTitleError(null)
  }

  const saveTitle = async () => {
    const trimmed = title.trim()
    if (!trimmed) {
      setTitleError('A title is required.')
      return
    }
    if (trimmed.length > 120) {
      setTitleError('Titles can be up to 120 characters.')
      return
    }
    if (trimmed === item.title) {
      setEditing(false)
      return
    }
    try {
      await onUpdate(item, { title: trimmed })
      setEditing(false)
      setTitleError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save title.')
      setTitle(item.title)
    }
  }

  const toggleFavorite = async () => {
    const previousFavorite = favorite
    setFavorite(!previousFavorite)
    setError(null)
    try {
      await onUpdate(item, { isFavorite: !previousFavorite })
    } catch (reason) {
      setFavorite(previousFavorite)
      setError(reason instanceof Error ? reason.message : 'Could not save favourite.')
    }
  }

  const deleteImage = async () => {
    setError(null)
    await onDelete(item)
    onOpenChange(false)
  }

  const titleContent = editing ? (
    <div>
      <label className="sr-only" htmlFor="creation-title">Creation title</label>
      <input
        id="creation-title"
        aria-label="Creation title"
        value={title}
        autoFocus
        onChange={(event) => {
          setTitle(event.target.value)
          setTitleError(null)
        }}
        onBlur={() => void saveTitle()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void saveTitle()
          if (event.key === 'Escape') {
            event.stopPropagation()
            cancelEditing()
          }
        }}
        className="min-h-11 w-full rounded-control border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {titleError && <p className="mt-2 text-sm text-destructive">{titleError}</p>}
    </div>
  ) : (
    <div className="flex min-w-0 items-center gap-1">
      <h2 className="min-w-0 truncate !font-sans text-2xl font-semibold tracking-[-0.02em]">
        {item.title}
      </h2>
      <PlainButton
        type="button"
        aria-label="Rename creation"
        onClick={() => setEditing(true)}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
      </PlainButton>
    </div>
  )

  const mediaFallback = item.status === 'failed' ? (
    <div className="aspect-square w-full max-w-3xl">
      <GenerationStatePanel status="failed" creditsRefunded={item.refunded} />
    </div>
  ) : (
    <div className="flex aspect-square w-full max-w-3xl flex-col items-center justify-center gap-3 bg-muted text-muted-foreground">
      <ImageIcon className="h-8 w-8" aria-hidden="true" />
      <p className="text-sm">{item.status}</p>
    </div>
  )

  return (
    <ImagePreviewDialog
      open={open}
      identityKey={item.key}
      image={{
        src: item.mediaUrl,
        alt: item.title,
        title: item.title,
        prompt: item.prompt ?? 'No prompt available.',
        createdAt: item.createdAt,
        model: imageModelDisplay(item.model),
      }}
      onOpenChange={onOpenChange}
      onPrevious={previous && onOpenItem ? () => onOpenItem(previous) : undefined}
      onNext={next && onOpenItem ? () => onOpenItem(next) : undefined}
      previousLabel="Previous creation"
      nextLabel="Next creation"
      primaryAction={{
        label: 'Create variation',
        icon: WandSparkles,
        onSelect: () => onCreate(item),
      }}
      secondaryActions={[
        {
          label: 'Regenerate',
          icon: RotateCcw,
          onSelect: () => (onRegenerate ?? onCreate)(item),
        },
        {
          label: 'Download',
          icon: Download,
          disabled: !item.mediaUrl,
          onSelect: () => {
            if (item.mediaUrl) void downloadFile(item.mediaUrl, filename(item))
          },
        },
        {
          label: 'Animate in Video',
          icon: Video,
          onSelect: () => onCreate(item, 'video'),
        },
        ...additionalSecondaryActions,
      ]}
      detailsContent={detailsContent}
      headerActions={
        <PlainButton
          type="button"
          aria-label={`Favourite ${item.title}`}
          aria-pressed={favorite}
          onClick={() => void toggleFavorite()}
          className={cn(
            'inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            favorite && 'text-primary',
          )}
        >
          <Heart className={cn('h-5 w-5', favorite && 'fill-current')} aria-hidden="true" />
        </PlainButton>
      }
      titleContent={titleContent}
      mediaFallback={mediaFallback}
      error={error}
      onDelete={deleteImage}
      onCloseAutoFocus={(event) => {
        const origin = document.querySelector<HTMLButtonElement>(`[data-media-key="${focusReturnKey ?? item.key}"]`)
        if (origin) {
          event.preventDefault()
          origin.focus()
        }
      }}
      onEscapeKeyDown={(event) => {
        if (editing) {
          event.preventDefault()
          cancelEditing()
        }
      }}
    />
  )
}
