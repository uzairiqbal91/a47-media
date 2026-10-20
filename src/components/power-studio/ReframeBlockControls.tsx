'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Edge } from '@xyflow/react'
import { Loader2 } from 'lucide-react'
import { USAGE_BILLING_HREF } from '@/components/usage/UsageMeter'
import {
  useReframeJob,
  type ReframeQuote,
  type ReframeRequestChoice,
  type ReframeSourceProp,
} from '@/components/video-reframe/use-reframe-job'
import { formatUsageDollars, lumaReframeCents } from '@/lib/usage/prices'
import {
  fitInside,
  isReframeMode,
  parseRatio,
  REFRAME_MAX_SOURCE_SECONDS,
  REFRAME_PRESETS,
  REFRAME_PROMPT_MAX_CHARS,
  REFRAME_SECONDS_SLACK,
  resolutionAllowed,
  type ReframeMode,
  type ReframeResolution,
} from '@/lib/video-reframe/reframe-shape'
import { cn } from '@/lib/utils'
import { SMART_CROP_CATALOG_ID, smartCropTileEnabled } from './power-studio-catalog'
import { prependOutputRun, type PowerNodeData, type PowerNodeOptionValue } from './power-studio-graph'

/** ENG-1249 — saved on the Reframe block: the choice, the job in flight (a reload resumes it). */
const JOB_OPTION = 'reframeJobId'
const MODE_OPTION = 'reframeMode'
const RATIO_OPTION = 'reframeRatio'
const RESOLUTION_OPTION = 'reframeResolution'
const PROMPT_OPTION = 'reframePrompt'
const FOLLOW_OPTION = 'reframeFollow'
const POS_X_OPTION = 'reframePosX'
const POS_Y_OPTION = 'reframePosY'

function text(data: Pick<PowerNodeData, 'options'>, key: string): string {
  const value = data.options[key]
  return typeof value === 'string' ? value : ''
}

/** Smart crop and Reframe are two Tools tiles on one block kind; the tile sets the mode for good. */
export function reframeModeOf(data: Pick<PowerNodeData, 'options' | 'catalogId'>): ReframeMode {
  if (isReframeMode(data.options[MODE_OPTION])) return data.options[MODE_OPTION] as ReframeMode
  return data.catalogId === SMART_CROP_CATALOG_ID ? 'crop_follow' : 'ai_fill'
}

export function reframeChoiceOf(data: Pick<PowerNodeData, 'options' | 'catalogId'>): ReframeRequestChoice {
  const mode = reframeModeOf(data)
  const aspectRatio = parseRatio(data.options[RATIO_OPTION]) ? text(data, RATIO_OPTION) : '9:16'
  const wanted: ReframeResolution = data.options[RESOLUTION_OPTION] === '1080p' ? '1080p' : '720p'
  const resolution = resolutionAllowed(aspectRatio, wanted) ? wanted : '720p'
  const x = data.options[POS_X_OPTION]
  const y = data.options[POS_Y_OPTION]
  const position = mode === 'crop_follow' && typeof x === 'number' && typeof y === 'number' ? { x, y } : null
  return {
    mode,
    aspectRatio,
    resolution,
    prompt: mode === 'ai_fill' ? text(data, PROMPT_OPTION) : text(data, FOLLOW_OPTION),
    position,
  }
}

/**
 * What the Reframe block sends: the wired AI video (or an earlier Topaz / Reframe result) by its
 * library id, or an uploaded clip by its stored link. A local blob preview cannot be reframed yet.
 */
export function reframeSourceForNode(
  nodeId: string,
  nodes: Array<{ id: string; data: PowerNodeData }>,
  edges: Pick<Edge, 'source' | 'target' | 'targetHandle'>[],
): { source: ReframeSourceProp | null; durationSec: number | null } {
  const edge = edges.find(item => item.target === nodeId && item.targetHandle === 'video')
  const node = edge ? nodes.find(item => item.id === edge.source) : undefined
  if (!node) return { source: null, durationSec: null }
  const durationSec = typeof node.data.durationSec === 'number' ? node.data.durationSec : null
  if ((node.data.kind === 'videoGen' || node.data.kind === 'upscale' || node.data.kind === 'reframe') && node.data.generationId) {
    return { source: { generationId: node.data.generationId }, durationSec }
  }
  const url = node.data.previewUrl?.trim()
  return { source: url && url.startsWith('https://') ? { uploadUrl: url } : null, durationSec }
}

