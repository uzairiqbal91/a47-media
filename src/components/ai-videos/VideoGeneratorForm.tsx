'use client'

import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react'
import { toast } from 'sonner'
import { Sparkles, Zap, ImagePlus, X as XIcon, Volume2, Music, ChevronDown, Upload, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, getDefaultOptions, calculateVideoCreditCost, isSeedance2, type ModelId } from '@/lib/ai/ai-video-models'
import { ModelTabSelector } from './ModelTabSelector'
import { ReferenceUploadZone, type UploadedReference, type Seedance2Mode } from './ReferenceUploadZone'
import type { SubmitFormData } from './AiVideoStudio'

interface VideoGeneratorFormProps {
  onSubmit: (data: SubmitFormData) => Promise<void>
  isSubmitting: boolean
  prefillData?: Partial<SubmitFormData> | null
  availableSlots: number
}

export interface VideoGeneratorFormHandle {
  focusPrompt: () => void
}

// ── Image constraints ──

const MIN_IMAGE_PX = 300
const MAX_IMAGE_PX = 6000
const MAX_FILE_SIZE_MB_BYTEPLUS = 4
const MAX_FILE_SIZE_MB_DASHSCOPE = 10
const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp'

function validateImageDimensions(file: File): Promise<{ valid: boolean; error?: string }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      const { naturalWidth: w, naturalHeight: h } = img
      if (w < MIN_IMAGE_PX || h < MIN_IMAGE_PX) {
        resolve({ valid: false, error: `Image too small (${w}×${h}). Minimum ${MIN_IMAGE_PX}×${MIN_IMAGE_PX} pixels required.` })
      } else if (w > MAX_IMAGE_PX || h > MAX_IMAGE_PX) {
        resolve({ valid: false, error: `Image too large (${w}×${h}). Maximum ${MAX_IMAGE_PX}×${MAX_IMAGE_PX} pixels allowed.` })
      } else {
        resolve({ valid: true })
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve({ valid: false, error: 'Could not read image. Please use a JPEG or PNG file.' })
    }
    img.src = url
  })
}

// ── Frame Upload Slot ────────────────────────────────────────

interface FrameUploadSlotProps {
  label: string
  url: string | null
  isUploading: boolean
  onUpload: (file: File) => Promise<void>
  onClear: () => void
}

function FrameUploadSlot({ label, url, isUploading, onUpload, onClear }: FrameUploadSlotProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    await onUpload(file)
    e.target.value = ''
  }

  return (
    <div
      className={cn(
        'relative w-16 h-16 rounded-lg border-2 border-dashed transition-all duration-300',
        url ? 'border-border cursor-default' : 'border-border/50 hover:border-primary/50 cursor-pointer',
        isUploading ? 'opacity-60 pointer-events-none' : ''
      )}
      onClick={() => !url && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleFileChange}
      />
      {isUploading ? (
        <Spinner className="absolute inset-0 m-auto h-4 w-4" />
      ) : url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} className="w-full h-full object-cover rounded-lg" />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClear() }}
            className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive"
            aria-label={`Remove ${label}`}
          >
            <XIcon className="h-2.5 w-2.5" />
          </button>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
          <span className="text-xs text-muted-foreground/50 leading-tight text-center">{label}</span>
        </div>
      )}
    </div>
  )
}

// ── Image Drop Zone (drag-and-drop + click, single or multi) ──

interface ImageDropZoneProps {
  urls: string[]
  maxFiles: number
  isUploading: boolean
  onUpload: (files: File[]) => Promise<void>
  onClear: (index: number) => void
  maxSizeMB: number
  helpText?: string
}

