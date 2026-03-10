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
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Model Selector */}
      <div>
        <label className="text-sm font-medium text-foreground mb-3 block">Select Model</label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(Object.entries(AI_VIDEO_MODELS) as [ModelId, typeof AI_VIDEO_MODELS[ModelId]][]).map(([id, m]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleModelChange(id)}
              className={cn(
                'text-left px-4 py-4 rounded-xl border-2 transition-all',
                model === id
                  ? 'border-primary bg-primary/5 shadow-sm'
                  : 'border-border bg-card hover:border-primary/40 hover:bg-accent/30'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-sm text-foreground">{m.label}</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{m.description}</p>
                </div>
                {model === id && (
                  <div className="flex-shrink-0 w-4 h-4 rounded-full bg-primary flex items-center justify-center mt-0.5">
                    <svg className="w-2.5 h-2.5 text-white" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Prompt Input */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-medium text-foreground">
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
          rows={4}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="A cinematic aerial shot of a newsroom at night, warm lights glowing through glass windows, city skyline in the background..."
          className={cn(
            'w-full rounded-lg border px-3 py-2.5 text-sm resize-y',
            'bg-background text-foreground placeholder:text-muted-foreground',
            'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
            'transition-colors',
            promptLength > maxPromptChars ? 'border-destructive' : 'border-input'
          )}
          maxLength={maxPromptChars + 100}  // soft browser limit above server limit
        />
      </div>

      {/* Model-specific Options */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {(Object.entries(selectedModel.options) as [string, Record<string, unknown>][]).map(([key, opt]) => {
          const currentValue = options[key] ?? opt.default

          if (opt.type === 'select') {
            const choices = opt.choices as (string | number | { label: string; value: string })[]
            return (
              <div key={key}>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  {opt.label as string}
                </label>
                <select
                  value={String(currentValue)}
                  onChange={e => {
                    const val = typeof opt.default === 'number' ? Number(e.target.value) : e.target.value
                    handleOptionChange(key, val)
                  }}
                  className={cn(
                    'w-full rounded-md border border-input bg-background text-sm px-2.5 py-1.5',
                    'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
                    'text-foreground'
                  )}
                >
                  {choices.map(c => {
                    const isObj = typeof c === 'object' && c !== null
                    const val = isObj ? (c as { value: string }).value : String(c)
                    const label = isObj ? (c as { label: string }).label : String(c)
                    return (
                      <option key={val} value={val}>{label}</option>
                    )
                  })}
                </select>
              </div>
            )
          }

          if (opt.type === 'range') {
            return (
              <div key={key}>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 flex items-center justify-between">
                  <span>{opt.label as string}</span>
                  <span className="text-foreground font-semibold">{String(currentValue)}{opt.suffix as string}</span>
                </label>
                <input
                  type="range"
                  min={opt.min as number}
                  max={opt.max as number}
                  value={Number(currentValue)}
                  onChange={e => handleOptionChange(key, Number(e.target.value))}
                  className="w-full accent-primary"
                />
                <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
                  <span>{opt.min as number}{opt.suffix as string}</span>
                  <span>{opt.max as number}{opt.suffix as string}</span>
                </div>
              </div>
            )
          }

          if (opt.type === 'boolean') {
            return (
              <div key={key}>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  {opt.label as string}
                </label>
                <button
                  type="button"
                  onClick={() => handleOptionChange(key, !currentValue)}
                  className={cn(
                    'relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40',
                    currentValue ? 'bg-primary' : 'bg-muted'
                  )}
                  role="switch"
                  aria-checked={Boolean(currentValue)}
                  aria-label={opt.label as string}
                >
                  <span className={cn(
                    'inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform',
                    currentValue ? 'translate-x-6' : 'translate-x-1'
                  )} />
                </button>
                {opt.help ? (
                  <p className="text-[10px] text-muted-foreground mt-1">{String(opt.help)}</p>
                ) : null}
              </div>
            )
          }

          return null
        })}
      </div>

      {/* Advanced Options (Negative Prompt) */}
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

      {/* Generate Button */}
      <Button
        type="submit"
        disabled={isSubmitting || promptLength === 0 || promptLength > maxPromptChars || negativePrompt.length > 500}
        className="w-full sm:w-auto px-8"
        size="lg"
      >
        {isSubmitting ? (
          <>
            <Spinner className="h-4 w-4" />
            Generating...
          </>
        ) : (
          <>
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            Generate Video
          </>
        )}
      </Button>
    </form>
  )
}
