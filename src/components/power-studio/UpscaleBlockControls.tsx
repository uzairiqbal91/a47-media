'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import type { Edge } from '@xyflow/react'
import { Loader2 } from 'lucide-react'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'
import {
  upscaleTargetLabel,
  useUpscaleJob,
  type UpscaleModelChoice,
  type UpscaleSourceProp,
  type UpscaleTarget,
} from '@/components/video-upscale/use-upscale-job'
import {
  DEFAULT_TOPAZ_MODEL_ID,
  TOPAZ_FAMILY_HINT,
  TOPAZ_FAMILY_LABEL,
  TOPAZ_PROMPT_MAX_CHARS,
  findTopazModel,
  topazModelsInFamily,
  type TopazFamily,
  type TopazModel,
} from '@/lib/ai/topaz-models'
import { formatUsageDollars } from '@/lib/usage/prices'
import { encodePendingStart, pendingStartIdFor } from '@/lib/power-studio/pending-start'
import { prependOutputRun, type PowerNodeData, type PowerNodeOptionValue } from './power-studio-graph'

/** ENG-1250 — saved on the Upscale block: the job in flight (a reload resumes it) and the last sizes. */
const JOB_OPTION = 'upscaleJobId'
/** ENG-1984 — the id picked for a start whose reply has not come back (see pending-start.ts). */
const START_OPTION = 'upscaleStartId'
const TARGET_OPTION = 'upscaleTarget'
const FROM_OPTION = 'upscaleFrom'
const TO_OPTION = 'upscaleTo'
const MODEL_OPTION = 'topazModel'
const SHARPNESS_OPTION = 'topazSharpness'
const CREATIVITY_OPTION = 'topazCreativity'
const PROMPT_OPTION = 'topazPrompt'
const DEFAULT_SHARPNESS = 5
const DEFAULT_CREATIVITY = 0.2

export function upscaleTargetOf(data: Pick<PowerNodeData, 'options'>): UpscaleTarget {
  return data.options[TARGET_OPTION] === '4k' ? '4k' : '1080p'
}

export function topazModelOf(data: Pick<PowerNodeData, 'options'>): TopazModel {
  const id = data.options[MODEL_OPTION]
  return findTopazModel(typeof id === 'string' ? id : null) ?? findTopazModel(DEFAULT_TOPAZ_MODEL_ID)!
}

