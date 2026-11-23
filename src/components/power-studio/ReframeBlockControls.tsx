'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import type { Edge } from '@xyflow/react'
import { Loader2 } from 'lucide-react'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'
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
/** Set by the block's Reframe button: the side panel writes the prompt and price, then clears it. */
const ASK_OPTION = 'reframeAsk'
/**
 * The price the side panel quoted (cents), so the block's button says what the panel's says:
 * "Reframe ~$x" before a quote, "Start · $x" after it (Fish, 25 Oct). Cleared when the run starts or the quote is dropped.
 */
const QUOTED_OPTION = 'reframeQuotedCents'
/** Set by the block's Start button: the side panel starts the quoted run, as its own Start button does. */
const START_OPTION = 'reframeStart'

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

/** Drops the quote handshake between block and panel (a started or dropped run has no open quote). */
function withoutQuote(options: Record<string, PowerNodeOptionValue>): Record<string, PowerNodeOptionValue> {
  const { [QUOTED_OPTION]: _quoted, [START_OPTION]: _start, ...rest } = options
  return rest
}

/** The panel's quoted price, as the block reads it. */
export function quotedCentsOf(data: Pick<PowerNodeData, 'options'>): number | null {
  const cents = data.options[QUOTED_OPTION]
  return typeof cents === 'number' && cents > 0 ? cents : null
}

