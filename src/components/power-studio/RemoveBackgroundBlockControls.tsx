'use client'

import { PlainButton } from '@/components/ui/plain-button'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Edge } from '@xyflow/react'
import { Loader2 } from 'lucide-react'
import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'
import { formatUsageDollars } from '@/lib/usage/prices'
import { encodePendingStart, pendingStartId, pendingStartIdFor } from '@/lib/power-studio/pending-start'
import {
  NODE_OUTPUT_KIND,
  prependOutputRun,
  REMOVE_BG_MEDIA_HANDLE,
  type PowerNodeData,
  type PowerNodeOptionValue,
} from './power-studio-graph'

/** ENG-1495 — saved on the block: the run in flight (a reload resumes it) and the two settings. */
const JOB_OPTION = 'removeBgJobId'
/** ENG-1984 — the id picked for a start whose reply has not come back (see pending-start.ts). */
const START_OPTION = 'removeBgStartId'
const SUBJECT_OPTION = 'removeBgSubject'
const QUALITY_OPTION = 'removeBgQuality'

export type RemoveBgSubject = 'product' | 'person' | 'detail'
export type RemoveBgQuality = 'standard' | 'high'

export const REMOVE_BG_SUBJECT_LABEL: Record<RemoveBgSubject, string> = {
  product: 'Product or object',
  person: 'Person or presenter',
  detail: 'Fine detail (hair, fur, glass)',
}

export const REMOVE_BG_QUALITY_LABEL: Record<RemoveBgQuality, string> = {
  standard: 'Standard',
  high: 'High (slower, costs more)',
}

export type RemoveBgSource = { kind: 'image' | 'video' } & ({ generationId: string } | { uploadUrl: string })

export function removeBgSubjectOf(data: Pick<PowerNodeData, 'options'>): RemoveBgSubject {
  const value = data.options[SUBJECT_OPTION]
  return value === 'person' || value === 'detail' ? value : 'product'
}

export function removeBgQualityOf(data: Pick<PowerNodeData, 'options'>): RemoveBgQuality {
  return data.options[QUALITY_OPTION] === 'high' ? 'high' : 'standard'
}

/**
 * What the block sends: a wired AI photo or video by its library id, or an upload by its stored
 * link. A local blob preview (upload still in progress) cannot be sent yet.
 */
export function removeBgSourceForNode(
  nodeId: string,
  nodes: Array<{ id: string; data: PowerNodeData }>,
  edges: Pick<Edge, 'source' | 'target' | 'targetHandle'>[],
): RemoveBgSource | null {
  const edge = edges.find(item => item.target === nodeId && item.targetHandle === REMOVE_BG_MEDIA_HANDLE)
  const source = edge ? nodes.find(node => node.id === edge.source) : undefined
  if (!source) return null
  const out = NODE_OUTPUT_KIND[source.data.kind]
  if (out !== 'image' && out !== 'video') return null
  const fromLibrary = source.data.kind !== 'uploadImage' && source.data.kind !== 'uploadVideo'
  if (fromLibrary && source.data.generationId) return { kind: out, generationId: source.data.generationId }
  const url = source.data.previewUrl?.trim()
  return url && url.startsWith('https://') ? { kind: out, uploadUrl: url } : null
}

function withoutJob(options: Record<string, PowerNodeOptionValue>): Record<string, PowerNodeOptionValue> {
  const { [JOB_OPTION]: _job, [START_OPTION]: _start, ...rest } = options
  return rest
}

function withoutStart(options: Record<string, PowerNodeOptionValue>): Record<string, PowerNodeOptionValue> {
  const { [START_OPTION]: _start, ...rest } = options
  return rest
}

/** After a lost start reply: how often, and how many times, to look for the run on the server. */
const ADOPT_POLL_MS = 10_000
const ADOPT_TRIES = 12

type Quote = { cents: number; kind: 'image' | 'video'; usageLeftCents: number | null; durationSec: number | null; key: string }

type Phase =
  | { kind: 'idle' }
  | { kind: 'quoting' }
  | { kind: 'quoted'; quote: Quote }
  | { kind: 'starting'; quote: Quote }
  | { kind: 'running'; id: string; status: string }
  | { kind: 'failed' }

const POLL_MS = { image: 2_500, video: 8_000 } as const

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>
}

const runButtonClass =
  'nodrag nopan flex w-full items-center justify-between gap-2 rounded-control bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40'

