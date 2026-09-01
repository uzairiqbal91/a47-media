'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Copy, Download, ImagePlus, RotateCcw, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { downloadFile } from '@/components/ai-videos/utils'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import {
  IMAGE_SIZE_LABELS,
  NANO_BANANA_PRO_MODEL,
  parseReferenceImageUrls,
  SEEDREAM_MODEL,
  SEEDREAM_PRO_MODEL,
} from '@/lib/ai/ai-image-models'

interface Props {
  images: AiImageGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => void
  onRetry: (image: AiImageGeneration) => void
  onUseAsReference: (image: AiImageGeneration) => void
}

function modelLabel(model: string | null | undefined) {
  if (model === 'gpt-image-2') return 'GPT Image 2'
  if (model === NANO_BANANA_PRO_MODEL) return 'Nano Banana Pro'
  if (model === SEEDREAM_PRO_MODEL) return 'Seedream 5.0 Pro'
  if (model === SEEDREAM_MODEL) return 'Seedream 5.0'
  return model || 'Image model'
}

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onDelete,
  onRetry,
  onUseAsReference,
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copied, setCopied] = useState(false)
  const image = images[index]
  const hasPrev = index > 0
  const hasNext = index < images.length - 1

  const goPrev = useCallback(() => {
    if (!hasPrev) return
    setIndex(current => current - 1)
    setConfirmDelete(false)
  }, [hasPrev])

  const goNext = useCallback(() => {
    if (!hasNext) return
    setIndex(current => current + 1)
    setConfirmDelete(false)
  }, [hasNext])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') goPrev()
      if (event.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [goNext, goPrev])

  if (!image?.image_url) return null

  const references = parseReferenceImageUrls(image.reference_image_url)

  const copyUrl = async () => {
    await navigator.clipboard.writeText(image.image_url!)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2_000)
  }

  const deleteImage = () => {
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    onDelete(image.id)
    setConfirmDelete(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        overlayClassName="bg-foreground/30 backdrop-blur-[2px]"
        className="h-[calc(100dvh-1rem)] max-h-[52rem] w-[calc(100vw-1rem)] max-w-[76rem] gap-0 overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl sm:h-[calc(100dvh-3rem)] sm:w-[calc(100vw-3rem)] [&>button:last-child]:hidden"
      >
        <DialogClose asChild>
          <button
            type="button"
            aria-label="Close image viewer"
            className="absolute right-3 top-3 z-20 inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </DialogClose>

        <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1">
          <div className="relative flex min-h-0 items-center justify-center overflow-hidden bg-muted/45 p-4 sm:p-8">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.image_url}
              alt={image.prompt.slice(0, 80)}
              className="max-h-full max-w-full rounded-xl object-contain shadow-[0_14px_40px_rgba(20,20,20,0.12)]"
            />

            {hasPrev && (
              <button
                type="button"
                aria-label="Previous image"
                onClick={goPrev}
                className="absolute left-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
            {hasNext && (
              <button
                type="button"
                aria-label="Next image"
                onClick={goNext}
                className="absolute right-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>

          <aside className="max-h-[42dvh] overflow-y-auto border-t border-border bg-card p-5 lg:max-h-none lg:border-l lg:border-t-0 lg:p-6">
            <div className="pr-10">
              <div className="flex items-center justify-between gap-3">
                <DialogTitle className="text-base">Image preview</DialogTitle>
                <span className="shrink-0 rounded-full bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-foreground">
                  {index + 1} / {images.length}
                </span>
              </div>
              <DialogDescription className="mt-3 text-sm leading-6 text-foreground">
                {image.prompt}
              </DialogDescription>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-border pt-5 text-xs">
              <div>
                <dt className="text-muted-foreground">Model</dt>
                <dd className="mt-1 font-medium text-foreground">{modelLabel(image.model)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Size</dt>
                <dd className="mt-1 font-medium text-foreground">{IMAGE_SIZE_LABELS[image.size] || image.size}</dd>
              </div>
              {image.quality && (
                <div>
                  <dt className="text-muted-foreground">Quality</dt>
                  <dd className="mt-1 font-medium capitalize text-foreground">{image.quality}</dd>
                </div>
              )}
              <div>
                <dt className="text-muted-foreground">Created</dt>
                <dd className="mt-1 font-medium text-foreground">{new Date(image.created_at).toLocaleDateString()}</dd>
              </div>
            </dl>

            {references.length > 0 && (
              <div className="mt-5 border-t border-border pt-5">
                <p className="text-xs text-muted-foreground">References</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {references.map((url, referenceIndex) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={url}
                      src={url}
                      alt={`Source reference ${referenceIndex + 1}`}
                      className="h-10 w-10 rounded-lg border border-border object-cover"
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 grid gap-2 border-t border-border pt-5">
              <Button
                type="button"
                onClick={() => downloadFile(image.image_url!, `ai-image-${image.id.slice(0, 8)}.png`)}
                className="rounded-xl"
              >
                <Download className="h-4 w-4" aria-hidden="true" /> Download
              </Button>
              <Button type="button" variant="outline" onClick={() => void copyUrl()} className="rounded-xl">
                {copied
                  ? <Check className="h-4 w-4" aria-hidden="true" />
                  : <Copy className="h-4 w-4" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy URL'}
              </Button>
              <Button type="button" variant="outline" onClick={() => onUseAsReference(image)} className="rounded-xl">
                <ImagePlus className="h-4 w-4" aria-hidden="true" /> Use as reference
              </Button>
              <Button type="button" variant="outline" onClick={() => onRetry(image)} className="rounded-xl">
                <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reuse settings
              </Button>
              <Button
                type="button"
                variant={confirmDelete ? 'destructive' : 'ghost'}
                onClick={deleteImage}
                className="rounded-xl text-destructive hover:bg-destructive/5 hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {confirmDelete ? 'Confirm delete' : 'Delete'}
              </Button>
            </div>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  )
}
