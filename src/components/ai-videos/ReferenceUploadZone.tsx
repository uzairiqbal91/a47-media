'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import { Upload, X as XIcon, Image as ImageIcon, Film, Music, Loader2, ChevronDown, ImagePlus } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Seedance2ReferenceRole } from '@/lib/ai/ai-video-providers'

// ── Types ──

export type Seedance2Mode = 'none' | 'first_last_frame' | 'reference'

export interface UploadedReference {
  type: 'image' | 'video' | 'audio'
  url: string
  role: Seedance2ReferenceRole
  fileName: string
  /** Browser-observed estimate metadata; never authoritative for server billing. */
  durationSec?: number
}

interface ReferenceUploadZoneProps {
  references: UploadedReference[]
  onChange: (refs: UploadedReference[]) => void
  mode: Seedance2Mode
  onModeChange: (mode: Seedance2Mode) => void
  disabled?: boolean
}

// ── Limits ──

const MAX_IMAGES = 9
const MAX_VIDEOS = 3
const MAX_AUDIO = 3
const MAX_TOTAL = 12

const MAX_IMAGE_SIZE = 30 * 1024 * 1024
const MAX_VIDEO_SIZE = 50 * 1024 * 1024
const MAX_AUDIO_SIZE = 15 * 1024 * 1024

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp']
const ACCEPTED_VIDEO_TYPES = ['video/mp4', 'video/quicktime']
const ACCEPTED_AUDIO_TYPES = ['audio/mpeg', 'audio/wav', 'audio/x-wav']

const ALL_ACCEPTED = [...ACCEPTED_IMAGE_TYPES, ...ACCEPTED_VIDEO_TYPES, ...ACCEPTED_AUDIO_TYPES].join(',')
const IMAGES_ONLY = ACCEPTED_IMAGE_TYPES.join(',')

function detectFileCategory(file: File): 'image' | 'video' | 'audio' | null {
  if (ACCEPTED_IMAGE_TYPES.includes(file.type)) return 'image'
  if (ACCEPTED_VIDEO_TYPES.includes(file.type)) return 'video'
  if (ACCEPTED_AUDIO_TYPES.includes(file.type)) return 'audio'
  return null
}

function getMaxSize(type: 'image' | 'video' | 'audio'): number {
  if (type === 'image') return MAX_IMAGE_SIZE
  if (type === 'video') return MAX_VIDEO_SIZE
  return MAX_AUDIO_SIZE
}

// ── Video validation ──

const MIN_VIDEO_PIXELS = 409_600    // 640×640
const MAX_VIDEO_PIXELS = 927_408    // ~834×1112
const MIN_VIDEO_DURATION = 2
const MAX_VIDEO_DURATION = 15
const MIN_VIDEO_DIM = 300
const MAX_VIDEO_DIM = 6000

interface VideoValidation {
  valid: boolean
  width: number
  height: number
  duration: number
  error?: string
}

