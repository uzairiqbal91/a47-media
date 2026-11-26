'use client'

import { useState, useRef, useEffect, type RefObject } from 'react'
import { toast } from 'sonner'
import { X as XIcon, Film, ChevronDown, ImagePlus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Segmented } from '@/components/creation/segmented'
import type { Seedance2ReferenceRole } from '@/lib/ai/ai-video-providers'
import { seedanceReferenceLimits, type SeedanceReferenceLimits } from '@/lib/ai/ai-video-models'
import {
  VideoReferenceUploader, ReferenceImagePreview, uploadVideoReferenceFile, REFERENCE_IMAGE_TYPES, REFERENCE_IMAGE_ACCEPT, MAX_REFERENCE_IMAGE_BYTES,
  type ClientVideoReference, type VideoReferenceMetadata,
} from './VideoReferenceUploader'
import { PlainButton } from '@/components/ui/plain-button'
import { validateImageDimensions } from './video-form/image-constants'
import { looksLikeHeicFile } from '@/lib/media/heic-shared'

export type Seedance2Mode = 'none' | 'first_last_frame' | 'reference'

export interface UploadedReference {
  id?: string
  type: 'image' | 'video' | 'audio'
  url: string
  role: Seedance2ReferenceRole
  fileName: string
  /** Browser-observed estimate metadata; never authoritative for server billing. */
  durationSec?: number
  /** Server-measured clip length and its signature (ENG-1334); the only length the hold trusts. */
  measuredDurationSec?: number
  durationReceipt?: string
  routerThumbnail?: string
}

interface ReferenceUploadZoneProps {
  references: UploadedReference[]
  onChange: (refs: UploadedReference[]) => void
  mode: Seedance2Mode
  onModeChange: (mode: Seedance2Mode) => void
  disabled?: boolean
  /** New Direction: Frames | References. The dropdown stays for the current form. */
  tabs?: boolean
  /** Restrict the modes a model supports. Defaults to all three. */
  allowedModes?: readonly Seedance2Mode[]
  /** Seedance enforces pixel and aspect limits on reference clips; other models only need a length check. */
  videoLimits?: 'seedance' | 'duration'
  /** The selected model's clip length and count limits (ENG-1193). Defaults to Seedance 2.0's. */
  referenceLimits?: SeedanceReferenceLimits
  /**
   * Wan needs a start frame before a last frame, crops a last frame of another shape to the start
   * frame's, and keeps the pixel limits of its other picture uploads (ENG-1743).
   */
  frameRules?: 'seedance' | 'wan'
}

type FrameSize = { width: number; height: number }

async function wanImageError(file: File): Promise<string | undefined> {
  const checked = await validateImageDimensions(file)
  return checked.valid ? undefined : checked.error ?? 'Invalid image dimensions'
}

/** Shapes count as different when their width-to-height ratios are more than 2% apart. */
function shapesDiffer(first: FrameSize | undefined, last: FrameSize | undefined): boolean {
  if (!first || !last) return false
  const firstRatio = first.width / first.height
  return Math.abs(firstRatio - last.width / last.height) > firstRatio * 0.02
}

const IMAGES_ONLY = REFERENCE_IMAGE_ACCEPT
const SEEDANCE_20_LIMITS = seedanceReferenceLimits('seedance-2-0')

function validateVideoLength(dur: number, { minVideoSec, maxVideoSec }: SeedanceReferenceLimits): string | undefined {
  if (dur < minVideoSec) return `Video too short (${dur.toFixed(1)}s). Minimum ${minVideoSec} seconds.`
  if (dur > maxVideoSec) return `Video too long (${dur.toFixed(1)}s). Maximum ${maxVideoSec} seconds per reference video.`
}

function validateSeedanceVideo({ width: w, height: h }: VideoReferenceMetadata): string | undefined {
  const pixels = w * h
  const ratio = w / h
  if (w < 300 || h < 300) return `Video too small (${w}×${h}). Minimum 300px on each side.`
  if (w > 6000 || h > 6000) return `Video too large (${w}×${h}). Maximum 6000px on each side.`
  if (ratio < 0.4 || ratio > 2.5) return `Video aspect ratio ${ratio.toFixed(2)} is out of range. Must be between 0.4 and 2.5.`
  if (pixels < 409_600) return `Video resolution too low (${w}×${h} = ${pixels.toLocaleString()} pixels). Minimum ~640×640 (409,600 pixels).`
}

const MODE_OPTIONS: { value: Seedance2Mode; label: string; description: string }[] = [
  { value: 'none', label: 'Text only', description: 'No references' },
  { value: 'first_last_frame', label: 'First & last frame', description: 'Start/end images' },
  { value: 'reference', label: 'Reference generation', description: 'Images, videos, audio' },
]

