'use client'

import { useEffect, useState } from 'react'
import { Download, Trash2, RotateCcw, AlertCircle } from 'lucide-react'
import { imageModelDisplay, type AiImageGeneration } from '@/lib/ai/ai-image-models'
import { categorizeImageError } from '@/lib/ai/image-error-categories'
import { downloadFile } from '@/components/ai-videos/utils'
import { GenerationWaves } from '@/components/shared/GenerationWaves'

interface Props {
  image: AiImageGeneration
  onClick: () => void
  onDelete?: () => void
  onRetry?: () => void
  presentation?: 'library'
  view?: 'grid' | 'list'
}

function creationTitle(image: AiImageGeneration) {
  return image.display_name?.trim() || image.prompt
}

function creationDate(createdAt: string) {
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

function ImageListDetails({ image, onOpen }: { image: AiImageGeneration; onOpen?: () => void }) {
  const model = imageModelDisplay(image.model)?.label ?? 'Image model'
  const specifications = [image.size, image.quality].filter(Boolean).join(' · ')
  const content = (
    <>
      <p className="line-clamp-1 text-sm font-medium text-foreground">{creationTitle(image)}</p>
      <p className="line-clamp-1 text-xs text-muted-foreground">
        <span>{model}</span>{specifications && <span> · {specifications}</span>}
      </p>
      <time dateTime={image.created_at} className="text-xs text-muted-foreground">{creationDate(image.created_at)}</time>
    </>
  )

  if (onOpen) {
    return <button type="button" aria-label={`Open image: ${image.prompt}`} onClick={onOpen} className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">{content}</button>
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-4 py-3">
      {content}
    </div>
  )
}

export function ImageCard({ image, onClick, onDelete, onRetry, presentation, view = 'grid' }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null)
  const previewSrc = image.thumbnail_url && image.thumbnail_url !== failedThumbnail ? image.thumbnail_url : image.image_url
  const [now, setNow] = useState(() => new Date(image.created_at).getTime())
  const frameTestId = presentation === 'library' ? 'library-image-frame' : undefined
  const isList = view === 'list'
  const actionButtonBase = 'flex min-h-[44px] min-w-[44px] items-center justify-center rounded p-1.5 text-background transition-colors lg:min-h-0 lg:min-w-0'
  const actionButtonClass = `${actionButtonBase} bg-background/20 hover:bg-background/40`
  const elapsedSeconds = Math.max(0, Math.floor((now - new Date(image.created_at).getTime()) / 1000))
  const elapsed = elapsedSeconds >= 60
    ? `${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s`
    : `${elapsedSeconds}s`

  useEffect(() => {
    if (image.status !== 'processing' && image.status !== 'pending') return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [image.status])

  if (image.status === 'processing' || image.status === 'pending') {
    return (
      <div
        data-testid={frameTestId}
        role="status"
        aria-live="polite"
        aria-label="Image generation in progress"
        className={`relative isolate overflow-hidden rounded-xl border border-border bg-muted ${isList ? 'flex min-h-24' : 'generation-canvas aspect-[4/3]'}`}
      >
        <div className={isList ? 'generation-canvas isolate relative h-24 w-32 shrink-0 overflow-hidden' : 'contents'}>
          <GenerationWaves />
          <div className="absolute inset-0 z-10 flex items-center justify-center">
            <p aria-hidden="true" className="rounded-full border border-border/70 bg-background/75 px-3 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur-sm">
              Generating · {elapsed}
            </p>
          </div>
        </div>
        {isList && <ImageListDetails image={image} />}
      </div>
    )
  }

  if (image.status === 'failed') {
    const error = categorizeImageError(image.error_message)
    return (
      <div
        data-testid={frameTestId}
        className={`group relative cursor-pointer overflow-hidden rounded-[4px] border border-destructive/20 bg-destructive/5 ${isList ? 'flex min-h-24' : 'aspect-[4/3]'}`}
        onClick={onClick}
      >
        <div className={isList ? 'flex h-24 w-32 shrink-0 flex-col items-center justify-center gap-2 p-4 text-center' : 'absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center'}>
          <AlertCircle className="h-6 w-6 text-destructive" />
          <p className="text-xs text-destructive line-clamp-2">
            {error.label}
          </p>
          {onRetry && (
            <button
              onClick={(e) => { e.stopPropagation(); onRetry() }}
              className="flex items-center gap-1 text-xs text-primary hover:underline mt-1"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
        {isList && <ImageListDetails image={image} />}
      </div>
    )
  }

  if (!image.image_url) return null

  return (
    <div data-testid={frameTestId} className={`group relative overflow-hidden rounded-xl border border-transparent bg-muted transition-colors hover:border-border ${isList ? 'flex min-h-24' : 'aspect-[4/3]'}`}>
      <div className={isList ? 'relative h-24 w-32 shrink-0 overflow-hidden' : 'relative aspect-[4/3] h-full w-full'}>
        <button
          type="button"
          aria-label={`Open image: ${image.prompt}`}
          onClick={onClick}
          className="block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewSrc!}
            onError={() => setFailedThumbnail(image.thumbnail_url ?? null)}
            alt={image.prompt.slice(0, 80)}
            loading="lazy"
            className="block h-full w-full object-cover"
          />
        </button>

        <div className="pointer-events-none absolute inset-0 flex items-end bg-foreground/0 transition-colors duration-200 lg:group-hover:bg-foreground/40 lg:group-focus-within:bg-foreground/40">
          <div className="pointer-events-auto flex w-full gap-1 bg-gradient-to-t from-foreground/70 to-transparent p-2 transition-opacity duration-200 lg:bg-none lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
            <button
              type="button"
              aria-label="Download image"
              onClick={(e) => {
                e.stopPropagation()
                downloadFile(image.image_url!, `ai-image-${image.id.slice(0, 8)}.png`)
              }}
              className={`${actionButtonClass} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background`}
              title="Download"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {onRetry && (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  onRetry()
                }}
                className={actionButtonClass}
                aria-label="Retry with same prompt"
                title="Retry with same prompt"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {onDelete && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                if (confirmDelete) {
                  onDelete()
                } else {
                  setConfirmDelete(true)
                  setTimeout(() => setConfirmDelete(false), 3000)
                }
              }}
              className={`${actionButtonBase} ${
                confirmDelete ? 'bg-destructive/80 hover:bg-destructive' : 'bg-background/20 hover:bg-background/40'
              }`}
              aria-label={confirmDelete ? 'Delete image — tap again to confirm' : 'Delete image'}
              title={confirmDelete ? 'Click again to confirm' : 'Delete'}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            )}
          </div>
        </div>
      </div>
      {isList && <ImageListDetails image={image} onOpen={onClick} />}
    </div>
  )
}
