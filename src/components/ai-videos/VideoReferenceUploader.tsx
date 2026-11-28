'use client'

import { useEffect, useRef, useState } from 'react'
import { Film, Loader2, Music, RotateCcw, Upload, X as XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { seedanceReferenceLimits, type SeedanceReferenceLimits } from '@/lib/ai/ai-video-models'
import { PlainButton } from '@/components/ui/plain-button'
import { HEIC_ACCEPT, HEIC_TOO_BIG_MESSAGE, HEIC_UPLOAD_MAX_BYTES, looksLikeHeicFile } from '@/lib/media/heic-shared'

export interface ClientVideoReference {
  id: string
  type: 'image' | 'video' | 'audio'
  url: string
  fileName: string
  /** Browser observation for routing and estimates; never authoritative for billing. */
  durationSec?: number
  /** Server-measured clip length and its signature (ENG-1334); the only length the hold trusts. */
  measuredDurationSec?: number
  durationReceipt?: string
  width?: number
  height?: number
  routerThumbnail?: string
}

export interface VideoReferenceMetadata {
  width: number
  height: number
  duration: number
}

interface VideoReferenceUploaderProps {
  references: ClientVideoReference[]
  onChange: (references: ClientVideoReference[]) => void
  requireVisualCompanionForAudio: boolean
  disabled?: boolean
  onUploadingChange?: (isUploading: boolean) => void
  validateVideoMetadata?: (metadata: VideoReferenceMetadata) => string | undefined
  formatHint?: string
  /** `chips` is the current form. `grid` is the numbered New Direction tray. */
  presentation?: 'chips' | 'grid'
  /** Count limits of the selected model (ENG-1193). Defaults to Seedance 2.0's, which Auto keeps. */
  limits?: SeedanceReferenceLimits
  /** Extra picture rules of the selected model; returns the message to show, if any. */
  validateImageFile?: (file: File) => Promise<string | undefined>
}

export const REFERENCE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const MAX_REFERENCE_IMAGE_BYTES = 10 * 1024 * 1024
const VIDEO_TYPES = ['video/mp4', 'video/quicktime']
const AUDIO_TYPES = ['audio/mpeg', 'audio/wav', 'audio/x-wav']
/** What the picker offers for pictures: HEIC too, which the upload route stores as JPEG (ENG-1117). */
export const REFERENCE_IMAGE_ACCEPT = [...REFERENCE_IMAGE_TYPES, HEIC_ACCEPT].join(',')
const ACCEPTED_TYPES = [REFERENCE_IMAGE_ACCEPT, ...VIDEO_TYPES, ...AUDIO_TYPES].join(',')
const MAX_BYTES = { image: MAX_REFERENCE_IMAGE_BYTES, video: 50 * 1024 * 1024, audio: 15 * 1024 * 1024 }
const SEEDANCE_20_LIMITS = seedanceReferenceLimits('seedance-2-0')
// Three video previews must fit the router's combined 512,000-character budget.
const MAX_THUMBNAIL_CHARS = 160_000

function fileCategory(file: File): ClientVideoReference['type'] | null {
  if (REFERENCE_IMAGE_TYPES.includes(file.type) || looksLikeHeicFile(file)) return 'image'
  if (VIDEO_TYPES.includes(file.type)) return 'video'
  if (AUDIO_TYPES.includes(file.type)) return 'audio'
  return null
}

export interface UploadedReferenceFile {
  url: string
  width?: number
  height?: number
  /** Server-measured clip length and its signature (ENG-1334); the only length the hold trusts. */
  measuredDurationSec?: number
  durationReceipt?: string
}

export async function completeReferenceImageUpload(
  url: string,
  model: 'seedance' | 'happyhorse-1.1-r2v' = 'seedance',
  isActive: () => boolean = () => true,
): Promise<string> {
  if (!isActive()) throw new Error('Upload cancelled')
  const res = await fetch('/api/v1/ai-videos/upload-frame', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'complete', model, url }),
  })
  const data = await res.json().catch(() => ({}))
  if (!isActive()) throw new Error('Upload cancelled')
  if (!res.ok || typeof data.url !== 'string' || !data.url) {
    throw new Error(data.error || 'Image preview could not be prepared')
  }
  return data.url
}