function ImageDropZone({ urls, maxFiles, isUploading, onUpload, onClear, maxSizeMB, helpText }: ImageDropZoneProps) {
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
              <button
                type="button"
                onClick={() => onClear(i)}
                className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive"
                aria-label={`Remove image ${i + 1}`}
              >
                <svg className="h-2.5 w-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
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
      <p className="text-[10px] text-muted-foreground/60 mt-1.5 leading-snug">
        {helpText}
        {' '}Max {maxSizeMB} MB per image, {MIN_IMAGE_PX}–{MAX_IMAGE_PX}px. JPEG, PNG, or WebP.
        {maxFiles > 1 && ` (${urls.length}/${maxFiles})`}
      </p>
    </div>
  )
}

// ── Ratio Icon ───────────────────────────────────────────────

function RatioIcon({ ratio, className }: { ratio: string; className?: string }) {
  const dims: Record<string, { w: number; h: number }> = {
    '16:9':     { w: 16, h: 9  },
    '4:3':      { w: 4,  h: 3  },
    '1:1':      { w: 1,  h: 1  },
    '3:4':      { w: 3,  h: 4  },
    '9:16':     { w: 9,  h: 16 },
    '21:9':     { w: 21, h: 9  },
    'adaptive': { w: 10, h: 10 },
  }
  const d = dims[ratio] ?? { w: 1, h: 1 }
  const maxDim = 16
  const scale = maxDim / Math.max(d.w, d.h)
  const w = Math.round(d.w * scale)
  const h = Math.round(d.h * scale)
  const x = Math.round((maxDim - w) / 2)
  const y = Math.round((maxDim - h) / 2)

  if (ratio === 'adaptive') {
    return (
      <svg className={className} viewBox="0 0 16 16" fill="none">
        <path d="M8 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3z" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" />
      </svg>
    )
  }

  return (
    <svg className={className} viewBox="0 0 16 16" fill="none">
      <rect x={x} y={y} width={w} height={h} rx={1} stroke="currentColor" strokeWidth={1.5} />
    </svg>
  )
}

// ── Toggle Switch ────────────────────────────────────────────

function ToggleSwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40',
        checked ? 'bg-primary' : 'bg-muted'
      )}
      role="switch"
      aria-checked={checked}
      aria-label={label}
    >
      <span className={cn(
        'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform',
        checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
      )} />
    </button>
  )
}

// ── Main Component ───────────────────────────────────────────