function withoutJob(options: Record<string, PowerNodeOptionValue>): Record<string, PowerNodeOptionValue> {
  const { [JOB_OPTION]: _job, ...rest } = options
  return rest
}

async function playbackUrl(generationId: string): Promise<string | null> {
  const res = await fetch(`/api/v1/ai-videos/${generationId}`)
  if (!res.ok) return null
  const row = (await res.json().catch(() => null)) as { video_url?: string | null } | null
  return typeof row?.video_url === 'string' && row.video_url ? row.video_url : null
}

const runButtonClass =
  'nodrag nopan flex w-full items-center justify-between gap-2 rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40'
const chipClass = 'nodrag nopan rounded-full border px-2 py-0.5 text-xs disabled:opacity-40'

function Chip({ active, disabled, onClick, children, label }: {
  active: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
  label?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      disabled={disabled}
      className={cn(chipClass, active ? 'border-primary bg-primary/15 text-stage-foreground' : 'border-stage-muted/40 text-stage-muted hover:text-stage-foreground')}
      onClick={event => {
        event.stopPropagation()
        onClick()
      }}
    >
      {children}
    </button>
  )
}

/** The source still with the crop box on it. Dragging the box pins the crop there (no follow). */
function CropBox({ quote, position, onMove, locked }: {
  quote: ReframeQuote
  position: { x: number; y: number } | null
  onMove: (point: { x: number; y: number }) => void
  locked: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const box = fitInside(quote.source.width, quote.source.height, quote.aspectRatio)
  const w = box.width / quote.source.width
  const h = box.height / quote.source.height
  const cx = position?.x ?? 0.5
  const cy = position?.y ?? 0.5
  const left = Math.min(Math.max(cx - w / 2, 0), 1 - w)
  const top = Math.min(Math.max(cy - h / 2, 0), 1 - h)

  const moveTo = (clientX: number, clientY: number) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    const x = Math.min(Math.max((clientX - rect.left) / rect.width, w / 2), 1 - w / 2)
    const y = Math.min(Math.max((clientY - rect.top) / rect.height, h / 2), 1 - h / 2)
    onMove({ x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 })
  }

  if (!quote.poster) return null
  return (
    <div
      ref={ref}
      className="nodrag nopan relative mt-1 w-full overflow-hidden rounded-control bg-stage-deep"
      style={{ aspectRatio: `${quote.source.width} / ${quote.source.height}`, maxHeight: 220 }}
      aria-label="Crop preview"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- data: still from the quote */}
      <img src={quote.poster} alt="" className="absolute inset-0 size-full object-contain opacity-50" draggable={false} />
      <div
        role="slider"
        aria-label="Crop box"
        aria-valuenow={Math.round(cx * 100)}
        tabIndex={0}
        className={cn('absolute border-2 border-primary', locked ? 'cursor-default' : 'cursor-move')}
        style={{
          left: `${left * 100}%`,
          top: `${top * 100}%`,
          width: `${w * 100}%`,
          height: `${h * 100}%`,
          backgroundImage: `url(${quote.poster})`,
          backgroundSize: `${100 / w}% ${100 / h}%`,
          backgroundPosition: `${w < 1 ? (left / (1 - w)) * 100 : 0}% ${h < 1 ? (top / (1 - h)) * 100 : 0}%`,
        }}
        onPointerDown={event => {
          if (locked) return
          event.stopPropagation()
          ;(event.target as HTMLElement).setPointerCapture(event.pointerId)
          setDragging(true)
        }}
        onPointerMove={event => {
          if (dragging) moveTo(event.clientX, event.clientY)
        }}
        onPointerUp={() => setDragging(false)}
      />
    </div>
  )
}