function validateVideo(file: File): Promise<VideoValidation> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'

    const cleanup = () => URL.revokeObjectURL(url)

    video.onloadedmetadata = () => {
      cleanup()
      const w = video.videoWidth
      const h = video.videoHeight
      const dur = video.duration

      if (!w || !h) {
        resolve({ valid: false, width: 0, height: 0, duration: 0, error: 'Could not read video dimensions. Please use a valid MP4 or MOV file.' })
        return
      }

      const pixels = w * h
      const ratio = w / h

      if (w < MIN_VIDEO_DIM || h < MIN_VIDEO_DIM) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video too small (${w}×${h}). Minimum ${MIN_VIDEO_DIM}px on each side.` })
        return
      }
      if (w > MAX_VIDEO_DIM || h > MAX_VIDEO_DIM) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video too large (${w}×${h}). Maximum ${MAX_VIDEO_DIM}px on each side.` })
        return
      }
      if (ratio < 0.4 || ratio > 2.5) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video aspect ratio ${ratio.toFixed(2)} is out of range. Must be between 0.4 and 2.5.` })
        return
      }
      if (pixels < MIN_VIDEO_PIXELS) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video resolution too low (${w}×${h} = ${pixels.toLocaleString()} pixels). Minimum ~640×640 (${MIN_VIDEO_PIXELS.toLocaleString()} pixels).` })
        return
      }
      if (pixels > MAX_VIDEO_PIXELS) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video resolution too high (${w}×${h} = ${pixels.toLocaleString()} pixels). Maximum ~720p (${MAX_VIDEO_PIXELS.toLocaleString()} pixels). Please use a 480p or 720p video.` })
        return
      }
      if (dur < MIN_VIDEO_DURATION) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video too short (${dur.toFixed(1)}s). Minimum ${MIN_VIDEO_DURATION} seconds.` })
        return
      }
      if (dur > MAX_VIDEO_DURATION) {
        resolve({ valid: false, width: w, height: h, duration: dur, error: `Video too long (${dur.toFixed(1)}s). Maximum ${MAX_VIDEO_DURATION} seconds per reference video.` })
        return
      }

      resolve({ valid: true, width: w, height: h, duration: dur })
    }

    video.onerror = () => {
      cleanup()
      resolve({ valid: false, width: 0, height: 0, duration: 0, error: 'Could not read video file. Please use a valid MP4 or MOV.' })
    }

    video.src = url
  })
}

const MODE_OPTIONS: { value: Seedance2Mode; label: string; description: string }[] = [
  { value: 'none', label: 'Text only', description: 'No references' },
  { value: 'first_last_frame', label: 'First & last frame', description: 'Start/end images' },
  { value: 'reference', label: 'Reference generation', description: 'Images, videos, audio' },
]

// ── Component ──