export const VideoGeneratorForm = forwardRef<VideoGeneratorFormHandle, VideoGeneratorFormProps>(
function VideoGeneratorForm({ onSubmit, isSubmitting, prefillData, availableSlots }, ref) {
  const [selectedModelId, setSelectedModelId] = useState<ModelId>('seedance-2-0')
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [options, setOptions] = useState<Record<string, unknown>>(getDefaultOptions('seedance-2-0'))
  const [isEnhancing, setIsEnhancing] = useState(false)

  // Seedance-specific frame uploads
  const [firstFrameUrl, setFirstFrameUrl] = useState<string | null>(null)
  const [lastFrameUrl, setLastFrameUrl] = useState<string | null>(null)
  const [isUploadingFirst, setIsUploadingFirst] = useState(false)
  const [isUploadingLast, setIsUploadingLast] = useState(false)

  // I2V image upload
  const [i2vImageUrl, setI2vImageUrl] = useState<string | null>(null)
  const [isUploadingI2v, setIsUploadingI2v] = useState(false)

  // R2V reference images (up to 5)
  const [r2vImageUrls, setR2vImageUrls] = useState<string[]>([])
  const [isUploadingR2v, setIsUploadingR2v] = useState(false)

  // Seedance 2.0 multimodal references
  const [s2Mode, setS2Mode] = useState<Seedance2Mode>('none')
  const [s2References, setS2References] = useState<UploadedReference[]>([])

  // Audio upload (T2V + I2V)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [audioFileName, setAudioFileName] = useState<string | null>(null)
  const [isUploadingAudio, setIsUploadingAudio] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useImperativeHandle(ref, () => ({
    focusPrompt: () => textareaRef.current?.focus(),
  }))

  const modelConfig = AI_VIDEO_MODELS[selectedModelId]
  // Use a loose type for options so we can access dynamic keys without TS union narrowing issues
  const modelOptions = modelConfig.options as Record<string, { type: string; choices?: readonly string[]; labels?: readonly string[]; default: unknown; min?: number; max?: number; step?: number; help?: string }>
  const maxPromptChars = modelConfig.maxPromptChars
  const maxNegativeChars = modelConfig.maxNegativePromptChars
  const promptLength = prompt.length
  const promptPercentage = (promptLength / maxPromptChars) * 100

  // Model capability flags — declared early so handlers below can reference them
  const isSeedance = selectedModelId === 'seedance-1-5'
  const isSeedance2Model = isSeedance2(selectedModelId)
  const isI2V = 'requiresImage' in modelConfig && modelConfig.requiresImage === true
  const isR2V = 'requiresReferences' in modelConfig && modelConfig.requiresReferences === true
  const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true

  // Reset options when model changes
  function handleModelChange(newModelId: ModelId) {
    setSelectedModelId(newModelId)
    setOptions(getDefaultOptions(newModelId))
    // Clear model-specific uploads
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setI2vImageUrl(null)
    setR2vImageUrls([])
    setS2Mode('none')
    setS2References([])
    setAudioUrl(null)
    setAudioFileName(null)
  }

  // Apply prefill data when "Try Again" is clicked
  useEffect(() => {
    if (prefillData) {
      if (prefillData.prompt !== undefined) setPrompt(prefillData.prompt)
      if (prefillData.negativePrompt !== undefined) setNegativePrompt(prefillData.negativePrompt ?? '')
      if (prefillData.options) setOptions(prefillData.options)
      if (prefillData.model && prefillData.model in AI_VIDEO_MODELS) {
        setSelectedModelId(prefillData.model as ModelId)
      }
      // Seedance frames
      if (prefillData.options?.firstFrameUrl) setFirstFrameUrl(prefillData.options.firstFrameUrl as string)
      if (prefillData.options?.lastFrameUrl) setLastFrameUrl(prefillData.options.lastFrameUrl as string)
      // I2V
      if (prefillData.options?.imgUrl) setI2vImageUrl(prefillData.options.imgUrl as string)
      // R2V
      if (Array.isArray(prefillData.options?.media)) setR2vImageUrls((prefillData.options.media as Array<{ url: string }>).map(m => m.url))
      // Audio
      if (prefillData.options?.audioUrl) {
        setAudioUrl(prefillData.options.audioUrl as string)
        setAudioFileName('audio (retry)')
      }
      // Seedance 2.0 references
      if (Array.isArray(prefillData.options?.references)) {
        const refs = prefillData.options.references as Array<{ type: string; url: string; role: string; fileName?: string }>
        const restored = refs.map(r => ({
          type: r.type as 'image' | 'video' | 'audio',
          url: r.url,
          role: r.role as UploadedReference['role'],
          fileName: r.fileName ?? `${r.type} (reuse)`,
        }))
        setS2References(restored)
        // Auto-detect mode from restored references
        if (restored.some(r => r.role === 'first_frame' || r.role === 'last_frame')) {
          setS2Mode('first_last_frame')
        } else if (restored.length > 0) {
          setS2Mode('reference')
        }
      }
    }
  }, [prefillData])

  function handleOptionChange(key: string, value: unknown) {
    setOptions(prev => ({ ...prev, [key]: value }))
  }

  const isDashScopeModel = modelConfig.provider === 'dashscope'
  const maxFileSizeMB = isDashScopeModel ? MAX_FILE_SIZE_MB_DASHSCOPE : MAX_FILE_SIZE_MB_BYTEPLUS

  // Multi-file upload handler for ImageDropZone (I2V + R2V)
  async function handleMultiFileUpload(slot: 'i2v' | 'r2v', files: File[]) {
    for (const file of files) {
      await handleFrameUpload(slot, file)
    }
  }

  async function handleFrameUpload(slot: 'first' | 'last' | 'i2v' | 'r2v', file: File) {
    if (file.size > maxFileSizeMB * 1024 * 1024) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1)
      toast.error(`Image is too large (${sizeMB} MB). Maximum file size is ${maxFileSizeMB} MB.`)
      return
    }

    const { valid, error: dimError } = await validateImageDimensions(file)
    if (!valid) {
      toast.error(dimError ?? 'Invalid image dimensions')
      return
    }

    const setUploading = slot === 'first' ? setIsUploadingFirst
      : slot === 'last' ? setIsUploadingLast
      : slot === 'i2v' ? setIsUploadingI2v
      : setIsUploadingR2v
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: formData })
      if (!res.ok) {
        if (res.status === 413) {
          toast.error(`Image too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 4MB. Resize or compress the image.`)
          return
        }
        const { error } = await res.json().catch(() => ({ error: 'Upload failed' }))
        toast.error(error ?? 'Failed to upload image')
        return
      }
      const { url } = await res.json()
      if (slot === 'first') setFirstFrameUrl(url)
      else if (slot === 'last') setLastFrameUrl(url)
      else if (slot === 'i2v') setI2vImageUrl(url)
      else if (slot === 'r2v') setR2vImageUrls(prev => [...prev, url])
    } finally {
      setUploading(false)
    }
  }

  async function handleEnhancePrompt() {
    if (isEnhancing || prompt.trim().length === 0) return
    setIsEnhancing(true)
    try {
      const res = await fetch('/api/ai-videos/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          model: selectedModelId,
          generateAudio: Boolean(options.generateAudio),
          duration: options.duration || 5,
          firstFrameUrl: firstFrameUrl || undefined,
          lastFrameUrl: lastFrameUrl || undefined,
          referenceImageUrl: undefined,
          ...(isSeedance2Model && s2References.length > 0 && {
            references: s2References.map(r => ({ type: r.type, url: r.url, role: r.role })),
          }),
        }),
      })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Enhancement failed' }))
        toast.error(error ?? 'Failed to enhance prompt')
        return
      }
      const { enhancedPrompt } = await res.json()
      if (enhancedPrompt) setPrompt(enhancedPrompt)
    } catch {
      toast.error('Failed to enhance prompt. Please try again.')
    } finally {
      setIsEnhancing(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (isSubmitting || promptLength === 0 || promptLength > maxPromptChars) return
    if (isUploadingFirst || isUploadingLast || isUploadingI2v || isUploadingR2v || isUploadingAudio) return

    // I2V requires an image
    if (isI2V && !i2vImageUrl) {
      toast.error('Please upload an image to animate.')
      return
    }

    // R2V requires at least one reference
    if (isR2V && r2vImageUrls.length === 0) {
      toast.error('Please upload at least one reference image.')
      return
    }

    const submitOptions: Record<string, unknown> = { ...options }

    // Seedance 1.5 frame URLs
    if (selectedModelId === 'seedance-1-5') {
      if (firstFrameUrl) submitOptions.firstFrameUrl = firstFrameUrl
      if (lastFrameUrl) submitOptions.lastFrameUrl = lastFrameUrl
    }

    // Seedance 2.0 multimodal references
    if (isSeedance2Model && s2References.length > 0) {
      submitOptions.references = s2References.map(r => ({
        type: r.type,
        url: r.url,
        role: r.role,
        fileName: r.fileName,
      }))
    }

    // I2V image
    if (isI2V && i2vImageUrl) {
      submitOptions.imgUrl = i2vImageUrl
    }

    // R2V references
    if (isR2V && r2vImageUrls.length > 0) {
      submitOptions.media = r2vImageUrls.map((url, i) => ({ type: 'image', url, name: `ref_${i + 1}.jpg` }))
    }

    // Audio (T2V + I2V)
    if (audioUrl && supportsAudio) {
      submitOptions.audioUrl = audioUrl
    }

    await onSubmit({
      prompt,
      negativePrompt: isSeedance2Model ? undefined : (negativePrompt.trim() || undefined),
      model: selectedModelId,
      options: submitOptions,
    })

    setPrompt('')
    setNegativePrompt('')
    setOptions(getDefaultOptions(selectedModelId))
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setI2vImageUrl(null)
    setR2vImageUrls([])
    setS2Mode('none')
    setS2References([])
    setAudioUrl(null)
    setAudioFileName(null)
  }

  async function handleAudioUpload(file: File) {
    const MAX_AUDIO_SIZE = 15 * 1024 * 1024
    if (file.size > MAX_AUDIO_SIZE) {
      toast.error(`Audio file is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum is 15 MB.`)
      return
    }
    const validTypes = ['audio/mpeg', 'audio/wav', 'audio/x-wav']
    if (!validTypes.includes(file.type)) {
      toast.error('Audio must be WAV or MP3.')
      return
    }

    setIsUploadingAudio(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/ai-videos/upload-audio', { method: 'POST', body: formData })
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Upload failed' }))
        toast.error(data.error || 'Failed to upload audio')
        return
      }
      const { url } = await res.json()
      setAudioUrl(url)
      setAudioFileName(file.name)
    } catch {
      toast.error('Failed to upload audio')
    } finally {
      setIsUploadingAudio(false)
    }
  }

  const durationSec = Number(options.duration ?? 5)
  const frames = Math.round(durationSec * 24)
  const quantity = Math.min(Number(options.quantity ?? 1), 4)
  const resolution = String(options.resolution ?? '720p')

  // Credit cost preview
  const perVideoCost = calculateVideoCreditCost(selectedModelId, durationSec, resolution)
  const totalCreditCost = perVideoCost * quantity

  // Check which options this model has (isSeedance/isSeedance2Model/isI2V/isR2V/supportsAudio declared above)
  const hasRatio = 'ratio' in modelOptions
  const hasDuration = 'duration' in modelOptions
  const hasResolution = 'resolution' in modelOptions
  const hasQuantity = 'quantity' in modelOptions
  const hasGenerateAudio = 'generateAudio' in modelOptions
  const hasPromptExtend = 'promptExtend' in modelOptions

  return (
    <form onSubmit={handleSubmit} className="flex flex-col h-full">
      {/* ── Model Selector ── */}
      <div className="px-4 pt-4 pb-2">
        <ModelTabSelector selectedModel={selectedModelId} onSelect={handleModelChange} />
      </div>

      {/* ── ZONE 1: Fixed prompt top ── */}
      <div className="px-6 py-4 border-b border-border">
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-semibold text-foreground">
            {isI2V ? 'Describe the motion' : isR2V ? 'Describe the scene' : 'Describe your video'}
          </label>
          <div className="flex items-center gap-2">
            {isSeedance2Model && (
              <a
                href="https://docs.byteplus.com/en/docs/ModelArk/2222480"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-muted-foreground/50 hover:text-primary transition-colors"
              >
                Prompt guide ↗
              </a>
            )}
            {promptLength > 0 && (
              <span className={cn(
                'text-xs tabular-nums',
                promptPercentage >= 100 ? 'text-destructive font-medium' :
                promptPercentage >= 90  ? 'text-amber-500' :
                'text-muted-foreground'
              )}>
                {promptLength} / {maxPromptChars}
              </span>
            )}
          </div>
        </div>
        <textarea
          ref={textareaRef}
          id="prompt"
          rows={3}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={
            isI2V ? 'The subject slowly turns to face the camera, hair blowing in the wind...'
            : isR2V ? 'The character walks through a neon-lit cyberpunk street at night...'
            : 'A cinematic aerial shot of a newsroom at night, warm lights glowing through glass windows...'
          }
          className={cn(
            'w-full rounded-lg border px-3 py-2.5 text-sm resize-none',
            'bg-background text-foreground placeholder:text-muted-foreground/60',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'transition-colors',
            promptLength > maxPromptChars ? 'border-destructive' : 'border-input'
          )}
          maxLength={maxPromptChars + 100}
        />

        {/* Enhance prompt button — Seedance only (Wan uses DashScope's native prompt_extend) */}
        {/* Disabled when video/audio refs are attached — can't analyze those, would produce blind guesses */}
        {(isSeedance || isSeedance2Model) && prompt.trim().length > 0 && (() => {
          const hasVideoOrAudioRefs = s2References.some(r => r.type === 'video' || r.type === 'audio')
          return (
            <div className="flex items-center justify-end gap-2 mt-2">
              {hasVideoOrAudioRefs && (
                <span className="text-[10px] text-muted-foreground/60">
                  Use [Video 1], [Audio 1] in your prompt
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleEnhancePrompt}
                disabled={isEnhancing || isSubmitting || hasVideoOrAudioRefs}
                className="gap-1 text-[10px] h-6 px-1.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary disabled:opacity-40"
                title={hasVideoOrAudioRefs ? 'Enhance is not available when video or audio references are attached' : undefined}
              >
                {isEnhancing ? (
                  <>
                    <Spinner className="h-3 w-3" />
                    Enhancing...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3" />
                    {isSeedance2Model ? 'Enhance (Seedance 2.0)' : isSeedance ? 'Enhance (1.5)' : 'Enhance'}
                  </>
                )}
              </Button>
            </div>
          )
        })()}
      </div>

      {/* ── ZONE 2: Scrollable settings ── */}
      <div className="flex-1 overflow-y-auto min-h-0 px-6 py-5 space-y-4">
        {/* I2V: Image upload (required) — drag-and-drop */}
        {isI2V && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Source image <span className="text-destructive">*</span>
            </label>
            <ImageDropZone
              urls={i2vImageUrl ? [i2vImageUrl] : []}
              maxFiles={1}
              isUploading={isUploadingI2v}
              onUpload={(files) => handleMultiFileUpload('i2v', files)}
              onClear={() => setI2vImageUrl(null)}
              maxSizeMB={maxFileSizeMB}
              helpText="Upload an image to animate. Aspect ratio is derived from image dimensions."
            />
          </div>
        )}

        {/* R2V: Reference images (required, up to 5) — drag-and-drop, multi-select */}
        {isR2V && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Reference images <span className="text-destructive">*</span>
            </label>
            <ImageDropZone
              urls={r2vImageUrls}
              maxFiles={5}
              isUploading={isUploadingR2v}
              onUpload={(files) => handleMultiFileUpload('r2v', files)}
              onClear={(i) => setR2vImageUrls(prev => prev.filter((_, j) => j !== i))}
              maxSizeMB={maxFileSizeMB}
              helpText="Upload 1–5 reference images for character-consistent generation."
            />
          </div>
        )}

        {/* Seedance 2.0: Mode selector + references */}
        {isSeedance2Model && (
          <ReferenceUploadZone
            references={s2References}
            onChange={setS2References}
            mode={s2Mode}
            onModeChange={setS2Mode}
            disabled={isSubmitting}
          />
        )}

        {/* Seedance 1.5: Frame guides */}
        {isSeedance && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Frame guides</label>
            <div className="flex items-start gap-3">
              <FrameUploadSlot
                label="First frame"
                url={firstFrameUrl}
                isUploading={isUploadingFirst}
                onUpload={(file) => handleFrameUpload('first', file)}
                onClear={() => setFirstFrameUrl(null)}
              />
              <FrameUploadSlot
                label="Last frame"
                url={lastFrameUrl}
                isUploading={isUploadingLast}
                onUpload={(file) => handleFrameUpload('last', file)}
                onClear={() => setLastFrameUrl(null)}
              />
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Guide start and end motion.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Aspect ratio (icon-grid for Seedance, pill-group for Wan T2V) */}
        {hasRatio && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Aspect ratio</label>
            <div className="flex flex-wrap gap-1.5">
              {(modelOptions.ratio.choices ?? []).map((choice, i) => {
                const ratioValue = String(options.ratio ?? modelOptions.ratio.default)
                const labels = modelOptions.ratio.labels ?? null
                return (
                  <button key={choice} type="button" onClick={() => handleOptionChange('ratio', choice)}
                    className={cn(
                      'flex flex-col items-center gap-0.5 rounded-lg border px-2.5 py-2 text-[10px] font-medium transition-colors min-w-[40px]',
                      ratioValue === choice
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                    )}>
                    {modelOptions.ratio.type === 'icon-grid' && (
                      <RatioIcon ratio={choice} className="h-4 w-4" />
                    )}
                    <span>{labels ? labels[i] : choice}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Duration slider */}
        {hasDuration && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Duration</label>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={modelOptions.duration.min ?? 2}
                max={modelOptions.duration.max ?? 10}
                step={modelOptions.duration.step ?? 1}
                value={durationSec}
                onChange={e => handleOptionChange('duration', Number(e.target.value))}
                className="flex-1 accent-primary h-4"
              />
              <span className="text-xs font-medium text-foreground tabular-nums whitespace-nowrap">
                {durationSec}s <span className="text-muted-foreground/60">/ {frames}f</span>
              </span>
            </div>
          </div>
        )}

        {/* Output sound toggle */}
        {hasGenerateAudio && (
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
              <label className="text-xs text-muted-foreground">Output sound</label>
            </div>
            <ToggleSwitch
              checked={Boolean(options.generateAudio)}
              onChange={(v) => handleOptionChange('generateAudio', v)}
              label="Output sound"
            />
          </div>
        )}

        {/* Prompt extend toggle (Wan models — DashScope native) */}
        {hasPromptExtend && (
          <div className="flex items-center justify-between">
            <div>
              <label className="text-xs text-muted-foreground">Prompt Extend</label>
              <p className="text-[10px] text-muted-foreground/60">DashScope expands your prompt automatically</p>
            </div>
            <ToggleSwitch
              checked={Boolean(options.promptExtend)}
              onChange={(v) => handleOptionChange('promptExtend', v)}
              label="Prompt Extend"
            />
          </div>
        )}

        {/* Advanced Settings (audio upload) */}
        {supportsAudio && (
          <>
            <button
              type="button"
              onClick={() => setShowAdvanced(prev => !prev)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors w-full"
            >
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showAdvanced && 'rotate-180')} />
              Advanced Settings
              {audioUrl && <Music className="h-3 w-3 text-primary ml-auto" />}
            </button>

            {showAdvanced && (
              <div className="space-y-3 pl-1">
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Custom audio track</label>
                  <p className="text-[10px] text-muted-foreground/60 mb-2">
                    WAV or MP3, max 15 MB. Replaces AI-generated audio.
                  </p>

                  {audioUrl ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
                      <Music className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="text-xs text-foreground truncate flex-1">{audioFileName}</span>
                      <button
                        type="button"
                        onClick={() => { setAudioUrl(null); setAudioFileName(null) }}
                        className="text-muted-foreground hover:text-destructive transition-colors"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : isUploadingAudio ? (
                    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3">
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">Uploading audio...</span>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-3 cursor-pointer hover:border-primary/50 hover:bg-muted/30 transition-colors">
                      <Upload className="h-4 w-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">Drop audio file or click to browse</span>
                      <input
                        type="file"
                        accept="audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) handleAudioUpload(file)
                          e.target.value = ''
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        <div className="border-b border-border" />

        {/* Resolution pills */}
        {hasResolution && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Resolution</label>
            <div className="flex gap-1.5">
              {(modelOptions.resolution.choices ?? []).map(choice => (
                <button key={choice} type="button" onClick={() => handleOptionChange('resolution', choice)}
                  className={cn(
                    'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                    resolution === choice
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                  )}>
                  {choice}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Quantity */}
        {hasQuantity && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Quantity</label>
            <div className="flex gap-1.5">
              {Array.from(
                { length: (modelOptions.quantity.max ?? 4) - (modelOptions.quantity.min ?? 1) + 1 },
                (_, i) => i + (modelOptions.quantity.min ?? 1)
              ).map(n => (
                <button key={n} type="button" onClick={() => handleOptionChange('quantity', n)}
                  className={cn(
                    'rounded-md border px-3 py-1.5 text-xs font-medium transition-colors',
                    quantity === n
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                  )}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Negative prompt — not supported for Seedance 2.0 (undocumented) */}
        {!isSeedance2Model && <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="negative-prompt" className="text-xs text-muted-foreground">
              Negative prompt
            </label>
            {negativePrompt.length > 0 && (
              <span className={cn(
                'text-[10px] tabular-nums',
                negativePrompt.length > maxNegativeChars ? 'text-destructive font-medium' : 'text-muted-foreground'
              )}>
                {negativePrompt.length} / {maxNegativeChars}
              </span>
            )}
          </div>
          <textarea
            id="negative-prompt"
            rows={2}
            value={negativePrompt}
            onChange={e => setNegativePrompt(e.target.value)}
            placeholder="blurry, low quality, watermark..."
            className={cn(
              'w-full rounded-lg border px-3 py-2 text-sm resize-none',
              'bg-background text-foreground placeholder:text-muted-foreground',
              'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
              'transition-colors',
              negativePrompt.length > maxNegativeChars ? 'border-destructive' : 'border-input'
            )}
            maxLength={maxNegativeChars + 100}
          />
        </div>}
      </div>

      {/* ── ZONE 3: Pinned generate button ── */}
      <div className="px-6 py-4 border-t border-border">
        {/* Credit cost breakdown */}
        {promptLength > 0 && (
          <div className="mb-3 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {durationSec}s × {resolution}{quantity > 1 ? ` × ${quantity}` : ''}
              </span>
              <span className="font-semibold text-foreground">
                {totalCreditCost} credit{totalCreditCost !== 1 ? 's' : ''}
              </span>
            </div>
            {isDashScopeModel && (
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                DashScope models use more credits than Seedance
              </p>
            )}
          </div>
        )}

        {availableSlots === 0 && !isSubmitting && (
          <p className="text-xs text-amber-500 mb-2 text-center">All slots in use — wait for a video to finish.</p>
        )}
        <Button
          type="submit"
          disabled={
            isSubmitting ||
            promptLength === 0 ||
            promptLength > maxPromptChars ||
            negativePrompt.length > maxNegativeChars ||
            isUploadingFirst ||
            isUploadingLast ||
            isUploadingI2v ||
            isUploadingR2v ||
            isUploadingAudio ||
            (isI2V && !i2vImageUrl) ||
            (isR2V && r2vImageUrls.length === 0) ||
            availableSlots === 0
          }
          className="w-full gap-1.5 shadow-[0px_10px_15px_rgba(255,60,81,0.2),0px_4px_6px_rgba(255,60,81,0.2)] hover:shadow-[0px_14px_20px_rgba(255,60,81,0.3),0px_6px_8px_rgba(255,60,81,0.3)] transition-all duration-300"
        >
          {isSubmitting ? (
            <>
              <Spinner className="h-4 w-4" />
              Generating...
            </>
          ) : (
            <>
              <Zap className="h-4 w-4" />
              Generate{quantity > 1 ? ` ×${quantity}` : ''}
              <span className="text-xs opacity-70">({totalCreditCost} cr)</span>
            </>
          )}
        </Button>
      </div>
    </form>
  )
})

VideoGeneratorForm.displayName = 'VideoGeneratorForm'
