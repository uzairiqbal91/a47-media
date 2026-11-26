'use client'

import { useRef, useState } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { MIN_IMAGE_PX, MAX_IMAGE_PX, ACCEPTED_IMAGE_TYPES } from './image-constants'
import { PlainButton } from '@/components/ui/plain-button'

interface ImageDropZoneProps {
  urls: string[]
  maxFiles: number
  isUploading: boolean
  onUpload: (files: File[]) => Promise<void>
  onClear: (index: number) => void
  maxSizeMB: number
  helpText?: string
}

/** Drag-and-drop + click image upload (single or multi). Used for I2V and R2V. */
export function ImageDropZone({ urls, maxFiles, isUploading, onUpload, onClear, maxSizeMB, helpText }: ImageDropZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)

  const canAddMore = urls.length < maxFiles

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (canAddMore) setIsDragging(true)
  }
  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }
  async function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    if (!canAddMore) return
    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'))
    if (files.length > 0) await onUpload(files.slice(0, maxFiles - urls.length))
  }
  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) await onUpload(files.slice(0, maxFiles - urls.length))
    e.target.value = ''
  }

  return (
    <div>
      {/* Existing thumbnails */}
      {urls.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {urls.map((url, i) => (
            <div key={i} className="relative w-16 h-16 rounded-lg border border-border overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Image ${i + 1}`} className="w-full h-full object-cover" />
              <PlainButton
                type="button"
                onClick={() => onClear(i)}
                className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive"
                aria-label={`Remove image ${i + 1}`}
              >
                <svg className="h-2.5 w-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </PlainButton>
            </div>
          ))}
        </div>
      )}

      {/* Drop zone */}
      {canAddMore && (
        <div
          className={cn(
            'relative rounded-lg border-2 border-dashed transition-colors py-4 px-3 text-center cursor-pointer',
            isDragging ? 'border-primary bg-primary/5' : 'border-border/50 hover:border-primary/50',
            isUploading && 'opacity-60 pointer-events-none'
          )}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
        >
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES}
            className="hidden"
            multiple={maxFiles > 1}
            onChange={handleFileChange}
          />
          {isUploading ? (
            <div className="flex items-center justify-center gap-2">
              <Spinner className="h-4 w-4" />
              <span className="text-xs text-muted-foreground">Uploading...</span>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <svg className="h-5 w-5 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className="text-xs text-muted-foreground">
                {isDragging ? 'Drop here' : maxFiles > 1 ? 'Click or drag images here' : 'Click or drag image here'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Limits + help */}
      <p className="type-micro text-muted-foreground/60 mt-1.5">
        {helpText}
        {' '}Max {maxSizeMB} MB per image, {MIN_IMAGE_PX}–{MAX_IMAGE_PX}px. JPEG, PNG, WebP, or iPhone HEIC (up to 4 MB).
        {maxFiles > 1 && ` (${urls.length}/${maxFiles})`}
      </p>
    </div>
  )
}