/** Retry only the read URL; the selected attachment and its identity stay intact. */
export function ReferenceImagePreview({ url, alt, className, disabled, compact = false }: {
  url: string; alt: string; className: string; disabled?: boolean; compact?: boolean
}) {
  const [previewUrl, setPreviewUrl] = useState(url)
  const [failed, setFailed] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function retry() {
    if (disabled || retrying) return
    setRetrying(true)
    try {
      const next = await completeReferenceImageUpload(url, 'seedance', () => mounted.current)
      if (mounted.current) { setPreviewUrl(next); setFailed(false) }
    } catch (error) {
      if (mounted.current) toast.error(error instanceof Error ? error.message : 'Could not reload preview')
    } finally {
      if (mounted.current) setRetrying(false)
    }
  }

  if (failed) return (
    <PlainButton type="button" disabled={disabled || retrying} aria-label={`Retry preview for ${alt}`}
      title={`Retry preview for ${alt}`} onClick={event => { event.stopPropagation(); void retry() }}
      className={cn(className, 'flex flex-col items-center justify-center gap-1 bg-muted text-xs text-muted-foreground')}>
      {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
      {!compact && <span>{retrying ? 'Loading preview…' : 'Retry preview'}</span>}
    </PlainButton>
  )
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={previewUrl} alt={alt} className={className} onError={() => setFailed(true)} />
}

/**
 * A HEIC photo (iPhone's default) as a form upload: storage never takes HEIC, so upload-frame
 * converts it to JPEG and keeps only that (ENG-1117). Returns the stored JPEG's read URL.
 */
export async function uploadHeicReferenceImage(file: File, isActive: () => boolean = () => true): Promise<string> {
  if (file.size > HEIC_UPLOAD_MAX_BYTES) throw new Error(HEIC_TOO_BIG_MESSAGE)
  const form = new FormData()
  form.append('file', file)
  const res = await fetch('/api/v1/ai-videos/upload-frame', { method: 'POST', body: form })
  const data = await res.json().catch(() => ({})) as { url?: unknown; error?: unknown }
  if (!isActive()) throw new Error('Upload cancelled')
  if (!res.ok || typeof data.url !== 'string' || !data.url) {
    throw new Error(typeof data.error === 'string' && data.error ? data.error : 'Could not upload that HEIC photo')
  }
  return data.url
}

/** Shared with Manual's first/last frame slots; endpoints remain the authority on file content. */
export async function uploadVideoReferenceFile(
  file: File,
  type: ClientVideoReference['type'],
  isActive: () => boolean = () => true,
): Promise<UploadedReferenceFile> {
  if (type === 'image' && looksLikeHeicFile(file)) return { url: await uploadHeicReferenceImage(file, isActive) }
  if (type === 'image') {
    const signRes = await fetch('/api/v1/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'seedance', fileSize: file.size, contentType: file.type }),
    })
    if (!signRes.ok) {
      const data = await signRes.json().catch(() => ({}))
      throw new Error(data.error || 'Failed to get upload URL')
    }
    const { signedUrl, publicUrl } = await signRes.json()
    if (!isActive()) throw new Error('Upload cancelled')
    const uploadRes = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file })
    if (!uploadRes.ok) throw new Error('Direct image upload failed')
    return { url: await completeReferenceImageUpload(publicUrl, 'seedance', isActive) }
  }

  if (type === 'video') {
    const signRes = await fetch('/api/v1/ai-videos/upload-video', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, fileSize: file.size, contentType: file.type }),
    })
    if (!signRes.ok) {
      const data = await signRes.json().catch(() => ({}))
      throw new Error(data.error || 'Failed to get upload URL')
    }
    const { signedUrl, publicUrl } = await signRes.json()
    const uploadRes = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file })
    if (!uploadRes.ok) {
      throw new Error(uploadRes.status === 413 ? 'Video exceeds 50MB limit' : 'Direct upload to storage failed')
    }
    const normRes = await fetch('/api/v1/ai-videos/normalize-reference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: publicUrl }),
    })
    if (!normRes.ok) {
      const data = await normRes.json().catch(() => ({}))
      throw new Error(data.error || 'Could not prepare this video')
    }
    const normalized = await normRes.json() as {
      url?: string; width?: number; height?: number; durationSec?: number; durationReceipt?: string
    }
    return {
      url: normalized.url || publicUrl,
      ...(typeof normalized.width === 'number' && { width: normalized.width }),
      ...(typeof normalized.height === 'number' && { height: normalized.height }),
      ...(typeof normalized.durationSec === 'number' && typeof normalized.durationReceipt === 'string' && {
        measuredDurationSec: normalized.durationSec,
        durationReceipt: normalized.durationReceipt,
      }),
    }
  }

  const body = new FormData()
  body.append('file', file)
  const res = await fetch('/api/v1/ai-videos/upload-audio', { method: 'POST', body })
  if (!res.ok) {
    if (res.status === 413) throw new Error(`${file.name} exceeds ${MAX_BYTES[type] / (1024 * 1024)}MB limit`)
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || 'Upload failed')
  }
  const data = await res.json()
  return { url: data.url }
}

