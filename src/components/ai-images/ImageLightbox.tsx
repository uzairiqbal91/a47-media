'use client'

import { useEffect, useCallback, useState } from 'react'
import { downloadFile } from '@/components/ai-videos/utils'
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Copy,
  Trash2,
  RotateCcw,
  ImageIcon,
  AlertCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { IMAGE_SIZE_LABELS } from '@/lib/ai/ai-image-models'

function ExpandablePrompt({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const isLong = text.length > 120
  return (
    <p
      className={`text-sm text-white/80 ${isLong ? 'cursor-pointer' : ''} ${expanded ? 'max-h-32 overflow-y-auto' : 'line-clamp-2'}`}
      onClick={isLong ? () => setExpanded(e => !e) : undefined}
      title={isLong ? (expanded ? 'Click to collapse' : 'Click to expand') : undefined}
    >
      {text}
    </p>
  )
}

interface Props {
  images: AiImageGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => void
  onRetry: (image: AiImageGeneration) => void
  onUseAsReference: (image: AiImageGeneration) => void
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
    if (index > 0) {
      setIndex(i => i - 1)
      setConfirmDelete(false)
    }
  }, [index])

  const goNext = useCallback(() => {
    if (index < images.length - 1) {
      setIndex(i => i + 1)
      setConfirmDelete(false)
    }
  }, [index, images.length])

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') goPrev()
      if (e.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose, goPrev, goNext])

  // Prevent body scroll
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  // Early return AFTER all hooks (React rules of hooks)
  if (!image) return null

  const handleCopyUrl = async () => {
    if (image.image_url) {
      await navigator.clipboard.writeText(image.image_url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleDownload = () => {
    if (image.image_url) {
      downloadFile(image.image_url, `ai-image-${image.id.slice(0, 8)}.png`)
    }
  }

  const handleDelete = () => {
    if (confirmDelete) {
      onDelete(image.id)
      setConfirmDelete(false)
    } else {
      setConfirmDelete(true)
      setTimeout(() => setConfirmDelete(false), 3000)
    }
  }

  const timestamp = new Date(image.created_at).toLocaleString()

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex flex-col items-center justify-center"
      onClick={onClose}
    >
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
      >
        <X className="h-5 w-5" />
      </button>

      {/* Navigation arrows */}
      {hasPrev && (
        <button
          onClick={(e) => { e.stopPropagation(); goPrev() }}
          className="absolute left-4 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
      )}
      {hasNext && (
        <button
          onClick={(e) => { e.stopPropagation(); goNext() }}
          className="absolute right-4 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      )}

      {/* Image or failed state */}
      <div
        className="max-w-[90vw] max-h-[70vh] flex items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {image.status === 'failed' ? (
          <div className="w-80 h-80 bg-destructive/10 border border-destructive/20 rounded-[4px] flex flex-col items-center justify-center gap-3 text-center p-6">
            <AlertCircle className="h-10 w-10 text-destructive" />
            <p className="text-sm text-destructive">{image.error_message || 'Generation failed'}</p>
          </div>
        ) : image.image_url ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={image.image_url}
            alt={image.prompt.slice(0, 80)}
            className="max-w-[90vw] max-h-[70vh] object-contain rounded-[4px]"
          />
        ) : null}
      </div>

      {/* Info bar */}
      <div
        className="mt-4 max-w-2xl w-full px-4 space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Prompt (click to expand) */}
        <ExpandablePrompt text={image.prompt} />

        {/* Reference image(s) */}
        {image.reference_image_url && (() => {
          let urls: string[] = []
          try {
            const parsed = JSON.parse(image.reference_image_url)
            if (Array.isArray(parsed)) urls = parsed
          } catch {
            urls = [image.reference_image_url]
          }
          return urls.length > 0 ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-white/50">Reference{urls.length > 1 ? 's' : ''}:</span>
              {urls.map((url, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={i}
                  src={url}
                  alt={`Reference ${i + 1}`}
                  className="h-10 w-10 rounded object-cover border border-white/20"
                />
              ))}
            </div>
          ) : null
        })()}

        {/* Meta */}
        <div className="flex items-center gap-3 text-xs text-white/50">
          <span>{IMAGE_SIZE_LABELS[image.size] || image.size}</span>
          <span>&middot;</span>
          <span>{timestamp}</span>
          <span>&middot;</span>
          <span>{index + 1} / {images.length}</span>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {image.status === 'completed' && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={handleDownload}
                className="text-xs"
              >
                <Download className="h-3.5 w-3.5 mr-1.5" />
                Download
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={handleCopyUrl}
                className="text-xs"
              >
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                {copied ? 'Copied!' : 'Copy URL'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onUseAsReference(image)}
                className="text-xs"
              >
                <ImageIcon className="h-3.5 w-3.5 mr-1.5" />
                Use as Reference
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onRetry(image)}
            className="text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
            Retry
          </Button>
          <Button
            size="sm"
            variant={confirmDelete ? 'destructive' : 'secondary'}
            onClick={handleDelete}
            className="text-xs"
          >
            <Trash2 className="h-3.5 w-3.5 mr-1.5" />
            {confirmDelete ? 'Confirm Delete' : 'Delete'}
          </Button>
        </div>
      </div>
    </div>
  )
}
