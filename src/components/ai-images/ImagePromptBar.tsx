'use client'

import { useState, forwardRef, useImperativeHandle, useRef } from 'react'
import { toast } from 'sonner'
import { ChevronDown, ChevronUp, Loader2, X, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
    const [showAdvanced, setShowAdvanced] = useState(false)
    const [negativePrompt, setNegativePrompt] = useState('')
    const [watermark, setWatermark] = useState(false)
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

    return (
      <div className="max-w-4xl mx-auto space-y-3">
        {/* Main prompt row */}
        <div className="flex gap-3 items-end">
          <div className="flex-1 relative">
            <textarea
              ref={textareaRef}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value.slice(0, MAX_PROMPT_LENGTH))}
              onKeyDown={handleKeyDown}
              placeholder="Describe the image you want to create..."
              rows={1}
              className="w-full resize-none rounded-[4px] border border-border bg-card px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 overflow-hidden"
              style={{ minHeight: 44, maxHeight: 88 }}
              onInput={(e) => {
                const el = e.currentTarget
                el.style.height = 'auto'
                el.style.height = Math.min(el.scrollHeight, 88) + 'px'
              }}
            />
            <span className="absolute bottom-1.5 right-2 text-[10px] text-muted-foreground">
              {prompt.length}/{MAX_PROMPT_LENGTH}
            </span>
          </div>

          {/* Size dropdown */}
          <select
            value={size}
            onChange={(e) => setSize(e.target.value as ImageSize)}
            className="h-11 rounded-[4px] border border-border bg-card px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            {IMAGE_SIZES.map(s => (
              <option key={s} value={s}>{IMAGE_SIZE_LABELS[s]}</option>
            ))}
          </select>

          {/* Batch count */}
          <select
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="h-11 rounded-[4px] border border-border bg-card px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            {Array.from({ length: MAX_BATCH_SIZE }, (_, i) => i + 1).map(n => (
              <option key={n} value={n}>&times;{n}</option>
            ))}
          </select>

          {/* Generate button */}
          <Button
            onClick={handleSubmit}
            disabled={!canGenerate}
            className="h-11 px-5 bg-primary hover:bg-primary/85 text-white font-semibold whitespace-nowrap"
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

        {/* Reference image: show thumbnail if set, or upload link */}
        {referenceImage ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={referenceImage.url}
              alt="Reference"
              className="h-10 w-10 rounded-[4px] object-cover border border-border"
            />
            <span>Reference image set</span>
            <button
              onClick={onClearReference}
              className="p-1 rounded hover:bg-muted transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            <span>Add reference image (optional)</span>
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

        {/* Advanced options toggle */}
        <button
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          Advanced options
        </button>

        {/* Advanced options panel */}
        {showAdvanced && (
          <div className="space-y-3 pt-1">
            <div className="relative">
              <textarea
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value.slice(0, MAX_NEGATIVE_PROMPT_LENGTH))}
                placeholder="Negative prompt (things to avoid)..."
                rows={2}
                className="w-full resize-none rounded-[4px] border border-border bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
              />
              <span className="absolute bottom-1.5 right-2 text-[10px] text-muted-foreground">
                {negativePrompt.length}/{MAX_NEGATIVE_PROMPT_LENGTH}
              </span>
            </div>

            <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={watermark}
                onChange={(e) => setWatermark(e.target.checked)}
                className="rounded border-border"
              />
              Add watermark
            </label>
          </div>
        )}
      </div>
    )
  }
)
