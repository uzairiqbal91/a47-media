'use client'

import { useState, forwardRef, useImperativeHandle, useRef } from 'react'
import { toast } from 'sonner'
import { Loader2, X, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import {
  IMAGE_SIZE_LABELS,
  IMAGE_SIZES,
  MAX_PROMPT_LENGTH,
  MAX_NEGATIVE_PROMPT_LENGTH,
  MAX_BATCH_SIZE,
  MAX_REFERENCE_IMAGE_SIZE,
} from '@/lib/ai/ai-image-models'
import type { ImageSize } from '@/lib/ai/ai-image-models'

interface Props {
  onGenerate: (opts: {
    prompt: string
    size: ImageSize
    count: number
    negative_prompt?: string
    watermark: boolean
    reference_image_url?: string
  }) => void
  isGenerating: boolean
  remaining: number
  referenceImage: { url: string } | null
  onClearReference: () => void
  onSetReference: (url: string) => void
}

export interface ImagePromptBarHandle {
  setPrompt: (p: string) => void
}

export const ImagePromptBar = forwardRef<ImagePromptBarHandle, Props>(
  function ImagePromptBar({ onGenerate, isGenerating, remaining, referenceImage, onClearReference, onSetReference }, ref) {
    const [prompt, setPrompt] = useState('')
    const [size, setSize] = useState<ImageSize>('2K')
    const [count, setCount] = useState(1)
    const [negativePrompt, setNegativePrompt] = useState('')
    const [watermark, setWatermark] = useState(false)
    const [isEnhancing, setIsEnhancing] = useState(false)
    const textareaRef = useRef<HTMLTextAreaElement>(null)

    useImperativeHandle(ref, () => ({
      setPrompt: (p: string) => {
        setPrompt(p)
        setTimeout(() => textareaRef.current?.focus(), 100)
      },
    }))

    const canGenerate = prompt.trim().length > 0 && !isGenerating && remaining >= count

    const handleSubmit = () => {
      if (!canGenerate) return
      onGenerate({
        prompt,
        size,
        count,
        negative_prompt: negativePrompt.trim() || undefined,
        watermark,
        reference_image_url: referenceImage?.url,
      })
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canGenerate) {
        e.preventDefault()
        handleSubmit()
      }
    }

    async function handleEnhancePrompt() {
      if (isEnhancing || prompt.trim().length === 0) return
      setIsEnhancing(true)
      try {
        const res = await fetch('/api/ai-images/enhance-prompt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: prompt.trim(),
            referenceImageUrl: referenceImage?.url,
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

    return (
      <div className="flex flex-col h-full">
        {/* ── ZONE 1: Fixed prompt top ── */}
        <div className="px-6 py-5 border-b border-border">
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="image-prompt" className="text-sm font-semibold text-foreground">
              Describe your image
            </label>
            <span className="text-[10px] text-muted-foreground tabular-nums">
              {prompt.length}/{MAX_PROMPT_LENGTH}
            </span>
          </div>
          <textarea
            ref={textareaRef}
            id="image-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value.slice(0, MAX_PROMPT_LENGTH))}
            onKeyDown={handleKeyDown}
            placeholder="Describe the image you want to create..."
            rows={3}
            className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors"
          />

          {/* Enhance prompt button */}
          {prompt.trim().length > 0 && (
            <div className="flex justify-end mt-2">
              <button
                type="button"
                onClick={handleEnhancePrompt}
                disabled={isEnhancing || isGenerating}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors border border-primary/30 text-primary hover:bg-primary/10 ${
                  (isEnhancing || isGenerating) ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                {isEnhancing ? (
                  <>
                    <Spinner className="h-3 w-3" />
                    Enhancing...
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
        </div>

        {/* ── ZONE 2: Scrollable settings ── */}
        <div className="flex-1 overflow-y-auto min-h-0 px-6 py-5 space-y-4">
          {/* Reference image (larger preview ~80x80) */}
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Reference image</label>
            {referenceImage ? (
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={referenceImage.url}
                  alt="Reference"
                  className="h-20 w-20 rounded-lg object-cover border border-border"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-muted-foreground">Reference set</p>
                  <button
                    type="button"
                    onClick={onClearReference}
                    className="mt-1 flex items-center gap-1 text-xs text-destructive hover:text-destructive/80 transition-colors"
                  >
                    <X className="h-3 w-3" />
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <label className="flex items-center gap-2 rounded-lg border-2 border-dashed border-border/50 hover:border-primary/50 px-4 py-3 cursor-pointer transition-colors">
                <Upload className="h-4 w-4 text-muted-foreground/50" />
                <span className="text-xs text-muted-foreground">Add reference image (optional)</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    if (file.size > MAX_REFERENCE_IMAGE_SIZE) {
                      toast.error('Reference image must be 10MB or smaller')
                      e.target.value = ''
                      return
                    }
                    const formData = new FormData()
                    formData.append('file', file)
                    try {
                      const res = await fetch('/api/ai-images/upload-reference', {
                        method: 'POST',
                        body: formData,
                      })
                      if (!res.ok) {
                        const data = await res.json().catch(() => ({ error: 'Upload failed' }))
                        toast.error(data.error || 'Upload failed')
                        return
                      }
                      const data = await res.json()
                      onSetReference(data.url)
                    } catch {
                      toast.error('Failed to upload reference image')
                    }
                    e.target.value = ''
                  }}
                />
              </label>
            )}
          </div>

          {/* Size dropdown */}
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Size</label>
            <select
              value={size}
              onChange={(e) => setSize(e.target.value as ImageSize)}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            >
              {IMAGE_SIZES.map(s => (
                <option key={s} value={s}>{IMAGE_SIZE_LABELS[s]}</option>
              ))}
            </select>
          </div>

          {/* Quantity pills */}
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Quantity</label>
            <div className="flex gap-1.5">
              {Array.from({ length: MAX_BATCH_SIZE }, (_, i) => i + 1).map(n => (
                <button key={n} type="button" onClick={() => setCount(n)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    count === n
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                  }`}>
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Watermark toggle */}
          <div className="flex items-center justify-between">
            <label className="text-xs text-muted-foreground">Add watermark</label>
            <button
              type="button"
              onClick={() => setWatermark(!watermark)}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40 ${
                watermark ? 'bg-primary' : 'bg-muted'
              }`}
              role="switch"
              aria-checked={watermark}
              aria-label="Add watermark"
            >
              <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                watermark ? 'translate-x-[18px]' : 'translate-x-[3px]'
              }`} />
            </button>
          </div>

          {/* Negative prompt (last setting) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs text-muted-foreground">Negative prompt</label>
              {negativePrompt.length > 0 && (
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {negativePrompt.length}/{MAX_NEGATIVE_PROMPT_LENGTH}
                </span>
              )}
            </div>
            <textarea
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value.slice(0, MAX_NEGATIVE_PROMPT_LENGTH))}
              placeholder="Things to avoid..."
              rows={2}
              className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors"
            />
          </div>
        </div>

        {/* ── ZONE 3: Pinned generate button ── */}
        <div className="px-6 py-4 border-t border-border">
          <Button
            onClick={handleSubmit}
            disabled={!canGenerate}
            className="w-full"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Generating...
              </>
            ) : (
              <>Generate &middot; {remaining} left</>
            )}
          </Button>
        </div>
      </div>
    )
  }
)