/** On the block: what's in it · quality, then Remove background → Start · $price. Settings live in the Inspector. */
export function RemoveBackgroundBlockControls({
  data,
  source,
  onPatch,
}: {
  data: PowerNodeData
  source: RemoveBgSource | null
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const moreUsage = useMoreUsageLink()
  const subject = removeBgSubjectOf(data)
  const quality = removeBgQualityOf(data)
  const choiceKey = `${subject}|${quality}|${JSON.stringify(source)}`
  const jobId = typeof data.options[JOB_OPTION] === 'string' ? (data.options[JOB_OPTION] as string) : null
  const [phase, setPhase] = useState<Phase>(jobId ? { kind: 'running', id: jobId, status: 'processing' } : { kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const credit = useOptionalCreditBalance()
  const latest = useRef({ data, onPatch })
  latest.current = { data, onPatch }
  const mediaKind = data.kind === 'removeBgVideo' ? 'video' : 'image'

  // A price is for one source and one pair of settings; changing either asks again.
  const quotedKey = phase.kind === 'quoted' ? phase.quote.key : null
  useEffect(() => {
    if (quotedKey && quotedKey !== choiceKey) setPhase({ kind: 'idle' })
  }, [quotedKey, choiceKey])

  const getQuote = async () => {
    if (!source) return
    setError(null)
    setPhase({ kind: 'quoting' })
    try {
      const res = await fetch('/api/v1/background-removals/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...source, subject, quality }),
      })
      const body = await readJson(res)
      if (!res.ok || typeof body.cents !== 'number') {
        setPhase({ kind: 'idle' })
        setError(typeof body.error === 'string' ? body.error : 'Could not get a price.')
        return
      }
      setPhase({
        kind: 'quoted',
        quote: {
          cents: body.cents,
          kind: body.kind === 'video' ? 'video' : 'image',
          usageLeftCents: typeof body.usageLeftCents === 'number' ? body.usageLeftCents : null,
          durationSec: typeof body.durationSec === 'number' ? body.durationSec : null,
          key: choiceKey,
        },
      })
    } catch {
      setPhase({ kind: 'idle' })
      setError('Could not get a price.')
    }
  }

  // The block's run as the server knows it: saved first, so it is never started twice.
  const adopt = (id: string, status: string) => {
    const { data: current, onPatch: patch } = latest.current
    patch({
      status: 'running',
      runStartedAt: new Date().toISOString(),
      runProblem: null,
      options: { ...withoutStart(current.options), [JOB_OPTION]: id },
    })
    setError(null)
    setPhase({ kind: 'running', id, status })
  }

  const confirm = async (quote: Quote) => {
    if (!source) return
    setError(null)
    setPhase({ kind: 'starting', quote })
    // ENG-1984: the id is picked and saved before the call. If the reply is lost, Start again sends
    // the same id and the server answers with the first run instead of charging twice.
    const removalId = pendingStartIdFor(latest.current.data.options[START_OPTION], quote.key) ?? crypto.randomUUID()
    onPatch({ options: { ...latest.current.data.options, [START_OPTION]: encodePendingStart(removalId, quote.key) } })
    let res: Response
    try {
      res = await fetch('/api/v1/background-removals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...source, subject, quality, shownCents: quote.cents, removalId }),
      })
    } catch {
      // No answer: the run may have started and been charged. Keep the id; the block looks for it.
      setPhase({ kind: 'quoted', quote })
      setError('Lost contact while starting. Press Start again: you will not be charged twice.')
      return
    }
    try {
      const body = await readJson(res)
      if (res.status < 500 && (!res.ok || typeof body.id !== 'string')) {
        // A refusal (price, usage, bad request) started nothing on this id: the next Start picks a
        // new one. A 5xx may have come after the charge, so that keeps the id and replays.
        onPatch({ options: withoutStart(latest.current.data.options) })
      }
      if (res.status === 409 && typeof body.cents === 'number') {
        setPhase({ kind: 'quoted', quote: { ...quote, cents: body.cents } })
        setError('The price changed. Check it and confirm again.')
        return
      }
      if (res.status === 402) {
        setPhase({ kind: 'quoted', quote })
        setError('Not enough usage left for this.')
        return
      }
      if (!res.ok || typeof body.id !== 'string') {
        setPhase({ kind: 'quoted', quote })
        setError(typeof body.error === 'string' ? body.error : 'Could not start.')
        return
      }
      void credit?.refresh()
      adopt(body.id, String(body.status ?? 'processing'))
    } catch {
      setPhase({ kind: 'quoted', quote })
      setError('Could not start.')
    }
  }

  // ENG-1984: a start whose reply was lost (or a reload before it came back) may still have begun.
  // Look it up by the saved id; if the server has it, the block shows that run.
  const savedStartId = pendingStartId(data.options[START_OPTION])
  const lookForStart = savedStartId && phase.kind !== 'running' && phase.kind !== 'starting' ? savedStartId : null
  useEffect(() => {
    if (!lookForStart) return
    let stopped = false
    let tries = 0
    const look = async () => {
      tries += 1
      try {
        const res = await fetch(`/api/v1/background-removals/${lookForStart}`)
        const body = await readJson(res)
        if (stopped) return
        if (res.ok) {
          stopped = true
          adopt(lookForStart, String(body.status ?? 'processing'))
        }
      } catch {
        // Still offline; the next look tries again.
      }
      if (tries >= ADOPT_TRIES) stopped = true
    }
    void look()
    const timer = setInterval(() => {
      if (!stopped) void look()
    }, ADOPT_POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
    // adopt reads the latest block through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookForStart])

  const runningId = phase.kind === 'running' ? phase.id : null
  useEffect(() => {
    if (!runningId) return
    let stopped = false
    const tick = async () => {
      try {
        const res = await fetch(`/api/v1/background-removals/${runningId}`)
        const body = await readJson(res)
        if (stopped || !res.ok) return
        const { data: current, onPatch: patch } = latest.current
        if (body.status === 'completed') {
          stopped = true
          const generationId = typeof body.resultGenerationId === 'string' ? body.resultGenerationId : null
          const url = typeof body.resultUrl === 'string' ? body.resultUrl : null
          const versions = generationId && url ? [{ generationId, url }] : []
          const { runs, activeRunId } = prependOutputRun(current.outputRuns ?? [], versions)
          setPhase({ kind: 'idle' })
          patch({
            status: 'done',
            runStartedAt: null,
            options: withoutJob(current.options),
            generationId,
            previewUrl: url,
            ...(versions.length ? { outputVersions: versions, outputRuns: runs, activeOutputRunId: activeRunId } : {}),
          })
          return
        }
        if (body.status === 'failed') {
          stopped = true
          void credit?.refresh()
          setPhase({ kind: 'failed' })
          patch({ status: 'error', runStartedAt: null, runProblem: 'failed', options: withoutJob(current.options) })
          return
        }
        setPhase({ kind: 'running', id: runningId, status: String(body.status) })
      } catch {
        // The next tick tries again.
      }
    }
    const timer = setInterval(() => {
      if (!stopped) void tick()
    }, POLL_MS[mediaKind])
    return () => {
      stopped = true
      clearInterval(timer)
    }
    // credit is read only to refresh the meter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningId, mediaKind])

  if (!source && !jobId) {
    return <p className="mt-2 text-xs text-stage-muted">Wire in a photo or a video to remove its background.</p>
  }

  const quote = phase.kind === 'quoted' || phase.kind === 'starting' ? phase.quote : null
  const short = quote?.usageLeftCents != null && quote.usageLeftCents < quote.cents

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <p className="text-xs text-stage-muted">
        {REMOVE_BG_SUBJECT_LABEL[subject]} · {quality === 'high' ? 'High' : 'Standard'}
        {quote?.durationSec ? ` · ${Math.round(quote.durationSec)}s` : ''}
      </p>
      {phase.kind === 'failed' || (data.status === 'error' && phase.kind === 'idle') ? (
        <p className="text-xs text-destructive">The background removal failed. Your usage was returned.</p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {phase.kind === 'running' ? (
        <PlainButton type="button" disabled aria-label="Removing background" className={runButtonClass}>
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {phase.status === 'checking' ? 'Checking with fal…' : 'Removing background…'}
          </span>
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
            void getQuote()
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            {phase.kind === 'quoting' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {phase.kind === 'quoting'
              ? `Checking the ${source?.kind === 'video' ? 'clip' : 'photo'}…`
              : data.status === 'done'
                ? 'Remove again'
                : 'Remove background'}
          </span>
        </PlainButton>
      )}
      {quote && phase.kind === 'quoted' ? (
        <div className="flex items-center justify-between text-xs text-stage-muted">
          <span>{quote.usageLeftCents != null ? `${formatUsageDollars(quote.usageLeftCents)} left` : null}</span>
          <PlainButton
            type="button"
            className="nodrag nopan hover:text-stage-foreground"
            onClick={event => {
              event.stopPropagation()
              setPhase({ kind: 'idle' })
              setError(null)
            }}
          >
            Cancel
          </PlainButton>
        </div>
      ) : null}
    </div>
  )
}

/** Inspector settings for Remove background: what's in it, and quality. */
export function RemoveBackgroundInspectorFields({
  data,
  fieldClassName,
  onPatch,
}: {
  data: PowerNodeData
  fieldClassName: string
  onPatch: (partial: Partial<PowerNodeData>) => void
}) {
  const locked = data.status === 'running'
  const setOptions = (patch: Record<string, PowerNodeOptionValue>) => onPatch({ options: { ...data.options, ...patch } })
  return (
    <div className="grid gap-4">
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">What&apos;s in it?</span>
        <select
          aria-label="What's in it"
          className={fieldClassName}
          value={removeBgSubjectOf(data)}
          disabled={locked}
          onChange={event => setOptions({ [SUBJECT_OPTION]: event.target.value })}
        >
          {(Object.keys(REMOVE_BG_SUBJECT_LABEL) as RemoveBgSubject[]).map(value => (
            <option key={value} value={value}>
              {REMOVE_BG_SUBJECT_LABEL[value]}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">Picks the cut-out model that suits it best.</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Quality</span>
        <select
          aria-label="Quality"
          className={fieldClassName}
          value={removeBgQualityOf(data)}
          disabled={locked}
          onChange={event => setOptions({ [QUALITY_OPTION]: event.target.value })}
        >
          {(Object.keys(REMOVE_BG_QUALITY_LABEL) as RemoveBgQuality[]).map(value => (
            <option key={value} value={value}>
              {REMOVE_BG_QUALITY_LABEL[value]}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">
          Photos come out as a transparent PNG, videos as a transparent WebM.
        </span>
      </label>
    </div>
  )
}
