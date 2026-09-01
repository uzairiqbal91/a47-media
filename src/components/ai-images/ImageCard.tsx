'use client'

import { useEffect, useState } from 'react'
import { Download, Trash2, RotateCcw, AlertCircle, Loader2 } from 'lucide-react'
import { NANO_BANANA_PRO_MODEL, SEEDREAM_PRO_MODEL } from '@/lib/ai/ai-image-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { downloadFile } from '@/components/ai-videos/utils'
import { cn } from '@/lib/utils'

interface Props {
  image: AiImageGeneration
  onClick: () => void
  onDelete?: () => void
  onRetry?: () => void
  presentation?: 'library'
  selected?: boolean
}

export function ImageCard({ image, onClick, onDelete, onRetry, presentation, selected = false }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const frameTestId = presentation === 'library' ? 'library-image-frame' : undefined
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
      <div data-testid={frameTestId} className="relative aspect-[4/3] overflow-hidden rounded-[4px] border border-border bg-muted">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
          <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
          <p className="text-xs font-medium text-foreground">Generating · {elapsed}</p>
        </div>
      </div>
    )
  }

  if (image.status === 'failed') {
    return (
      <div
        data-testid={frameTestId}
        className="group relative aspect-[4/3] cursor-pointer overflow-hidden rounded-[4px] border border-destructive/20 bg-destructive/5"
        onClick={onClick}
      >
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center gap-2">
          <AlertCircle className="h-6 w-6 text-destructive" />
          <p className="text-xs text-destructive line-clamp-2">
            {image.error_message || 'Generation failed'}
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
      </div>
    )
  }

  if (!image.image_url) return null

  return (
    <div data-testid={frameTestId} data-selected={selected || undefined} className={cn('group relative aspect-[4/3] overflow-hidden rounded-xl border bg-muted transition-[border-color,box-shadow]', selected ? 'border-primary shadow-[0_0_0_2px_hsl(var(--primary)/0.16)]' : 'border-transparent')}>
      <button
        type="button"
        aria-label={`Open image: ${image.prompt}`}
        aria-current={selected ? 'true' : undefined}
        onClick={onClick}
        className="block h-full w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image.image_url}
          alt={image.prompt.slice(0, 80)}
          loading="lazy"
          className="block h-full w-full object-contain"
        />

        <span className="absolute top-2 right-2 z-10 rounded bg-foreground/60 px-1.5 py-0.5 text-[10px] font-medium text-background">
          {image.model === 'gpt-image-2'
            ? `GPT · ${image.quality ?? 'medium'}`
            : image.model === NANO_BANANA_PRO_MODEL
              ? 'Nano Banana Pro'
            : image.model === SEEDREAM_PRO_MODEL
              ? 'Seedream 5.0 Pro'
              : 'Seedream'}
        </span>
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
  )
}