function numberOption(data: Pick<PowerNodeData, 'options'>, key: string, fallback: number): number {
  const value = data.options[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** The model and only the settings it takes; the server clamps them again. */
export function topazChoiceOf(data: Pick<PowerNodeData, 'options'>): UpscaleModelChoice {
  const model = topazModelOf(data)
  const settings: Record<string, string | number> = {}
  if (model.settings.includes('sharpness')) settings.sharpness = numberOption(data, SHARPNESS_OPTION, DEFAULT_SHARPNESS)
  if (model.settings.includes('creativity')) settings.creativity = numberOption(data, CREATIVITY_OPTION, DEFAULT_CREATIVITY)
  const prompt = data.options[PROMPT_OPTION]
  if (model.settings.includes('prompt') && typeof prompt === 'string' && prompt.trim()) settings.prompt = prompt.trim()
  return { model: model.id, settings }
}

/**
 * What the Upscale block sends to Topaz: any wired block's finished library video by its id, or an
 * uploaded clip by its stored link. A local blob preview (upload still in progress) cannot be upscaled yet.
 */
export function upscaleSourceForNode(
  nodeId: string,
  nodes: Array<{ id: string; data: PowerNodeData }>,
  edges: Pick<Edge, 'source' | 'target' | 'targetHandle'>[],
): UpscaleSourceProp | null {
  const edge = edges.find(item => item.target === nodeId && item.targetHandle === 'video')
  const source = edge ? nodes.find(node => node.id === edge.source) : undefined
  if (!source) return null
  if (source.data.generationId) {
    return { generationId: source.data.generationId }
  }
  const url = source.data.previewUrl?.trim()
  return url && url.startsWith('https://') ? { uploadUrl: url } : null
}

function withoutJob(options: Record<string, PowerNodeOptionValue>): Record<string, PowerNodeOptionValue> {
  const { [JOB_OPTION]: _job, [START_OPTION]: _start, ...rest } = options
  return rest
}

function size(dims: { width: number; height: number }): string {
  return `${dims.width}×${dims.height}`
}

async function playbackUrl(generationId: string): Promise<string | null> {
  const res = await fetch(`/api/v1/ai-videos/${generationId}`)
  if (!res.ok) return null
  const row = (await res.json().catch(() => null)) as { video_url?: string | null } | null
  return typeof row?.video_url === 'string' && row.video_url ? row.video_url : null
}

const runButtonClass =
  'nodrag nopan flex w-full items-center justify-between gap-2 rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40'

/** On the block: from → to sizes, then Upscale → Start · $price. Settings live in the Inspector. */
export function UpscaleBlockControls({
  data,
  source,
  onPatch,
}: {
  data: PowerNodeData
  source: UpscaleSourceProp | null
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const moreUsage = useMoreUsageLink()
  const target = upscaleTargetOf(data)
  const model = topazModelOf(data)
  const choice = topazChoiceOf(data)
  const choiceKey = JSON.stringify(choice)
  const jobId = typeof data.options[JOB_OPTION] === 'string' ? (data.options[JOB_OPTION] as string) : null
  // The hook calls back after the network; read the block as it is then, not as it was at Start.
  const latest = useRef(data)
  latest.current = data
  const { phase, error, getQuote, confirm, reset } = useUpscaleJob({
    source,
    resumeId: jobId,
    savedStartId: key => pendingStartIdFor(latest.current.options[START_OPTION], key),
    onStartIdPicked: (id, key) =>
      onPatch({ options: { ...latest.current.options, [START_OPTION]: encodePendingStart(id, key) } }),
    onStartIdDropped: () => {
      const { [START_OPTION]: _start, ...rest } = latest.current.options
      onPatch({ options: rest })
    },
    onStarted: (id, quote) =>
      onPatch({
        status: 'running',
        runStartedAt: new Date().toISOString(),
        options: {
          ...withoutJob(latest.current.options),
          [JOB_OPTION]: id,
          [FROM_OPTION]: size(quote.source),
          [TO_OPTION]: size(quote.output),
        },
      }),
    onFailed: () => onPatch({ status: 'error', runStartedAt: null, options: withoutJob(data.options) }),
    onFinished: async generationId => {
      const url = await playbackUrl(generationId).catch(() => null)
      const versions = url ? [{ generationId, url }] : []
      const { runs, activeRunId } = prependOutputRun(data.outputRuns ?? [], versions)
      onPatch({
        status: 'done',
        runStartedAt: null,
        options: withoutJob(data.options),
        generationId,
        previewUrl: url,
        ...(url ? { outputVersions: versions, outputRuns: runs, activeOutputRunId: activeRunId } : {}),
      })
    },
  })

  // A price is for one size, model and settings; changing any of them in the Inspector asks again.
  const quotedKey = phase.kind === 'quoted' ? `${phase.quote.target}|${JSON.stringify(phase.quote.choice)}` : null
  useEffect(() => {
    if (quotedKey && quotedKey !== `${target}|${choiceKey}`) reset()
  }, [quotedKey, target, choiceKey, reset])

  if (!source && !jobId) {
    return <p className="mt-2 text-xs text-stage-muted">Wire in a video to upscale it.</p>
  }

  const quote = phase.kind === 'quoted' || phase.kind === 'starting' ? phase.quote : null
  const lastFrom = typeof data.options[FROM_OPTION] === 'string' ? data.options[FROM_OPTION] : null
  const lastTo = typeof data.options[TO_OPTION] === 'string' ? data.options[TO_OPTION] : null
  const sizes = quote
    ? `${size(quote.source)} → ${size(quote.output)}`
    : lastFrom && lastTo
      ? `${lastFrom} → ${lastTo}`
      : null
  const short = quote?.usageLeftCents != null && quote.usageLeftCents < quote.cents

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <p className="text-xs text-stage-muted">
        {sizes ? <span className="text-stage-foreground">{sizes}</span> : null}
        {sizes ? ' · ' : ''}
        {upscaleTargetLabel(quote?.target ?? target)} · {findTopazModel(quote?.modelId)?.label ?? model.label}
      </p>
      {phase.kind === 'failed' || (data.status === 'error' && phase.kind === 'idle') ? (
        <p className="text-xs text-stage-destructive">The upscale failed. Your usage was returned.</p>
      ) : null}
      {error ? <p className="text-xs text-stage-destructive">{error}</p> : null}
      {phase.kind === 'running' ? (
        <PlainButton type="button" disabled aria-label="Upscaling" className={runButtonClass}>
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {phase.status === 'checking' ? 'Checking with Topaz…' : 'Upscaling…'}
          </span>
          {phase.progress != null && phase.progress > 0 ? <span>{Math.round(phase.progress)}%</span> : null}
        </PlainButton>
      ) : quote && short ? (
        <Link href={moreUsage.href} className={runButtonClass}>
          <span>{moreUsage.label}</span>
          <span className="opacity-90">{formatUsageDollars(quote.cents)}</span>
        </Link>
      ) : quote ? (
        <PlainButton
          type="button"
          aria-label={`Start · ${formatUsageDollars(quote.cents)}`}
          className={runButtonClass}
          disabled={phase.kind === 'starting'}
          onClick={event => {
            event.stopPropagation()
            void confirm(quote)
          }}
        >
          <span>{phase.kind === 'starting' ? 'Starting…' : 'Start'}</span>
          <span className="opacity-90">{formatUsageDollars(quote.cents)}</span>
        </PlainButton>
      ) : (
        <PlainButton
          type="button"
          className={runButtonClass}
          disabled={!source || phase.kind === 'quoting'}
          onClick={event => {
            event.stopPropagation()
            void getQuote(target, choice)
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            {phase.kind === 'quoting' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {phase.kind === 'quoting' ? 'Checking the clip…' : data.status === 'done' ? 'Upscale again' : 'Upscale'}
          </span>
        </PlainButton>
      )}
      {quote && phase.kind === 'quoted' ? (
        <div className="flex items-center justify-end text-xs text-stage-muted">
          <PlainButton
            type="button"
            className="nodrag nopan hover:text-stage-foreground"
            onClick={event => {
              event.stopPropagation()
              reset()
            }}
          >
            Cancel
          </PlainButton>
        </div>
      ) : null}
    </div>
  )
}

/** Inspector settings for the Topaz block: family → model → resolution, plus that model's knobs. */
export function UpscaleInspectorFields({
  data,
  fieldClassName,
  onPatch,
}: {
  data: PowerNodeData
  fieldClassName: string
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const model = topazModelOf(data)
  const locked = data.status === 'running'
  const setOptions = (patch: Record<string, PowerNodeOptionValue>) => onPatch({ options: { ...data.options, ...patch } })
  const families = Object.keys(TOPAZ_FAMILY_LABEL) as TopazFamily[]
  return (
    <div className="grid gap-4">
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Family</span>
        <select
          aria-label="Topaz family"
          className={fieldClassName}
          value={model.family}
          disabled={locked}
          onChange={event => {
            const first = topazModelsInFamily(event.target.value as TopazFamily)[0]
            if (first) setOptions({ [MODEL_OPTION]: first.id })
          }}
        >
          {families.map(family => (
            <option key={family} value={family}>
              {TOPAZ_FAMILY_LABEL[family]}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">{TOPAZ_FAMILY_HINT[model.family]}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Model</span>
        <select
          aria-label="Topaz model"
          className={fieldClassName}
          value={model.id}
          disabled={locked}
          onChange={event => setOptions({ [MODEL_OPTION]: event.target.value })}
        >
          {topazModelsInFamily(model.family).map(item => (
            <option key={item.id} value={item.id}>
              {item.label} · {item.hint}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Resolution</span>
        <select
          aria-label="Upscale resolution"
          className={fieldClassName}
          value={upscaleTargetOf(data)}
          disabled={locked}
          onChange={event => setOptions({ [TARGET_OPTION]: event.target.value })}
        >
          <option value="1080p">1080p</option>
          <option value="4k">4K</option>
        </select>
        <span className="text-xs text-muted-foreground">The short side becomes 1080 or 2160 pixels; the shape stays the same.</span>
      </label>
      {model.settings.includes('sharpness') ? (
        <label className="grid gap-1 text-sm">
          <span className="flex justify-between text-muted-foreground">
            <span>Sharpness</span>
            <span>{numberOption(data, SHARPNESS_OPTION, DEFAULT_SHARPNESS).toFixed(1)}</span>
          </span>
          <input
            type="range"
            aria-label="Sharpness"
            min={1}
            max={5}
            step={0.5}
            disabled={locked}
            value={numberOption(data, SHARPNESS_OPTION, DEFAULT_SHARPNESS)}
            onChange={event => setOptions({ [SHARPNESS_OPTION]: Number(event.target.value) })}
            className="accent-primary"
          />
        </label>
      ) : null}
      {model.settings.includes('creativity') ? (
        <label className="grid gap-1 text-sm">
          <span className="flex justify-between text-muted-foreground">
            <span>Creativity</span>
            <span>{Math.round(numberOption(data, CREATIVITY_OPTION, DEFAULT_CREATIVITY) * 100)}%</span>
          </span>
          <input
            type="range"
            aria-label="Creativity"
            min={0}
            max={1}
            step={0.05}
            disabled={locked}
            value={numberOption(data, CREATIVITY_OPTION, DEFAULT_CREATIVITY)}
            onChange={event => setOptions({ [CREATIVITY_OPTION]: Number(event.target.value) })}
            className="accent-primary"
          />
          <span className="text-xs text-muted-foreground">Low keeps the clip as it is; high invents more detail.</span>
        </label>
      ) : null}
      {model.settings.includes('prompt') ? (
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Detail prompt (optional)</span>
          <textarea
            aria-label="Detail prompt"
            maxLength={TOPAZ_PROMPT_MAX_CHARS}
            disabled={locked}
            value={typeof data.options[PROMPT_OPTION] === 'string' ? (data.options[PROMPT_OPTION] as string) : ''}
            placeholder="e.g. sharp fabric texture, natural skin"
            onChange={event => setOptions({ [PROMPT_OPTION]: event.target.value.slice(0, TOPAZ_PROMPT_MAX_CHARS) })}
            className={`${fieldClassName} min-h-20 resize-none`}
          />
        </label>
      ) : null}
    </div>
  )
}
