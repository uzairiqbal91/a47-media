'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { Loader2, Images, Instagram, Youtube, Upload } from 'lucide-react'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'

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
 */

interface Asset {
  id: string
  url: string
  kind: string
  sourceUrl: string | null
  /** True when a staff member uploaded this directly, false when it came from the scrape. */
  uploaded: boolean
  width: number | null
  height: number | null
}

interface IngestRun {
  id: string
  source_type: string
  source_ref: string
  status: string
  item_count: number | null
  failure_reason: string | null
  created_at: string
}

interface VisualIdentity {
  palette?: string[]
  typography?: string
  composition?: string
  mood?: string
  subjects?: string[]
  photography_style?: string
}

const SOURCES = [
  { id: 'instagram' as const, label: 'Instagram', Icon: Instagram, placeholder: '@handle or instagram.com/handle' },
  { id: 'youtube' as const, label: 'YouTube', Icon: Youtube, placeholder: 'youtube.com/@handle (recommended)' },
]

function runLabel(r: IngestRun): { text: string; tone: 'busy' | 'ok' | 'bad' } {
  switch (r.status) {
    case 'running':
    case 'ingesting':
      return { text: `Scraping ${r.source_type} "${r.source_ref}"…`, tone: 'busy' }
    case 'completed':
      return { text: `${r.source_type} "${r.source_ref}" — ${r.item_count ?? 0} items`, tone: 'ok' }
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
  const [assets, setAssets] = useState<Asset[]>([])
  const [runs, setRuns] = useState<IngestRun[]>([])
  const [identity, setIdentity] = useState<VisualIdentity | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`)
      if (!res.ok) return
      const data: { assets: Asset[]; runs: IngestRun[]; visualIdentity: VisualIdentity | null } =
        await res.json()
      setAssets(data.assets ?? [])
      setRuns(data.runs ?? [])
      setIdentity(data.visualIdentity ?? null)
    } catch {
      /* transient — the poll will try again */
    }
  }, [workspaceId])

  useEffect(() => {
    refresh()
  }, [refresh])

  // Poll while a scrape is in flight — the webhook completes it asynchronously.
  const inProgress = runs.some((r) => r.status === 'running' || r.status === 'ingesting')
  useEffect(() => {
    if (!inProgress) return
    const t = setInterval(refresh, 8000)
    return () => clearInterval(t)
  }, [inProgress, refresh])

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
      refresh()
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

      {/* Mirrored gallery */}
      {assets.length > 0 && (
        <div className="space-y-2">
          <p className="font-sans text-xs text-muted-foreground">
            {assets.length} image{assets.length === 1 ? '' : 's'} in this client&apos;s brand kit
          </p>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
            {assets.map((a) => (
              <a
                key={a.id}
                href={a.sourceUrl ?? a.url}
                target="_blank"
                rel="noopener noreferrer"
                className="relative aspect-square rounded-md border border-border overflow-hidden bg-muted hover:border-foreground/30 transition-colors"
                title={a.uploaded ? 'Uploaded' : a.kind}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.url} alt={a.kind} loading="lazy" className="h-full w-full object-cover" />
                {a.uploaded && (
                  <span className="absolute top-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[9px] font-medium text-white">
                    Uploaded
                  </span>
                )}
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
