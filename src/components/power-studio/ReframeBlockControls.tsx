'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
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
  sameShape,
  shapeAwayFromSource,
  tooLongMessage,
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
/** A refusal from the server's quote (e.g. over 4K60), shown on the block until a new clip is wired. */
const REFUSAL_OPTION = 'reframeRefusal'
/** The wired clip's size ("1280x720"), read from its metadata in the browser. */
const SOURCE_SIZE_OPTION = 'reframeSourceSize'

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
): { source: ReframeSourceProp | null; durationSec: number | null; previewUrl: string | null } {
  const edge = edges.find(item => item.target === nodeId && item.targetHandle === 'video')
  const node = edge ? nodes.find(item => item.id === edge.source) : undefined
  if (!node) return { source: null, durationSec: null, previewUrl: null }
  const durationSec = typeof node.data.durationSec === 'number' ? node.data.durationSec : null
  const url = node.data.previewUrl?.trim() || null
  if ((node.data.kind === 'videoGen' || node.data.kind === 'upscale' || node.data.kind === 'reframe') && node.data.generationId) {
    return { source: { generationId: node.data.generationId }, durationSec, previewUrl: url }
  }
  return { source: url && url.startsWith('https://') ? { uploadUrl: url } : null, durationSec, previewUrl: url }
}

/** "1280x720" saved on the block → { width, height }, or null. */
function sourceSizeOf(data: Pick<PowerNodeData, 'options'>): { width: number; height: number } | null {
  const match = /^(\d+)x(\d+)$/.exec(text(data, SOURCE_SIZE_OPTION))
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

/** Browser helper: a playable video link's pixel size, from its metadata. */
function readVideoSize(url: string): Promise<{ width: number; height: number } | null> {
  if (typeof document === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    const done = (value: { width: number; height: number } | null) => {
      video.onloadedmetadata = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
      resolve(value)
    }
    const timeout = window.setTimeout(() => done(null), 3_000)
    video.onloadedmetadata = () => {
      window.clearTimeout(timeout)
      done(video.videoWidth > 0 && video.videoHeight > 0 ? { width: video.videoWidth, height: video.videoHeight } : null)
    }
    video.onerror = () => {
      window.clearTimeout(timeout)
      done(null)
    }
    video.src = url
  })
}

/**
 * The options after reading the wired clip's size: the size is kept, and a picked shape that is
 * the clip's own (the server refuses it) moves to the other way up. Any other pick is left alone.
 */