/** The finished clip's link and length (a real `options.duration`, else the stored whole seconds; `-1` means "match the clip"). */
async function finishedClip(generationId: string): Promise<{ url: string | null; durationSec: number | null }> {
  const res = await fetch(`/api/v1/ai-videos/${generationId}`)
  if (!res.ok) return { url: null, durationSec: null }
  const row = (await res.json().catch(() => null)) as
    | { video_url?: string | null; duration_sec?: number | null; options?: { duration?: unknown } | null }
    | null
  const url = typeof row?.video_url === 'string' && row.video_url ? row.video_url : null
  const requested = Number(row?.options?.duration)
  const length = Number.isFinite(requested) && requested > 0 ? requested : Number(row?.duration_sec)
  return { url, durationSec: Number.isFinite(length) && length > 0 ? length : null }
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

/** The shape you'll get: the wired clip whole inside the new frame, striped where Luma adds picture. */
function ReframePreview({ aspectRatio, clipUrl, clipSize }: {
  aspectRatio: string
  clipUrl: string | null
  clipSize: { width: number; height: number } | null
}) {
  const target = parseRatio(aspectRatio) ?? { w: 9, h: 16 }
  const box = { w: 240, h: 168 }
  const frame = target.w / target.h > box.w / box.h
    ? { w: box.w, h: Math.round((box.w * target.h) / target.w) }
    : { w: Math.round((box.h * target.w) / target.h), h: box.h }
  // 16:9 until the clip's size is read.
  const source = clipSize ? { w: clipSize.width, h: clipSize.height } : { w: 16, h: 9 }
  const inner = source.w / source.h > frame.w / frame.h
    ? { w: 100, h: (frame.w * source.h * 100) / (source.w * frame.h) }
    : { w: (frame.h * source.w * 100) / (source.h * frame.w), h: 100 }
  return (
    <div className="nodrag nopan mt-2 flex h-44 items-center justify-center rounded-card bg-stage-deep">
      <div
        role="img"
        aria-label={`Preview: your clip in a ${aspectRatio} frame, new picture around it`}
        className="relative overflow-hidden rounded-sm outline outline-1 outline-stage-input"
        style={{
          width: frame.w,
          height: frame.h,
          backgroundImage: 'repeating-linear-gradient(135deg, hsl(var(--stage-foreground) / 0.16) 0 2px, transparent 2px 7px)',
        }}
      >
        {clipUrl ? (
          <video
            src={`${clipUrl.split('#')[0]}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            aria-hidden
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 object-cover"
            style={{ width: `${inner.w}%`, height: `${inner.h}%` }}
          />
        ) : null}
      </div>
    </div>
  )
}

/** Width and height as typed (a shape or pixel sizes) → the smallest ratio, e.g. 1080 × 1350 → 4:5. */
export function customShapeRatio(width: string, height: string): string | null {
  let w = Number(width)
  let h = Number(height)
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return null
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const g = gcd(w, h)
  w /= g
  h /= g
  // Odd pixel sizes (1081 × 1350) keep their shape at three digits a side.
  while (w > 999 || h > 999) {
    w = Math.max(1, Math.round(w / 10))
    h = Math.max(1, Math.round(h / 10))
  }
  const ratio = `${w}:${h}`
  return parseRatio(ratio) ? ratio : null
}

const SHAPE_TILES: Array<{ ratio: (typeof REFRAME_PRESETS)[number]; name: string }> = [
  { ratio: '9:16', name: 'Tall' },
  { ratio: '1:1', name: 'Square' },
  { ratio: '4:5', name: 'Feed' },
  { ratio: '16:9', name: 'Wide' },
]

/** A small outline of the shape, fitted in a 34 × 32 box. */
function ShapeIcon({ ratio }: { ratio: string }) {
  const r = parseRatio(ratio) ?? { w: 1, h: 1 }
  const wide = r.w / r.h > 34 / 32
  const w = wide ? 34 : Math.round((32 * r.w) / r.h)
  const h = wide ? Math.round((34 * r.h) / r.w) : 32
  return <span aria-hidden className="block rounded-sm border-[1.5px] border-current" style={{ width: w, height: h }} />
}

const tileClass = 'flex h-[84px] flex-col items-center justify-center gap-1.5 rounded-card border type-label-sm disabled:cursor-not-allowed disabled:opacity-40'
const tileOn = 'border-primary bg-primary/10 text-primary'
const tileOff = 'border-input bg-card text-foreground hover:bg-muted'
const blockRunClass =
  'nodrag nopan mt-2 flex w-full items-center justify-between gap-2 rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40'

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

function finishedPatch(data: PowerNodeData, generationId: string, url: string | null, durationSec: number | null): Partial<PowerNodeData> {
  const versions = url ? [{ generationId, url }] : []
  const { runs, activeRunId } = prependOutputRun(data.outputRuns ?? [], versions)
  return {
    status: 'done',
    runStartedAt: null,
    options: withoutJob(data.options),
    generationId,
    previewUrl: url,
    // A Reframe or Video gen wired after this block reads the clip's length from here.
    durationSec,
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
  onOpenSettings,
  wait,
  well,
}: {
  data: PowerNodeData
  source: ReframeSourceProp | null
  /** The wired clip's playable link, to read its size and show it in the preview. */
  sourceUrl: string | null
  sourceDurationSec: number | null
  onPatch: (partial: Partial<PowerNodeData>) => void
  /** Opens the side panel, where the prompt is written and the run starts. */
  onOpenSettings?: () => void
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
      const clip = await finishedClip(generationId).catch(() => ({ url: null, durationSec: null }))
      onPatch(finishedPatch(data, generationId, clip.url, clip.durationSec))
    },
  })

  // A new clip wired in: the written prompt, any refusal, the size and the quoted price were about the previous one.
  // The signed link's token changes on every load; the clip is its path.
  const sourceKey = source ? ('generationId' in source ? source.generationId : source.uploadUrl.split('?')[0]) : null
  const lastSourceKey = useRef(sourceKey)
  useEffect(() => {
    if (lastSourceKey.current === sourceKey) return
    lastSourceKey.current = sourceKey
    if (data.status === 'running') return
    const quoted = data.options[QUOTED_OPTION] !== undefined || data.options[START_OPTION] !== undefined
    if (text(data, PROMPT_OPTION) || text(data, REFUSAL_OPTION) || text(data, SOURCE_SIZE_OPTION) || quoted) {
      const {
        [PROMPT_OPTION]: _prompt,
        [REFUSAL_OPTION]: _refusal,
        [SOURCE_SIZE_OPTION]: _size,
        [QUOTED_OPTION]: _quoted,
        [START_OPTION]: _start,
        ...rest
      } = data.options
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
  // Fish, 21 Oct: the block shows the new shape and one button; the settings are in the side panel.
  const choice = reframeChoiceOf(data)
  if (choice.mode !== 'ai_fill') return <>{well}</>
  const estimate = sourceDurationSec ? lumaReframeCents(choice.resolution, sourceDurationSec) : null
  // Same words as the panel's button: "Reframe ~$x" asks for the prompt and price, "Start · $x" runs the quote.
  const quotedCents = quotedCentsOf(data)
  return (
    <>
      {data.previewUrl ? well : <ReframePreview aspectRatio={choice.aspectRatio} clipUrl={playable} clipSize={sourceSizeOf(data)} />}
      <PlainButton
        type="button"
        className={blockRunClass}
        disabled={!source}
        aria-label={quotedCents ? `Start · ${formatUsageDollars(quotedCents)}` : undefined}
        onClick={event => {
          event.stopPropagation()
          onOpenSettings?.()
          onPatch({ options: { ...data.options, [quotedCents ? START_OPTION : ASK_OPTION]: Date.now() } })
        }}
      >
        {quotedCents ? (
          <>
            <span>Start</span>
            <span className="opacity-90">{formatUsageDollars(quotedCents)}</span>
          </>
        ) : (
          <>
            <span>{data.previewUrl ? 'Reframe again' : 'Reframe'}</span>
            {estimate ? <span className="opacity-90">~{formatUsageDollars(estimate)}</span> : null}
          </>
        )}
      </PlainButton>
    </>
  )
}

// The Inspector's own controls, as the video block's settings and Run button look.
const choiceClass = (active: boolean) =>
  cn(
    'rounded-control border px-2 py-1.5 text-sm font-medium transition-colors disabled:opacity-40',
    active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-background text-muted-foreground hover:bg-muted',
  )
const runButtonClass =
  'inline-flex min-h-12 items-center justify-between gap-2 rounded-control bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40'

/** Side panel (Fish, 21 Oct): shape tiles, width × height, quality switch, prompt, then Reframe · ~$x → Start · $x. */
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
  const moreUsage = useMoreUsageLink()
  const choice = reframeChoiceOf(data)
  const choiceKey = JSON.stringify({ ...choice, prompt: choice.mode === 'crop_follow' ? choice.prompt : '' })
  const running = data.status === 'running'
  const setOptions = (patch: Record<string, PowerNodeOptionValue>) => onPatch({ options: { ...data.options, ...patch } })
  const startsCustom = !REFRAME_PRESETS.includes(choice.aspectRatio as never)
  const [customOpen, setCustomOpen] = useState(startsCustom)
  const [customW, setCustomW] = useState(startsCustom ? (choice.aspectRatio.split(':')[0] ?? '') : '')
  const [customH, setCustomH] = useState(startsCustom ? (choice.aspectRatio.split(':')[1] ?? '') : '')
  // A new shape needs a new prompt: the written one says which sides to fill.
  const setShape = (ratio: string) => {
    if (ratio === choice.aspectRatio) return
    const { [PROMPT_OPTION]: _prompt, ...rest } = data.options
    onPatch({ options: { ...rest, [RATIO_OPTION]: ratio } })
  }
  const setCustom = (w: string, h: string) => {
    setCustomW(w)
    setCustomH(h)
    const ratio = w && h ? customShapeRatio(w, h) : null
    if (ratio) setShape(ratio)
  }

  const { phase, error, errorCode, getQuote, confirm, reset } = useReframeJob({
    source,
    poll: false,
    // Saved on the block before the server is called, so a reload mid-start still finds the run.
    onStarting: id => onPatch({ status: 'running', runStartedAt: new Date().toISOString(), options: { ...withoutQuote(data.options), [JOB_OPTION]: id } }),
    // Refused before the job was saved: nothing was charged, the block goes back to how it was.
    onStartFailed: () => onPatch({ status: data.status, runStartedAt: null, options: withoutQuote(withoutJob(data.options)) }),
    // The block polls from here on. Crop and follow finishes inside the start call instead.
    onStarted: (id, quote) => {
      if (quote.mode === 'ai_fill') onPatch({ status: 'running', runStartedAt: new Date().toISOString(), options: { ...withoutQuote(data.options), [JOB_OPTION]: id } })
    },
    onFinished: async generationId => {
      const clip = await finishedClip(generationId).catch(() => ({ url: null, durationSec: null }))
      onPatch(finishedPatch(data, generationId, clip.url, clip.durationSec))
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
  const estimate = choice.mode === 'ai_fill' && sourceDurationSec && !refusal ? lumaReframeCents(choice.resolution, sourceDurationSec) : null
  const locked = running || phase.kind === 'starting'
  const sourceSize = sourceSizeOf(data)
  const isClipShape = (ratio: string) => sourceSize != null && sameShape(sourceSize.width, sourceSize.height, ratio)
  const customInvalid = Boolean(customW && customH) && !customShapeRatio(customW, customH)

  // The block's Reframe button asks for the prompt and price here.
  const ask = data.options[ASK_OPTION]
  useEffect(() => {
    if (typeof ask !== 'number') return
    const { [ASK_OPTION]: _ask, ...rest } = data.options
    onPatch({ options: rest })
    if (phase.kind === 'idle' && source && !refusal && !running) void getQuote(choice)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask])

  // The quoted price goes on the block too, so its button reads "Start · $x" like the one here.
  const publishCents = quote && quote.mode === 'ai_fill' && quote.cents > 0 && !short && phase.kind === 'quoted' ? quote.cents : null
  useEffect(() => {
    const current = data.options[QUOTED_OPTION]
    if (publishCents != null && current !== publishCents) setOptions({ [QUOTED_OPTION]: publishCents })
    else if (publishCents == null && phase.kind === 'idle' && current !== undefined) onPatch({ options: withoutQuote(data.options) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishCents, phase.kind])

  // The block's Start button: run this panel's quote when it is the price on the block.
  // Anything else (no quote, a different price, not enough usage) is not charged.
  const start = data.options[START_OPTION]
  useEffect(() => {
    if (typeof start !== 'number') return
    const shown = quotedCentsOf(data)
    if (phase.kind === 'quoted' && quote && quote.mode === 'ai_fill' && !short && shown === quote.cents) {
      const current = { ...quote, choice: { ...quote.choice, position: choice.position } }
      void confirm(current, text(data, PROMPT_OPTION) || quote.prompt || '')
      return
    }
    onPatch({ options: withoutQuote(data.options) })
    if (phase.kind === 'idle' && source && !refusal && !running) void getQuote(choice)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  return (
    <div className="grid gap-3" aria-label="Reframe settings">
      <div className="grid gap-2" role="group" aria-label="Shape">
        <span className="text-sm text-muted-foreground">Shape</span>
        <div className="grid grid-cols-3 gap-2">
          {SHAPE_TILES.map(tile => {
            const on = !customOpen && choice.aspectRatio === tile.ratio
            const own = isClipShape(tile.ratio)
            return (
              <PlainButton
                key={tile.ratio}
                type="button"
                aria-pressed={on}
                aria-label={own ? `${tile.name} · ${tile.ratio} — your clip is already this shape` : undefined}
                title={own ? 'Your clip is already this shape' : undefined}
                disabled={locked || own}
                className={cn(tileClass, on ? tileOn : tileOff)}
                onClick={() => {
                  setCustomOpen(false)
                  setShape(tile.ratio)
                }}
              >
                <ShapeIcon ratio={tile.ratio} />
                {tile.name} · {tile.ratio}
              </PlainButton>
            )
          })}
          <PlainButton
            type="button"
            aria-pressed={customOpen}
            disabled={locked}
            className={cn(tileClass, customOpen ? tileOn : cn(tileOff, 'border-dashed'))}
            onClick={() => setCustomOpen(true)}
          >
            <span aria-hidden className="text-lg leading-none">+</span>
            Custom
          </PlainButton>
        </div>
        {customOpen ? (
          <div className="grid gap-1">
            <div className="flex items-center gap-3">
              <input
                aria-label="Width"
                inputMode="numeric"
                className={cn(fieldClassName, 'h-12 text-center text-base')}
                disabled={locked}
                placeholder="Width"
                value={customW}
                onChange={event => setCustom(event.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4), customH)}
              />
              <span aria-hidden className="text-lg text-muted-foreground">×</span>
              <input
                aria-label="Height"
                inputMode="numeric"
                className={cn(fieldClassName, 'h-12 text-center text-base')}
                disabled={locked}
                placeholder="Height"
                value={customH}
                onChange={event => setCustom(customW, event.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4))}
              />
            </div>
            {customInvalid ? (
              <span className="text-xs text-destructive">Pick a shape up to 4 times wider than tall, or 4 times taller than wide.</span>
            ) : (
              <span className="text-xs text-muted-foreground">A shape, not pixels: 2 × 3 or 1080 × 1350 both work.</span>
            )}
          </div>
        ) : null}
      </div>
      {choice.mode === 'ai_fill' ? (
        <div className="grid gap-2" role="group" aria-label="Quality">
          <span className="text-sm text-muted-foreground">Quality</span>
          <div className="grid grid-cols-2 gap-[3px] rounded-card bg-muted p-[3px]">
            {(['720p', '1080p'] as const).map(resolution => {
              const on = choice.resolution === resolution
              const tallOff = resolution === '1080p' && tallOnly720
              return (
                <PlainButton
                  key={resolution}
                  type="button"
                  aria-pressed={on}
                  aria-label={tallOff ? '1080p — tall shapes are 720p only' : undefined}
                  disabled={locked || tallOff}
                  className={cn(
                    'h-9 rounded-control text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40',
                    on ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => setOptions({ [RESOLUTION_OPTION]: resolution })}
                >
                  {resolution}
                </PlainButton>
              )
            })}
          </div>
          {tallOnly720 ? (
            <p className="text-xs text-muted-foreground">
              <span>Tall videos come out in 720p.</span>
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
      {choice.mode === 'crop_follow' ? (
        <p className="text-xs text-muted-foreground">
          {quote
            ? `${quote.source.width}×${quote.source.height} → ${quote.output.width}×${quote.output.height} · crops it ${quote.direction}${
                choice.position ? ', box pinned' : ', follows the subject'
              }`
            : 'Free. Cuts the shape out of your video and follows the biggest face.'}
        </p>
      ) : null}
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
        <PlainButton
          type="button"
          className="w-fit text-xs font-medium text-primary hover:underline"
          onClick={() => {
            const { [POS_X_OPTION]: _x, [POS_Y_OPTION]: _y, ...rest } = data.options
            onPatch({ options: rest })
          }}
        >
          Follow the subject again
        </PlainButton>
      ) : null}
      {choice.mode === 'ai_fill' ? (
        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Prompt</span>
          <textarea
            aria-label="AI fill prompt"
            maxLength={REFRAME_PROMPT_MAX_CHARS}
            placeholder="Written from your clip when you press Reframe."
            value={text(data, PROMPT_OPTION) || quote?.prompt || ''}
            disabled={locked}
            onChange={event => setOptions({ [PROMPT_OPTION]: event.target.value })}
            className={cn(fieldClassName, 'nowheel min-h-24 resize-none')}
          />
        </label>
      ) : null}
      <div className="grid gap-2 border-t border-border pt-4">
        {refusal && !running ? <p className="text-xs text-destructive">{refusal}</p> : null}
        {!source && !running ? <p className="text-xs text-muted-foreground">Wire in a video to {choice.mode === 'crop_follow' ? 'crop' : 'reframe'} it.</p> : null}
        {data.status === 'error' && phase.kind === 'idle' ? <p className="text-xs text-destructive">The reframe failed.</p> : null}
        {error && error !== refusal ? <p className="text-xs text-destructive">{error}</p> : null}
        {running ? (
          <PlainButton type="button" disabled aria-label="Reframing" className={runButtonClass}>
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {/* The block is marked running at the click; until the server answers it is still preparing. */}
              {phase.kind === 'starting' ? 'Preparing…' : 'Running · 2–5 min'}
            </span>
          </PlainButton>
        ) : quote && short ? (
          <Link href={moreUsage.href} className={runButtonClass}>
            <span>{moreUsage.label}</span>
            <span className="text-sm opacity-90">{formatUsageDollars(quote.cents)}</span>
          </Link>
        ) : quote ? (
          <PlainButton
            type="button"
            aria-label={quote.cents > 0 ? `Start · ${formatUsageDollars(quote.cents)}` : 'Crop · Free'}
            className={runButtonClass}
            disabled={phase.kind === 'starting'}
            onClick={() => {
              const current = { ...quote, choice: { ...quote.choice, position: choice.position } }
              void confirm(current, text(data, PROMPT_OPTION) || quote.prompt || '')
            }}
          >
            <span className="inline-flex items-center gap-2">
              {phase.kind === 'starting' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {phase.kind === 'starting' ? (quote.mode === 'crop_follow' ? 'Cropping…' : 'Preparing…') : quote.mode === 'crop_follow' ? 'Crop' : 'Start'}
            </span>
            {/* The price was on this button a moment ago; dropping it while starting keeps "Preparing…" on one line. */}
            {phase.kind === 'starting' ? null : (
              <span className="text-sm opacity-90">{quote.cents > 0 ? formatUsageDollars(quote.cents) : 'Free'}</span>
            )}
          </PlainButton>
        ) : (
          <PlainButton
            type="button"
            className={runButtonClass}
            disabled={!source || Boolean(refusal) || phase.kind === 'quoting'}
            onClick={() => void getQuote(choice)}
          >
            <span className="inline-flex items-center gap-2">
              {phase.kind === 'quoting' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {phase.kind === 'quoting'
                ? choice.mode === 'ai_fill' ? 'Writing the prompt…' : 'Getting preview…'
                : choice.mode === 'ai_fill' ? (data.status === 'done' ? 'Reframe again' : 'Reframe') : data.status === 'done' ? 'Reframe again' : 'Preview crop'}
            </span>
            {estimate && phase.kind !== 'quoting' ? <span className="text-sm opacity-90">~{formatUsageDollars(estimate)}</span> : null}
          </PlainButton>
        )}
        {quote && phase.kind === 'quoted' ? (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {quote.mode === 'crop_follow'
                ? quote.cropRunsLeft != null ? `${quote.cropRunsLeft} free crops left today` : null
                : quote.usageLeftCents != null ? `${formatUsageDollars(quote.usageLeftCents)} left` : null}
            </span>
            <PlainButton type="button" className="hover:text-foreground" onClick={() => reset()}>
              Cancel
            </PlainButton>
          </div>
        ) : null}
      </div>
    </div>
  )
}