export function ReferenceUploadZone({ references, onChange, mode, onModeChange, disabled }: ReferenceUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const firstFrameRef = useRef<HTMLInputElement>(null)
  const lastFrameRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [modeOpen, setModeOpen] = useState(false)
  const modeRef = useRef<HTMLDivElement>(null)

  const imageCount = references.filter(r => r.type === 'image').length
  const videoCount = references.filter(r => r.type === 'video').length
  const audioCount = references.filter(r => r.type === 'audio').length
  const isUploading = uploadingCount > 0

  const firstFrame = references.find(r => r.role === 'first_frame')
  const lastFrame = references.find(r => r.role === 'last_frame')

  // Close mode dropdown on outside click
  useEffect(() => {
    if (!modeOpen) return
    function handleClick(e: MouseEvent) {
      if (modeRef.current && !modeRef.current.contains(e.target as Node)) setModeOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [modeOpen])

  const canAddMore = mode === 'reference' && references.length < MAX_TOTAL && !disabled

  // ── Upload helpers ──

  const uploadImage = useCallback(async (file: File): Promise<string | null> => {
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: formData })
      if (!res.ok) {
        if (res.status === 413) {
          throw new Error(`Image too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 4MB. Resize or compress the image.`)
        }
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Upload failed')
      }
      const data = await res.json()
      return data.url
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload image')
      return null
    }
  }, [])

  const uploadAudio = useCallback(async (file: File): Promise<string | null> => {
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await fetch('/api/ai-videos/upload-audio', { method: 'POST', body: formData })
      if (!res.ok) {
        if (res.status === 413) {
          throw new Error(`Audio too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 15MB.`)
        }
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Upload failed')
      }
      const data = await res.json()
      return data.url
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload audio')
      return null
    }
  }, [])

  const uploadVideo = useCallback(async (file: File): Promise<string | null> => {
    try {
      const signRes = await fetch('/api/ai-videos/upload-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, fileSize: file.size, contentType: file.type }),
      })
      if (!signRes.ok) {
        const data = await signRes.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to get upload URL')
      }
      const { signedUrl, publicUrl } = await signRes.json()
      const uploadRes = await fetch(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      })
      if (!uploadRes.ok) {
        if (uploadRes.status === 413) {
          throw new Error(`Video too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 50MB.`)
        }
        throw new Error('Direct upload to storage failed')
      }
      return publicUrl
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload video')
      return null
    }
  }, [])

  // ── First/Last Frame upload ──

  async function handleFrameUpload(slot: 'first_frame' | 'last_frame', file: File) {
    const category = detectFileCategory(file)
    if (category !== 'image') {
      toast.error('Only images are allowed for first/last frame')
      return
    }
    if (file.size > MAX_IMAGE_SIZE) {
      toast.error(`Image exceeds ${Math.round(MAX_IMAGE_SIZE / (1024 * 1024))}MB limit`)
      return
    }
    setUploadingCount(prev => prev + 1)
    const url = await uploadImage(file)
    setUploadingCount(prev => prev - 1)
    if (!url) return

    // Replace existing frame of same slot, keep the other
    const updated = references.filter(r => r.role !== slot)
    updated.push({ type: 'image', url, role: slot, fileName: file.name })
    onChange(updated)
  }

  // ── Reference mode upload ──

  const handleFiles = useCallback(async (files: File[]) => {
    if (!canAddMore) return
    const toProcess = files.slice(0, MAX_TOTAL - references.length)
    setUploadingCount(prev => prev + toProcess.length)

    const newRefs: UploadedReference[] = []
    for (const file of toProcess) {
      const category = detectFileCategory(file)
      if (!category) {
        toast.error(`Unsupported file type: ${file.name}`)
        setUploadingCount(prev => prev - 1)
        continue
      }
      const currentOfType = references.filter(r => r.type === category).length + newRefs.filter(r => r.type === category).length
      const maxOfType = category === 'image' ? MAX_IMAGES : category === 'video' ? MAX_VIDEOS : MAX_AUDIO
      if (currentOfType >= maxOfType) {
        toast.error(`Maximum ${maxOfType} ${category} files allowed`)
        setUploadingCount(prev => prev - 1)
        continue
      }
      if (file.size > getMaxSize(category)) {
        toast.error(`${file.name} exceeds ${Math.round(getMaxSize(category) / (1024 * 1024))}MB limit`)
        setUploadingCount(prev => prev - 1)
        continue
      }
      // Validate video resolution + duration before uploading
      let videoDurationSec: number | undefined
      if (category === 'video') {
        const validation = await validateVideo(file)
        if (!validation.valid) {
          toast.error(validation.error ?? 'Invalid video', { duration: 6000 })
          setUploadingCount(prev => prev - 1)
          continue
        }
        videoDurationSec = validation.duration
      }
      if (category === 'audio') {
        const hasImageOrVideo = references.some(r => r.type === 'image' || r.type === 'video') ||
          newRefs.some(r => r.type === 'image' || r.type === 'video')
        if (!hasImageOrVideo) {
          toast.error('Audio requires at least one image or video reference')
          setUploadingCount(prev => prev - 1)
          continue
        }
      }

      let url: string | null = null
      if (category === 'image') url = await uploadImage(file)
      else if (category === 'video') url = await uploadVideo(file)
      else if (category === 'audio') url = await uploadAudio(file)

      if (url) {
        const role: Seedance2ReferenceRole = category === 'image' ? 'reference_image'
          : category === 'video' ? 'reference_video' : 'reference_audio'
        newRefs.push({
          type: category,
          url,
          role,
          fileName: file.name,
          ...(videoDurationSec !== undefined && { durationSec: videoDurationSec }),
        })
      }
      setUploadingCount(prev => prev - 1)
    }
    if (newRefs.length > 0) onChange([...references, ...newRefs])
  }, [canAddMore, references, onChange, uploadImage, uploadVideo, uploadAudio])

  function handleRemove(index: number) {
    onChange(references.filter((_, i) => i !== index))
  }

  function handleModeSwitch(newMode: Seedance2Mode) {
    if (newMode === mode) { setModeOpen(false); return }
    // Clear references when switching modes
    if (references.length > 0) {
      onChange([])
    }
    onModeChange(newMode)
    setModeOpen(false)
  }

  // ── Drag handlers (reference mode only) ──
  function handleDragOver(e: React.DragEvent) { e.preventDefault(); e.stopPropagation(); if (canAddMore) setIsDragging(true) }
  function handleDragLeave(e: React.DragEvent) { e.preventDefault(); e.stopPropagation(); setIsDragging(false) }
  async function handleDrop(e: React.DragEvent) {
    e.preventDefault(); e.stopPropagation(); setIsDragging(false)
    if (!canAddMore) return
    await handleFiles(Array.from(e.dataTransfer.files))
  }
  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) await handleFiles(files)
    e.target.value = ''
  }

  const TypeIcon = ({ type }: { type: 'image' | 'video' | 'audio' }) => {
    if (type === 'image') return <ImageIcon className="h-3.5 w-3.5" />
    if (type === 'video') return <Film className="h-3.5 w-3.5" />
    return <Music className="h-3.5 w-3.5" />
  }

  const currentModeOption = MODE_OPTIONS.find(o => o.value === mode) ?? MODE_OPTIONS[0]

  return (
    <div className="space-y-2">
      {/* Mode selector */}
      <div className="flex items-center justify-between">
        <div ref={modeRef} className="relative">
          <button
            type="button"
            onClick={() => setModeOpen(!modeOpen)}
            disabled={disabled}
            className={cn(
              'flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
              mode === 'none'
                ? 'border-border text-muted-foreground hover:border-primary/50'
                : 'border-primary/30 bg-primary/5 text-primary'
            )}
          >
            {mode === 'first_last_frame' && <ImagePlus className="h-3 w-3" />}
            {mode === 'reference' && <Film className="h-3 w-3" />}
            {currentModeOption.label}
            <ChevronDown className={cn('h-3 w-3 transition-transform', modeOpen && 'rotate-180')} />
          </button>

          {modeOpen && (
            <div className="absolute z-50 mt-1 w-52 rounded-lg border border-border bg-background shadow-lg overflow-hidden">
              {MODE_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleModeSwitch(opt.value)}
                  className={cn(
                    'w-full flex flex-col items-start px-3 py-2 text-left transition-colors',
                    mode === opt.value ? 'bg-primary/5' : 'hover:bg-muted/50'
                  )}
                >
                  <span className={cn('text-xs font-medium', mode === opt.value ? 'text-primary' : 'text-foreground')}>
                    {opt.label}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{opt.description}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {mode === 'reference' && references.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {imageCount > 0 && `${imageCount}/${MAX_IMAGES} img`}
            {videoCount > 0 && ` · ${videoCount}/${MAX_VIDEOS} vid`}
            {audioCount > 0 && ` · ${audioCount}/${MAX_AUDIO} aud`}
          </span>
        )}
      </div>

      {/* ── First & Last Frame mode ── */}
      {mode === 'first_last_frame' && (
        <div className="flex items-start gap-3">
          {/* First frame slot */}
          <div
            className={cn(
              'relative w-20 h-20 rounded-lg border-2 border-dashed transition-all duration-300 cursor-pointer',
              firstFrame ? 'border-border' : 'border-border/50 hover:border-primary/50',
              isUploading && 'opacity-60 pointer-events-none'
            )}
            onClick={() => !firstFrame && firstFrameRef.current?.click()}
          >
            <input ref={firstFrameRef} type="file" accept={IMAGES_ONLY} className="hidden"
              onChange={async (e) => { const f = e.target.files?.[0]; if (f) await handleFrameUpload('first_frame', f); e.target.value = '' }}
            />
            {firstFrame ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={firstFrame.url} alt="First frame" className="w-full h-full object-cover rounded-lg" />
                <button type="button" onClick={(e) => { e.stopPropagation(); onChange(references.filter(r => r.role !== 'first_frame')) }}
                  className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive">
                  <XIcon className="h-2.5 w-2.5" />
                </button>
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
                <span className="text-[10px] text-muted-foreground/50 leading-tight text-center">First</span>
              </div>
            )}
          </div>

          {/* Arrow between frames */}
          <div className="flex items-center h-20 text-muted-foreground/30">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5-5 5M6 12h12" />
            </svg>
          </div>

          {/* Last frame slot */}
          <div
            className={cn(
              'relative w-20 h-20 rounded-lg border-2 border-dashed transition-all duration-300 cursor-pointer',
              lastFrame ? 'border-border' : 'border-border/50 hover:border-primary/50',
              isUploading && 'opacity-60 pointer-events-none'
            )}
            onClick={() => !lastFrame && lastFrameRef.current?.click()}
          >
            <input ref={lastFrameRef} type="file" accept={IMAGES_ONLY} className="hidden"
              onChange={async (e) => { const f = e.target.files?.[0]; if (f) await handleFrameUpload('last_frame', f); e.target.value = '' }}
            />
            {lastFrame ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={lastFrame.url} alt="Last frame" className="w-full h-full object-cover rounded-lg" />
                <button type="button" onClick={(e) => { e.stopPropagation(); onChange(references.filter(r => r.role !== 'last_frame')) }}
                  className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive">
                  <XIcon className="h-2.5 w-2.5" />
                </button>
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
                <span className="text-[10px] text-muted-foreground/50 leading-tight text-center">Last</span>
              </div>
            )}
          </div>

          <p className="text-[10px] text-muted-foreground/60 leading-snug pt-1 flex-1">
            Guide start and end frames. Prompt is optional.
          </p>
        </div>
      )}

      {/* ── Reference generation mode ── */}
      {mode === 'reference' && (
        <>
          {/* Uploaded reference chips */}
          {references.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {references.map((ref, i) => (
                <div key={i} className="relative group flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 pl-1 pr-2 py-1 text-xs">
                  {ref.type === 'image' ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={ref.url} alt={ref.fileName} className="h-6 w-6 rounded object-cover shrink-0" />
                  ) : (
                    <div className="h-6 w-6 rounded bg-muted flex items-center justify-center shrink-0">
                      <TypeIcon type={ref.type} />
                    </div>
                  )}
                  <span className="max-w-[70px] truncate text-muted-foreground" title={ref.fileName}>{ref.fileName}</span>
                  <button type="button" onClick={() => handleRemove(i)} disabled={disabled}
                    className="ml-0.5 text-muted-foreground/40 hover:text-destructive transition-colors" aria-label={`Remove ${ref.fileName}`}>
                    <XIcon className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Drop zone */}
          {canAddMore && (
            <div
              className={cn(
                'relative rounded-lg border-2 border-dashed transition-colors py-3 px-3 text-center cursor-pointer',
                isDragging ? 'border-primary bg-primary/5' : 'border-border/50 hover:border-primary/50',
                (isUploading || disabled) && 'opacity-60 pointer-events-none'
              )}
              onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
            >
              <input ref={inputRef} type="file" accept={ALL_ACCEPTED} className="hidden" onChange={handleFileChange} multiple disabled={disabled} />
              {isUploading ? (
                <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Uploading {uploadingCount} file{uploadingCount !== 1 ? 's' : ''}...
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1">
                  <Upload className="h-4 w-4 text-muted-foreground/50" />
                  <span className="text-xs text-muted-foreground/70">Drop images, videos, or audio</span>
                  <span className="text-xs text-muted-foreground/40">
                    IMG: jpg/png/webp · VID: mp4/mov (480p–720p, ≤50MB, ≤15s) · AUD: wav/mp3 (≤15MB)
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Hint for prompt referencing */}
          {references.length > 0 && (
            <p className="text-[10px] text-muted-foreground/50">
              Tip: Use @Image 1, @Video 1, @Audio 1 in your prompt to reference uploads.
            </p>
          )}
        </>
      )}
    </div>
  )
}
