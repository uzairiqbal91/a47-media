'use client'

import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, getDefaultOptions, calculateVideoCreditCost, isSeedanceResolution, type ModelId, type SeedanceResolution } from '@/lib/ai/ai-video-models'
import type { SubmitFormData } from './AiVideoStudio'

// Only one model now
const MODEL_ID: ModelId = 'seedance-1-5'

interface VideoGeneratorFormProps {
  onSubmit: (data: SubmitFormData) => Promise<void>
  isSubmitting: boolean
  prefillData?: Partial<SubmitFormData> | null
  availableSlots: number
}

export interface VideoGeneratorFormHandle {
  focusPrompt: () => void
}

// ── Image dimension validation (Seedance 1.5 Pro: 300–6000px) ──

const MIN_IMAGE_PX = 300
const MAX_IMAGE_PX = 6000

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
        'relative w-16 h-16 rounded-lg border-2 border-dashed transition-colors',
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
            <svg className="h-2.5 w-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <svg className="h-4 w-4 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          <span className="text-[10px] text-muted-foreground/50 leading-tight text-center">{label}</span>
        </div>
      )}
    </div>
  )
}

// ── Ratio Icon ───────────────────────────────────────────────

function RatioIcon({ ratio, className }: { ratio: string; className?: string }) {
  const dims: Record<string, { w: number; h: number }> = {
    '21:9':     { w: 21, h: 9  },
    '16:9':     { w: 16, h: 9  },
    '4:3':      { w: 4,  h: 3  },
    '1:1':      { w: 1,  h: 1  },
    '3:4':      { w: 3,  h: 4  },
    '9:16':     { w: 9,  h: 16 },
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

// ── Main Component ───────────────────────────────────────────

export const VideoGeneratorForm = forwardRef<VideoGeneratorFormHandle, VideoGeneratorFormProps>(
function VideoGeneratorForm({ onSubmit, isSubmitting, prefillData, availableSlots }, ref) {
  const model: ModelId = MODEL_ID
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [options, setOptions] = useState<Record<string, unknown>>(getDefaultOptions(MODEL_ID))
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [isEnhancing, setIsEnhancing] = useState(false)

  const [firstFrameUrl, setFirstFrameUrl] = useState<string | null>(null)
  const [lastFrameUrl, setLastFrameUrl] = useState<string | null>(null)
  const [referenceImageUrl, setReferenceImageUrl] = useState<string | null>(null)
  const [isUploadingFirst, setIsUploadingFirst] = useState(false)
  const [isUploadingLast, setIsUploadingLast] = useState(false)
  const [isUploadingRef, setIsUploadingRef] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useImperativeHandle(ref, () => ({
    focusPrompt: () => textareaRef.current?.focus(),
  }))

  const selectedModel = AI_VIDEO_MODELS[model]
  const maxPromptChars = selectedModel.maxPromptChars
  const maxNegativeChars = selectedModel.maxNegativePromptChars
  const promptLength = prompt.length
  const promptPercentage = (promptLength / maxPromptChars) * 100

  // Apply prefill data when "Try Again" is clicked
  useEffect(() => {
    if (prefillData) {
      if (prefillData.prompt !== undefined) setPrompt(prefillData.prompt)
      if (prefillData.negativePrompt !== undefined) setNegativePrompt(prefillData.negativePrompt ?? '')
      if (prefillData.options) setOptions(prefillData.options)
      if (prefillData.negativePrompt || prefillData.options?.referenceImageUrl) setShowAdvanced(true)
      if (prefillData.options?.firstFrameUrl) setFirstFrameUrl(prefillData.options.firstFrameUrl as string)
      if (prefillData.options?.lastFrameUrl) setLastFrameUrl(prefillData.options.lastFrameUrl as string)
      if (prefillData.options?.referenceImageUrl) setReferenceImageUrl(prefillData.options.referenceImageUrl as string)
    }
  }, [prefillData])

  function handleOptionChange(key: string, value: unknown) {
    setOptions(prev => ({ ...prev, [key]: value }))
  }

  async function handleFrameUpload(slot: 'first' | 'last' | 'reference', file: File) {
    // Client-side file size check (4MB — Vercel body limit)
    const MAX_FILE_SIZE_MB = 4
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1)
      toast.error(`Image is too large (${sizeMB} MB). Maximum file size is ${MAX_FILE_SIZE_MB} MB. Try compressing it or using a lower-resolution export.`)
      return
    }

    // Client-side dimension validation (Seedance 1.5 Pro: 300–6000px)
    const { valid, error: dimError } = await validateImageDimensions(file)
    if (!valid) {
      toast.error(dimError!)
      return
    }

    const setUploading = slot === 'first' ? setIsUploadingFirst : slot === 'last' ? setIsUploadingLast : setIsUploadingRef
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: formData })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Upload failed' }))
        toast.error(error ?? 'Failed to upload image')
        return
      }
      const { url } = await res.json()
      if (slot === 'first') setFirstFrameUrl(url)
      else if (slot === 'last') setLastFrameUrl(url)
      else setReferenceImageUrl(url)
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
          generateAudio: Boolean(options.generateAudio),
          duration: options.duration || 5,
          firstFrameUrl: firstFrameUrl || undefined,
          lastFrameUrl: lastFrameUrl || undefined,
          referenceImageUrl: referenceImageUrl || undefined,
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
    if (isUploadingFirst || isUploadingLast || isUploadingRef) return

    await onSubmit({
      prompt,
      negativePrompt: negativePrompt.trim() || undefined,
      model,
      options: {
        ...options,
        firstFrameUrl: firstFrameUrl ?? undefined,
        lastFrameUrl: lastFrameUrl ?? undefined,
        referenceImageUrl: referenceImageUrl ?? undefined,
      },
    })

    setPrompt('')
    setNegativePrompt('')
    setOptions(getDefaultOptions(model))
    setShowAdvanced(false)
    setShowSettings(false)
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setReferenceImageUrl(null)
  }

  const durationSec = Number(options.duration ?? 5)
  const frames = Math.round(durationSec * 24)
  const maxQuantity = Math.max(1, Math.min(4, availableSlots))
  const quantity = Math.min(Number(options.quantity ?? 1), maxQuantity)
  const resolution = String(options.resolution ?? '720p')
  const ratioValue = String(options.ratio ?? '16:9')

  // Credit cost preview
  const safeResolution: SeedanceResolution = isSeedanceResolution(resolution)
    ? resolution
    : '720p'
  const perVideoCost = calculateVideoCreditCost(durationSec, safeResolution)
  const totalCreditCost = perVideoCost * quantity
  const ratioLabels = selectedModel.options.ratio.labels as readonly string[]
  const ratioChoices = selectedModel.options.ratio.choices as readonly string[]
  const ratioLabel = ratioLabels[ratioChoices.indexOf(ratioValue)] ?? ratioValue

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Main card */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-sm focus-within:ring-2 focus-within:ring-primary/40 focus-within:border-primary transition-all">

        {/* Frame upload slots */}
        <div className="flex items-start gap-3 mb-3">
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
            <p className="text-xs text-muted-foreground leading-snug">
              Upload frames to guide start and end motion.
            </p>
          </div>
        </div>

        {/* Prompt */}
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-semibold text-foreground">
            Describe your video
          </label>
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
        <textarea
          ref={textareaRef}
          id="prompt"
          rows={4}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="A cinematic aerial shot of a newsroom at night, warm lights glowing through glass windows, city skyline in the background..."
          className={cn(
            'w-full bg-transparent text-sm resize-y border-0 p-0',
            'text-foreground placeholder:text-muted-foreground/60',
            'focus:outline-none focus:ring-0',
            'leading-relaxed',
            promptLength > maxPromptChars ? 'text-destructive' : ''
          )}
          maxLength={maxPromptChars + 100}
        />

        {/* Enhance prompt button */}
        {prompt.trim().length > 0 && (
          <div className="flex justify-end mt-2">
            <button
              type="button"
              onClick={handleEnhancePrompt}
              disabled={isEnhancing || isSubmitting}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                'border border-primary/30 text-primary hover:bg-primary/10',
                (isEnhancing || isSubmitting) && 'opacity-50 cursor-not-allowed'
              )}
            >
              {isEnhancing ? (
                <>
                  <Spinner className="h-3 w-3" />
                  Researching & enhancing...
                </>
              ) : (
                <>
                  <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                  </svg>
                  Enhance prompt
                </>
              )}
            </button>
          </div>
        )}

        {/* Inline chips row */}
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-border/60 flex-wrap">
          {/* Ratio chip */}
          <button type="button" onClick={() => setShowSettings(true)}
            className="flex items-center gap-1 rounded-md border border-border bg-background text-xs px-2 py-1 text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors"
            title="Change aspect ratio">
            <RatioIcon ratio={ratioValue} className="h-3 w-3" />
            <span>{ratioLabel}</span>
          </button>

          {/* Resolution chip */}
          <button type="button" onClick={() => setShowSettings(true)}
            className="rounded-md border border-border bg-background text-xs px-2 py-1 text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors"
            title="Change resolution">
            {resolution}
          </button>

          {/* Duration chip */}
          <button type="button" onClick={() => setShowSettings(true)}
            className="rounded-md border border-border bg-background text-xs px-2 py-1 text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors whitespace-nowrap"
            title="Change duration">
            {durationSec}s <span className="text-muted-foreground/60">/ {frames}f</span>
          </button>

          {/* Quantity chip */}
          <button type="button" onClick={() => setShowSettings(true)}
            className={cn(
              'rounded-md border bg-background text-xs px-2 py-1 transition-colors whitespace-nowrap',
              availableSlots === 0
                ? 'border-amber-500/50 text-amber-600'
                : 'border-border text-muted-foreground hover:border-primary/50 hover:text-foreground'
            )}
            title={availableSlots === 0 ? 'All slots in use — wait for a video to finish' : 'Change number of videos'}>
            {quantity} {quantity === 1 ? 'video' : 'videos'}
            {availableSlots === 0 && <span className="ml-1 text-[10px]">(full)</span>}
          </button>

          {/* Audio toggle */}
          <button
            type="button"
            onClick={() => handleOptionChange('generateAudio', !options.generateAudio)}
            className={cn(
              'relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40',
              options.generateAudio ? 'bg-primary' : 'bg-muted'
            )}
            role="switch"
            aria-checked={Boolean(options.generateAudio)}
            aria-label="Output sound"
          >
            <span className={cn(
              'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform',
              options.generateAudio ? 'translate-x-[18px]' : 'translate-x-[3px]'
            )} />
          </button>
          <span
            className="text-xs text-muted-foreground cursor-pointer whitespace-nowrap select-none"
            onClick={() => handleOptionChange('generateAudio', !options.generateAudio)}
          >
            Sound
          </span>

          {/* Settings toggle */}
          <button type="button" onClick={() => setShowSettings(v => !v)}
            className={cn(
              'flex items-center gap-1 text-xs transition-colors',
              showSettings ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}>
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>

          {/* Generate button */}
          <div className="ml-auto">
            <Button
              type="submit"
              disabled={
                isSubmitting ||
                promptLength === 0 ||
                promptLength > maxPromptChars ||
                negativePrompt.length > maxNegativeChars ||
                isUploadingFirst ||
                isUploadingLast ||
                isUploadingRef ||
                availableSlots === 0
              }
              size="sm"
              className="px-4 gap-1.5"
            >
              {isSubmitting ? (
                <>
                  <Spinner className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Generating...</span>
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  {quantity > 1 ? `Generate ×${quantity}` : 'Generate'}
                  <span className="text-[10px] opacity-70">({totalCreditCost} cr)</span>
                </>
              )}
            </Button>
          </div>
          {availableSlots === 0 && !isSubmitting && (
            <p className="text-[11px] text-amber-500">Max concurrent videos reached — wait for a video to finish before generating.</p>
          )}
        </div>
      </div>

      {/* Settings panel */}
      {showSettings && (
        <div className="rounded-xl border border-border bg-card p-4 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">Settings</span>
            <button type="button" onClick={() => setShowSettings(false)}
              className="p-1 rounded-md text-muted-foreground hover:text-foreground transition-colors">
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {(Object.entries(selectedModel.options) as [string, Record<string, unknown>][]).map(([key, opt]) => {
            const currentValue = options[key] ?? opt.default

            if (opt.type === 'icon-grid') {
              const choices = opt.choices as readonly string[]
              const labels = opt.labels as readonly string[]
              return (
                <div key={key}>
                  <label className="text-xs text-muted-foreground mb-2 block">{opt.label as string}</label>
                  <div className="flex flex-wrap gap-1.5">
                    {choices.map((choice, i) => (
                      <button key={choice} type="button" onClick={() => handleOptionChange(key, choice)}
                        className={cn(
                          'flex flex-col items-center gap-0.5 rounded-lg border px-2.5 py-2 text-[10px] font-medium transition-colors min-w-[40px]',
                          currentValue === choice
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                        )}>
                        <RatioIcon ratio={choice} className="h-4 w-4" />
                        <span>{labels[i]}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )
            }

            if (opt.type === 'pill-group') {
              const choices = opt.choices as readonly string[]
              return (
                <div key={key} className="flex items-center gap-3">
                  <label className="text-xs text-muted-foreground whitespace-nowrap w-20">{opt.label as string}</label>
                  <div className="flex gap-1">
                    {choices.map(choice => (
                      <button key={choice} type="button" onClick={() => handleOptionChange(key, choice)}
                        className={cn(
                          'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                          currentValue === choice
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                        )}>
                        {choice}
                      </button>
                    ))}
                  </div>
                </div>
              )
            }

            if (opt.type === 'range') {
              const rangeMax = key === 'quantity' ? maxQuantity : (opt.max as number)
              return (
                <div key={key} className="flex items-center gap-3">
                  <label className="text-xs text-muted-foreground whitespace-nowrap w-20">{opt.label as string}</label>
                  <input
                    type="range"
                    min={opt.min as number}
                    max={rangeMax}
                    step={(opt.step as number | undefined) ?? 1}
                    value={Number(currentValue)}
                    onChange={e => handleOptionChange(key, Number(e.target.value))}
                    className="flex-1 accent-primary h-4"
                  />
                  <span className="text-xs font-medium text-foreground tabular-nums w-16 text-right">
                    {String(currentValue)}{opt.suffix as string}
                    {key === 'duration' && (
                      <span className="text-muted-foreground/60"> / {Math.round(Number(currentValue) * 24)}f</span>
                    )}
                  </span>
                </div>
              )
            }

            // boolean — skip generateAudio (shown inline in chips row)
            if (opt.type === 'boolean' && key !== 'generateAudio') {
              return (
                <div key={key} className="flex items-center gap-3">
                  <label className="text-xs text-muted-foreground whitespace-nowrap w-20">{opt.label as string}</label>
                  <button type="button" onClick={() => handleOptionChange(key, !currentValue)}
                    className={cn(
                      'relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40',
                      currentValue ? 'bg-primary' : 'bg-muted'
                    )}
                    role="switch" aria-checked={Boolean(currentValue)} aria-label={opt.label as string}>
                    <span className={cn(
                      'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform',
                      currentValue ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    )} />
                  </button>
                </div>
              )
            }

            return null
          })}
        </div>
      )}

      {/* Advanced options (negative prompt) */}
      <div>
        <button type="button" onClick={() => setShowAdvanced(v => !v)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors">
          <svg className={cn('h-3 w-3 transition-transform', showAdvanced ? 'rotate-90' : '')}
            fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          Advanced options
        </button>

        {showAdvanced && (
          <div className="mt-3">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="negative-prompt" className="text-sm font-medium text-foreground">
                Negative prompt
                <span className="ml-1 text-xs text-muted-foreground font-normal">(optional)</span>
              </label>
              {negativePrompt.length > 0 && (
                <span className={cn(
                  'text-xs tabular-nums',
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
              placeholder="blurry, low quality, watermark, text overlay..."
              className={cn(
                'w-full rounded-lg border px-3 py-2.5 text-sm resize-y',
                'bg-background text-foreground placeholder:text-muted-foreground',
                'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
                'transition-colors',
                negativePrompt.length > maxNegativeChars ? 'border-destructive' : 'border-input'
              )}
              maxLength={maxNegativeChars + 100}
            />

            {/* Reference image */}
            <div className="mt-4 flex items-start gap-3">
              <FrameUploadSlot
                label="Reference"
                url={referenceImageUrl}
                isUploading={isUploadingRef}
                onUpload={(file) => handleFrameUpload('reference', file)}
                onClear={() => setReferenceImageUrl(null)}
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">Reference image <span className="text-xs text-muted-foreground font-normal">(optional)</span></p>
                <p className="text-xs text-muted-foreground leading-snug mt-0.5">Influences visual style and subject without constraining frames.</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </form>
  )
})

VideoGeneratorForm.displayName = 'VideoGeneratorForm'