const FRAME_TABS = [
  { value: 'first_last_frame' as const, label: 'Frames' },
  { value: 'reference' as const, label: 'References' },
]

const ALL_MODES: readonly Seedance2Mode[] = ['none', 'first_last_frame', 'reference']

export function ReferenceUploadZone({ references, onChange, mode: requestedMode, onModeChange, disabled, tabs = false, allowedModes = ALL_MODES, videoLimits = 'seedance', referenceLimits = SEEDANCE_20_LIMITS, frameRules = 'seedance' }: ReferenceUploadZoneProps) {
  const mode = allowedModes.includes(requestedMode) ? requestedMode : allowedModes[0] ?? 'none'
  const modeOptions = MODE_OPTIONS.filter(option => allowedModes.includes(option.value))
  const validateVideo = (metadata: VideoReferenceMetadata) =>
    (videoLimits === 'seedance' ? validateSeedanceVideo(metadata) : undefined)
    ?? validateVideoLength(metadata.duration, referenceLimits)
  const showTabSwitch = allowedModes.includes('reference') && allowedModes.includes('first_last_frame')
  const firstFrameRef = useRef<HTMLInputElement>(null)
  const lastFrameRef = useRef<HTMLInputElement>(null)
  const frameUploadBusy = useRef(false)
  const mounted = useRef(true)
  const [isUploading, setIsUploading] = useState(false)
  const [frameSizes, setFrameSizes] = useState<Record<string, FrameSize>>({})
  const [modeOpen, setModeOpen] = useState(false)
  const modeRef = useRef<HTMLDivElement>(null)
  const referenceIds = useRef(new WeakMap<UploadedReference, string>())
  const clientReferences: ClientVideoReference[] = references.map(ref => {
    let id = ref.id ?? referenceIds.current.get(ref)
    if (!id) {
      id = crypto.randomUUID()
      referenceIds.current.set(ref, id)
    }
    return { ...ref, id }
  })
  const firstFrame = references.find(ref => ref.role === 'first_frame')
  const lastFrame = references.find(ref => ref.role === 'last_frame')
  const wanFrames = frameRules === 'wan'
  const lastFrameLocked = wanFrames && !firstFrame
  const lastFrameCropped = wanFrames && shapesDiffer(
    firstFrame && frameSizes[firstFrame.url],
    lastFrame && frameSizes[lastFrame.url],
  )
  const audioAllowed = referenceLimits.maxAudio > 0

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!modeOpen) return
    function handleClick(event: MouseEvent) {
      if (modeRef.current && !modeRef.current.contains(event.target as Node)) setModeOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [modeOpen])

  async function handleFrameUpload(slot: 'first_frame' | 'last_frame', file: File) {
    if (disabled || frameUploadBusy.current) return
    if (!REFERENCE_IMAGE_TYPES.includes(file.type) && !looksLikeHeicFile(file)) {
      toast.error('Only JPEG, PNG, WebP, or HEIC images are allowed for first/last frame')
      return
    }
    if (file.size > MAX_REFERENCE_IMAGE_BYTES) {
      toast.error('Image exceeds 10MB limit')
      return
    }
    frameUploadBusy.current = true
    setIsUploading(true)
    try {
      let size: FrameSize | undefined
      if (wanFrames) {
        const checked = await validateImageDimensions(file)
        if (!checked.valid) {
          if (mounted.current) toast.error(checked.error ?? 'Invalid image dimensions')
          return
        }
        if (checked.width && checked.height) size = { width: checked.width, height: checked.height }
      }
      const uploaded = await uploadVideoReferenceFile(file, 'image', () => mounted.current)
      if (mounted.current) {
        if (size) setFrameSizes(current => ({ ...current, [uploaded.url]: size }))
        if (tabs && mode !== 'first_last_frame') onModeChange('first_last_frame')
        onChange([...references.filter(ref => ref.role !== slot), { type: 'image', url: uploaded.url, role: slot, fileName: file.name }])
      }
    } catch (error) {
      if (mounted.current) toast.error(error instanceof Error ? error.message : 'Failed to upload image')
    } finally {
      frameUploadBusy.current = false
      if (mounted.current) setIsUploading(false)
    }
  }

  function handleModeSwitch(newMode: Seedance2Mode) {
    if (newMode === mode) { setModeOpen(false); return }
    if (references.length > 0) onChange([])
    onModeChange(newMode)
    setModeOpen(false)
  }

  const currentModeOption = modeOptions.find(option => option.value === mode) ?? modeOptions[0] ?? MODE_OPTIONS[0]

  function pickTab(next: 'first_last_frame' | 'reference') {
    if (disabled || isUploading) return
    if (next === 'reference') {
      if (mode === 'reference') return
      if (references.length > 0) onChange([])
      onModeChange('reference')
      return
    }
    if (mode !== 'reference') {
      if (mode === 'none') onModeChange('first_last_frame')
      return
    }
    if (references.length > 0) onChange([])
    onModeChange('first_last_frame')
  }

  if (tabs) {
    const frames = mode !== 'reference'
    return (
      <div className="space-y-3">
        {showTabSwitch && (
          <Segmented label="Video input" options={FRAME_TABS} value={frames ? 'first_last_frame' : 'reference'} onChange={pickTab} />
        )}
        {frames ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <FrameCard
                title="Start frame"
                alt="First frame"
                inputLabel="Upload first frame"
                removeLabel="Remove first frame"
                fileName={firstFrame?.fileName}
                url={firstFrame?.url}
                inputRef={firstFrameRef}
                disabled={disabled || isUploading}
                onPick={file => { void handleFrameUpload('first_frame', file) }}
                onClear={() => onChange(references.filter(ref => ref.role !== 'first_frame' && !(wanFrames && ref.role === 'last_frame')))}
              />
              <FrameCard
                title="Last frame"
                alt="Last frame"
                inputLabel="Upload last frame"
                removeLabel="Remove last frame"
                fileName={lastFrame?.fileName}
                url={lastFrame?.url}
                inputRef={lastFrameRef}
                disabled={disabled || isUploading || lastFrameLocked}
                hint={lastFrameLocked ? 'Add a start frame first' : undefined}
                onPick={file => { void handleFrameUpload('last_frame', file) }}
                onClear={() => onChange(references.filter(ref => ref.role !== 'last_frame'))}
              />
            </div>
            <p className="type-micro text-muted-foreground">
              Optional. Leave both empty and the video is made from the prompt. {wanFrames ? 'A last frame needs a start frame.' : 'A last frame can stand on its own.'}
              {lastFrameCropped && <span className="block pt-1">The video follows your start frame&apos;s shape. The last frame will be cropped to fit.</span>}
            </p>
          </>
        ) : (
          <>
            <VideoReferenceUploader
              references={clientReferences}
              onChange={refs => onChange(refs.map(ref => ({
                ...ref,
                role: ref.type === 'image' ? 'reference_image' : ref.type === 'video' ? 'reference_video' : 'reference_audio',
              })))}
              requireVisualCompanionForAudio
              validateVideoMetadata={validateVideo}
              validateImageFile={wanFrames ? wanImageError : undefined}
              limits={referenceLimits}
              formatHint={audioAllowed
                ? `Pictures, video, or audio. Up to ${referenceLimits.maxImages} pictures, ${referenceLimits.maxVideos} videos, and ${referenceLimits.maxAudio} audio.`
                : `Pictures or video. Up to ${referenceLimits.maxTotal} files, including ${referenceLimits.maxVideos} video of ${referenceLimits.minVideoSec}–${referenceLimits.maxVideoSec} seconds.`}
              presentation="grid"
              disabled={disabled}
            />
            {references.length > 0 && (
              <p className="type-micro text-muted-foreground">
                {audioAllowed
                  ? 'Use @Image 1, @Video 1, or @Audio 1 in the prompt to point at a file.'
                  : 'Use @Image 1 or @Video 1 in the prompt to point at a file.'}
              </p>
            )}
          </>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {/* Mode selector */}
      <div className="flex items-center justify-between">
        <div ref={modeRef} className="relative">
          <PlainButton
            type="button"
            onClick={() => setModeOpen(!modeOpen)}
            disabled={disabled || isUploading}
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
          </PlainButton>

          {modeOpen && (
            <div className="absolute z-50 mt-1 w-52 rounded-lg border border-border bg-background shadow-lg overflow-hidden">
              {modeOptions.map(opt => (
                <PlainButton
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
                  <span className="type-micro text-muted-foreground">{opt.description}</span>
                </PlainButton>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── First & Last Frame mode ── */}
      {mode === 'first_last_frame' && (
        <div className="flex items-start gap-3">
          {/* First frame slot */}
          <div
            className={cn(
              'relative w-20 h-20 rounded-lg border-2 border-dashed transition-all duration-300 cursor-pointer',
              firstFrame ? 'border-border' : 'border-border/50 hover:border-primary/50',
              (disabled || isUploading) && 'opacity-60 pointer-events-none'
            )}
            onClick={() => !disabled && !isUploading && !firstFrame && firstFrameRef.current?.click()}
          >
            <input ref={firstFrameRef} type="file" aria-label="Upload first frame" disabled={disabled || isUploading} accept={IMAGES_ONLY} className="hidden"
              onChange={async (e) => { const f = e.target.files?.[0]; if (f) await handleFrameUpload('first_frame', f); e.target.value = '' }}
            />
            {firstFrame ? (
              <>
                <ReferenceImagePreview key={firstFrame.url} url={firstFrame.url} alt="First frame" disabled={disabled || isUploading} className="w-full h-full object-cover rounded-lg" />
                <PlainButton type="button" disabled={disabled || isUploading} onClick={(e) => { e.stopPropagation(); onChange(references.filter(r => r.role !== 'first_frame')) }} aria-label="Remove first frame"
                  className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive">
                  <XIcon className="h-2.5 w-2.5" />
                </PlainButton>
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
                <span className="type-micro text-muted-foreground/50 text-center">First</span>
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
              (disabled || isUploading) && 'opacity-60 pointer-events-none'
            )}
            onClick={() => !disabled && !isUploading && !lastFrame && lastFrameRef.current?.click()}
          >
            <input ref={lastFrameRef} type="file" aria-label="Upload last frame" disabled={disabled || isUploading} accept={IMAGES_ONLY} className="hidden"
              onChange={async (e) => { const f = e.target.files?.[0]; if (f) await handleFrameUpload('last_frame', f); e.target.value = '' }}
            />
            {lastFrame ? (
              <>
                <ReferenceImagePreview key={lastFrame.url} url={lastFrame.url} alt="Last frame" disabled={disabled || isUploading} className="w-full h-full object-cover rounded-lg" />
                <PlainButton type="button" disabled={disabled || isUploading} onClick={(e) => { e.stopPropagation(); onChange(references.filter(r => r.role !== 'last_frame')) }} aria-label="Remove last frame"
                  className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive">
                  <XIcon className="h-2.5 w-2.5" />
                </PlainButton>
              </>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
                <span className="type-micro text-muted-foreground/50 text-center">Last</span>
              </div>
            )}
          </div>

          <p className="type-micro text-muted-foreground/60 pt-1 flex-1">
            Guide start and end frames. Prompt is optional.
          </p>
        </div>
      )}

      {mode === 'reference' && (
        <>
          <VideoReferenceUploader
            references={clientReferences}
            onChange={refs => onChange(refs.map(ref => ({
              ...ref,
              role: ref.type === 'image' ? 'reference_image' : ref.type === 'video' ? 'reference_video' : 'reference_audio',
            })))}
            requireVisualCompanionForAudio
            validateVideoMetadata={validateVideo}
            limits={referenceLimits}
            formatHint={`IMG: jpg/png/webp (≤10MB), heic (≤4MB) · VID: mp4/mov (resized to 720p, ≤50MB, ${referenceLimits.minVideoSec}–${referenceLimits.maxVideoSec}s) · AUD: wav/mp3 (≤15MB)`}
            disabled={disabled}
          />
          {references.length > 0 && (
            <p className="type-micro text-muted-foreground/50">
              Tip: Use @Image 1, @Video 1, @Audio 1 in your prompt to reference uploads.
            </p>
          )}
        </>
      )}
    </div>
  )
}

function FrameCard({
  title, alt, inputLabel, removeLabel, fileName, url, inputRef, disabled, hint = 'Optional', onPick, onClear,
}: {
  title: string
  alt: string
  inputLabel: string
  removeLabel: string
  fileName?: string
  url?: string
  inputRef: RefObject<HTMLInputElement | null>
  disabled: boolean
  hint?: string
  onPick: (file: File) => void
  onClear: () => void
}) {
  return (
    <div
      className={cn(
        'relative flex min-h-28 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted px-2 py-3 text-center',
        !url && !disabled && 'cursor-pointer',
        disabled && 'pointer-events-none opacity-60',
      )}
      onClick={() => { if (!disabled && !url) inputRef.current?.click() }}
    >
      <input
        ref={inputRef}
        type="file"
        aria-label={inputLabel}
        disabled={disabled}
        accept={IMAGES_ONLY}
        className="hidden"
        onChange={event => {
          const file = event.target.files?.[0]
          if (file) onPick(file)
          event.target.value = ''
        }}
      />
      {url ? (
        <>
          <ReferenceImagePreview key={url} url={url} alt={alt} disabled={disabled} className="h-16 w-full rounded-lg object-cover" />
          {fileName && <span className="max-w-full truncate type-micro text-foreground">{fileName}</span>}
          <PlainButton
            type="button"
            disabled={disabled}
            aria-label={removeLabel}
            onClick={event => { event.stopPropagation(); onClear() }}
            className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-border bg-background text-muted-foreground hover:text-destructive"
          >
            <XIcon className="h-2.5 w-2.5" />
          </PlainButton>
        </>
      ) : (
        <>
          <ImagePlus className="h-4 w-4 text-muted-foreground" />
          <span className="text-xs font-medium text-foreground">{title}</span>
          <span className="type-micro text-muted-foreground">{hint}</span>
        </>
      )}
    </div>
  )
}
