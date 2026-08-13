'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { carouselStyleReferenceIds } from '@/lib/content/carousel-style-selection'
import { Loader2, Images, Instagram, Youtube, Upload, Trash2, Eye, EyeOff, ImageIcon } from 'lucide-react'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'
import { BrandFonts } from './BrandFonts'
import { BrandColors } from './BrandColors'

/**
 * Brand Sources — the operator-facing trigger for brand-image ingestion.
 *
 * The scraper backend (Apify → mirror → private bucket) is already built, hardened, and deployed;
 * what it never had was a way for a human to start it or see what it pulled in. This is that: paste
 * a client's Instagram or YouTube, start the scrape, and watch their real imagery mirror in.
 *
 * It orchestrates two existing routes rather than adding new server logic: it ensures the client
 * has a brand kit (creating a minimal one if not — assets need a parent), then POSTs to the
 * hardened `/api/brand-kits/[id]/ingest`. Status + the mirrored gallery come from
 * `/api/w/[id]/brand-kit/assets`, which signs the private-bucket URLs server-side.
 *
 * Plan 2026-07-22-004 (U6): each tile is also MANAGEABLE — a hover overlay toggles whether the
 * reference feeds generation (`is_usable`, the soft switch) or deletes it outright (behind an
 * inline confirm; deletion changes future generations only — past posts keep their images).
 */

interface Asset {
  id: string
  url: string
  kind: string
  sourceUrl: string | null
  /** True when a staff member uploaded this directly, false when it came from the scrape. */
  uploaded: boolean
  /** False = excluded from generation (`is_usable = false`); the row + object stay. */
  usable: boolean
  width: number | null
  height: number | null
  source?: {
    ingestRunId: string
    postUrl: string | null
    postKey: string
    timestamp: string | null
    caption: string | null
    slideIndex: number
    slideCount: number
  } | null
}

interface CarouselGroup {
  ingestRunId: string
  postUrl: string | null
  postKey: string
  timestamp: string | null
  caption: string | null
  slideCount: number
  slides: Asset[]
}

interface IngestRun {
  id: string
  source_type: string
  source_ref: string
  status: string
  item_count: number | null
  failure_reason: string | null
  image_mirrored_count?: number
  image_reused_count?: number
  image_skipped_count?: number
  image_truncated_count?: number
  created_at: string
  updated_at?: string
}

interface VisualIdentity {
  palette?: string[]
  typography?: string
  composition?: string
  mood?: string
  subjects?: string[]
  photography_style?: string
  style_reference_asset_ids?: string[]
  style_reference_slide_count?: number
  style_reference_complete?: boolean
}

const SOURCES = [
  { id: 'instagram' as const, label: 'Instagram', Icon: Instagram, placeholder: '@handle or instagram.com/handle' },
  { id: 'youtube' as const, label: 'YouTube', Icon: Youtube, placeholder: 'youtube.com/@handle (recommended)' },
]

const STALE_RUN_AFTER_MS = 6 * 60 * 1000

function runLabel(r: IngestRun, now = Date.now()): { text: string; tone: 'busy' | 'ok' | 'bad' } {
  switch (r.status) {
    case 'running':
    case 'ingesting':
      if (now - Date.parse(r.updated_at ?? r.created_at) >= STALE_RUN_AFTER_MS) {
        return { text: `Checking final ${r.source_type} scrape status for "${r.source_ref}"…`, tone: 'busy' }
      }
      return { text: `Scraping ${r.source_type} "${r.source_ref}"…`, tone: 'busy' }
    case 'completed':
      {
        const savedImages = (r.image_mirrored_count ?? 0) + (r.image_reused_count ?? 0)
        return {
          text:
            savedImages > 0
              ? `${r.source_type} "${r.source_ref}" — ${savedImages} image${savedImages === 1 ? '' : 's'} saved`
              : `${r.source_type} "${r.source_ref}" — ${r.item_count ?? 0} result${r.item_count === 1 ? '' : 's'}`,
          tone: 'ok',
        }
      }
    case 'partial':
      return {
        text:
          `${r.source_type} "${r.source_ref}" — saved available images` +
          `${r.image_skipped_count ? `, ${r.image_skipped_count} failed` : ''}` +
          `${r.image_truncated_count ? `, ${r.image_truncated_count} older slides omitted` : ''}`,
        tone: 'bad',
      }
    case 'failed':
      return {
        text: `${r.source_type} "${r.source_ref}" — ${
          r.failure_reason === 'private_or_unavailable'
            ? r.source_type === 'youtube'
              // A /channel/UC… URL frequently returns nothing from the scraper even for a public
              // channel; the youtube.com/@handle form is reliable (verified). Guide them there.
              ? 'nothing readable — try the youtube.com/@handle URL instead of /channel/UC…'
              : 'that account is private or unreadable'
            : 'could not read that source'
        }`,
        tone: 'bad',
      }
    default:
      return { text: `${r.source_type} "${r.source_ref}" — ${r.status}`, tone: 'busy' }
  }
}