export function optionsForSourceSize(
  data: Pick<PowerNodeData, 'options' | 'catalogId'>,
  size: { width: number; height: number },
): Record<string, PowerNodeOptionValue> {
  const away = shapeAwayFromSource(size.width, size.height, reframeChoiceOf(data).aspectRatio)
  return { ...data.options, [SOURCE_SIZE_OPTION]: `${size.width}x${size.height}`, ...(away ? { [RATIO_OPTION]: away } : {}) }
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
      className="relative mt-1 w-full overflow-hidden rounded-control bg-muted"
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

/** The one-line summary on the block, like a video block's options line: "9:16 · 720p". */
export function reframeSummary(data: Pick<PowerNodeData, 'options' | 'catalogId'>): string {
  const choice = reframeChoiceOf(data)
  return choice.mode === 'ai_fill' ? `${choice.aspectRatio} · ${choice.resolution}` : choice.aspectRatio
}

function tooLongFor(sourceDurationSec: number | null): boolean {
  return sourceDurationSec != null && sourceDurationSec > REFRAME_MAX_SOURCE_SECONDS + REFRAME_SECONDS_SLACK
}

/** Why this block cannot run as wired, in the words the server would use; null when it can. */
export function reframeBlockProblem(
  data: Pick<PowerNodeData, 'options' | 'catalogId' | 'status'>,
  source: ReframeSourceProp | null,
  sourceDurationSec: number | null,
): string | null {
  const jobId = typeof data.options[JOB_OPTION] === 'string'
  if (!source && !jobId) return `Wire in a video to ${reframeModeOf(data) === 'crop_follow' ? 'crop' : 'reframe'} it.`
  if (data.status === 'running') return null
  if (tooLongFor(sourceDurationSec)) return tooLongMessage(sourceDurationSec!)
  const refusal = text(data, REFUSAL_OPTION)
  return refusal || null
}

function finishedPatch(data: PowerNodeData, generationId: string, url: string | null): Partial<PowerNodeData> {
  const versions = url ? [{ generationId, url }] : []
  const { runs, activeRunId } = prependOutputRun(data.outputRuns ?? [], versions)
  return {
    status: 'done',
    runStartedAt: null,
    options: withoutJob(data.options),
    generationId,
    previewUrl: url,
    ...(url ? { outputVersions: versions, outputRuns: runs, activeOutputRunId: activeRunId } : {}),
  }
}

const problemClass = 'mt-2 flex min-h-48 flex-col items-center justify-center px-4 text-center'

/**
 * On the block: the wait screen while it runs, else a problem to fix, else the result well. The
 * settings and the price are in the Inspector. The block polls the job, so a run finishes even
 * when the Inspector is closed.
 */
export function ReframeBlockFace({
  data,
  source,
  sourceUrl,
  sourceDurationSec,
  onPatch,
  wait,
  well,
}: {
  data: PowerNodeData
  source: ReframeSourceProp | null
  /** The wired clip's playable link, to read its size. */
  sourceUrl: string | null
  sourceDurationSec: number | null
  onPatch: (partial: Partial<PowerNodeData>) => void
  wait: ReactNode
  well: ReactNode
}) {
  const jobId = typeof data.options[JOB_OPTION] === 'string' ? (data.options[JOB_OPTION] as string) : null
  const { phase } = useReframeJob({
    source: null,
    resumeId: jobId,
    resumeStartedAt: data.runStartedAt,
    onFailed: () => onPatch({ status: 'error', runStartedAt: null, options: withoutJob(data.options) }),
    onFinished: async generationId => {
      const url = await playbackUrl(generationId).catch(() => null)
      onPatch(finishedPatch(data, generationId, url))
    },
  })

  // A new clip wired in: the written prompt, any refusal and the size were about the previous one.
  // The signed link's token changes on every load; the clip is its path.
  const sourceKey = source ? ('generationId' in source ? source.generationId : source.uploadUrl.split('?')[0]) : null
  const lastSourceKey = useRef(sourceKey)
  useEffect(() => {
    if (lastSourceKey.current === sourceKey) return
    lastSourceKey.current = sourceKey
    if (data.status === 'running') return
    if (text(data, PROMPT_OPTION) || text(data, REFUSAL_OPTION) || text(data, SOURCE_SIZE_OPTION)) {
      const { [PROMPT_OPTION]: _prompt, [REFUSAL_OPTION]: _refusal, [SOURCE_SIZE_OPTION]: _size, ...rest } = data.options
      onPatch({ options: rest })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey])

  // When a clip is wired in (or the block opens with one), read its size once. A shape equal to
  // the clip's own is switched to the other way up; a different shape the person picked stays.
  const latest = useRef(data)
  latest.current = data
  const playable = sourceUrl && !sourceUrl.startsWith('blob:') ? sourceUrl : null
  useEffect(() => {
    if (!sourceKey || !playable) return
    let cancelled = false
    void readVideoSize(playable).then(size => {
      const current = latest.current
      if (cancelled || !size || current.status === 'running') return
      const next = optionsForSourceSize(current, size)
      if (next[SOURCE_SIZE_OPTION] !== current.options[SOURCE_SIZE_OPTION] || next[RATIO_OPTION] !== current.options[RATIO_OPTION]) {
        onPatch({ options: next })
      }
    })
    return () => {
      cancelled = true
    }
    // Once per clip: the link's token changes on every load, the clip is its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey])

  if (data.status === 'running') {
    return (
      <>
        {wait}
        {phase.kind === 'running' && phase.status === 'checking' ? (
          <p className="mt-1 text-xs text-stage-muted">Checking with Luma…</p>
        ) : null}
      </>
    )
  }
  const problem = data.previewUrl ? null : reframeBlockProblem(data, source, sourceDurationSec)
  if (problem) {
    return (
      <div className={problemClass} aria-label={source || jobId ? "Can't use this clip" : 'Needs a video'}>
        <p className="text-xs text-stage-muted">{problem}</p>
      </div>
    )
  }
  if (data.status === 'error' && !data.previewUrl) {
    return (
      <div className={problemClass} aria-label="Didn't work">
        <p className="text-xs text-stage-muted">{phase.kind === 'failed' ? phase.message : "Didn't work. Try again."}</p>
      </div>
    )
  }
  return <>{well}</>
}

// The Inspector's own controls, as the video block's settings and Run button look.
const choiceClass = (active: boolean) =>
  cn(
    'rounded-control border px-2 py-1.5 text-sm font-medium transition-colors disabled:opacity-40',
    active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-background text-muted-foreground hover:bg-muted',
  )
const runButtonClass =
  'inline-flex min-h-12 items-center justify-between gap-2 rounded-control bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40'

/** Inspector: shape, quality, who to follow (crop), then Get price → prompt → Reframe · $x. */
export function ReframeInspectorFields({
  data,
  source,
  sourceDurationSec,
  fieldClassName,
  onPatch,
}: {
  data: PowerNodeData
  source: ReframeSourceProp | null
  sourceDurationSec: number | null
  fieldClassName: string
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const choice = reframeChoiceOf(data)
  const choiceKey = JSON.stringify({ ...choice, prompt: choice.mode === 'crop_follow' ? choice.prompt : '' })
  const running = data.status === 'running'
  const setOptions = (patch: Record<string, PowerNodeOptionValue>) => onPatch({ options: { ...data.options, ...patch } })
  const [customDraft, setCustomDraft] = useState(REFRAME_PRESETS.includes(choice.aspectRatio as never) ? '' : choice.aspectRatio)

  const { phase, error, errorCode, getQuote, confirm, reset } = useReframeJob({
    source,
    poll: false,
    // Saved on the block before the server is called, so a reload mid-start still finds the run.
    onStarting: id => onPatch({ status: 'running', runStartedAt: new Date().toISOString(), options: { ...data.options, [JOB_OPTION]: id } }),
    // Refused before the job was saved: nothing was charged, the block goes back to how it was.
    onStartFailed: () => onPatch({ status: data.status, runStartedAt: null, options: withoutJob(data.options) }),
    // The block polls from here on. Crop and follow finishes inside the start call instead.
    onStarted: (id, quote) => {
      if (quote.mode === 'ai_fill') onPatch({ status: 'running', runStartedAt: new Date().toISOString(), options: { ...data.options, [JOB_OPTION]: id } })
    },
    onFinished: async generationId => {
      const url = await playbackUrl(generationId).catch(() => null)
      onPatch(finishedPatch(data, generationId, url))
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
  const sourceKey = source ? ('generationId' in source ? source.generationId : source.uploadUrl.split('?')[0]) : null
  const lastSourceKey = useRef(sourceKey)
  useEffect(() => {
    if (lastSourceKey.current === sourceKey) return
    lastSourceKey.current = sourceKey
    if (phase.kind !== 'starting') reset()
  }, [sourceKey, phase.kind, reset])

  // Once the block has the job, this side's started job is done with.
  useEffect(() => {
    if (phase.kind === 'running' && !running) reset()
  }, [phase.kind, running, reset])

  // The auto-written prompt lands in the block's options so it can be edited.
  const quotedPrompt = phase.kind === 'quoted' ? phase.quote.prompt : null
  useEffect(() => {
    if (quotedPrompt && !text(data, PROMPT_OPTION)) setOptions({ [PROMPT_OPTION]: quotedPrompt })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotedPrompt])

  // A clip the server refuses (over 4K60, or too long) is marked on the block too.
  useEffect(() => {
    if (error && (errorCode === 'too_heavy' || errorCode === 'too_long') && text(data, REFUSAL_OPTION) !== error) {
      setOptions({ [REFUSAL_OPTION]: error })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, errorCode])

  const tooLong = tooLongFor(sourceDurationSec)
  const refusal = tooLong ? tooLongMessage(sourceDurationSec!) : text(data, REFUSAL_OPTION) || null
  const quote = phase.kind === 'quoted' || phase.kind === 'starting' ? phase.quote : null
  const short = quote?.usageLeftCents != null && quote.usageLeftCents < quote.cents
  const tallOnly720 = !resolutionAllowed(choice.aspectRatio, '1080p')
  const isPreset = REFRAME_PRESETS.includes(choice.aspectRatio as never)
  const estimate = choice.mode === 'ai_fill' && sourceDurationSec ? lumaReframeCents(choice.resolution, sourceDurationSec) : null
  const locked = running || phase.kind === 'starting'
  const sourceSize = sourceSizeOf(data)
  const isClipShape = (ratio: string) => sourceSize != null && sameShape(sourceSize.width, sourceSize.height, ratio)

  return (
    <div className="grid gap-3" aria-label="Reframe settings">
      <div className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Shape</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Shape">
          {REFRAME_PRESETS.map(ratio => (
            <button
              key={ratio}
              type="button"
              aria-pressed={choice.aspectRatio === ratio}
              aria-label={isClipShape(ratio) ? `${ratio} — your clip is already this shape` : undefined}
              title={isClipShape(ratio) ? 'Your clip is already this shape' : undefined}
              disabled={locked || isClipShape(ratio)}
              className={choiceClass(choice.aspectRatio === ratio)}
              onClick={() => setOptions({ [RATIO_OPTION]: ratio })}
            >
              {ratio}
            </button>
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
              'w-28 rounded-control border bg-background px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground',
              !isPreset ? 'border-primary' : 'border-border',
            )}
          />
        </div>
      </div>
      {choice.mode === 'ai_fill' ? (
        <div className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Quality</span>
          <div className="flex gap-1.5" role="group" aria-label="Quality">
            <button
              type="button"
              aria-pressed={choice.resolution === '720p'}
              disabled={locked}
              className={cn(choiceClass(choice.resolution === '720p'), 'flex-1')}
              onClick={() => setOptions({ [RESOLUTION_OPTION]: '720p' })}
            >
              720p · $0.27/s
            </button>
            <button
              type="button"
              aria-pressed={choice.resolution === '1080p'}
              aria-label={tallOnly720 ? '1080p — tall shapes are 720p only' : undefined}
              disabled={locked || tallOnly720}
              className={cn(choiceClass(choice.resolution === '1080p'), 'flex-1')}
              onClick={() => setOptions({ [RESOLUTION_OPTION]: '1080p' })}
            >
              1080p · $0.81/s
            </button>
          </div>
          {tallOnly720 ? (
            <p className="text-xs text-muted-foreground">
              <span className="text-foreground">Tall videos come out in 720p.</span>
              {smartCropTileEnabled() ? ' For a sharper tall video, use Smart crop — it’s free.' : null}
            </p>
          ) : null}
        </div>
      ) : (
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Who to follow (optional)</span>
          <input
            aria-label="Who to follow"
            className={fieldClassName}
            disabled={locked}
            maxLength={300}
            placeholder="e.g. the woman in the red jacket"
            value={text(data, FOLLOW_OPTION)}
            onChange={event => setOptions({ [FOLLOW_OPTION]: event.target.value })}
          />
          <span className="text-xs text-muted-foreground">Empty follows the biggest face.</span>
        </label>
      )}
      <p className="text-xs text-muted-foreground">
        {quote
          ? `${quote.source.width}×${quote.source.height} → ${quote.output.width}×${quote.output.height} · ${
              quote.mode === 'crop_follow'
                ? `crops it ${quote.direction}${choice.position ? ', box pinned' : ', follows the subject'}`
                : `adds picture ${quote.direction}`
            }`
          : choice.mode === 'crop_follow'
            ? 'Free. Cuts the shape out of your video and follows the biggest face.'
            : `Keeps the whole picture and adds new picture to fill the shape.${estimate && !refusal ? ` About ${formatUsageDollars(estimate)}.` : ''}`}
      </p>
      {quote && quote.mode === 'crop_follow' && quote.direction === 'shorter' ? (
        <p className="text-xs text-primary">Going wider? A Reframe block is recommended: AI fill keeps the whole picture instead of cutting top and bottom.</p>
      ) : quote && quote.mode === 'ai_fill' && quote.direction === 'above and below' && smartCropTileEnabled() ? (
        <p className="text-xs text-primary">Going taller? A Smart crop block is recommended: it is free and keeps the person in frame.</p>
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
          className="w-fit text-xs font-medium text-primary hover:underline"
          onClick={() => {
            const { [POS_X_OPTION]: _x, [POS_Y_OPTION]: _y, ...rest } = data.options
            onPatch({ options: rest })
          }}
        >
          Follow the subject again
        </button>
      ) : null}
      {quote && quote.mode === 'ai_fill' ? (
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Prompt (written for you — edit if you like)</span>
          <textarea
            aria-label="AI fill prompt"
            maxLength={REFRAME_PROMPT_MAX_CHARS}
            value={text(data, PROMPT_OPTION) || quote.prompt || ''}
            disabled={phase.kind === 'starting'}
            onChange={event => setOptions({ [PROMPT_OPTION]: event.target.value })}
            className={cn(fieldClassName, 'nowheel min-h-24 resize-none')}
          />
        </label>
      ) : null}
      <div className="grid gap-2 border-t border-border pt-4">
        {quote ? (
          <p className="flex items-baseline justify-between text-sm text-muted-foreground">
            <span>Costs</span>
            <span className="font-medium text-foreground">{quote.cents > 0 ? formatUsageDollars(quote.cents) : 'Free'}</span>
          </p>
        ) : null}
        {refusal && !running ? <p className="text-xs text-destructive">{refusal}</p> : null}
        {!source && !running ? <p className="text-xs text-muted-foreground">Wire in a video to {choice.mode === 'crop_follow' ? 'crop' : 'reframe'} it.</p> : null}
        {data.status === 'error' && phase.kind === 'idle' ? <p className="text-xs text-destructive">The reframe failed.</p> : null}
        {error && error !== refusal ? <p className="text-xs text-destructive">{error}</p> : null}
        {running ? (
          <button type="button" disabled aria-label="Reframing" className={runButtonClass}>
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {/* The block is marked running at the click; until the server answers it is still preparing. */}
              {phase.kind === 'starting' ? 'Preparing…' : 'Running · 2–5 min'}
            </span>
          </button>
        ) : quote && short ? (
          <Link href={USAGE_BILLING_HREF} className={runButtonClass}>
            <span>Add extra usage</span>
            <span className="text-sm opacity-90">{formatUsageDollars(quote.cents)}</span>
          </Link>
        ) : quote ? (
          <button
            type="button"
            aria-label={quote.cents > 0 ? `Reframe · ${formatUsageDollars(quote.cents)}` : 'Crop · Free'}
            className={runButtonClass}
            disabled={phase.kind === 'starting'}
            onClick={() => {
              const current = { ...quote, choice: { ...quote.choice, position: choice.position } }
              void confirm(current, text(data, PROMPT_OPTION) || quote.prompt || '')
            }}
          >
            <span className="inline-flex items-center gap-2">
              {phase.kind === 'starting' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {phase.kind === 'starting' ? (quote.mode === 'crop_follow' ? 'Cropping…' : 'Preparing…') : quote.mode === 'crop_follow' ? 'Crop' : 'Reframe'}
            </span>
            {/* The cost line above already shows the price; dropping it here keeps "Preparing…" on one line. */}
            {phase.kind === 'starting' ? null : (
              <span className="text-sm opacity-90">{quote.cents > 0 ? formatUsageDollars(quote.cents) : 'Free'}</span>
            )}
          </button>
        ) : (
          <button
            type="button"
            className={runButtonClass}
            disabled={!source || Boolean(refusal) || phase.kind === 'quoting'}
            onClick={() => void getQuote(choice)}
          >
            <span className="inline-flex items-center gap-2">
              {phase.kind === 'quoting' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {phase.kind === 'quoting'
                ? choice.mode === 'ai_fill' ? 'Getting price…' : 'Getting preview…'
                : choice.mode === 'ai_fill' ? 'Get price' : data.status === 'done' ? 'Reframe again' : 'Preview crop'}
            </span>
          </button>
        )}
        {quote && phase.kind === 'quoted' ? (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {quote.mode === 'crop_follow'
                ? quote.cropRunsLeft != null ? `${quote.cropRunsLeft} free crops left today` : null
                : quote.usageLeftCents != null ? `${formatUsageDollars(quote.usageLeftCents)} left` : null}
            </span>
            <button type="button" className="hover:text-foreground" onClick={() => reset()}>
              Cancel
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