function inspectVideo(file: File): Promise<VideoReferenceMetadata & { routerThumbnail: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    const cleanup = () => {
      clearTimeout(timeout)
      video.onloadeddata = null
      video.onerror = null
      video.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
    const fail = () => {
      cleanup()
      reject(new Error('Could not decode video file. Please use a valid MP4 or MOV.'))
    }
    const timeout = setTimeout(fail, 15_000)
    video.onerror = fail
    // loadeddata guarantees a decoded frame, not just readable container metadata.
    video.onloadeddata = () => {
      const { videoWidth: width, videoHeight: height, duration } = video
      if (!width || !height || !Number.isFinite(duration) || duration <= 0) {
        fail()
        return
      }
      try {
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 512 / Math.max(width, height))
        canvas.width = Math.max(1, Math.round(width * scale))
        canvas.height = Math.max(1, Math.round(height * scale))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Could not create a video preview')
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        let routerThumbnail = canvas.toDataURL('image/jpeg', 0.7)
        if (routerThumbnail.length > MAX_THUMBNAIL_CHARS) {
          canvas.width = Math.max(1, Math.floor(canvas.width / 2))
          canvas.height = Math.max(1, Math.floor(canvas.height / 2))
          context.drawImage(video, 0, 0, canvas.width, canvas.height)
          routerThumbnail = canvas.toDataURL('image/jpeg', 0.7)
        }
        if (!routerThumbnail.startsWith('data:image/jpeg;base64,') || routerThumbnail.length > MAX_THUMBNAIL_CHARS) {
          throw new Error('Could not create a bounded video preview')
        }
        cleanup()
        resolve({ width, height, duration, routerThumbnail })
      } catch (error) {
        cleanup()
        reject(error)
      }
    }
    video.src = url
  })
}

function referenceSeconds(durationSec: number | undefined): string | null {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec)) return null
  return `${Math.round(durationSec)}s`
}