export function BrandSources({ workspaceId }: { workspaceId: string }) {
  const [sourceType, setSourceType] = useState<'instagram' | 'youtube'>('instagram')
  const [sourceRef, setSourceRef] = useState('')
  const [triggering, setTriggering] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [assets, setAssets] = useState<Asset[]>([])
  const [carousels, setCarousels] = useState<CarouselGroup[]>([])
  const [runs, setRuns] = useState<IngestRun[]>([])
  const [identity, setIdentity] = useState<VisualIdentity | null>(null)
  const [selectingStyleKey, setSelectingStyleKey] = useState<string | null>(null)
  // U6: per-tile management. `confirmingDeleteId` arms the inline delete confirm (auto-disarmed
  // after a few seconds); `busyIds` holds tiles with an in-flight toggle/delete.
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null)
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const fileInputRef = useRef<HTMLInputElement>(null)
  const logoInputRef = useRef<HTMLInputElement>(null)
  // Bumped on every optimistic toggle/delete. A `refresh()` that overlaps a mutation must NOT
  // overwrite `assets` with its (possibly pre-mutation) snapshot — that revert/resurrect race is
  // this counter's whole job. runs/identity aren't optimistically mutated, so they always apply.
  const mutationSeqRef = useRef(0)
  const reconcilingRef = useRef(false)

  const refresh = useCallback(async () => {
    const seqAtStart = mutationSeqRef.current
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`)
      if (!res.ok) return
      const data: {
        assets: Asset[]
        carousels?: CarouselGroup[]
        runs: IngestRun[]
        visualIdentity: VisualIdentity | null
      } = await res.json()
      setRuns(data.runs ?? [])
      setIdentity(data.visualIdentity ?? null)
      // Only sync assets if no optimistic toggle/delete happened while this fetch was in flight —
      // otherwise a stale snapshot would revert a toggle or resurrect a deleted tile. The next
      // (non-overlapping) refresh applies the authoritative set.
      if (mutationSeqRef.current === seqAtStart) {
        setAssets(data.assets ?? [])
        setCarousels(data.carousels ?? [])
      }
    } catch {
      /* transient — the poll will try again */
    }
  }, [workspaceId])

  useEffect(() => {
    refresh()
  }, [refresh])

  const reconcileRuns = useCallback(async () => {
    if (reconcilingRef.current) return
    reconcilingRef.current = true
    try {
      await fetch(`/api/w/${workspaceId}/brand-kit/ingest-runs/reconcile`, { method: 'POST' })
    } catch {
      /* transient — the next poll retries */
    } finally {
      reconcilingRef.current = false
    }
  }, [workspaceId])

  // Poll while a scrape is in flight. The status bridge covers local development, where Apify
  // cannot deliver a webhook to localhost, and harmlessly races the production webhook via CAS.
  const inProgress = runs.some((r) => r.status === 'running' || r.status === 'ingesting')
  useEffect(() => {
    if (!inProgress) return
    const tick = async () => {
      await reconcileRuns()
      await refresh()
    }
    void tick()
    const t = setInterval(tick, 8000)
    return () => clearInterval(t)
  }, [inProgress, reconcileRuns, refresh])

  async function ensureBrandKitId(): Promise<string | null> {
    const existing = await fetch(`/api/w/${workspaceId}/brand-kit`)
    if (existing.ok) {
      const data = await existing.json()
      if (data.brandKit?.id) return data.brandKit.id as string
    }
    // No kit yet — create a minimal one so the mirrored assets have a parent to hang off.
    const created = await fetch(`/api/w/${workspaceId}/brand-kit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    if (created.ok) {
      const data = await created.json()
      return (data.brandKit?.id as string) ?? null
    }
    return null
  }

  async function addSource() {
    const ref = sourceRef.trim()
    if (!ref) return
    setTriggering(true)
    try {
      const kitId = await ensureBrandKitId()
      if (!kitId) {
        toast.error('Could not prepare the brand kit for this client')
        return
      }
      const res = await fetch(`/api/brand-kits/${kitId}/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceType, sourceRef: ref }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not start the scrape')
        return
      }
      if (data.alreadyRunning) {
        toast('A scrape is already running for this client — give it a minute.')
      } else {
        toast.success('Scrape started — pulling in their imagery. This can take a minute or two.')
      }
      setSourceRef('')
      // Show the run immediately even if the first assets refresh races a replica, then explicitly
      // reconcile once. Fast/empty actor runs can finish before the normal eight-second poll ever
      // sees a `running` row; without this bridge localhost stays blank because Apify cannot call
      // its webhook URL.
      if (data.ingestRunId) {
        const startedAt = new Date().toISOString()
        setRuns((previous) => [
          {
            id: data.ingestRunId as string,
            source_type: sourceType,
            source_ref: ref,
            status: 'running',
            item_count: null,
            failure_reason: null,
            created_at: startedAt,
            updated_at: startedAt,
          },
          ...previous.filter((run) => run.id !== data.ingestRunId),
        ])
      }
      await reconcileRuns()
      await refresh()
    } catch {
      toast.error('Could not start the scrape')
    } finally {
      setTriggering(false)
    }
  }

  // Direct upload — the manual counterpart to the scrape, for references the scrape missed (a logo,
  // a product shot, a client-supplied photo). Each file is compressed client-side (aspect PRESERVED —
  // a reference must keep its real composition) to stay under Vercel's body limit, then POSTed to the
  // same assets route; the server ensures the brand kit and writes `brand_kit_assets`.
  async function uploadFiles(fileList: FileList | null) {
    const files = fileList ? Array.from(fileList) : []
    if (files.length === 0) return
    setUploading(true)
    let ok = 0
    try {
      for (const file of files) {
        try {
          if (await isHeicFile(file)) {
            toast.error(`${file.name}: HEIC isn't supported — export it as JPEG or PNG first.`)
            continue
          }
          const blob = await compressToJpeg(file, { cropAspect: null, maxEdge: 1536 })
          const form = new FormData()
          form.append('file', blob, 'reference.jpg')
          const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, { method: 'POST', body: form })
          if (res.ok) {
            ok++
          } else {
            const data = await res.json().catch(() => ({}))
            toast.error(data.error || `Could not upload ${file.name}`)
          }
        } catch {
          toast.error(`Could not process ${file.name}`)
        }
      }
      if (ok > 0) {
        toast.success(`Uploaded ${ok} reference${ok === 1 ? '' : 's'}`)
        refresh()
      }
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function uploadPrimaryLogo(file: File | null) {
    if (!file) return
    setUploadingLogo(true)
    try {
      if (await isHeicFile(file)) {
        toast.error("HEIC isn't supported — use a transparent PNG, WebP, or a JPEG.")
        return
      }
      const form = new FormData()
      // Unlike reference uploads, the logo is never converted to JPEG. Transparency and exact
      // artwork are part of the brand identity and must survive unchanged.
      form.append('file', file, file.name)
      form.append('kind', 'logo')
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not upload the primary logo')
        return
      }
      toast.success('Primary logo updated')
      await refresh()
    } catch {
      toast.error('Could not upload the primary logo')
    } finally {
      setUploadingLogo(false)
      if (logoInputRef.current) logoInputRef.current.value = ''
    }
  }

  // Auto-disarm the delete confirm so a stray arm can't be confirmed accidentally later.
  useEffect(() => {
    if (!confirmingDeleteId) return
    const t = setTimeout(() => setConfirmingDeleteId(null), 4000)
    return () => clearTimeout(t)
  }, [confirmingDeleteId])

  function setBusy(id: string, busy: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }

  // U6/R17: the soft switch — `is_usable = false` excludes the reference from future generations
  // without deleting it (loadClientImageBranding's ranked selection skips it).
  async function toggleUsable(asset: Asset) {
    const next = !asset.usable
    mutationSeqRef.current++ // an in-flight refresh must not clobber this optimistic write
    setBusy(asset.id, true)
    setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, usable: next } : a)))
    setCarousels((prev) =>
      prev.map((group) => ({
        ...group,
        slides: group.slides.map((a) => (a.id === asset.id ? { ...a, usable: next } : a)),
      })),
    )
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: asset.id, is_usable: next }),
      })
      if (!res.ok) {
        setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, usable: !next } : a)))
        setCarousels((prev) =>
          prev.map((group) => ({
            ...group,
            slides: group.slides.map((a) => (a.id === asset.id ? { ...a, usable: !next } : a)),
          })),
        )
        const data = await res.json().catch(() => ({}))
        toast.error(data.error || 'Could not update the reference')
        return
      }
      toast.success(
        next
          ? 'Reference enabled for future AI image generation'
          : 'Reference off — future generations will skip it',
      )
    } catch {
      setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, usable: !next } : a)))
      setCarousels((prev) =>
        prev.map((group) => ({
          ...group,
          slides: group.slides.map((a) => (a.id === asset.id ? { ...a, usable: !next } : a)),
        })),
      )
      toast.error('Could not update the reference')
    } finally {
      setBusy(asset.id, false)
    }
  }

  async function saveStyleReference({
    key,
    ids,
    slideCount,
    complete,
    successMessage,
  }: {
    key: string
    ids: string[]
    slideCount: number
    complete: boolean
    successMessage: (storedSlideCount: number, storedComplete: boolean) => string
  }) {
    if (ids.length === 0) {
      toast.error('This reference has no images to analyze')
      return
    }
    setSelectingStyleKey(key)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          style_reference_asset_ids: ids,
          style_reference_slide_count: slideCount,
          style_reference_complete: complete,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Could not save this style')
        return
      }
      setIdentity((current) => ({
        ...(current ?? {}),
        style_reference_asset_ids: data.style_reference_asset_ids,
        style_reference_slide_count: data.style_reference_slide_count,
        style_reference_complete: data.style_reference_complete,
      }))
      toast.success(successMessage(data.style_reference_slide_count, data.style_reference_complete))
    } catch {
      toast.error('Could not save this style')
    } finally {
      setSelectingStyleKey(null)
    }
  }

  async function selectCarouselStyle(carousel: CarouselGroup) {
    const ids = carouselStyleReferenceIds(carousel.slides)
    const complete = carousel.slides.length === carousel.slideCount && ids.length === carousel.slideCount
    await saveStyleReference({
      key: `${carousel.ingestRunId}:${carousel.postKey}`,
      ids,
      slideCount: carousel.slideCount,
      complete,
      successMessage: (storedSlideCount, storedComplete) =>
        storedComplete === false
          ? `Partial style selected — ${ids.length} of ${storedSlideCount} slides are available, so future ${storedSlideCount}-slide carousels will be brand-adapted`
          : `Style selected — exact-reference carousels will use ${storedSlideCount} slides`,
    })
  }

  async function selectSingleImageStyle(asset: Asset) {
    await saveStyleReference({
      key: `single:${asset.id}`,
      ids: [asset.id],
      slideCount: 1,
      complete: true,
      successMessage: () =>
        'Single-image style selected — future one-slide graphics will use this layout reference',
    })
  }

  // U6/R16: delete behind an inline confirm. Past posts are untouched — they hold their own
  // rendered images; only future generations lose this reference.
  async function deleteAsset(asset: Asset) {
    mutationSeqRef.current++ // an in-flight refresh must not resurrect the tile we're deleting
    setBusy(asset.id, true)
    setConfirmingDeleteId(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: asset.id }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        toast.error(data.error || 'Could not delete the reference')
        return
      }
      setAssets((prev) => prev.filter((a) => a.id !== asset.id))
      setCarousels((prev) =>
        prev
          .map((group) => ({
            ...group,
            slides: group.slides.filter((a) => a.id !== asset.id),
          }))
          .filter((group) => group.slides.length > 0),
      )
      toast.success('Reference deleted — past posts are unaffected')
    } catch {
      toast.error('Could not delete the reference')
    } finally {
      setBusy(asset.id, false)
    }
  }

  const carouselAssetIds = new Set(carousels.flatMap((group) => group.slides.map((slide) => slide.id)))
  // Logos have their own explicit role and must never become a style/layout reference.
  const ungroupedAssets = assets.filter(
    (asset) => asset.kind !== 'logo' && !carouselAssetIds.has(asset.id),
  )
  const primaryLogo = assets.find((asset) => asset.kind === 'logo' && asset.usable) ?? null

  function isSelectedStyle(ids: string[]) {
    const selected = identity?.style_reference_asset_ids ?? []
    return selected.length === ids.length && selected.every((id, index) => id === ids[index])
  }

  function renderAssetTile(asset: Asset) {
    const href = asset.source?.postUrl ?? asset.sourceUrl ?? asset.url
    return (
      <div
        key={asset.id}
        className={`relative aspect-square rounded-md border border-border overflow-hidden bg-muted group transition-colors hover:border-foreground/30 ${
          asset.usable ? '' : 'opacity-40'
        }`}
        title={asset.uploaded ? 'Uploaded' : asset.kind}
      >
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="block h-full w-full"
          tabIndex={-1}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={asset.url} alt={asset.kind} loading="lazy" className="h-full w-full object-cover" />
        </a>
        {asset.uploaded && (
          <span className="absolute top-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[9px] font-medium text-white">
            Uploaded
          </span>
        )}
        {!asset.usable && (
          <span
            className="absolute bottom-1 left-1 rounded bg-black/70 px-1 py-0.5 text-[9px] font-medium text-white"
            title="Excluded from AI image generation; still used to learn HTML/CSS layout"
          >
            AI ref off
          </span>
        )}

        {confirmingDeleteId !== asset.id && (
          <div className="absolute top-1 right-1 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              disabled={busyIds.has(asset.id)}
              onClick={() => toggleUsable(asset)}
              title={asset.usable
                ? 'Exclude from AI image generation; HTML/CSS style analysis still uses it'
                : 'Allow AI image generation to use this raw image'}
              className="h-6 w-6 rounded bg-black/60 text-white flex items-center justify-center hover:bg-black/80 disabled:opacity-60"
            >
              {busyIds.has(asset.id) ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : asset.usable ? (
                <Eye className="h-3 w-3" />
              ) : (
                <EyeOff className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              disabled={busyIds.has(asset.id)}
              onClick={() => setConfirmingDeleteId(asset.id)}
              title="Delete this reference"
              className="h-6 w-6 rounded bg-black/60 text-white flex items-center justify-center hover:bg-destructive disabled:opacity-60"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}

        {confirmingDeleteId === asset.id && (
          <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-1.5 p-2 text-center">
            <p className="text-[10px] text-white leading-tight">
              Delete? Can&apos;t be undone — past posts keep their images.
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={busyIds.has(asset.id)}
                onClick={() => deleteAsset(asset)}
                className="rounded bg-destructive px-2 py-1 text-[10px] font-medium text-white hover:opacity-90 disabled:opacity-60 flex items-center gap-1"
              >
                {busyIds.has(asset.id) && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDeleteId(null)}
                className="rounded bg-white/15 px-2 py-1 text-[10px] font-medium text-white hover:bg-white/25"
              >
                Keep
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const active = SOURCES.find((s) => s.id === sourceType) ?? SOURCES[0]

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2">
        <Images className="h-4 w-4 text-muted-foreground" />
        <h3 className="font-display text-base font-semibold text-foreground">Brand Sources</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        Pull in a client&apos;s real imagery from their own channels. We mirror their posts into
        private storage so the agent can learn their look.
      </p>

      <BrandFonts workspaceId={workspaceId} />
      <BrandColors workspaceId={workspaceId} detectedPalette={identity?.palette} />

      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ImageIcon className="h-4 w-4 text-muted-foreground" />
          <div>
            <Label className="font-sans text-sm text-foreground">Primary logo</Label>
            <p className="font-sans text-xs text-muted-foreground mt-0.5">
              Used as the exact logo layer in carousels and editable exports. Template logos are never reused.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid h-20 w-28 place-items-center overflow-hidden rounded-md border border-border bg-[linear-gradient(45deg,#eee_25%,transparent_25%),linear-gradient(-45deg,#eee_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#eee_75%),linear-gradient(-45deg,transparent_75%,#eee_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0px] p-2">
            {primaryLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={primaryLogo.url} alt="Primary logo" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="font-sans text-[11px] text-muted-foreground">No logo</span>
            )}
          </div>
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(event) => uploadPrimaryLogo(event.target.files?.[0] ?? null)}
          />
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={uploadingLogo}
              onClick={() => logoInputRef.current?.click()}
              className="text-[13px]"
            >
              {uploadingLogo ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
              {primaryLogo ? 'Replace logo' : 'Upload logo'}
            </Button>
            <p className="font-sans text-[11px] text-muted-foreground mt-1">
              Transparent PNG or WebP recommended. Original file is preserved.
            </p>
          </div>
        </div>
      </div>

      {/* Source type + input */}
      <div className="space-y-2">
        <Label className="font-sans text-sm text-foreground">Add a source</Label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-border overflow-hidden">
            {SOURCES.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setSourceType(id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium transition-colors ${
                  sourceType === id
                    ? 'bg-primary/5 text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
          <Input
            value={sourceRef}
            onChange={(e) => setSourceRef(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !triggering) addSource()
            }}
            placeholder={active.placeholder}
            className="font-sans text-sm h-10 flex-1 min-w-[200px]"
          />
          <Button onClick={addSource} disabled={triggering || !sourceRef.trim()} className="text-[13px]">
            {triggering && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
            Add source
          </Button>
        </div>
      </div>

      {/* Or upload your own references — for images the scrape can't reach */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          onChange={(e) => uploadFiles(e.target.files)}
        />
        <Button
          variant="outline"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="text-[13px]"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
          ) : (
            <Upload className="h-3.5 w-3.5 mr-1.5" />
          )}
          Upload references
        </Button>
        <span className="font-sans text-xs text-muted-foreground">
          Add your own brand images the scrape can&apos;t reach.
        </span>
      </div>

      {/* Recent scrape status */}
      {runs.length > 0 && (
        <div className="space-y-1.5">
          {runs.slice(0, 4).map((r) => {
            const { text, tone } = runLabel(r)
            return (
              <div key={r.id} className="flex items-center gap-2 font-sans text-[13px]">
                {tone === 'busy' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />
                ) : (
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      tone === 'ok' ? 'bg-emerald-500' : 'bg-destructive'
                    }`}
                  />
                )}
                <span className={tone === 'bad' ? 'text-destructive' : 'text-muted-foreground'}>
                  {text}
                </span>
              </div>
            )
          })}
        </div>
      )}

      {/* What we learned about their look — the extracted visual identity (Stage 2b) */}
      {identity &&
      (identity.palette?.length || identity.mood || identity.photography_style || identity.composition) ? (
        <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-2.5">
          <p className="font-display text-sm font-semibold text-foreground">
            What we learned about their look
          </p>
          {identity.palette && identity.palette.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="font-sans text-xs text-muted-foreground w-24 shrink-0">Palette</span>
              <div className="flex gap-1.5">
                {identity.palette
                  .filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))
                  .slice(0, 8)
                  .map((c) => (
                    <span
                      key={c}
                      className="h-5 w-5 rounded border border-black/10"
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
              </div>
            </div>
          )}
          {(
            [
              ['Mood', identity.mood],
              ['Photography', identity.photography_style],
              ['Composition', identity.composition],
              ['Typography', identity.typography],
            ] as const
          ).map(([label, val]) =>
            val ? (
              <div key={label} className="flex gap-2">
                <span className="font-sans text-xs text-muted-foreground w-24 shrink-0">{label}</span>
                <span className="font-sans text-[13px] text-foreground">{val}</span>
              </div>
            ) : null,
          )}
          {identity.subjects && identity.subjects.length > 0 && (
            <div className="flex gap-2">
              <span className="font-sans text-xs text-muted-foreground w-24 shrink-0">Subjects</span>
              <span className="font-sans text-[13px] text-foreground">
                {identity.subjects.slice(0, 8).join(', ')}
              </span>
            </div>
          )}
        </div>
      ) : null}

      {/* Mirrored gallery — carousel membership is visible without duplicating tiles. */}
      {assets.length > 0 ? (
        <div className="space-y-4">
          <p className="font-sans text-xs text-muted-foreground">
            {assets.length} image{assets.length === 1 ? '' : 's'} in this client&apos;s brand kit
            {assets.some((a) => !a.usable) ? ` · ${assets.filter((a) => !a.usable).length} AI refs off` : ''}
          </p>
          {carousels.map((carousel) => (
            <div key={`${carousel.ingestRunId}:${carousel.postKey}`} className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="font-sans text-xs font-medium text-foreground">
                  Instagram carousel · {carousel.slides.length} of {carousel.slideCount} slides
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant={isSelectedStyle(carouselStyleReferenceIds(carousel.slides)) ? 'secondary' : 'outline'}
                    size="sm"
                    disabled={selectingStyleKey !== null}
                    onClick={() => selectCarouselStyle(carousel)}
                    className="h-7 px-2 text-xs"
                  >
                    {selectingStyleKey === `${carousel.ingestRunId}:${carousel.postKey}` && (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    )}
                    {isSelectedStyle(carouselStyleReferenceIds(carousel.slides))
                      ? 'Selected style'
                      : 'Use this style'}
                  </Button>
                  {carousel.postUrl && (
                    <a
                      href={carousel.postUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-sans text-xs text-primary hover:underline"
                    >
                      View post
                    </a>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {carousel.slides.map(renderAssetTile)}
              </div>
            </div>
          ))}
          {ungroupedAssets.length > 0 && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <div>
                <p className="font-sans text-xs font-medium text-foreground">
                  Single-image styles and references
                </p>
                <p className="font-sans text-[11px] text-muted-foreground">
                  Choose one image as a single-slide layout, or use the eye control to include it only as AI image inspiration.
                </p>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {ungroupedAssets.map((asset) => (
                  <div key={asset.id} className="space-y-1.5">
                    {renderAssetTile(asset)}
                    {asset.kind === 'image' ? (
                      <Button
                        type="button"
                        variant={isSelectedStyle([asset.id]) ? 'secondary' : 'outline'}
                        size="sm"
                        disabled={selectingStyleKey !== null}
                        onClick={() => selectSingleImageStyle(asset)}
                        className="h-7 w-full px-1.5 text-[11px]"
                      >
                        {selectingStyleKey === `single:${asset.id}` && (
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                        )}
                        {isSelectedStyle([asset.id]) ? 'Selected style' : 'Use as style'}
                      </Button>
                    ) : (
                      <p className="text-center font-sans text-[10px] text-muted-foreground">
                        Reference only
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        // U6 empty state — the management surface reads as intended even with nothing to manage.
        <div className="rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center">
          <p className="font-sans text-xs text-muted-foreground">
            No references yet. Scrape a source above or upload your own — the agent uses these to
            match the client&apos;s look.
          </p>
        </div>
      )}
    </section>
  )
}
