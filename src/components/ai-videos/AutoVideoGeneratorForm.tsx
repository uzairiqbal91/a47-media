'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { Spinner } from '@/components/ui/spinner'
import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'
import { ModelTabSelector } from './ModelTabSelector'
import { autoVideoInputsSchema, autoVideoPlanSchema, type AutoVideoInputs, type AutoVideoPlan } from '@/lib/ai/ai-video-auto-contracts'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import type { SubmitFormData } from './AiVideoStudio'
import { AutoVideoPlanPreview, autoVideoCreditCommitment } from './AutoVideoPlanPreview'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { VideoReferenceUploader, type ClientVideoReference } from './VideoReferenceUploader'
import { formatUsageDollars, VIDEO_ENHANCE_HOLD_CENTS } from '@/lib/usage/prices'

export type ManualVideoRequest = SubmitFormData
export interface AutoVideoRequest {
  autoPlan: AutoVideoPlan
  autoInputs: AutoVideoInputs
}
export type VideoGenerationEnvelope =
  | { mode: 'manual'; body: ManualVideoRequest }
  | { mode: 'auto'; body: AutoVideoRequest }

export interface OptimisticVideoDraft {
  prompt: string
  model: ModelId
  options: Record<string, unknown>
  quantity: number
}

interface AutoVideoGeneratorFormProps {
  onGenerate: (envelope: VideoGenerationEnvelope, optimistic: OptimisticVideoDraft) => Promise<SubmitResult>
  onPromptChange?: (prompt: string) => void
  isSubmitting: boolean
  availableSlots: number
  onChooseModel: (model: ModelId) => void
  onChangeSettings?: (plan: AutoVideoPlan, inputs: AutoVideoInputs) => void
}