/** On the block: mode, shape, quality, then Preview / Get price → Reframe. Who to follow is in the Inspector. */
export function ReframeBlockControls({
  data,
  source,
  sourceDurationSec,
  onPatch,
}: {
  data: PowerNodeData
  source: ReframeSourceProp | null
  sourceDurationSec: number | null
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const choice = reframeChoiceOf(data)
  const choiceKey = JSON.stringify({ ...choice, prompt: choice.mode === 'crop_follow' ? choice.prompt : '' })
  const jobId = typeof data.options[JOB_OPTION] === 'string' ? (data.options[JOB_OPTION] as string) : null
  const locked = data.status === 'running'
  const setOptions = (patch: Record<string, PowerNodeOptionValue>) => onPatch({ options: { ...data.options, ...patch } })
  const [customDraft, setCustomDraft] = useState(REFRAME_PRESETS.includes(choice.aspectRatio as never) ? '' : choice.aspectRatio)

  const { phase, error, getQuote, confirm, reset } = useReframeJob({
    source,
    resumeId: jobId,
    onStarted: id => onPatch({ status: 'running', runStartedAt: new Date().toISOString(), options: { ...data.options, [JOB_OPTION]: id } }),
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

  // A quote is for one mode, shape, quality and crop box; changing any of them asks again.
  const quotedKey =
    phase.kind === 'quoted'
      ? JSON.stringify({ ...phase.quote.choice, prompt: phase.quote.choice.mode === 'crop_follow' ? phase.quote.choice.prompt : '' })
      : null
  useEffect(() => {
    // Dragging the box keeps the still on screen; the new position rides on the confirm.
    if (!quotedKey || quotedKey === choiceKey) return
    const quoted = JSON.parse(quotedKey) as ReframeRequestChoice
    const onlyMoved = quoted.mode === choice.mode && quoted.aspectRatio === choice.aspectRatio && quoted.resolution === choice.resolution && quoted.prompt === choice.prompt
    if (!onlyMoved) reset()
  }, [quotedKey, choiceKey, choice.mode, choice.aspectRatio, choice.resolution, choice.prompt, reset])

  // A new clip wired in: an old price or error was about the previous one.
  // The signed link's token changes on every load; the clip is its path.
  const sourceKey = source ? ('generationId' in source ? source.generationId : source.uploadUrl.split('?')[0]) : null
  const lastSourceKey = useRef(sourceKey)
  useEffect(() => {
    if (lastSourceKey.current === sourceKey) return
    lastSourceKey.current = sourceKey
    if (phase.kind === 'running' || phase.kind === 'starting') return
    reset()
    // The written prompt described the old clip.
    if (text(data, PROMPT_OPTION)) {
      const { [PROMPT_OPTION]: _prompt, ...rest } = data.options
      onPatch({ options: rest })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey])

  // The auto-written prompt lands in the block's options so it can be edited.
  const quotedPrompt = phase.kind === 'quoted' ? phase.quote.prompt : null
  useEffect(() => {
    if (quotedPrompt && !text(data, PROMPT_OPTION)) setOptions({ [PROMPT_OPTION]: quotedPrompt })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotedPrompt])

  if (!source && !jobId) {
    return <p className="mt-2 text-xs text-stage-muted">Wire in a video to {choice.mode === 'crop_follow' ? 'crop' : 'reframe'} it.</p>
  }

  const tooLong = sourceDurationSec != null && sourceDurationSec > REFRAME_MAX_SOURCE_SECONDS + REFRAME_SECONDS_SLACK
  const quote = phase.kind === 'quoted' || phase.kind === 'starting' ? phase.quote : null
  const short = quote?.usageLeftCents != null && quote.usageLeftCents < quote.cents
  const tallOnly720 = !resolutionAllowed(choice.aspectRatio, '1080p')
  const isPreset = REFRAME_PRESETS.includes(choice.aspectRatio as never)
  const estimate = choice.mode === 'ai_fill' && sourceDurationSec ? lumaReframeCents(choice.resolution, sourceDurationSec) : null

  return (
    <div className="mt-2 flex flex-col gap-1.5" aria-label="Reframe settings">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Shape">
        {REFRAME_PRESETS.map(ratio => (
          <Chip key={ratio} active={choice.aspectRatio === ratio} disabled={locked} onClick={() => setOptions({ [RATIO_OPTION]: ratio })}>
            {ratio}
          </Chip>
        ))}
        <input
          aria-label="Custom shape"
          placeholder="Custom W:H"
          value={isPreset ? customDraft : customDraft || choice.aspectRatio}
          disabled={locked}
          onChange={event => {
            const value = event.target.value.slice(0, 7)
            setCustomDraft(value)
            if (parseRatio(value)) setOptions({ [RATIO_OPTION]: value })
          }}
          className={cn(
            'nodrag nopan w-24 rounded-full border bg-transparent px-2 py-0.5 text-xs text-stage-foreground placeholder:text-stage-muted',
            !isPreset ? 'border-primary' : 'border-stage-muted/40',
          )}
        />
      </div>
      {choice.mode === 'ai_fill' ? (
        <div className="flex items-center gap-1" role="group" aria-label="Quality">
          <Chip active={choice.resolution === '720p'} disabled={locked} onClick={() => setOptions({ [RESOLUTION_OPTION]: '720p' })}>
            720p · $0.27/s
          </Chip>
          <Chip
            active={choice.resolution === '1080p'}
            disabled={locked || tallOnly720}
            label={tallOnly720 ? '1080p — tall shapes are 720p only' : undefined}
            onClick={() => setOptions({ [RESOLUTION_OPTION]: '1080p' })}
          >
            1080p · $0.81/s
          </Chip>
        </div>
      ) : null}
      {choice.mode === 'ai_fill' && tallOnly720 ? (
        <p className="text-[11px] text-stage-muted">
          <span className="text-stage-foreground">Tall videos come out in 720p.</span>
          {smartCropTileEnabled() ? ' For a sharper tall video, use Smart crop — it’s free.' : null}
        </p>
      ) : null}
      <p className="text-xs text-stage-muted">
        {quote
          ? `${quote.source.width}×${quote.source.height} → ${quote.output.width}×${quote.output.height} · ${
              quote.mode === 'crop_follow'
                ? `crops it ${quote.direction}${choice.position ? ', box pinned' : ', follows the subject'}`
                : `adds picture ${quote.direction}`
            }`
          : choice.mode === 'crop_follow'
            ? 'Free. Cuts the shape out of your video and follows the biggest face.'
            : `Keeps the whole picture and adds new picture to fill the shape.${estimate ? ` About ${formatUsageDollars(estimate)}.` : ''}`}
      </p>
      {quote && quote.mode === 'crop_follow' && quote.direction === 'shorter' ? (
        <p className="text-xs text-stage-accent">Going wider? A Reframe block is recommended: AI fill keeps the whole picture instead of cutting top and bottom.</p>
      ) : quote && quote.mode === 'ai_fill' && quote.direction === 'above and below' && smartCropTileEnabled() ? (
        <p className="text-xs text-stage-accent">Going taller? A Smart crop block is recommended: it is free and keeps the person in frame.</p>
      ) : null}
      {tooLong ? (
        <p className="text-xs text-destructive">
          Reframe takes clips up to {REFRAME_MAX_SOURCE_SECONDS} seconds. This one is {Math.round(sourceDurationSec! * 10) / 10} seconds. Upload a clip of {REFRAME_MAX_SOURCE_SECONDS} seconds or less.
        </p>
      ) : null}
      {quote && quote.mode === 'crop_follow' ? (
        <CropBox
          quote={quote}
          position={choice.position}
          locked={phase.kind === 'starting'}
          onMove={point => setOptions({ [POS_X_OPTION]: point.x, [POS_Y_OPTION]: point.y })}
        />
      ) : null}
      {quote && quote.mode === 'crop_follow' && choice.position ? (
        <button
          type="button"
          className="nodrag nopan w-fit text-xs text-stage-accent hover:underline"
          onClick={event => {
            event.stopPropagation()
            const { [POS_X_OPTION]: _x, [POS_Y_OPTION]: _y, ...rest } = data.options
            onPatch({ options: rest })
          }}
        >
          Follow the subject again
        </button>
      ) : null}
      {quote && quote.mode === 'ai_fill' ? (
        <label className="grid gap-1 text-xs text-stage-muted">
          <span>Prompt (written for you — edit if you like)</span>
          <textarea
            aria-label="AI fill prompt"
            maxLength={REFRAME_PROMPT_MAX_CHARS}
            value={text(data, PROMPT_OPTION) || quote.prompt || ''}
            disabled={phase.kind === 'starting'}
            onChange={event => setOptions({ [PROMPT_OPTION]: event.target.value })}
            className="nodrag nopan nowheel min-h-20 resize-none rounded-control border border-input bg-background px-2 py-1.5 text-xs text-foreground"
          />
        </label>
      ) : null}
      {phase.kind === 'failed' || (data.status === 'error' && phase.kind === 'idle') ? (
        <p className="text-xs text-destructive">
          {phase.kind === 'failed' ? phase.message : 'The reframe failed.'}
        </p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {phase.kind === 'running' ? (
        <button type="button" disabled aria-label="Reframing" className={runButtonClass}>
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {phase.status === 'checking' ? 'Checking with Luma…' : 'AI fill running (about 2–5 min)…'}
          </span>
        </button>
      ) : quote && short ? (
        <Link href={USAGE_BILLING_HREF} className={runButtonClass}>
          <span>Add extra usage</span>
          <span className="opacity-90">{formatUsageDollars(quote.cents)}</span>
        </Link>
      ) : quote ? (
        <button
          type="button"
          aria-label={quote.cents > 0 ? `Reframe · ${formatUsageDollars(quote.cents)}` : 'Crop · Free'}
          className={runButtonClass}
          disabled={phase.kind === 'starting'}
          onClick={event => {
            event.stopPropagation()
            const current = { ...quote, choice: { ...quote.choice, position: choice.position } }
            void confirm(current, text(data, PROMPT_OPTION) || quote.prompt || '')
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            {phase.kind === 'starting' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {phase.kind === 'starting' ? (quote.mode === 'crop_follow' ? 'Cropping…' : 'Starting…') : quote.mode === 'crop_follow' ? 'Crop' : 'Reframe'}
          </span>
          <span className="opacity-90">{quote.cents > 0 ? formatUsageDollars(quote.cents) : 'Free'}</span>
        </button>
      ) : (
        <button
          type="button"
          className={runButtonClass}
          disabled={!source || tooLong || phase.kind === 'quoting'}
          onClick={event => {
            event.stopPropagation()
            void getQuote(choice)
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            {phase.kind === 'quoting' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {phase.kind === 'quoting'
              ? choice.mode === 'ai_fill' ? 'Writing the prompt and price…' : 'Getting preview…'
              : choice.mode === 'ai_fill' ? 'Get price' : data.status === 'done' ? 'Reframe again' : 'Preview crop'}
          </span>
        </button>
      )}
      {quote && phase.kind === 'quoted' ? (
        <div className="flex items-center justify-between text-xs text-stage-muted">
          <span>
            {quote.mode === 'crop_follow'
              ? quote.cropRunsLeft != null ? `${quote.cropRunsLeft} free crops left today` : null
              : quote.usageLeftCents != null ? `${formatUsageDollars(quote.usageLeftCents)} left` : null}
          </span>
          <button
            type="button"
            className="nodrag nopan hover:text-stage-foreground"
            onClick={event => {
              event.stopPropagation()
              reset()
            }}
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** Inspector settings for Reframe: who to follow (crop) — the rest is on the block. */
export function ReframeInspectorFields({
  data,
  fieldClassName,
  onPatch,
}: {
  data: PowerNodeData
  fieldClassName: string
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const choice = reframeChoiceOf(data)
  const locked = data.status === 'running'
  if (choice.mode !== 'crop_follow') {
    return (
      <p className="text-xs text-muted-foreground">
        AI fill writes its prompt from your clip when you get the price. Edit it on the block before you start.
      </p>
    )
  }
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-muted-foreground">Who to follow (optional)</span>
      <input
        aria-label="Who to follow"
        className={fieldClassName}
        disabled={locked}
        maxLength={300}
        placeholder="e.g. the woman in the red jacket"
        value={text(data, FOLLOW_OPTION)}
        onChange={event => onPatch({ options: { ...data.options, [FOLLOW_OPTION]: event.target.value } })}
      />
      <span className="text-xs text-muted-foreground">Empty follows the biggest face.</span>
    </label>
  )
}
