'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Eye, EyeOff, Loader2, Layers3 } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { SEEDREAM_LAYER_CENTS_PER_LAYER, SEEDREAM_LAYER_RESERVE_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { PlainButton } from '@/components/ui/plain-button'

type LayerAsset = {
  id: string
  kind: 'base' | 'layer'
  z_index: number
  name: string | null
  description: string | null
  width: number
  height: number
  output_format: 'png' | 'jpeg'
  bounding_box_absolute: number[] | null
  bounding_box_normalized: number[] | null
  byte_size: number
  url: string
}

type Decomposition = {
  id: string
  status: string
  prompt: string | null
  size: string
  expected_asset_count: number | null
  error_message: string | null
  created_at: string
  completed_at: string | null
  billing?: {
    status: string
    credits_charged: number | null
  } | null
  reused?: boolean
}

const POLLING_TERMINAL = new Set(['ready', 'failed', 'expired', 'provider_unknown'])
const BLOCKING = new Set(['queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete'])
const SEEDREAM_MODERATION_ERROR = /(?:Input|Output)(?:Image|Text)SensitiveContentDetected|PolicyViolation|copyright restrictions|content (?:safety|policy)|moderation/i
const SEEDREAM_INVALID_IMAGE_ERROR = /InvalidParameter[\s\S]*parameter [`']?image[`']?[\s\S]*image content could not be processed for layer decomposition/i

function failedJobCopy(job: Decomposition): {
  title: string
  message: string
  creditMessage: string | null
} {
  const moderationRejected = SEEDREAM_MODERATION_ERROR.test(job.error_message ?? '')
  const reservationReleased = job.billing?.status === 'released'
    && job.billing.credits_charged === 0
  const creditMessage = reservationReleased
    ? `Nothing was charged. The temporary ${formatUsageDollars(SEEDREAM_LAYER_RESERVE_CENTS)} hold was returned.`
    : null

  if (moderationRejected) {
    return {
      title: 'BytePlus blocked this layer split',
      message: 'The generated layers were flagged by BytePlus\'s content or copyright policy. Try a different slide, or remove prominent logos and copyrighted artwork before trying again.',
      creditMessage,
    }
  }

  if (SEEDREAM_INVALID_IMAGE_ERROR.test(job.error_message ?? '')) {
    return {
      title: 'BytePlus could not process this image',
      message: 'No layers were created. Try another slide; if this image keeps failing, create a fresh carousel render before trying again.',
      creditMessage,
    }
  }

  return {
    title: 'Layer split failed',
    message: job.error_message || 'The layer split could not be completed.',
    creditMessage,
  }
}

function mergeJob(existing: Decomposition | undefined, update: Decomposition): Decomposition {
  return {
    ...existing,
    ...update,
    billing: update.billing === undefined ? existing?.billing : update.billing,
  } as Decomposition
}

export function LayerDecompositionPanel({ startEndpoint }: { startEndpoint: string }) {
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState('auto')
  const [history, setHistory] = useState<Decomposition[]>([])
  const [job, setJob] = useState<Decomposition | null>(null)
  const [assets, setAssets] = useState<LayerAsset[]>([])
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [loadingExisting, setLoadingExisting] = useState(true)
  const [loadingSelection, setLoadingSelection] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const detailRequest = useRef(0)
  const submittingRef = useRef(false)

  function updateHistory(update: Decomposition) {
    setHistory(current => {
      const existing = current.find(item => item.id === update.id)
      const next = current.filter(item => item.id !== update.id)
      return [mergeJob(existing, update), ...next]
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, 20)
    })
  }

  async function loadDetail(id: string, options?: { selection?: boolean }) {
    const requestNumber = ++detailRequest.current
    if (options?.selection) setLoadingSelection(true)
    try {
      const response = await fetch(`/api/v1/ai-images/decompositions/${id}`, { cache: 'no-store' })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not read layer job')
      if (requestNumber !== detailRequest.current) return
      const nextJob = body.decomposition as Decomposition
      setJob(current => mergeJob(current?.id === id ? current : history.find(item => item.id === id), nextJob))
      setAssets(body.assets ?? [])
      setHidden(new Set())
      updateHistory(nextJob)
    } finally {
      if (options?.selection && requestNumber === detailRequest.current) setLoadingSelection(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    async function loadExisting() {
      try {
        const response = await fetch(startEndpoint, { cache: 'no-store' })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Could not find previous layer jobs')
        const existing = (Array.isArray(body.decompositions)
          ? body.decompositions
          : body.decomposition ? [body.decomposition] : []) as Decomposition[]
        if (cancelled) return
        setHistory(existing)
        if (existing.length === 0) {
          setShowForm(true)
          return
        }
        setJob(existing[0])
        await loadDetail(existing[0].id)
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not read previous layer job')
      } finally {
        if (!cancelled) setLoadingExisting(false)
      }
    }
    void loadExisting()
    return () => { cancelled = true }
    // loadDetail intentionally reads the history snapshot created by this request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startEndpoint])

  const activeJob = history.find(item => BLOCKING.has(item.status))

  useEffect(() => {
    if (!activeJob || POLLING_TERMINAL.has(activeJob.status)) return
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/v1/ai-images/decompositions/${activeJob.id}`, { cache: 'no-store' })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Could not read layer job')
        const updated = body.decomposition as Decomposition
        updateHistory(updated)
        if (job?.id === activeJob.id) {
          setJob(current => mergeJob(current ?? undefined, updated))
          setAssets(body.assets ?? [])
        }
      } catch (pollError) {
        setError(pollError instanceof Error ? pollError.message : 'Could not read layer job')
      }
    }, 3_000)
    return () => window.clearTimeout(timer)
  }, [activeJob, job?.id])

  const base = assets.find(asset => asset.kind === 'base')
  const layers = useMemo(
    () => assets.filter(asset => asset.kind === 'layer').sort((a, b) => a.z_index - b.z_index),
    [assets],
  )

  async function submit() {
    if (submittingRef.current || activeJob) return
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      const submittedPrompt = prompt.trim()
      const response = await fetch(startEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: submittedPrompt, size, requestKey: crypto.randomUUID() }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Could not start layer decomposition')
      const queued = {
        prompt: submittedPrompt || null,
        expected_asset_count: null,
        error_message: null,
        completed_at: null,
        billing: { status: 'reserved', credits_charged: null },
        ...body.decomposition,
      } as Decomposition
      updateHistory(queued)
      setJob(queued)
      setAssets([])
      setHidden(new Set())
      setPrompt('')
      setSize('auto')
      setShowForm(false)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not start layer decomposition')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  async function selectJob(id: string) {
    if (id === job?.id) return
    setError(null)
    const summary = history.find(item => item.id === id)
    if (summary) setJob(summary)
    setAssets([])
    try {
      await loadDetail(id, { selection: true })
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : 'Could not read layer job')
    }
  }

  function toggle(assetId: string) {
    setHidden(current => {
      const next = new Set(current)
      if (next.has(assetId)) next.delete(assetId)
      else next.add(assetId)
      return next
    })
  }

  async function downloadBundle() {
    if (!job || !base) return
    setDownloading(true)
    setError(null)
    try {
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()
      const orderedAssets = [base, ...layers]
      const manifestAssets = []

      for (const asset of orderedAssets) {
        const extension = asset.output_format === 'jpeg' ? 'jpg' : 'png'
        const label = (asset.name || asset.kind)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || asset.kind
        const file = asset.kind === 'base'
          ? `base.${extension}`
          : `layers/${String(asset.z_index).padStart(2, '0')}-${label}.${extension}`
        const response = await fetch(asset.url)
        if (!response.ok) throw new Error(`Could not download ${asset.name || asset.kind}`)
        zip.file(file, await response.blob())
        const { url: _temporarySignedUrl, ...metadata } = asset
        manifestAssets.push({ ...metadata, file })
      }

      zip.file('manifest.json', JSON.stringify({
        version: 1,
        decomposition_id: job.id,
        size: job.size,
        assets: manifestAssets,
      }, null, 2))
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = `image-layers-${job.id.slice(0, 8)}.zip`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 100)
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'Could not download layer bundle')
    } finally {
      setDownloading(false)
    }
  }

  function form() {
    return (
      <div className="rounded border border-white/15 bg-white/5 p-3 space-y-3">
        <div>
          <p className="text-sm font-medium text-white">{history.length > 0 ? 'Create another split' : 'Split this image into editable layers'}</p>
          <p className="mt-1 text-xs text-white/55">
            Seedream returns a base plus up to 16 transparent PNG layers. Up to {formatUsageDollars(SEEDREAM_LAYER_RESERVE_CENTS)} is
            held ({formatUsageDollars(SEEDREAM_LAYER_CENTS_PER_LAYER)} a layer); the unused part is released once the layer count is known.
          </p>
          <UsageCostHint cents={SEEDREAM_LAYER_RESERVE_CENTS} upTo className="mt-1 text-white/55" />
        </div>
        <Textarea
          value={prompt}
          onChange={event => setPrompt(event.target.value)}
          maxLength={4000}
          rows={2}
          className="border-white/20 bg-black/20 text-white placeholder:text-white/40"
          placeholder="Optional: describe which elements to separate. Leave blank to detect the main elements automatically."
        />
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-white/60" htmlFor="layer-size">Output size</label>
          <select
            id="layer-size"
            value={size}
            onChange={event => setSize(event.target.value)}
            className="h-9 rounded border border-white/20 bg-black/40 px-2 text-xs text-white"
          >
            <option value="auto">Auto</option>
            <option value="1K">1K</option>
            <option value="1.5K">1.5K</option>
            <option value="2K">2K</option>
          </select>
          <Button size="sm" variant="secondary" disabled={submitting || Boolean(activeJob)} onClick={submit}>
            {submitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Layers3 className="mr-1.5 h-3.5 w-3.5" />}
            {history.length > 0 ? 'Start new split' : 'Split into layers'}
          </Button>
          {history.length > 0 && (
            <Button size="sm" variant="ghost" disabled={submitting} onClick={() => setShowForm(false)}>
              Cancel
            </Button>
          )}
        </div>
        {activeJob && (
          <p className="text-xs text-stage-warning">
            Another split is still {activeJob.status === 'provider_unknown' ? 'waiting for human reconciliation' : 'in progress'}.
          </p>
        )}
        {error && <p className="text-xs text-stage-destructive">{error}</p>}
      </div>
    )
  }

  function historySelector() {
    if (history.length < 2) return null
    return (
      <div className="flex items-center gap-2 text-xs text-white/60">
        <label htmlFor="layer-history">Saved splits</label>
        <select
          id="layer-history"
          value={job?.id ?? ''}
          disabled={loadingSelection}
          onChange={event => void selectJob(event.target.value)}
          className="h-9 min-w-0 flex-1 rounded border border-white/20 bg-black/40 px-2 text-xs text-white"
        >
          {history.map(item => (
            <option key={item.id} value={item.id}>
              {new Date(item.created_at).toLocaleString()} · {item.status} · {item.size}
              {item.billing?.credits_charged != null ? ` · ${formatUsageDollars(item.billing.credits_charged)}` : ''}
            </option>
          ))}
        </select>
        {loadingSelection && <Loader2 className="h-4 w-4 animate-spin" />}
      </div>
    )
  }

  if (loadingExisting) {
    return (
      <div className="flex items-center gap-2 rounded border border-white/15 bg-white/5 p-3 text-sm text-white/70">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading saved layers…
      </div>
    )
  }

  if (!job) return form()

  if (job.status !== 'ready' || !base) {
    const needsAttention = job.status === 'provider_unknown'
    const canRetry = !BLOCKING.has(job.status)
    const failedCopy = job.status === 'failed' ? failedJobCopy(job) : null
    return (
      <div className="space-y-3">
        {historySelector()}
        <div className="rounded border border-white/15 bg-white/5 p-3">
          <div className="flex items-center gap-2 text-sm text-white">
            {!POLLING_TERMINAL.has(job.status) && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{needsAttention ? 'Provider outcome needs reconciliation' : failedCopy?.title ?? (job.status === 'expired' ? 'Layer split expired' : 'Splitting and saving layers…')}</span>
          </div>
          <p className="mt-1 text-xs text-white/55">
            {needsAttention
              ? 'The provider may have accepted the request. The usage stays held and the job will not be retried automatically.'
              : failedCopy?.message ?? (job.error_message || 'This continues in the background. You can leave this viewer open while it updates.')}
          </p>
          {failedCopy?.creditMessage && (
            <p className="mt-1 text-xs text-stage-success">{failedCopy.creditMessage}</p>
          )}
          {canRetry && !showForm && (
            <Button size="sm" variant="secondary" className="mt-3" onClick={() => { setError(null); setShowForm(true) }}>
              <Layers3 className="mr-1.5 h-3.5 w-3.5" />
              Create another split
            </Button>
          )}
          {error && !showForm && <p className="mt-2 text-xs text-stage-destructive">{error}</p>}
        </div>
        {showForm && form()}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {historySelector()}
      <div className="grid gap-3 rounded border border-white/15 bg-white/5 p-3 md:grid-cols-[minmax(0,1fr)_240px]">
        <div
          className="relative w-full overflow-hidden rounded bg-black"
          style={{ aspectRatio: `${base.width} / ${base.height}` }}
        >
          {!hidden.has(base.id) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={base.url} alt="Decomposed base" className="absolute inset-0 h-full w-full object-fill" />
          )}
          {layers.map(layer => {
            const box = layer.bounding_box_normalized
            if (!box || box.length !== 4 || hidden.has(layer.id)) return null
            const [left, top, right, bottom] = box
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={layer.id}
                src={layer.url}
                alt={layer.name || `Layer ${layer.z_index}`}
                className="absolute object-fill"
                style={{
                  zIndex: layer.z_index,
                  left: `${left / 10}%`, top: `${top / 10}%`,
                  width: `${(right - left) / 10}%`, height: `${(bottom - top) / 10}%`,
                }}
              />
            )
          })}
        </div>
        <div className="max-h-72 space-y-1 overflow-y-auto">
          <Button
            size="sm"
            variant="secondary"
            className="mb-2 w-full"
            disabled={downloading}
            onClick={downloadBundle}
          >
            {downloading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
            Download layer bundle
          </Button>
          {[base, ...layers].map(asset => (
            <div key={asset.id} className="flex items-center gap-2 rounded bg-black/20 p-2 text-xs text-white">
              <PlainButton type="button" onClick={() => toggle(asset.id)} aria-label={`Toggle ${asset.name || asset.kind}`}>
                {hidden.has(asset.id) ? <EyeOff className="h-4 w-4 text-white/45" /> : <Eye className="h-4 w-4" />}
              </PlainButton>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{asset.kind === 'base' ? 'Base image' : asset.name || `Layer ${asset.z_index}`}</p>
                {asset.description && <p className="line-clamp-2 text-white/45">{asset.description}</p>}
              </div>
              <PlainButton
                type="button"
                onClick={() => {
                  const extension = asset.output_format === 'jpeg' ? 'jpg' : 'png'
                  const filename = asset.kind === 'base' ? `base-image.${extension}` : `layer-${asset.z_index}.${extension}`
                  void downloadFile(asset.url, filename)
                }}
                aria-label={`Download ${asset.name || asset.kind}`}
              >
                <Download className="h-4 w-4" />
              </PlainButton>
            </div>
          ))}
          {error && !showForm && <p className="pt-1 text-xs text-stage-destructive">{error}</p>}
        </div>
      </div>
      {!showForm && (
        <Button
          size="sm"
          variant="secondary"
          disabled={Boolean(activeJob)}
          onClick={() => { setError(null); setShowForm(true) }}
        >
          <Layers3 className="mr-1.5 h-3.5 w-3.5" />
          Create another split
        </Button>
      )}
      {showForm && form()}
    </div>
  )
}
