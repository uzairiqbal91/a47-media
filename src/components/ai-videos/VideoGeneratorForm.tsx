'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, getDefaultOptions, type ModelId } from '@/lib/ai/ai-video-models'
import type { SubmitFormData } from './AiVideoStudio'

interface VideoGeneratorFormProps {
  onSubmit: (data: SubmitFormData) => Promise<void>
  isSubmitting: boolean
  prefillData?: Partial<SubmitFormData> | null
}

export function VideoGeneratorForm({ onSubmit, isSubmitting, prefillData }: VideoGeneratorFormProps) {
  const [model, setModel] = useState<ModelId>('seedance-1-5')
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [options, setOptions] = useState<Record<string, unknown>>(getDefaultOptions('seedance-1-5'))
  const [showAdvanced, setShowAdvanced] = useState(false)

  const maxPromptChars = AI_VIDEO_MODELS[model].maxPromptChars
  const promptLength = prompt.length
  const promptPercentage = (promptLength / maxPromptChars) * 100

  // Apply prefill data when "Try Again" is clicked
  useEffect(() => {
    if (prefillData) {
      if (prefillData.model) setModel(prefillData.model)
      if (prefillData.prompt !== undefined) setPrompt(prefillData.prompt)
      if (prefillData.negativePrompt !== undefined) setNegativePrompt(prefillData.negativePrompt ?? '')
      if (prefillData.options) setOptions(prefillData.options)
      if (prefillData.negativePrompt) setShowAdvanced(true)
    }
  }, [prefillData])

  // Reset options to defaults when model changes
  function handleModelChange(newModel: ModelId) {
    setModel(newModel)
    setOptions(getDefaultOptions(newModel))
  }

  function handleOptionChange(key: string, value: unknown) {
    setOptions(prev => ({ ...prev, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (isSubmitting || promptLength === 0 || promptLength > maxPromptChars) return

    await onSubmit({
      prompt,
      negativePrompt: negativePrompt.trim() || undefined,
      model,
      options,
    })

    // Clear form after successful submit
    setPrompt('')
    setNegativePrompt('')
    setOptions(getDefaultOptions(model))
    setShowAdvanced(false)
  }

  const selectedModel = AI_VIDEO_MODELS[model]

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Prompt — hero element */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-sm focus-within:ring-2 focus-within:ring-primary/40 focus-within:border-primary transition-all">
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-semibold text-foreground">
            Describe your video
          </label>
          {promptLength > 0 && (
            <span className={cn(
              'text-xs tabular-nums',
              promptPercentage >= 100 ? 'text-destructive font-medium' :
              promptPercentage >= 90 ? 'text-amber-500' :
              'text-muted-foreground'
            )}>
              {promptLength} / {maxPromptChars}
            </span>
          )}
        </div>
        <textarea
          id="prompt"
          rows={5}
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

        {/* Inline controls row */}
        <div className="flex items-center gap-3 mt-3 pt-3 border-t border-border/60">
          {/* Model dropdown */}
          <div className="flex items-center gap-2">
            <label htmlFor="model-select" className="text-xs text-muted-foreground whitespace-nowrap">Model</label>
            <select
              id="model-select"
              value={model}
              onChange={e => handleModelChange(e.target.value as ModelId)}
              className={cn(
                'rounded-md border border-input bg-background text-xs font-medium px-2 py-1.5',
                'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
                'text-foreground cursor-pointer'
              )}
            >
              {(Object.entries(AI_VIDEO_MODELS) as [ModelId, typeof AI_VIDEO_MODELS[ModelId]][]).map(([id, m]) => (
                <option key={id} value={id}>{m.label}</option>
              ))}
            </select>
          </div>

          <div className="h-4 w-px bg-border/60" />

          {/* Quick options inline */}
          {(Object.entries(selectedModel.options) as [string, Record<string, unknown>][]).map(([key, opt]) => {
            const currentValue = options[key] ?? opt.default

            if (opt.type === 'select') {
              const choices = opt.choices as (string | number | { label: string; value: string })[]
              return (
                <div key={key} className="flex items-center gap-1.5">
                  <label className="text-xs text-muted-foreground whitespace-nowrap">{opt.label as string}</label>
                  <select
                    value={String(currentValue)}
                    onChange={e => {
                      const val = typeof opt.default === 'number' ? Number(e.target.value) : e.target.value
                      handleOptionChange(key, val)
                    }}
                    className={cn(
                      'rounded-md border border-input bg-background text-xs px-2 py-1.5',
                      'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
                      'text-foreground cursor-pointer'
                    )}
                  >
                    {choices.map(c => {
                      const isObj = typeof c === 'object' && c !== null
                      const val = isObj ? (c as { value: string }).value : String(c)
                      const label = isObj ? (c as { label: string }).label : `${String(c)}${opt.suffix ? opt.suffix as string : ''}`
                      return <option key={val} value={val}>{label}</option>
                    })}
                  </select>
                </div>
              )
            }

            if (opt.type === 'range') {
              return (
                <div key={key} className="flex items-center gap-1.5">
                  <label className="text-xs text-muted-foreground whitespace-nowrap">{opt.label as string}</label>
                  <input
                    type="range"
                    min={opt.min as number}
                    max={opt.max as number}
                    value={Number(currentValue)}
                    onChange={e => handleOptionChange(key, Number(e.target.value))}
                    className="w-16 accent-primary h-4"
                  />
                  <span className="text-xs font-medium text-foreground tabular-nums w-6">{String(currentValue)}{opt.suffix as string}</span>
                </div>
              )
            }

            if (opt.type === 'boolean') {
              return (
                <div key={key} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleOptionChange(key, !currentValue)}
                    className={cn(
                      'relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40',
                      currentValue ? 'bg-primary' : 'bg-muted'
                    )}
                    role="switch"
                    aria-checked={Boolean(currentValue)}
                    aria-label={opt.label as string}
                  >
                    <span className={cn(
                      'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform',
                      currentValue ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    )} />
                  </button>
                  <label className="text-xs text-muted-foreground whitespace-nowrap cursor-pointer" onClick={() => handleOptionChange(key, !currentValue)}>
                    {opt.label as string}
                  </label>
                </div>
              )
            }

            return null
          })}

          {/* Generate button — right-aligned */}
          <div className="ml-auto">
            <Button
              type="submit"
              disabled={isSubmitting || promptLength === 0 || promptLength > maxPromptChars || negativePrompt.length > 500}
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
                  Generate
                </>
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Advanced Options (Negative Prompt) — below the card */}
      <div>
        <button
          type="button"
          onClick={() => setShowAdvanced(v => !v)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          <svg
            className={cn('h-3 w-3 transition-transform', showAdvanced ? 'rotate-90' : '')}
            fill="none" viewBox="0 0 24 24" stroke="currentColor"
          >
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
                  negativePrompt.length > 500 ? 'text-destructive font-medium' : 'text-muted-foreground'
                )}>
                  {negativePrompt.length} / 500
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
                negativePrompt.length > 500 ? 'border-destructive' : 'border-input'
              )}
              maxLength={600}
            />
          </div>
        )}
      </div>
    </form>
  )
}