export function VideoReferenceUploader({
  references, onChange, requireVisualCompanionForAudio, disabled, validateVideoMetadata, onUploadingChange,
  formatHint = 'IMG: jpg/png/webp (≤10MB), heic (≤4MB) · VID: mp4/mov (≤50MB) · AUD: wav/mp3 (≤15MB)',
  presentation = 'chips',
  limits = SEEDANCE_20_LIMITS,
  validateImageFile,
}: VideoReferenceUploaderProps) {
  const maxTotal = limits.maxTotal
  const maxCounts = { image: limits.maxImages, video: limits.maxVideos, audio: limits.maxAudio }
  const acceptedTypes = limits.maxAudio > 0 ? ACCEPTED_TYPES : [REFERENCE_IMAGE_ACCEPT, ...VIDEO_TYPES].join(',')
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const mounted = useRef(true)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [statusLabel, setStatusLabel] = useState('Uploading')
  const isUploading = uploadingCount > 0
  const locked = disabled || isUploading

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function handleFiles(files: File[]) {
    if (disabled || busy.current || references.length >= maxTotal || files.length === 0) return
    busy.current = true
    onUploadingChange?.(true)
    const toProcess = files.slice(0, maxTotal - references.length)
    setUploadingCount(toProcess.length)
    const newReferences: ClientVideoReference[] = []
    try {
      // Serial uploads preserve selection order and reserve capacity for the whole batch.
      for (const file of toProcess) {
        if (!mounted.current) break
        try {
          const type = fileCategory(file)
          if (!type) throw new Error(`Unsupported file type: ${file.name}`)
          const current = [...references, ...newReferences]
          if (maxCounts[type] === 0) throw new Error(`This model does not take ${type} files`)
          if (current.filter(ref => ref.type === type).length >= maxCounts[type]) {
            throw new Error(`Maximum ${maxCounts[type]} ${type} files allowed`)
          }
          if (file.size > MAX_BYTES[type]) throw new Error(`${file.name} exceeds ${MAX_BYTES[type] / (1024 * 1024)}MB limit`)
          if (type === 'audio' && requireVisualCompanionForAudio && !current.some(ref => ref.type !== 'audio')) {
            throw new Error('Audio requires at least one image or video reference')
          }
          if (type === 'image' && validateImageFile) {
            const imageError = await validateImageFile(file)
            if (imageError) throw new Error(imageError)
          }
          const metadata = type === 'video' ? await inspectVideo(file) : undefined
          const validationError = metadata && validateVideoMetadata?.(metadata)
          if (validationError) throw new Error(validationError)
          // Length rules belong to the caller. When they opted in, also stop a clip that
          // pushes the combined length over the model's cap, including earlier files in this batch.
          if (metadata && type === 'video' && validateVideoMetadata) {
            const already = current.reduce((sum, ref) => ref.type === 'video' ? sum + (ref.durationSec ?? 0) : sum, 0)
            if (already + metadata.duration > limits.maxTotalVideoSec) {
              throw new Error(`Combined reference video duration must not exceed ${limits.maxTotalVideoSec} seconds`)
            }
          }
          if (!mounted.current) break
          const oversized = metadata != null && (metadata.width * metadata.height > 927_408 || Math.max(metadata.width, metadata.height) > 1280)
          if (mounted.current) setStatusLabel(oversized ? 'Resizing' : 'Uploading')
          const id = crypto.randomUUID()
          const uploaded = await uploadVideoReferenceFile(file, type, () => mounted.current)
          newReferences.push({
            id, type, url: uploaded.url, fileName: file.name,
            ...(metadata && {
              durationSec: metadata.duration,
              width: uploaded.width ?? metadata.width,
              height: uploaded.height ?? metadata.height,
              routerThumbnail: metadata.routerThumbnail,
            }),
            ...(uploaded.measuredDurationSec !== undefined && uploaded.durationReceipt !== undefined && {
              measuredDurationSec: uploaded.measuredDurationSec,
              durationReceipt: uploaded.durationReceipt,
            }),
          })
        } catch (error) {
          if (mounted.current) toast.error(error instanceof Error ? error.message : 'Upload failed')
        } finally {
          if (mounted.current) setUploadingCount(count => count - 1)
        }
      }
      if (mounted.current && newReferences.length > 0) onChange([...references, ...newReferences])
    } finally {
      busy.current = false
      if (mounted.current) {
        setUploadingCount(0)
        onUploadingChange?.(false)
      }
    }
  }

  const fileInput = (
    <input ref={inputRef} type="file" aria-label="Upload references" accept={acceptedTypes} className="hidden" multiple disabled={locked}
      onChange={event => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        void handleFiles(files)
      }}
    />
  )

  const clearAll = references.length > 1 ? (
    <PlainButton
      type="button"
      onClick={() => onChange([])}
      disabled={locked}
      className="type-micro text-destructive transition-colors hover:text-destructive/80"
    >
      Clear all
    </PlainButton>
  ) : null

  if (presentation === 'grid') {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">{references.length} of {maxTotal}</span>
          {clearAll}
        </div>
        <div
          className="grid grid-cols-3 gap-2.5"
          onDragOver={event => { event.preventDefault(); if (!locked) setIsDragging(true) }}
          onDragLeave={event => { event.preventDefault(); setIsDragging(false) }}
          onDrop={event => {
            event.preventDefault()
            event.stopPropagation()
            setIsDragging(false)
            void handleFiles(Array.from(event.dataTransfer.files))
          }}
        >
          {references.map((ref, index) => {
            const seconds = referenceSeconds(ref.durationSec)
            return (
              <div key={ref.id} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
                {ref.type === 'image' ? (
                  <ReferenceImagePreview key={ref.url} url={ref.url} alt={ref.fileName} disabled={locked} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-1 px-2 text-center">
                    <span className="type-micro uppercase text-muted-foreground">
                      {ref.type === 'video' ? 'Video' : 'Audio'}
                    </span>
                    <span className="max-w-full truncate text-xs font-medium text-foreground">{ref.fileName}</span>
                    {ref.type === 'video' && seconds && (
                      <span className="type-micro uppercase text-muted-foreground">{seconds}</span>
                    )}
                  </div>
                )}
                <span className="absolute left-1.5 top-1.5 rounded-full bg-background/90 px-1.5 type-micro text-foreground">{index + 1}</span>
                <PlainButton
                  type="button"
                  onClick={() => onChange(references.filter(item => item.id !== ref.id))}
                  disabled={locked}
                  aria-label={`Remove ${ref.fileName}`}
                  className="absolute right-1.5 top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-foreground type-micro text-background"
                >
                  <XIcon className="h-2.5 w-2.5" />
                </PlainButton>
                {ref.type === 'image' && (
                  <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded-md bg-background/90 px-1.5 py-1 type-micro text-foreground" title={ref.fileName}>
                    {ref.fileName}
                  </span>
                )}
              </div>
            )
          })}
          {references.length < maxTotal && (
            <PlainButton
              type="button"
              disabled={locked}
              onClick={() => { if (!locked) inputRef.current?.click() }}
              className={cn(
                'flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted text-xs font-medium text-muted-foreground',
                isDragging && 'border-primary bg-accent',
                locked && 'pointer-events-none opacity-60',
              )}
            >
              {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {isUploading ? statusLabel : 'Add'}
            </PlainButton>
          )}
        </div>
        {fileInput}
        {isUploading && (
          <div role="status" className="text-xs text-muted-foreground">
            {statusLabel} {uploadingCount} file{uploadingCount !== 1 ? 's' : ''}...
          </div>
        )}
        <p className="type-micro text-muted-foreground">{formatHint}</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {references.length > 0 && (
        <>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Reference files ({references.length}/{maxTotal})</span>
            {clearAll}
          </div>
          <div className="flex flex-wrap gap-2">
            {references.map(ref => (
              <div key={ref.id} className="relative group flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 pl-1 pr-2 py-1 text-xs">
                {ref.type === 'image' ? (
                  <ReferenceImagePreview key={ref.url} url={ref.url} alt={ref.fileName} disabled={locked} compact className="h-6 w-6 rounded object-cover shrink-0" />
                ) : ref.routerThumbnail ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={ref.routerThumbnail} alt={ref.fileName} className="h-6 w-6 rounded object-cover shrink-0" />
                ) : (
                  <div className="h-6 w-6 rounded bg-muted flex items-center justify-center shrink-0">
                    {ref.type === 'video' ? <Film className="h-3.5 w-3.5" /> : <Music className="h-3.5 w-3.5" />}
                  </div>
                )}
                <span className="max-w-[70px] truncate text-muted-foreground" title={ref.fileName}>{ref.fileName}</span>
                {ref.type === 'video' && ref.width !== undefined && ref.height !== undefined && (
                  <span className="text-muted-foreground/60" title="Browser-reported dimensions">{ref.width}×{ref.height}</span>
                )}
                <PlainButton type="button" onClick={() => onChange(references.filter(item => item.id !== ref.id))} disabled={locked}
                  className="ml-0.5 text-muted-foreground/40 hover:text-destructive transition-colors" aria-label={`Remove ${ref.fileName}`}>
                  <XIcon className="h-3 w-3" />
                </PlainButton>
              </div>
            ))}
          </div>
        </>
      )}
      {references.length < maxTotal && (
        <div
          className={cn(
            'relative rounded-lg border-2 border-dashed transition-colors py-3 px-3 text-center cursor-pointer',
            isDragging ? 'border-primary bg-primary/5' : 'border-border/50 hover:border-primary/50',
            locked && 'opacity-60 pointer-events-none'
          )}
          onDragOver={event => { event.preventDefault(); if (!locked) setIsDragging(true) }}
          onDragLeave={event => { event.preventDefault(); setIsDragging(false) }}
          onDrop={event => {
            event.preventDefault()
            event.stopPropagation()
            setIsDragging(false)
            void handleFiles(Array.from(event.dataTransfer.files))
          }}
          onClick={() => { if (!locked) inputRef.current?.click() }}
        >
          {fileInput}
          {isUploading ? (
            <div role="status" className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {statusLabel} {uploadingCount} file{uploadingCount !== 1 ? 's' : ''}...
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <Upload className="h-4 w-4 text-muted-foreground/50" />
              <span className="text-xs text-muted-foreground/70">
                {isDragging
                  ? 'Drop files here'
                  : references.length === 0
                    ? 'Add reference files (optional)'
                    : 'Add another reference'}
              </span>
              <span className="text-xs text-muted-foreground/40">{formatHint}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