export function AutoVideoGeneratorForm({ onGenerate, onPromptChange, isSubmitting, availableSlots, onChooseModel, onChangeSettings }: AutoVideoGeneratorFormProps) {
  const promptId = useId()
  const creditId = useId()
  const [prompt, setPrompt] = useState('')
  const [references, setReferences] = useState<ClientVideoReference[]>([])
  const [plan, setPlan] = useState<AutoVideoPlan | null>(null)
  const [configuredRevision, setConfiguredRevision] = useState<number | null>(null)
  const [isConfiguring, setIsConfiguring] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isEnhancing, setIsEnhancing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)
  const configureRequest = useRef<AbortController | null>(null)
  const uploading = useRef(false)
  const generating = useRef(false)
  const mounted = useRef(true)
  const locked = isSubmitting || isGenerating || isEnhancing

  useEffect(() => {
    onPromptChange?.(prompt)
  }, [onPromptChange, prompt])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      revision.current += 1
      configureRequest.current?.abort()
    }
  }, [])

  function invalidate() {
    // The synchronous revision also guards responses arriving before React commits an edit.
    revision.current += 1
    configureRequest.current?.abort()
    configureRequest.current = null
    setIsConfiguring(false)
    setConfiguredRevision(null)
    setPlan(null)
    setError(null)
  }

  function inputs(): AutoVideoInputs {
    return autoVideoInputsSchema.parse({
      prompt,
      references: references.map(({ id, type, url, durationSec, width, height }) => ({
        id, type, url, ...(durationSec === undefined ? {} : { durationSec }),
        ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }),
      })),
    })
  }

  async function enhancePrompt() {
    if (locked || isConfiguring || uploading.current || !prompt.trim()) return
    invalidate()
    const requestRevision = revision.current
    setIsEnhancing(true)
    try {
      const response = await fetch('/api/v1/ai-videos/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim(), model: 'auto' }),
      })
      const body: unknown = await response.json()
      if (!mounted.current || revision.current !== requestRevision) return
      const apiError = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : null
      if (!response.ok || !body || typeof body !== 'object' || !('enhancedPrompt' in body) || typeof body.enhancedPrompt !== 'string') {
        throw new Error(apiError ?? 'Could not enhance this prompt. Try again.')
      }
      setPrompt(body.enhancedPrompt)
    } catch (cause) {
      if (mounted.current && revision.current === requestRevision) {
        setError(cause instanceof Error ? cause.message : 'Could not enhance this prompt. Try again.')
      }
    } finally {
      if (mounted.current) setIsEnhancing(false)
    }
  }

  async function configure() {
    if (isSubmitting || generating.current || uploading.current || configureRequest.current || !prompt.trim()) return
    const requestRevision = revision.current
    const controller = new AbortController()
    configureRequest.current = controller
    setIsConfiguring(true)
    setError(null)
    try {
      const autoInputs = inputs()
      const response = await fetch('/api/v1/ai-videos/configure', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({
          ...autoInputs,
          references: autoInputs.references.map((ref, index) => ({
            ...ref,
            ...(ref.type === 'video' && references[index].routerThumbnail ? { routerThumbnail: references[index].routerThumbnail } : {}),
          })),
        }),
      })
      const body: unknown = await response.json()
      if (!mounted.current || revision.current !== requestRevision) return
      if (!response.ok) {
        const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : 'Could not configure this video. Try again.'
        throw new Error(message)
      }
      const result = autoVideoPlanSchema.safeParse(body && typeof body === 'object' && 'plan' in body ? body.plan : undefined)
      if (!result.success || !Object.hasOwn(AI_VIDEO_MODELS, result.data.model)) throw new Error('Could not configure this video. Try again.')
      setPlan(result.data)
      setConfiguredRevision(requestRevision)
    } catch (cause) {
      if (mounted.current && revision.current === requestRevision) {
        setError(cause instanceof Error ? cause.message : 'Could not configure this video. Try again.')
      }
    } finally {
      if (mounted.current && configureRequest.current === controller) {
        configureRequest.current = null
        setIsConfiguring(false)
      }
    }
  }

  async function generate() {
    if (!plan || configuredRevision !== revision.current || isSubmitting || generating.current || uploading.current || availableSlots < 1) return
    const requestRevision = revision.current
    generating.current = true
    setIsGenerating(true)
    setError(null)
    try {
      const autoInputs = inputs()
      const result = await onGenerate(
        { mode: 'auto', body: { autoPlan: plan, autoInputs } },
        { prompt: autoInputs.prompt, model: plan.model as ModelId, options: { ...plan.settings, quantity: 1 }, quantity: 1 },
      )
      if (!mounted.current || revision.current !== requestRevision) return
      if (result.accepted) {
        invalidate()
        setPrompt('')
        setReferences([])
      } else {
        if ('code' in result && result.code === 'AUTO_PLAN_STALE') invalidate()
        setError([result.reason, result.detail].filter(Boolean).join(' '))
      }
    } catch (cause) {
      if (mounted.current && revision.current === requestRevision) {
        setError(cause instanceof Error ? cause.message : 'Could not submit this video. Try again.')
      }
    } finally {
      generating.current = false
      if (mounted.current) setIsGenerating(false)
    }
  }

  return (
    <section aria-label="Automatic video generator" className="space-y-4">
      <div>
        <ModelTabSelector selectedModel="auto" onSelect={model => {
          if (model !== 'auto') onChooseModel(model)
        }} />
      </div>
      <div className="space-y-2">
        <label htmlFor={promptId} className="text-sm font-medium">Prompt</label>
        <GrowingTextarea id={promptId} value={prompt} maxLength={5_000} minRows={3} disabled={locked}
          placeholder="Describe the video you want to create…" expandLabel="Edit video prompt"
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          onChange={event => {
            if (isSubmitting || generating.current) return
            invalidate()
            setPrompt(event.target.value)
          }}
        />
        {prompt.trim() && (
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => void enhancePrompt()}
              disabled={locked || isConfiguring || isUploading} className="gap-1 text-[10px] h-6 px-1.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary">
              {isEnhancing ? <><Spinner className="h-3 w-3" />Enhancing...</> : <><Sparkles className="h-3 w-3" />Enhance prompt · up to {formatUsageDollars(VIDEO_ENHANCE_HOLD_CENTS)}</>}
            </Button>
          </div>
        )}
      </div>
      <VideoReferenceUploader references={references} requireVisualCompanionForAudio={false} disabled={locked}
        onChange={next => {
          invalidate()
          setReferences(next)
        }}
        onUploadingChange={busy => {
          uploading.current = busy
          setIsUploading(busy)
          if (busy) invalidate()
        }}
      />
      <div role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {isConfiguring ? 'Configuring your video…' : isUploading ? 'Wait for references to finish uploading.'
          : plan ? 'Video configured. Review the settings and usage before generating.' : ''}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {plan ? (
        <>
          <AutoVideoPlanPreview plan={plan} disabled={locked || isUploading}
            onChangeSettings={onChangeSettings ? () => onChangeSettings(plan, inputs()) : undefined} />
          <div className="space-y-2">
            <p id={creditId} className="text-xs text-muted-foreground">{autoVideoCreditCommitment(plan)}</p>
            <UsageCostHint cents={plan.estimatedCredits} upTo={plan.estimateKind === 'maximum_hold'} />
            <Button type="button" onClick={() => void generate()} disabled={locked || isUploading || availableSlots < 1}
              aria-describedby={creditId} className="w-full">
              {locked ? 'Generating…' : 'Generate'}
            </Button>
            {availableSlots < 1 && <p className="text-xs text-muted-foreground">All generation slots are in use. Wait for a video to finish.</p>}
          </div>
        </>
      ) : (
        <Button type="button" onClick={() => void configure()} disabled={locked || isConfiguring || isUploading || !prompt.trim()} className="w-full">
          {isConfiguring ? 'Configuring…' : 'Configure'}
        </Button>
      )}
    </section>
  )
}
