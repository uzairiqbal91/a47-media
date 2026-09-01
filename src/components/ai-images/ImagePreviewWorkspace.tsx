'use client'

import { useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Copy, Download, ImagePlus, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { downloadFile } from '@/components/ai-videos/utils'
import {
  IMAGE_SIZE_LABELS,
  NANO_BANANA_PRO_MODEL,
  parseReferenceImageUrls,
  SEEDREAM_MODEL,
  SEEDREAM_PRO_MODEL,
} from '@/lib/ai/ai-image-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

interface Props {
  image: AiImageGeneration | null
  images: AiImageGeneration[]
  onSelect: (id: string) => void
  onDelete: (id: string) => void
  onReuse: (image: AiImageGeneration) => void
  onUseAsReference: (image: AiImageGeneration) => void
}

function modelLabel(model: string | null | undefined) {
  if (model === 'gpt-image-2') return 'GPT Image 2'
  if (model === NANO_BANANA_PRO_MODEL) return 'Nano Banana Pro'
  if (model === SEEDREAM_PRO_MODEL) return 'Seedream 5.0 Pro'
  if (model === SEEDREAM_MODEL) return 'Seedream 5.0'
  return model || 'Image model'
}

export function ImagePreviewWorkspace({
  image,
  images,
  onSelect,
  onDelete,
  onReuse,
  onUseAsReference,
}: Props) {
  const [copied, setCopied] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const index = image ? images.findIndex(candidate => candidate.id === image.id) : -1
  const previous = index > 0 ? images[index - 1] : null
  const next = index >= 0 && index < images.length - 1 ? images[index + 1] : null

  if (!image?.image_url) {
    return (
      <section aria-label="Selected creation" className="flex min-h-0 flex-1 items-center justify-center bg-muted/35 p-8">
        <div className="max-w-sm text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-card text-muted-foreground shadow-sm">
            <ImagePlus className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-base font-semibold text-foreground">Your preview will appear here</h2>
          <p className="mt-1 text-sm text-muted-foreground">Choose a creation below or generate a new image.</p>
        </div>
      </section>
    )
  }

  const references = parseReferenceImageUrls(image.reference_image_url)
  const copyUrl = async () => {
    await navigator.clipboard.writeText(image.image_url!)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2_000)
  }

  return (
    <section aria-label="Selected creation" className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_14rem] bg-card xl:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden bg-muted/35 p-5 xl:p-8">
        <img
          src={image.image_url}
          alt={image.prompt}
          className="max-h-full max-w-full rounded-xl object-contain shadow-[0_12px_36px_rgba(20,20,20,0.10)]"
        />
        <button
          type="button"
          aria-label="Previous creation"
          disabled={!previous}
          onClick={() => previous && onSelect(previous.id)}
          className="absolute left-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Next creation"
          disabled={!next}
          onClick={() => next && onSelect(next.id)}
          className="absolute right-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-sm disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <aside aria-label="Creation details" className="min-h-0 overflow-y-auto border-l border-border bg-card p-4 xl:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">Preview</p>
            <p className="mt-2 line-clamp-4 text-sm leading-6 text-foreground">{image.prompt}</p>
          </div>
          <span className="shrink-0 rounded-full bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-foreground">
            {index + 1} / {images.length}
          </span>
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
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy URL'}
          </Button>
          <Button type="button" variant="outline" onClick={() => onUseAsReference(image)} className="rounded-xl">
            <ImagePlus className="h-4 w-4" aria-hidden="true" /> Use as reference
          </Button>
          <Button type="button" variant="outline" onClick={() => onReuse(image)} className="rounded-xl">
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reuse settings
          </Button>
          <Button
            type="button"
            variant={confirmDelete ? 'destructive' : 'ghost'}
            onClick={() => {
              if (confirmDelete) {
                onDelete(image.id)
                setConfirmDelete(false)
                return
              }
              setConfirmDelete(true)
            }}
            className="rounded-xl text-destructive hover:bg-destructive/5 hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" /> {confirmDelete ? 'Confirm delete' : 'Delete'}
          </Button>
        </div>
      </aside>
    </section>
  )
}
