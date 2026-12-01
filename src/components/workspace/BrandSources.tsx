'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { PDF_REFERENCE_MAX_PAGES, isPdfFile, pdfPagesAsImages } from '@/lib/brand-kit/pdf-reference-pages'
import { carouselStyleReferenceIds } from '@/lib/content/carousel-style-selection'
import { Loader2, Instagram, Upload, Trash2, Eye, EyeOff, ChevronRight, Check, LayoutGrid, Link2 } from 'lucide-react'
import { ReferenceSetCard, type ReferenceSetTile } from './ReferenceSetCard'
import type { ReferenceSet, ReferenceSetItemRole } from '@/lib/brand/reference-sets'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'
import {
  textFreeReferenceSlidePositions,
  textFreeSlidesNote,
  type TextFreeSlideProfileLike,
} from '@/lib/content/carousel-style-text-free-slides'
import { BrandFonts } from './BrandFonts'
import { BrandTile, TileAction } from './brand/BrandTile'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { NewStyleSetTile, RunningRoundTile, type StyleSetGeneratorAccess } from './brand/style-sets/GeneratorTiles'
import { InUseCard, type StylesBoardHooks } from './brand/style-sets/InUseCard'
import { useStyleSetTags } from './brand/style-sets/style-set-tags-context'
import { TagChipRow, TagPicker } from './brand/style-sets/TagPicker'
import { VideoCoverRow } from './brand/style-sets/VideoCoverRow'
import { STYLE_SET_TOPIC_TAGS } from '@/lib/brand/style-set-tags'
import { styleSetGeneratorHref } from '@/lib/brand/style-set-generator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { BrandColorOverrides, BrandColorRole } from '@/lib/brand/brand-color-overrides'
import { AppliedBookColours, BrandBookRow, ColoursSuggestion, FontsSuggestion, LogoRules, bookFontsOf, bookHexesOf, useBrandBook } from './brand/BrandBookSuggestions'

/**
 * Brand Sources — the operator-facing trigger for brand-image ingestion.
 *
 * The scraper backend (Apify → mirror → private bucket) is already built, hardened, and deployed;
 * what it never had was a way for a human to start it or see what it pulled in. This is that: paste
 * a client's Instagram or website, start the ingest, and review the imagery and declared website
 * colours it found.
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
  /** The run that first mirrored these bytes; null for a direct upload. */
  ingestRunId?: string | null
  /** True when a staff member uploaded this directly, false when it came from the scrape. */
  uploaded: boolean
  /** ENG-2416 — a style round painted it: shown only on its set's card, never as a brand photo. */
  stylePreview?: boolean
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

/** ENG-481 round 2 — one source (a handle, a site), across every run of it. Server-grouped. */
interface SourceGroup {
  key: string
  sourceType: string
  sourceRef: string
  runIds: string[]
  assetIds: string[]
  latestRunAt: string
  latestStatus: string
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
  style_reference_kind?: 'single_image_seed' | 'multi_seed_set' | 'reference_set' | 'complete_carousel' | 'partial_carousel'
  style_reference_assignments?: Array<{
    asset_id: string
    slide_class: 'cover' | 'content' | 'closing'
  }>
  /** ENG-785 — the set a `reference_set` selection is derived from. */
  style_reference_set_id?: string
  style_reference_set_name?: string
  carousel_style_profile?: TextFreeSlideProfileLike & {
    layoutAnalysisVersion?: number
    referenceAnalysis?: { slides?: Array<{ components?: unknown[] }> }
  }
  website_signal?: {
    url: string
    title: string | null
    description: string | null
    colors: string[]
    fonts: string[]
    tokens: Record<string, string>
    extracted_at: string
  }
}

// ENG-404 R16/KD9 — the client's WEBSITE moved into the Basics step, where it is stored on
// `client_workspaces.website_url` and typed once. It is deliberately NOT offered here any more:
// two boxes for the same URL is how a client ends up with a colours ingest reading one site and
// the fact research reading another. Website RUNS still render in the list below — that list is
// source-type agnostic and Basics starts the run through the same ingest endpoint.
const SOURCES = [
  { id: 'instagram' as const, label: 'Instagram', Icon: Instagram, placeholder: '@handle or instagram.com/handle' },
  // ENG-787 — one post (a photo or a carousel) becomes a set and the chosen style at once.
  { id: 'instagram_post' as const, label: 'Post link', Icon: Link2, placeholder: 'instagram.com/p/…, one photo or carousel post' },
]

const STALE_RUN_AFTER_MS = 6 * 60 * 1000
const HEX_COLOUR = /^#[0-9a-f]{6}$/i

/** "Upload 22 Sep" in the person's own day — the server would name it after UTC (ENG-786). */
function localUploadSetName(now: Date = new Date()): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `Upload ${now.getDate()} ${months[now.getMonth()]}`
}

function runLabel(r: IngestRun, now = Date.now()): { text: string; tone: 'busy' | 'ok' | 'bad' } {
  switch (r.status) {
    case 'running':
    case 'ingesting':
      if (r.source_type === 'website') {
        return { text: `Reading website colours from "${r.source_ref}"…`, tone: 'busy' }
      }
      if (now - Date.parse(r.updated_at ?? r.created_at) >= STALE_RUN_AFTER_MS) {
        return { text: `Checking final ${r.source_type} scrape status for "${r.source_ref}"…`, tone: 'busy' }
      }
      return { text: `Scraping ${r.source_type} "${r.source_ref}"…`, tone: 'busy' }
    case 'completed':
      {
        if (r.source_type === 'instagram_post') {
          const saved = (r.image_mirrored_count ?? 0) + (r.image_reused_count ?? 0)
          return { text: `instagram post ${r.source_ref}: ${saved} slide${saved === 1 ? '' : 's'} saved`, tone: 'ok' }
        }
        if (r.source_type === 'website') {
          const count = r.item_count ?? 0
          return {
            text: count > 0
              ? `website "${r.source_ref}": ${count} colour${count === 1 ? '' : 's'} found`
              : `website "${r.source_ref}": no static colour signal found`,
            tone: count > 0 ? 'ok' : 'bad',
          }
        }
        const savedImages = (r.image_mirrored_count ?? 0) + (r.image_reused_count ?? 0)
        return {
          text:
            savedImages > 0
              ? `${r.source_type} "${r.source_ref}": ${savedImages} image${savedImages === 1 ? '' : 's'} saved`
              : `${r.source_type} "${r.source_ref}": ${r.item_count ?? 0} result${r.item_count === 1 ? '' : 's'}`,
          tone: 'ok',
        }
      }
    case 'partial':
      return {
        text:
          `${r.source_type} "${r.source_ref}": saved available images` +
          `${r.image_skipped_count ? `, ${r.image_skipped_count} failed` : ''}` +
          `${r.image_truncated_count ? `, ${r.image_truncated_count} older slides omitted` : ''}`,
        tone: 'bad',
      }
    case 'failed':
      return {
        text: `${r.source_type === 'instagram_post' ? 'instagram post' : r.source_type} "${r.source_ref}": ${
          r.source_type === 'website'
            ? 'could not read its public HTML and stylesheets'
            : r.failure_reason === 'not_a_photo_post'
            ? 'that post is a video, not a photo or carousel'
            : r.failure_reason === 'private_or_unavailable'
            ? r.source_type === 'youtube'
              // A /channel/UC… URL frequently returns nothing from the scraper even for a public
              // channel; the youtube.com/@handle form is reliable (verified). Guide them there.
              ? 'nothing readable. Try the youtube.com/@handle URL instead of /channel/UC…'
              : 'that account is private or unreadable'
            : 'could not read that source'
        }`,
        tone: 'bad',
      }
    default:
      return { text: `${r.source_type} "${r.source_ref}": ${r.status}`, tone: 'busy' }
  }
}

/** ENG-807 — a bulk removal never takes a slide that sits in a set; the confirm and toast say so. */
function inSetsNote(inSets: number, verb: 'will stay' | 'stayed' | 'stay'): string {
  if (inSets <= 0) return ''
  const them = inSets === 1 ? 'it' : 'them'
  return ` ${inSets} image${inSets === 1 ? '' : 's'} in a set ${verb}. To remove ${them}, take ${them} out of the set first.`
}

/** What a bulk removal is aimed at: one source, every upload, or (ENG-804) the loose pile. */
type RemovalTarget = SourceGroup | 'uploads' | 'loose'
function removalKey(target: RemovalTarget): string {
  return typeof target === 'string' ? target : target.key
}
function removalBody(target: RemovalTarget): Record<string, unknown> {
  if (target === 'uploads') return { uploads: true }
  if (target === 'loose') return { loose: true }
  return { source: { sourceType: target.sourceType, sourceRef: target.sourceRef } }
}
/**
 * ENG-804 (leftover of ENG-807) — the dry run found nothing this removal would do. For "Remove
 * source" a shared picture that stays still lets the source itself be removed, so only a source
 * with nothing removed AND nothing kept is a no-op; "Remove all" with nothing removed always is.
 */
function nothingToRemove(kind: string, counts: { removed: number; kept: number } | null): boolean {
  if (!counts || counts.removed > 0) return false
  return kind === 'uploads' || counts.kept === 0
}

/**
 * ENG-1332 — which part of Brand Setup this mounts. `identity`: the logo, fonts, colours and the
 * look in words (Identity screen). `styles`: the sources, pictures and carousel styles (Styles
 * screen). One component, so both parts keep sharing one read of the brand kit.
 */
export type BrandSourcesView = 'identity' | 'styles'

export function BrandSources({
  workspaceId,
  canEdit = true,
  view = 'styles',
  colorOverrides = null,
  stylesHref,
  generator = null,
  layout = 'tile',
  board,
}: {
  workspaceId: string
  canEdit?: boolean
  view?: BrandSourcesView
  /** ENG-1544 / ENG-1553 — the style set generator's tiles on the Styles gallery (staff or the paying owner, flag on). */
  generator?: StyleSetGeneratorAccess | null
  /** ENG-1544 round 3 — `board`: the Carousels half of the Styles board (Fish's pick B, 24 Oct). */
  layout?: 'tile' | 'board'
  /** With `layout="board"`: where the in-use card, the header actions and the count go. */
  board?: StylesBoardHooks
  /** Colours set by hand before ENG-1332. They still apply; the Colours tile says so. */
  colorOverrides?: BrandColorOverrides | null
  /** Where sources are managed, for the Identity view's link. */
  stylesHref?: string
}) {
  const [sourceType, setSourceType] = useState<'instagram' | 'instagram_post' | 'website'>('instagram')
  const [sourceRef, setSourceRef] = useState('')
  const [triggering, setTriggering] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [assets, setAssets] = useState<Asset[]>([])
  const [sources, setSources] = useState<SourceGroup[]>([])
  const [uploadIds, setUploadIds] = useState<string[]>([])
  const [confirmingSourceKey, setConfirmingSourceKey] = useState<string | null>(null)
  // ENG-807 — the confirm renders INSIDE its group's <details>, and the Remove button sits on the
  // summary (clicking it must not toggle the row), so on a collapsed row the confirm was hidden:
  // the button vanished and nothing else seemed to happen. Arming opens the row.
  const groupDetailsRef = useRef(new Map<string, HTMLDetailsElement>())
  const [removingSourceKey, setRemovingSourceKey] = useState<string | null>(null)
  /** What the SERVER says this removal would take, asked when the confirm is armed. */
  const [confirmCounts, setConfirmCounts] = useState<{ removed: number; kept: number; inSets: number; inStyle: number } | null>(null)
  const [armingSourceKey, setArmingSourceKey] = useState<string | null>(null)
  const [carousels, setCarousels] = useState<CarouselGroup[]>([])
  // ENG-786 — reference SETS (ENG-785): named, ordered, with roles. Every edit answers with the
  // set as the server now holds it, and that answer is what the screen shows.
  const [referenceSets, setReferenceSets] = useState<ReferenceSet[]>([])
  const [busySetIds, setBusySetIds] = useState<Set<string>>(new Set())
  /** "Make a set from selected": tick loose pictures, then one click makes the set. */
  const [selectMode, setSelectMode] = useState(false)
  // ENG-1332 — the reference library panel, and the carousel style opened from the gallery.
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [openSetId, setOpenSetId] = useState<string | null>(null)
  // ENG-1560 — the tags of each set, shared by the Styles board (null outside it).
  const boardTags = useStyleSetTags()
  // ENG-1566 — the brand book reading (staff only), shown as suggestions on the Identity tiles.
  const brandBook = useBrandBook(workspaceId, view === 'identity' && canEdit)
  const [fontsReload, setFontsReload] = useState(0)
  // A link ending in #sources (Identity's "References ›") opens the library straight away.
  useEffect(() => {
    if (view === 'styles' && canEdit && typeof window !== 'undefined' && window.location.hash === '#sources') setLibraryOpen(true)
  }, [view, canEdit])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [makingSet, setMakingSet] = useState(false)
  /** ENG-772 — the server holds more pictures than one response carries; said under the header. */
  const [truncated, setTruncated] = useState(false)
  // ENG-1332 — the first read takes a second or two; until it lands, tiles say so rather than "none".
  const [loaded, setLoaded] = useState(false)
  const [runs, setRuns] = useState<IngestRun[]>([])
  const [identity, setIdentity] = useState<VisualIdentity | null>(null)
  const [selectingStyleKey, setSelectingStyleKey] = useState<string | null>(null)
  const [styleAnalysisState, setStyleAnalysisState] = useState<{
    status: 'analysing' | 'ready' | 'failed'
    message: string
  } | null>(null)
  // The set the style reading above belongs to, so an open set shows only its own reading.
  const [analysedSetId, setAnalysedSetId] = useState<string | null>(null)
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
        sources?: SourceGroup[]
        uploads?: { assetIds: string[] }
        referenceSets?: ReferenceSet[]
        truncated?: boolean
      } = await res.json()
      setRuns(data.runs ?? [])
      setSources(data.sources ?? [])
      setUploadIds(data.uploads?.assetIds ?? [])
      setTruncated(data.truncated === true)
      // Only sync assets — and the identity, which the eye toggle now writes from its response —
      // if no optimistic toggle/delete happened while this fetch was in flight; otherwise a stale
      // snapshot would revert a toggle, resurrect a deleted tile, or put a dropped role back. The
      // next (non-overlapping) refresh applies the authoritative set.
      if (mutationSeqRef.current === seqAtStart) {
        setIdentity(data.visualIdentity ?? null)
        setAssets(data.assets ?? [])
        setCarousels(data.carousels ?? [])
        setReferenceSets(data.referenceSets ?? [])
      }
    } catch {
      /* transient — the poll will try again */
    } finally {
      setLoaded(true)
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
        toast.error(data.error || (sourceType === 'instagram_post' ? 'Could not read that post' : 'Could not start the scrape'))
        return
      }
      if (sourceType === 'instagram_post') {
        // ENG-787 — the post was read in the request: its slides are a set and the chosen style.
        // The layout read starts now, as it does after any style selection.
        const set = data.set as ReferenceSet | undefined
        if (set) {
          replaceSet(set)
          const slides = set.items.length
          const fromVideo = typeof data.videoCoverCount === 'number' ? data.videoCoverCount : 0
          const missing = Array.isArray(data.missingRoles) ? (data.missingRoles as string[]) : []
          toast.success(
            data.reused
              ? `That post is already the set "${set.name}". It is your style again and nothing new was pulled.`
              : `${slides} slide${slides === 1 ? '' : 's'} saved${fromVideo > 0 ? `, ${fromVideo} from ${fromVideo === 1 ? 'a video cover' : 'video covers'}` : ''}. Selected as your style.`
                + (missing.length > 0 ? ` No ${missing.map((role) => (role === 'cover' ? 'Cover' : 'Ending')).join(' or ')} yet. Pick one on the set card.` : ''),
          )
        }
        setSourceRef('')
        await refresh()
        setAnalysedSetId(null)
        setStyleAnalysisState({ status: 'analysing', message: 'Analysing words, layout, fonts, and image positions…' })
        try {
          const analysisRes = await fetch(`/api/w/${workspaceId}/brand-kit/style-analysis`, { method: 'POST' })
          const analysisData = await analysisRes.json().catch(() => ({}))
          if (!analysisRes.ok || analysisData.status !== 'ready') {
            setStyleAnalysisState({ status: 'ready', message: 'Style ready for AI generation. Editable layout analysis failed; raw generation is unaffected.' })
          } else {
            setIdentity((current) => ({ ...(current ?? {}), carousel_style_profile: analysisData.profile }))
            setStyleAnalysisState({ status: 'ready', message: 'Style ready. Layout analysed.' })
          }
        } catch {
          setStyleAnalysisState({ status: 'ready', message: 'Style ready for AI generation. Editable layout analysis could not start.' })
        }
        return
      }
      if (data.alreadyRunning) {
        toast('A scrape is already running for this client. Give it a minute.')
      } else {
        toast.success('Scrape started. Pulling in their imagery. This can take a minute or two.')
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
            status: typeof data.status === 'string' ? data.status : 'running',
            item_count: typeof data.itemCount === 'number' ? data.itemCount : null,
            failure_reason: null,
            created_at: startedAt,
            updated_at: startedAt,
          },
          ...previous.filter((run) => run.id !== data.ingestRunId),
        ])
      }
      if (sourceType === 'instagram') await reconcileRuns()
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
    const picked = fileList ? Array.from(fileList) : []
    if (picked.length === 0) return
    setUploading(true)
    // ENG-1504 — a PDF (Canva's one-file export) becomes one image per page, uploaded like picked images.
    const files: File[] = []
    for (const file of picked) {
      if (!isPdfFile(file)) {
        files.push(file)
        continue
      }
      try {
        const pages = await pdfPagesAsImages(file)
        if (pages.totalPages > PDF_REFERENCE_MAX_PAGES) toast.message(`${file.name}: only its first ${PDF_REFERENCE_MAX_PAGES} pages are used.`)
        files.push(...pages.images)
      } catch {
        toast.error(`${file.name}: this PDF could not be read. Export its pages as PNG instead.`)
      }
    }
    if (files.length === 0) {
      setUploading(false)
      // The same PDF can be picked again once fixed.
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    let ok = 0
    // ENG-786 — several files at once become ONE set (Andre's decision 05); one file stays loose.
    // The set is made first, then each file is sent with its id, so a failed file leaves a hole,
    // not a broken set.
    let setId: string | null = null
    let setName: string | null = null
    try {
      if (files.length > 1) {
        const made = await fetch(`/api/w/${workspaceId}/brand-kit/reference-sets`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Named after the day where the person sits, not the server's UTC day.
          body: JSON.stringify({ asset_ids: [], name: localUploadSetName() }),
        })
        const data = (await made.json().catch(() => ({}))) as { error?: string; set?: ReferenceSet }
        if (!made.ok || !data.set) {
          toast.error(data.error || 'Could not make a set for these files')
          return
        }
        setId = data.set.id
        setName = data.set.name
      }
      for (const file of files) {
        try {
          if (await isHeicFile(file)) {
            toast.error(`${file.name}: HEIC isn't supported. Export it as JPEG or PNG first.`)
            continue
          }
          const blob = await compressToJpeg(file, { cropAspect: null, maxEdge: 1536 })
          const form = new FormData()
          form.append('file', blob, 'reference.jpg')
          if (setId) form.append('set_id', setId)
          const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, { method: 'POST', body: form })
          if (res.ok) {
            const data = await res.json().catch(() => ({}))
            // ENG-2419 — one of a style round's painted slides that no set uses: not added.
            if (data.stylePreview) toast(`${file.name}: ${data.message || 'This picture is one of the slides A47 painted for a style round, so it was not added as a brand photo.'}`)
            else ok++
          } else {
            const data = await res.json().catch(() => ({}))
            toast.error(data.error || `Could not upload ${file.name}`)
          }
        } catch {
          toast.error(`Could not process ${file.name}`)
        }
      }
      if (ok > 0) {
        toast.success(
          setId
            ? `Uploaded ${ok} slide${ok === 1 ? '' : 's'} into the set "${setName}". Rename it, drag to reorder, and pick a Cover and Ending`
            : `Uploaded ${ok} reference${ok === 1 ? '' : 's'}`,
        )
        refresh()
      }
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  // ─── ENG-786: sets ───

  function setBusySet(id: string, busy: boolean) {
    setBusySetIds((prev) => {
      const next = new Set(prev)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function replaceSet(next: ReferenceSet) {
    setReferenceSets((prev) => (prev.some((set) => set.id === next.id) ? prev.map((set) => (set.id === next.id ? next : set)) : [next, ...prev]))
  }

  /** One edit on a set. The answer carries the set as stored; the kit's selection may have moved with it, so the identity is refetched. */
  async function editSet(setId: string, body: Record<string, unknown>, done?: (data: Record<string, unknown>) => void) {
    setBusySet(setId, true)
    mutationSeqRef.current += 1
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reference-sets`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ set_id: setId, ...body }),
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string; set?: ReferenceSet; to_set?: ReferenceSet }
      if (!res.ok || !data.set) {
        toast.error(data.error || 'Could not update the set')
        return
      }
      replaceSet(data.set)
      if (data.to_set) replaceSet(data.to_set)
      done?.(data)
      await refresh()
    } catch {
      toast.error('Could not update the set')
    } finally {
      setBusySet(setId, false)
    }
  }

  async function deleteSet(set: ReferenceSet) {
    setBusySet(set.id, true)
    mutationSeqRef.current += 1
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reference-sets`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ set_id: set.id }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        toast.error(data.error || 'Could not delete the set')
        return
      }
      setReferenceSets((prev) => prev.filter((candidate) => candidate.id !== set.id))
      toast.success(`Deleted the set "${set.name}". Its pictures stay.`)
      await refresh()
    } catch {
      toast.error('Could not delete the set')
    } finally {
      setBusySet(set.id, false)
    }
  }

  /** ENG-785 step 5 — a scraped carousel becomes a set the first time it is edited. */
  async function materialiseCarousel(carousel: CarouselGroup) {
    const key = `${carousel.ingestRunId}:${carousel.postKey}`
    setBusySet(key, true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reference-sets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from_carousel: { ingestRunId: carousel.ingestRunId, postKey: carousel.postKey } }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; set?: ReferenceSet; created?: boolean; restored_asset_ids?: string[] }
      if (!res.ok || !data.set) {
        toast.error(data.error || 'Could not turn this carousel into a set')
        return
      }
      replaceSet(data.set)
      const restored = data.restored_asset_ids?.length ?? 0
      toast.success(
        `"${data.set.name}" is now a set. Rename it, drag to reorder, pick a Cover and Ending`
          + (restored > 0 ? `. ${restored} slide${restored === 1 ? '' : 's'} the grader had switched off ${restored === 1 ? 'is' : 'are'} back on` : ''),
      )
      await refresh()
    } catch {
      toast.error('Could not turn this carousel into a set')
    } finally {
      setBusySet(key, false)
    }
  }

  async function makeSetFromSelected() {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return
    setMakingSet(true)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/reference-sets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_ids: ids, name: localUploadSetName() }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; set?: ReferenceSet }
      if (!res.ok || !data.set) {
        toast.error(data.error || 'Could not make the set')
        return
      }
      replaceSet(data.set)
      setSelectedIds(new Set())
      setSelectMode(false)
      const restored = data.set.items.filter((item) => item.restoredFromGrader).length
      toast.success(
        `Made the set "${data.set.name}" from ${ids.length} picture${ids.length === 1 ? '' : 's'}`
          + (restored > 0 ? `. ${restored} the grader had switched off ${restored === 1 ? 'is' : 'are'} back on` : ''),
      )
      await refresh()
    } catch {
      toast.error('Could not make the set')
    } finally {
      setMakingSet(false)
    }
  }

  function toggleSelected(assetId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(assetId)) next.delete(assetId)
      else next.add(assetId)
      return next
    })
  }

  async function uploadPrimaryLogo(file: File | null) {
    if (!file) return
    setUploadingLogo(true)
    try {
      if (await isHeicFile(file)) {
        toast.error("HEIC isn't supported. Use a transparent PNG, WebP, or a JPEG.")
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
        // The picture is gone (another tab deleted it): the server already took its role out of
        // the selection and kept that; refetch so the screen stops showing the role.
        if (res.status === 404) void refresh()
        return
      }
      // ENG-705 — switching a picture off for AI also takes it out of the style selection and
      // away from any role it held; the server pruned it on the same path a delete uses and
      // returns the kit's identity as it now is, so the screen shows that without a refetch.
      const data = await res.json().catch(() => ({})) as {
        dropped_roles?: Array<{ asset_id: string; slide_class: 'cover' | 'content' | 'closing'; label: string }>
        visual_identity?: VisualIdentity
      }
      const droppedRoles = data.dropped_roles ?? []
      // `visual_identity` comes back only when the selection changed: the picture held a role, or
      // was a slide of the chosen carousel / the single seed — which is now partial, or gone.
      const leftSelection = Boolean(data.visual_identity)
      if (data.visual_identity) setIdentity(data.visual_identity)
      toast.success(
        next
          ? 'Reference enabled for future AI image generation'
          : droppedRoles.length > 0
            ? `Reference off. Its ${droppedRoles.map((role) => role.label).join(' and ')} style role was removed`
            : leftSelection
              ? 'Reference off. It was part of your selected style, which is now partial'
              : 'Reference off. Future generations will skip it',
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
    kind,
    assignments,
    setId,
    successMessage,
  }: {
    key: string
    ids: string[]
    slideCount: number
    complete: boolean
    kind: NonNullable<VisualIdentity['style_reference_kind']>
    assignments?: NonNullable<VisualIdentity['style_reference_assignments']>
    /** ENG-786 — a SET is selected by its id; the server derives ids and roles from its rows. */
    setId?: string
    successMessage: (storedSlideCount: number, storedComplete: boolean, data: Record<string, unknown>) => string
  }) {
    if (ids.length === 0) {
      toast.error('This reference has no images to analyze')
      return
    }
    setSelectingStyleKey(key)
    setAnalysedSetId(setId ?? null)
    setStyleAnalysisState({ status: 'analysing', message: 'Analysing words, layout, fonts, and image positions…' })
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          setId
            ? { style_reference_set_id: setId }
            : {
                style_reference_asset_ids: ids,
                style_reference_slide_count: slideCount,
                style_reference_complete: complete,
                style_reference_kind: kind,
                ...(assignments ? { style_reference_assignments: assignments } : {}),
              },
        ),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setStyleAnalysisState({ status: 'failed', message: 'Could not save this style.' })
        toast.error(data.error || 'Could not save this style')
        return
      }
      setIdentity((current) => ({
        ...(current ?? {}),
        style_reference_asset_ids: data.style_reference_asset_ids,
        style_reference_slide_count: data.style_reference_slide_count,
        style_reference_complete: data.style_reference_complete,
        style_reference_kind: data.style_reference_kind,
        style_reference_assignments: data.style_reference_assignments,
        style_reference_set_id: data.style_reference_set_id ?? undefined,
        style_reference_set_name: data.style_reference_set_name ?? undefined,
        // The server drops the previous selection's profile on a new selection (a profile
        // describes ONE selected carousel); mirror it, so nothing derived from the old style —
        // the ENG-706 note included — outlives the selection it described.
        carousel_style_profile: undefined,
      }))
      setStyleAnalysisState({
        status: 'analysing',
        message: 'Style ready for AI generation. Analysing an optional editable layout…',
      })
      try {
        const analysisRes = await fetch(`/api/w/${workspaceId}/brand-kit/style-analysis`, {
          method: 'POST',
        })
        const analysisData = await analysisRes.json().catch(() => ({}))
        if (!analysisRes.ok || analysisData.status !== 'ready') {
          setStyleAnalysisState({
            status: 'ready',
            message: 'Style ready for AI generation. Editable layout analysis failed; raw generation is unaffected.',
          })
          toast.warning('Style saved. Editable layout analysis failed, but raw generation is ready.')
          return
        }
        setIdentity((current) => ({
          ...(current ?? {}),
          carousel_style_profile: analysisData.profile,
        }))
        const componentCount = analysisData.profile?.referenceAnalysis?.slides?.reduce(
          (total: number, slide: { components?: unknown[] }) => total + (slide.components?.length ?? 0),
          0,
        ) ?? 0
        setStyleAnalysisState({
          status: 'ready',
          message: `Style ready: ${componentCount} visual component${componentCount === 1 ? '' : 's'} detected.`,
        })
        // A picture the background scorer switched off between the check and the save was left out
        // by the server (ENG-705); the selection stored is shorter than the one asked for.
        const leftOut = Array.isArray(data.switched_off_asset_ids) ? (data.switched_off_asset_ids as string[]).length : 0
        toast.success(
          successMessage(data.style_reference_slide_count, data.style_reference_complete, data)
            + (leftOut > 0 ? `. ${leftOut} picture${leftOut === 1 ? ' was' : 's were'} just switched off for AI and left out` : ''),
        )
      } catch {
        setStyleAnalysisState({
          status: 'ready',
          message: 'Style ready for AI generation. Editable layout analysis could not start.',
        })
        toast.warning('Style saved. Editable layout analysis could not start, but raw generation is ready.')
      }
    } catch {
      setStyleAnalysisState({ status: 'failed', message: 'Could not save this style.' })
      toast.error('Could not save this style')
    } finally {
      setSelectingStyleKey(null)
    }
  }

  async function selectSetStyle(set: ReferenceSet) {
    const live = set.items.filter((item) => item.enabled && isUsableAsset(item.assetId)).map((item) => item.assetId)
    await saveStyleReference({
      key: `set:${set.id}`,
      ids: live,
      slideCount: live.length,
      complete: true,
      kind: 'reference_set',
      setId: set.id,
      successMessage: (storedSlideCount, _complete, data) => {
        const roles = Array.isArray(data.style_reference_assignments) ? (data.style_reference_assignments as Array<{ slide_class: string }>) : []
        const cover = roles.some((role) => role.slide_class === 'cover')
        const ending = roles.some((role) => role.slide_class === 'closing')
        const middle = roles.filter((role) => role.slide_class === 'content').length
        const parts = [cover ? 'a Cover' : null, `${middle} middle slide${middle === 1 ? '' : 's'}`, ending ? 'an Ending' : null].filter(Boolean)
        const missing = [!cover ? 'Cover' : null, !ending ? 'Ending' : null].filter(Boolean)
        return `Style selected: "${set.name}", ${storedSlideCount} slide${storedSlideCount === 1 ? '' : 's'} (${parts.join(', ')})`
          + (missing.length > 0 ? `. No ${missing.join(' or ')}, so a brand-safe fallback is used` : '')
      },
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
      toast.success('Reference deleted. Past posts are unaffected.')
    } catch {
      toast.error('Could not delete the reference')
    } finally {
      setBusy(asset.id, false)
    }
  }

  /**
   * ENG-481 round 2 — remove a whole source and what it alone brought in. Irreversible, so it
   * confirms inline (never a browser dialog), names the count, and is disabled while in flight:
   * a double-click would send a second DELETE that 404s and toast a lie.
   */
  /**
   * Ask the server what this removal would take, then arm the confirm with ITS number.
   *
   * The row's own count comes from the gallery, which stops at the server's ceiling and counts a
   * picture shared between sources once per source — it is not the number of rows a removal
   * touches. The confirm is the last thing the operator reads before an irreversible act, so the
   * number in it comes from the same pass that does the deleting.
   */
  async function armRemoval(group: RemovalTarget) {
    const key = removalKey(group)
    setArmingSourceKey(key)
    setConfirmCounts(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...removalBody(group), dryRun: true }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; removed?: number; kept?: number; inSets?: number; inStyle?: number }
      if (!res.ok) throw new Error(data.error || 'Could not read the source')
      setConfirmCounts({ removed: data.removed ?? 0, kept: data.kept ?? 0, inSets: data.inSets ?? 0, inStyle: data.inStyle ?? 0 })
      setConfirmingSourceKey(key)
      const row = groupDetailsRef.current.get(key)
      if (row) row.open = true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read the source')
    } finally {
      setArmingSourceKey(null)
    }
  }

  async function removeSource(group: RemovalTarget) {
    const key = removalKey(group)
    if (removingSourceKey) return
    setRemovingSourceKey(key)
    mutationSeqRef.current += 1
    try {
      const res = await fetch(`/api/w/${workspaceId}/brand-kit/assets`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(removalBody(group)),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        removed?: number
        kept?: number
        inSets?: number
      }
      if (!res.ok) throw new Error(data.error || 'Could not remove the source')
      const kept = `${data.kept ? ` ${data.kept} shared with another source stayed.` : ''}${inSetsNote(data.inSets ?? 0, 'stayed')}`
      // The references are gone the moment this answers; the image files are deleted just after,
      // and anything left behind is swept within ten minutes (ENG-710). Nothing to warn about.
      toast.success(group === 'loose'
        ? `Cleared ${data.removed ?? 0} old picture${data.removed === 1 ? '' : 's'}. Your sets, logo and Instagram accounts are untouched.`
        : `Removed ${data.removed ?? 0} reference${data.removed === 1 ? '' : 's'}.${kept}`)
      setConfirmingSourceKey(null)
      setConfirmCounts(null)
      await refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove the source')
    } finally {
      setRemovingSourceKey(null)
    }
  }

  // ENG-786 — a picture inside a set is shown on its set card, not as a loose single; a scraped
  // carousel that became a set (matched by its post URL) is shown as that set, not twice.
  const setMemberIds = useMemo(() => new Set(referenceSets.flatMap((set) => set.items.map((item) => item.assetId))), [referenceSets])
  const materialisedPostUrls = useMemo(() => new Set(referenceSets.map((set) => set.sourcePostUrl).filter((url): url is string => Boolean(url))), [referenceSets])
  const carouselAssetIds = new Set(carousels.flatMap((group) => group.slides.map((slide) => slide.id)))
  // Logos have their own explicit role and must never become a style/layout reference.
  const ungroupedAssets = assets.filter(
    (asset) => asset.kind !== 'logo' && !asset.stylePreview && !carouselAssetIds.has(asset.id) && !setMemberIds.has(asset.id),
  )
  const setTilesById = useMemo(() => {
    const map = new Map<string, ReferenceSetTile>()
    for (const asset of assets) map.set(asset.id, { id: asset.id, url: asset.url, usable: asset.usable })
    for (const group of carousels) for (const slide of group.slides) if (!map.has(slide.id)) map.set(slide.id, { id: slide.id, url: slide.url, usable: slide.usable })
    return map
  }, [assets, carousels])
  const isSelectedSet = (set: ReferenceSet) =>
    identity?.style_reference_kind === 'reference_set' && identity?.style_reference_set_id === set.id
  const primaryLogo = assets.find((asset) => asset.kind === 'logo' && asset.usable) ?? null

  // ENG-706 — computed from the stored profile, so it is right after a scan AND after a reload.
  // The profile numbers the SELECTED (switched-on) slides — its own `referenceAssetIds`, never the
  // identity's selection, which a refresh can briefly disagree with; the row beneath shows every
  // picture of the carousel, dimmed ones included, so each position also names its picture.
  const textFreeNote = useMemo(() => {
    const profile = identity?.carousel_style_profile
    const positions = textFreeReferenceSlidePositions(profile)
    if (positions.length === 0) return null
    const described = profile?.referenceAssetIds ?? identity?.style_reference_asset_ids ?? []
    const styled = carousels.find((group) => {
      const ids = carouselStyleReferenceIds(group.slides)
      return ids.length === described.length && ids.every((id, index) => id === described[index])
    })
    return textFreeSlidesNote(positions.map((position) => {
      // ENG-2238 — a position counts the pictures that loaded: its picture is read from the profile's own list.
      const atPosition = profile?.referencePositionAssetIds ?? described
      const tile = styled ? styled.slides.findIndex((slide) => slide.id === atPosition[position - 1]) + 1 : 0
      return tile > 0 ? { position, tile } : { position }
    }))
  }, [identity?.carousel_style_profile, identity?.style_reference_asset_ids, carousels])

  function isSelectedStyle(ids: string[]) {
    // A carousel with every slide switched off has nothing to select; it is never "the selected style".
    if (ids.length === 0) return false
    const selected = identity?.style_reference_asset_ids ?? []
    return selected.length === ids.length && selected.every((id, index) => id === ids[index])
  }

  /** ENG-705 — the eye of every picture the screen knows, by id; rebuilt only when the lists change. */
  const usableById = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const asset of assets) map.set(asset.id, asset.usable)
    for (const group of carousels) for (const slide of group.slides) map.set(slide.id, slide.usable)
    return map
  }, [assets, carousels])
  /** Is this picture on for AI as the screen currently knows it? Unknown pictures count as on. */
  const isUsableAsset = (assetId: string) => usableById.get(assetId) ?? true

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
          <span className="absolute top-1 left-1 rounded bg-black/60 px-1 py-0.5 type-micro text-white">
            Uploaded
          </span>
        )}
        {selectMode && asset.kind === 'image' && (
          <button
            type="button"
            onClick={() => toggleSelected(asset.id)}
            aria-pressed={selectedIds.has(asset.id)}
            aria-label={selectedIds.has(asset.id) ? `Unselect picture ${asset.id}` : `Select picture ${asset.id}`}
            className={`absolute inset-0 flex items-start justify-end p-1 ${selectedIds.has(asset.id) ? 'bg-primary/20 ring-2 ring-inset ring-primary' : 'bg-black/10'}`}
          >
            <span className={`grid h-5 w-5 place-items-center rounded border ${selectedIds.has(asset.id) ? 'border-primary bg-primary text-primary-foreground' : 'border-white bg-black/50 text-transparent'}`}>
              <Check className="h-3 w-3" />
            </span>
          </button>
        )}
        {!asset.usable && (
          <span
            className="absolute bottom-1 left-1 rounded bg-black/70 px-1 py-0.5 type-micro text-white"
            title="Excluded from AI image generation; still used to learn HTML/CSS layout"
          >
            AI ref off
          </span>
        )}

        {/* ENG-481 round 2 — visible, not hover-only. Andre: "there's no way for you to delete
            any of these brand references" — there was, on hover, and nobody found it. */}
        {canEdit && confirmingDeleteId !== asset.id && (
          <div className="absolute top-1 right-1 flex gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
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

        {canEdit && confirmingDeleteId === asset.id && (
          <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-1.5 p-2 text-center">
            <p className="type-micro text-white">
              Delete? Can&apos;t be undone. Past posts keep their images.
            </p>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={busyIds.has(asset.id)}
                onClick={() => deleteAsset(asset)}
                className="rounded bg-destructive px-2 py-1 type-micro text-destructive-foreground hover:opacity-90 disabled:opacity-60 flex items-center gap-1"
              >
                {busyIds.has(asset.id) && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDeleteId(null)}
                className="rounded bg-white/15 px-2 py-1 type-micro text-white hover:bg-white/25"
              >
                Keep
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  /**
   * The groups the gallery renders: every server-grouped source, then "Uploaded by you", then a
   * catch-all for anything the server could not place (a legacy row with no run). Each group
   * carries its own carousels and single images so the tiles are never rendered twice.
   */
  interface ReferenceGroup {
    key: string
    label: string
    detail: string
    kind: 'source' | 'uploads' | 'other'
    source: SourceGroup | null
    carousels: CarouselGroup[]
    singles: Asset[]
    count: number
  }
  const referenceGroups: ReferenceGroup[] = (() => {
    const placed = new Set<string>()
    const groups: ReferenceGroup[] = []
    const build = (
      key: string,
      label: string,
      detail: string,
      kind: ReferenceGroup['kind'],
      source: SourceGroup | null,
      memberIds: Set<string>,
      runIds: Set<string>,
    ): ReferenceGroup | null => {
      const groupCarousels = carousels.filter((c) => runIds.has(c.ingestRunId) && !(c.postUrl && materialisedPostUrls.has(c.postUrl)))
      const inCarousels = new Set(groupCarousels.flatMap((c) => c.slides.map((slide) => slide.id)))
      const singles = ungroupedAssets.filter((a) => memberIds.has(a.id) && !inCarousels.has(a.id) && !placed.has(a.id))
      // Pictures of this source that live on a set card still count as this source's.
      const inSets = Array.from(memberIds).filter((id) => setMemberIds.has(id) && !inCarousels.has(id)).length
      const count = singles.length + groupCarousels.reduce((n, c) => n + c.slides.length, 0) + inSets
      if (count === 0) return null
      singles.forEach((a) => placed.add(a.id))
      inCarousels.forEach((id) => placed.add(id))
      return { key, label, detail, kind, source, carousels: groupCarousels, singles, count }
    }
    for (const source of sources) {
      const when = new Date(source.latestRunAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
      const label = source.sourceType === 'instagram'
        ? `@${source.sourceRef.replace(/^@/, '').replace(/^.*instagram\.com\//, '').replace(/\/$/, '')}`
        : source.sourceRef.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')
      const g = build(
        source.key,
        label,
        `${source.sourceType === 'instagram' ? 'Instagram' : source.sourceType === 'instagram_post' ? 'Instagram post' : source.sourceType === 'website' ? 'website' : source.sourceType} · read ${when}`,
        'source',
        source,
        new Set(source.assetIds),
        new Set(source.runIds),
      )
      if (g) groups.push(g)
    }
    const uploadSet = new Set(uploadIds.length > 0 ? uploadIds : assets.filter((a) => a.uploaded).map((a) => a.id))
    const uploads = build('uploads', 'Uploaded by you', 'added by hand', 'uploads', null, uploadSet, new Set())
    if (uploads) groups.push(uploads)
    const rest = new Set(assets.filter((a) => a.kind !== 'logo' && !a.stylePreview && !placed.has(a.id)).map((a) => a.id))
    const restRuns = new Set(carousels.map((c) => c.ingestRunId).filter((id) => !groups.some((g) => g.carousels.some((c) => c.ingestRunId === id))))
    const other = build('other', 'Other references', 'from earlier reads', 'other', null, rest, restRuns)
    if (other) groups.push(other)
    return groups
  })()

  const groupedAssetCount = referenceGroups.reduce((total, group) => total + group.count, 0)
  // ENG-2416 — a style preview counts only where it shows: on a saved set's card.
  const offReferences = assets.filter((a) => !a.usable && (!a.stylePreview || setMemberIds.has(a.id)))
  const shownAssets = assets.filter((a) => !a.stylePreview || setMemberIds.has(a.id))

  /**
   * ENG-804 — one button for the pile under the sets: old uploads, website pictures and earlier
   * reads that are in no set and came from no Instagram account or post link. Same two-step as
   * "Remove source": the server's dry run names the number first, then the operator confirms.
   */
  function renderClearLoose() {
    const confirming = confirmingSourceKey === 'loose'
    const removing = removingSourceKey === 'loose'
    const nothing = confirming && (confirmCounts?.removed ?? 0) === 0
    return (
      <div className="rounded-lg border border-border bg-card px-4 py-3" data-testid="clear-loose">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-sans text-xs text-muted-foreground">
            Sets and Instagram accounts are what shape the look. Old uploads and website pictures below can be cleared in one go.
          </p>
          {!confirming && (
            <button
              type="button"
              disabled={removingSourceKey !== null || armingSourceKey !== null}
              onClick={() => void armRemoval('loose')}
              className="font-sans text-xs text-muted-foreground hover:text-destructive disabled:opacity-50"
            >
              {armingSourceKey === 'loose' ? 'Checking…' : 'Clear old loose pictures'}
            </button>
          )}
        </div>
        {confirming && (
          <div className={`mt-3 space-y-2 rounded-md border p-3 ${nothing ? 'border-border bg-muted/30' : 'border-destructive/30 bg-destructive/5'}`}>
            <p className="font-sans text-xs text-foreground">
              {nothing
                ? 'Nothing to clear: every picture here is in a set, is the logo, or came from an Instagram account.'
                : `Delete ${confirmCounts?.removed ?? 0} old loose picture${confirmCounts?.removed === 1 ? '' : 's'}? Your sets, logo and Instagram accounts stay. This cannot be undone. Past posts keep their images.`}
              {!nothing && confirmCounts?.inStyle
                ? ` ${confirmCounts.inStyle} of them ${confirmCounts.inStyle === 1 ? 'is' : 'are'} in your chosen style, so the chosen style will be cleared. Pick a set as the style afterwards.`
                : ''}
            </p>
            <div className="flex gap-2">
              {!nothing && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={removing}
                  onClick={() => void removeSource('loose')}
                  className="h-7 px-2 text-xs"
                >
                  {removing && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                  Delete
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={removing}
                onClick={() => {
                  setConfirmingSourceKey(null)
                  setConfirmCounts(null)
                }}
                className="h-7 px-2 text-xs"
              >
                {nothing ? 'Close' : 'Keep'}
              </Button>
            </div>
          </div>
        )}
      </div>
    )
  }

  function renderReferenceGroup(group: ReferenceGroup) {
    const groupCarousels = group.carousels
    const groupSingles = group.singles
    const removing = removingSourceKey === group.key
    const confirming = confirmingSourceKey === group.key
    const canRemove = group.kind !== 'other'
    return (
      <details
        key={group.key}
        ref={(el) => {
          if (el) groupDetailsRef.current.set(group.key, el)
          else groupDetailsRef.current.delete(group.key)
        }}
        className="group/source rounded-lg border border-border bg-card"
        data-testid={`reference-group-${group.key}`}
      >
        <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open/source:rotate-90" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-sans text-sm font-medium text-foreground">{group.label}</span>
            <span className="font-sans type-micro text-muted-foreground">
              {group.count} image{group.count === 1 ? '' : 's'} · {group.detail}
            </span>
          </span>
          {canRemove && canEdit && !confirming && (
            <button
              type="button"
              disabled={removingSourceKey !== null || armingSourceKey !== null}
              onClick={(event) => {
                event.preventDefault()
                void armRemoval(group.kind === 'uploads' ? 'uploads' : group.source!)
              }}
              className="font-sans text-xs text-muted-foreground hover:text-destructive disabled:opacity-50"
            >
              {armingSourceKey === group.key
                ? 'Checking…'
                : group.kind === 'uploads'
                  ? 'Remove all'
                  : 'Remove source'}
            </button>
          )}
        </summary>
        {confirming && nothingToRemove(group.kind, confirmCounts) && (
          <div className="mx-4 mb-3 space-y-2 rounded-md border border-border bg-muted/30 p-3">
            <p className="font-sans text-xs text-foreground">
              Nothing to remove here.
              {inSetsNote(confirmCounts?.inSets ?? 0, 'stay')}
              {confirmCounts?.kept
                ? ` ${confirmCounts.kept} image${confirmCounts.kept === 1 ? '' : 's'} shared with another source stay.`
                : ''}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setConfirmingSourceKey(null)
                setConfirmCounts(null)
              }}
              className="h-7 px-2 text-xs"
            >
              Close
            </Button>
          </div>
        )}
        {confirming && !nothingToRemove(group.kind, confirmCounts) && (
          <div className="mx-4 mb-3 space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <p className="font-sans text-xs text-foreground">
              Remove{' '}
              {group.kind === 'uploads'
                ? `${confirmCounts?.removed ?? 0} uploaded reference${confirmCounts?.removed === 1 ? '' : 's'}`
                : `${group.label} and the ${confirmCounts?.removed ?? 0} image${confirmCounts?.removed === 1 ? '' : 's'} it brought in`}
              ? This cannot be undone. Past posts keep their images.
              {confirmCounts?.kept
                ? ` ${confirmCounts.kept} image${confirmCounts.kept === 1 ? '' : 's'} shared with another source will stay.`
                : ''}
              {inSetsNote(confirmCounts?.inSets ?? 0, 'will stay')}
              {group.kind === 'source' && group.source?.sourceType === 'website'
                ? ' Colours and typefaces already read from it stay until you re-read another source.'
                : ''}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={removing}
                onClick={() => void removeSource(group.kind === 'uploads' ? 'uploads' : group.source!)}
                className="h-7 px-2 text-xs"
              >
                {removing && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                Remove
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={removing}
                onClick={() => {
                  setConfirmingSourceKey(null)
                  setConfirmCounts(null)
                }}
                className="h-7 px-2 text-xs"
              >
                Keep
              </Button>
            </div>
          </div>
        )}
        <div className="space-y-3 border-t border-border px-4 py-3">
          {groupCarousels.map((carousel) => { const ids = carouselStyleReferenceIds(carousel.slides); return (
            <div key={`${carousel.ingestRunId}:${carousel.postKey}`} className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="font-sans text-xs font-medium text-foreground">
                  Instagram carousel · {carousel.slides.length} of {carousel.slideCount} slides
                </p>
                <div className="flex items-center gap-2">
                  {canEdit && (
                    <>
                  {/* ENG-786 — the first edit turns this read-time group into a set (ENG-785 step 5).
                      ENG-1332 — it is also the only way an Instagram carousel becomes a style: the
                      set lands in the Carousel styles gallery, where styles are picked. */}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busySetIds.has(`${carousel.ingestRunId}:${carousel.postKey}`)}
                    onClick={() => void materialiseCarousel(carousel)}
                    className="h-7 px-2 text-xs"
                    title="Save it to Carousel styles, where you can rename it, reorder the slides, pick a Cover and Ending, and use it"
                  >
                    {busySetIds.has(`${carousel.ingestRunId}:${carousel.postKey}`) && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                    Save as a style
                  </Button>
                    </>
                  )}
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
              {isSelectedStyle(ids) && textFreeNote && (
                <p role="note" className="font-sans type-micro text-warning">
                  {textFreeNote}
                </p>
              )}
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {carousel.slides.map(renderAssetTile)}
              </div>
            </div>
          ) })}
          {groupSingles.length > 0 && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <p className="font-sans text-xs font-medium text-foreground">Single pictures</p>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {groupSingles.map(renderAssetTile)}
              </div>
            </div>
          )}
        </div>
      </details>
    )
  }

  const active = SOURCES.find((s) => s.id === sourceType) ?? SOURCES[0]

  // ENG-1544 round 3 — the tab label's count: the styles this person sees in the gallery.
  const boardCount = referenceSets.filter((set) => canEdit || isSelectedSet(set)).length
    + (identity?.style_reference_kind !== 'reference_set' && (identity?.style_reference_asset_ids?.length ?? 0) > 0 ? 1 : 0)
  const onBoardCount = board?.onCount
  useEffect(() => {
    if (layout === 'board' && loaded) onBoardCount?.('imageCarousels', boardCount)
  }, [layout, loaded, boardCount, onBoardCount])

  if (view === 'identity' && !loaded) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-4 font-sans text-sm text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the logo, fonts and colours…
      </div>
    )
  }

  if (view === 'identity') {
    const pictureColours = (identity?.palette ?? []).filter((c) => HEX_COLOUR.test(c)).slice(0, 8)
    const siteColours = (identity?.website_signal?.colors ?? []).filter((c) => HEX_COLOUR.test(c) && !pictureColours.some((p) => p.toLowerCase() === c.toLowerCase())).slice(0, 6)
    // ENG-1566 — a brand book colour lands in the same overrides; it is shown as the book's, not as "set by hand".
    const bookApplied = (brandBook.view?.values ?? []).flatMap((value) => value.colour?.appliedAs && value.colour.hex ? [value.colour.appliedAs] : [])
    // By slot, not by hex: `colorOverrides` comes with the page, so right after a book colour is
    // accepted it still holds the old hand-set value for that slot until a reload.
    const handSet = Object.entries(colorOverrides ?? {})
      .filter(([role, v]) => typeof v === 'string' && v.length > 0 && !bookApplied.includes(role as BrandColorRole)).length
    const words = identity
      ? ([
          ['Mood', identity.mood],
          ['Photography', identity.photography_style],
          ['Composition', identity.composition],
          ['Subjects', identity.subjects?.slice(0, 8).join(', ')],
        ] as const).filter(([, value]) => Boolean(value))
      : []
    // ENG-1566 — while the book's colours are on offer, today's colours it does not name are ringed.
    const bookOffered = (brandBook.view?.values ?? []).some((value) => value.kind === 'colour' && value.decision.state === 'open')
    const bookHexes = bookOffered ? bookHexesOf(brandBook.view) : new Set<string>()
    const notInBook = bookHexes.size > 0 ? [...pictureColours, ...siteColours].filter((c) => !bookHexes.has(c.toUpperCase())).length : 0
    return (
      <div className="grid gap-4 lg:grid-cols-2" data-testid="identity-tiles">
        <BrandBookRow workspaceId={workspaceId} book={brandBook} />
        <BrandTile
          title="Logo"
          testId="logo-tile"
          note={primaryLogo ? (primaryLogo.uploaded ? 'Uploaded by your team.' : 'Read from their sources.') : 'No logo yet.'}
          action={canEdit ? (
            <TileAction disabled={uploadingLogo} onClick={() => logoInputRef.current?.click()}>
              {uploadingLogo ? 'Uploading…' : primaryLogo ? 'Replace' : 'Upload'}
            </TileAction>
          ) : undefined}
        >
          {/* ENG-1566 — flex, and the picture capped at the box: in a grid cell `h-full` follows the
              picture's own height, so a tall logo overflowed the 112 px box and was cut off. */}
          <div className="flex h-28 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-[linear-gradient(45deg,#eee_25%,transparent_25%),linear-gradient(-45deg,#eee_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#eee_75%),linear-gradient(-45deg,transparent_75%,#eee_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0px] p-3">
            {primaryLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={primaryLogo.url} alt="Logo" className="max-h-full max-w-full object-contain" data-testid="logo-image" />
            ) : (
              <span className="font-sans text-xs text-muted-foreground">Transparent PNG or WebP works best.</span>
            )}
          </div>
          <input
            ref={logoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(event) => uploadPrimaryLogo(event.target.files?.[0] ?? null)}
          />
          <LogoRules book={brandBook} />
        </BrandTile>

        <BrandFonts workspaceId={workspaceId} canEdit={canEdit} learned={identity?.typography || null} bookFonts={bookFontsOf(brandBook.view)} reloadKey={fontsReload} onPickerSaved={() => void brandBook.reload()}>
          <FontsSuggestion book={brandBook} onApplied={() => setFontsReload((n) => n + 1)} />
        </BrandFonts>

        <BrandTile
          title="Colours"
          className="lg:col-span-2"
          testId="colours-tile"
          note={bookApplied.length > 0
            ? 'The brand book’s colours come first.'
            : pictureColours.length + siteColours.length > 0
            ? `Learned from ${[pictureColours.length ? 'their pictures' : '', siteColours.length ? 'their website' : ''].filter(Boolean).join(' and ')}.`
            : 'Nothing learned yet. Add a source and the colours are read from it.'}
        >
          <ColoursSuggestion book={brandBook} />
          <AppliedBookColours book={brandBook} />
          {bookApplied.length > 0 && pictureColours.length + siteColours.length > 0 && (
            <span className="font-sans text-xs font-semibold text-muted-foreground">Learned from {[pictureColours.length ? 'their pictures' : '', siteColours.length ? 'their website' : ''].filter(Boolean).join(' and ')}</span>
          )}
          {notInBook > 0 && (
            <span className="flex items-center gap-2 font-sans text-xs font-semibold text-muted-foreground" data-testid="colours-not-in-book">
              Now <span className="rounded-pill bg-primary/10 px-2 py-0.5 text-primary">{notInBook} not in the book</span>
            </span>
          )}
          {pictureColours.length + siteColours.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {[...pictureColours.map((c) => ({ c, from: 'pictures' })), ...siteColours.map((c) => ({ c, from: 'website' }))].map(({ c, from }) => (
                <div key={`${from}:${c}`} className="flex w-16 flex-col gap-1">
                  <span className={cn('h-11 rounded-md border border-border', bookHexes.size > 0 && !bookHexes.has(c.toUpperCase()) && 'ring-2 ring-primary ring-offset-2')} style={{ backgroundColor: c }} aria-label={`${c}, from their ${from}`} />
                  <span className="font-mono type-micro uppercase text-muted-foreground">{c}</span>
                </div>
              ))}
            </div>
          )}
          {handSet > 0 && (
            <p className="font-sans text-xs text-muted-foreground">
              {handSet} colour{handSet === 1 ? ' was' : 's were'} set by hand earlier and still {handSet === 1 ? 'applies' : 'apply'} to carousels and videos.
            </p>
          )}
        </BrandTile>

        <BrandTile
          title="Their look in words"
          className="lg:col-span-2"
          testId="look-words-tile"
          note="Read from their sources. The chat assistant and article pictures follow it."
          action={stylesHref ? <a href={stylesHref} className="font-sans type-label-sm text-primary hover:underline">References ›</a> : undefined}
        >
          {words.length > 0 ? (
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {words.map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="font-sans text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-sans type-label-sm text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="font-sans text-sm text-muted-foreground">Nothing read yet. Add their Instagram or website in Styles, under References.</p>
          )}
        </BrandTile>
      </div>
    )
  }

  // ENG-1332 — the style in use when it is not one of the sets (an Instagram carousel or single
  // pictures picked before the gallery): shown first, marked In use, so the gallery never hides it.
  const looseStyleIds = identity?.style_reference_kind !== 'reference_set' ? identity?.style_reference_asset_ids ?? [] : []
  const looseStyleCarousel = looseStyleIds.length > 0
    ? carousels.find((group) => isSelectedStyle(carouselStyleReferenceIds(group.slides))) ?? null
    : null
  const openSet = openSetId ? referenceSets.find((set) => set.id === openSetId) ?? null : null
  const setThumb = (set: ReferenceSet) => {
    const first = set.items.find((item) => item.enabled && item.role === 'cover') ?? set.items.find((item) => item.enabled) ?? set.items[0]
    return first ? setTilesById.get(first.assetId)?.url ?? null : null
  }

  // ENG-1560 — tags on the board only: chips under each set, a filter over the gallery, "Best for"
  // in the open set. The set in use is the image carousel default (ENG-1653), so its badge says so.
  const tags = layout === 'board' && canEdit ? boardTags : null
  const tagsOf = (set: ReferenceSet) => tags?.tagsFor(set.id)?.tags ?? []
  // ENG-1553 — an owner who makes their own sets sees all of them, as staff do.
  const staffSets = referenceSets.filter((set) => canEdit || Boolean(generator) || isSelectedSet(set))
  const pickedFilter = tags?.status === 'ready' ? tags.filter : null
  const tagFilters = (() => {
    if (!tags || tags.status !== 'ready' || staffSets.length === 0) return []
    // Counted without case, like the filter itself: "weather" and "Weather" are one chip.
    const counts = new Map<string, { tag: string; count: number }>()
    for (const set of staffSets) {
      for (const tag of tagsOf(set)) {
        const seen = counts.get(tag.toLowerCase())
        counts.set(tag.toLowerCase(), { tag: seen?.tag ?? tag, count: (seen?.count ?? 0) + 1 })
      }
    }
    const fixedOrder = (tag: string) => {
      const i = STYLE_SET_TOPIC_TAGS.findIndex((fixed) => fixed.toLowerCase() === tag.toLowerCase())
      return i === -1 ? STYLE_SET_TOPIC_TAGS.length : i
    }
    const list = [...counts.values()].map(({ tag, count }) => [tag, count] as const)
      .sort((a, b) => fixedOrder(a[0]) - fixedOrder(b[0]) || a[0].localeCompare(b[0]))
    const untagged = staffSets.filter((set) => tagsOf(set).length === 0).length
    return [
      { key: null as string | null, label: 'All', count: staffSets.length },
      ...list.map(([tag, count]) => ({ key: tag as string | null, label: tag, count })),
      ...(untagged > 0 && list.length > 0 ? [{ key: '' as string | null, label: 'No tags', count: untagged }] : []),
    ]
  })()
  // A filter whose last set lost the tag would hide the gallery behind a row that is no longer
  // drawn, so a filter that is not among the chips reads as All.
  const filterTag = pickedFilter !== null && tagFilters.some((f) => f.key !== null && f.key.toLowerCase() === pickedFilter.toLowerCase())
    ? pickedFilter
    : null
  // …and is cleared, so it does not quietly apply again when the tag comes back on a set.
  const clearFilter = tags?.setFilter
  useEffect(() => {
    if (pickedFilter !== null && filterTag === null) clearFilter?.(null)
  }, [pickedFilter, filterTag, clearFilter])
  const shownSets = filterTag === null
    ? staffSets
    : filterTag === ''
      ? staffSets.filter((set) => tagsOf(set).length === 0)
      : staffSets.filter((set) => tagsOf(set).some((tag) => tag.toLowerCase() === filterTag.toLowerCase()))
  const defaultSetName = referenceSets.find((set) => isSelectedSet(set))?.name ?? null

  // ENG-1544 round 3 — the "In use now" card for carousels: the set in use, the picked pictures,
  // or the house layout when nothing is picked.
  function carouselInUseCard() {
    const selected = referenceSets.find((set) => isSelectedSet(set)) ?? null
    const change = canEdit && board ? () => board.onChange('carousels') : undefined
    if (selected) {
      const slides = selected.items.filter((item) => item.enabled).length
      return <InUseCard kind="Image carousels" name={selected.name} meta={`${slides} slide${slides === 1 ? '' : 's'}`} image={setThumb(selected)} imageAlt={`${selected.name}, cover`} shape="carousel" onChange={change} tags={tags?.tagsFor(selected.id)?.tags ?? []} testId="in-use-carousel-card" />
    }
    if (looseStyleIds.length > 0) {
      return <InUseCard kind="Image carousels" name="Picked pictures" meta={`${looseStyleIds.length} slide${looseStyleIds.length === 1 ? '' : 's'}`} image={setTilesById.get(looseStyleIds[0])?.url ?? null} shape="carousel" onChange={change} testId="in-use-carousel-card" />
    }
    return <InUseCard kind="Image carousels" name="House layout" meta="No style picked: carousels use the house layout in the brand's colours." image={null} shape="carousel" onChange={change} changeLabel="Pick one" testId="in-use-carousel-card" />
  }

  return (
    <>
      {layout === 'board' && board && loaded && board.slots.carousel && createPortal(carouselInUseCard(), board.slots.carousel)}
      {layout === 'board' && board?.active && (canEdit || generator) && board.slots.actions && createPortal(
        <>
          {canEdit && <TileAction onClick={() => setLibraryOpen(true)}>References</TileAction>}
          {generator && (
            <Link href={styleSetGeneratorHref(workspaceId)} className="inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-4 font-sans text-sm font-semibold text-primary-foreground no-underline hover:bg-primary/90" data-testid="style-set-new">
              + New style set
            </Link>
          )}
        </>,
        board.slots.actions,
      )}
      <BrandTile
        title="Carousel styles"
        bare={layout === 'board'}
        testId="carousel-styles-tile"
        note={!loaded
          ? 'Loading the styles…'
          : looseStyleIds.length > 0 || referenceSets.some((set) => isSelectedSet(set)) || (canEdit && referenceSets.length > 0)
          ? 'New carousels and graphics are made in the style marked In use.'
          : 'No styles yet: carousels use the house layout in the brand\'s colours.'}
        action={canEdit ? <TileAction onClick={() => setLibraryOpen(true)}>References</TileAction> : undefined}
      >
        {styleAnalysisState && (
          <div
            role="status"
            className={`flex items-center gap-2 rounded-md border px-3 py-2 font-sans text-xs ${
              styleAnalysisState.status === 'failed' ? 'border-destructive/30 text-destructive' : 'border-border text-muted-foreground'
            }`}
          >
            {styleAnalysisState.status === 'analysing' && <Loader2 className="h-3 w-3 animate-spin" />}
            {styleAnalysisState.message}
          </div>
        )}
        {loaded && tagFilters.length > 1 && (
          <div role="group" aria-label="Filter by tag" className="flex flex-wrap gap-2" data-testid="style-tag-filters">
            {tagFilters.map((f) => {
              const on = filterTag === null ? f.key === null : f.key !== null && f.key.toLowerCase() === filterTag.toLowerCase()
              // Keyed by kind, so an own tag called "All" or "No tags" can't collide with the built-ins.
              const id = f.key === null ? '#all' : f.key === '' ? '#untagged' : f.label
              return (
                <Button
                  key={id}
                  type="button"
                  variant="ghost"
                  aria-pressed={on}
                  onClick={() => tags?.setFilter(f.key)}
                  className={`h-8 gap-1.5 rounded-full border px-3 py-0 type-label-sm ${on ? 'border-foreground bg-foreground text-background hover:bg-foreground hover:text-background' : 'border-input bg-card text-foreground hover:border-foreground/60 hover:bg-card hover:text-foreground'}`}
                  data-testid={`style-tag-filter-${id}`}
                >
                  {f.label}<span className="opacity-70">{f.count}</span>
                </Button>
              )
            })}
          </div>
        )}
        {loaded && layout === 'board' && filterTag !== null && shownSets.length === 0 && (
          <div className="flex flex-col gap-1.5 rounded-md bg-muted/60 p-4" data-testid="style-tag-no-match">
            <span className="type-title-md text-foreground">{filterTag === '' ? 'Every set has tags' : `No set is tagged ${filterTag}`}</span>
            {filterTag !== '' && (
              <span className="font-sans text-sm text-muted-foreground">
                {defaultSetName
                  ? `These stories use the image carousel default, ${defaultSetName}. Tag a set ${filterTag} to give them their own look.`
                  : looseStyleIds.length > 0
                    ? `These stories use your picked pictures. Tag a set ${filterTag} to give them their own look.`
                    : `These stories use the house layout. Tag a set ${filterTag} to give them their own look.`}
              </span>
            )}
          </div>
        )}
        {loaded && layout === 'board' && (canEdit || generator) && staffSets.length === 0 && looseStyleIds.length === 0 && (
          <div className="flex flex-col items-center gap-2.5 rounded-md border border-dashed border-border px-5 py-9 text-center" data-testid="style-sets-empty">
            <span className="font-sans text-base font-semibold text-foreground">No style sets yet</span>
            <span className="max-w-sm font-sans text-sm leading-normal text-muted-foreground">
              {generator ? 'Make five from a carousel you like. ' : 'Make one from pictures in References. '}Until then, carousels use the house layout in the brand&apos;s colours.
            </span>
          </div>
        )}
        {!loaded ? (
          <p className="flex items-center gap-2 font-sans text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the styles…
          </p>
        ) : (
        <div className={layout === 'board' ? 'grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7' : 'grid grid-cols-2 gap-3 sm:grid-cols-4'} data-testid="carousel-styles-gallery">
          {/* ENG-1544 — a round in progress sits first, so leaving the wizard page is safe. */}
          {generator && <RunningRoundTile workspaceId={workspaceId} access={generator} />}
          {looseStyleIds.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1.5" data-testid="style-thumb-loose">
              <div className={`relative ${layout === 'board' ? 'aspect-[3/4] border-2 border-primary' : 'aspect-[4/5] border border-border outline outline-2 outline-offset-1 outline-primary'} overflow-hidden rounded-md bg-muted`}>
                {setTilesById.get(looseStyleIds[0])?.url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={setTilesById.get(looseStyleIds[0])!.url} alt="" className="h-full w-full object-cover" />
                )}
                <span className="absolute left-1.5 top-1.5 rounded-full bg-primary px-2 py-0.5 font-sans type-micro text-primary-foreground">{layout === 'board' ? 'Default' : 'In use'}</span>
              </div>
              <span className="truncate font-sans type-label-sm text-foreground">Picked pictures</span>
              <span className="font-sans type-micro text-muted-foreground">
                {looseStyleIds.length} slide{looseStyleIds.length === 1 ? '' : 's'}
                {canEdit && looseStyleCarousel ? (
                  <>
                    {' · '}
                    <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={busySetIds.has(`${looseStyleCarousel.ingestRunId}:${looseStyleCarousel.postKey}`)} onClick={() => void materialiseCarousel(looseStyleCarousel)}>
                      Save as a style
                    </button>
                  </>
                ) : null}
              </span>
            </div>
          )}
          {/* ENG-1332 — a client sees the style in use, not every saved one or the raw pictures. */}
          {shownSets.map((set) => {
            const thumb = setThumb(set)
            const setTags = tagsOf(set)
            const inUse = isSelectedSet(set)
            const open = openSetId === set.id
            return (
              <button
                key={set.id}
                type="button"
                onClick={() => setOpenSetId(open ? null : set.id)}
                aria-expanded={open}
                data-testid={`style-thumb-${set.id}`}
                className="flex min-w-0 flex-col gap-1.5 text-left"
              >
                <span className={`relative block w-full overflow-hidden rounded-md bg-muted ${layout === 'board' ? `aspect-[3/4] ${inUse ? 'border-2 border-primary' : 'border border-border'}` : `aspect-[4/5] border border-border ${inUse ? 'outline outline-2 outline-offset-1 outline-primary' : ''}`} ${open ? 'ring-2 ring-foreground/40' : ''}`}>
                  {thumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
                  )}
                  {inUse && <span className="absolute left-1.5 top-1.5 rounded-full bg-primary px-2 py-0.5 font-sans type-micro text-primary-foreground">{layout === 'board' ? 'Default' : 'In use'}</span>}
                </span>
                <span className="truncate font-sans type-label-sm text-foreground">{set.name}</span>
                <span className="font-sans type-micro text-muted-foreground">{set.items.filter((item) => item.enabled).length} slide{set.items.filter((item) => item.enabled).length === 1 ? '' : 's'}</span>
                {tags?.status === 'ready' && (setTags.length > 0
                  ? <TagChipRow tags={setTags} />
                  : <span className="self-start rounded-full border border-dashed border-muted-foreground/60 px-2 type-micro leading-4 text-muted-foreground" data-testid={`style-add-tags-${set.id}`}>+ Add tags</span>)}
              </button>
            )
          })}
          {/* On the board the "+ New style set" button sits in the library header instead. */}
          {generator && layout !== 'board' && <NewStyleSetTile workspaceId={workspaceId} />}
          {/* With the generator on, a set from loose pictures is made inside References ("Select pictures to make a set"). */}
          {canEdit && !generator && (
            <button
              type="button"
              onClick={() => { setLibraryOpen(true); setSelectMode(true); setSelectedIds(new Set()) }}
              className={`flex ${layout === 'board' ? 'aspect-[3/4]' : 'aspect-[4/5]'} items-center justify-center rounded-md border border-dashed border-border p-3 text-center font-sans text-xs text-muted-foreground hover:border-foreground/40 hover:text-foreground`}
            >
              + New style from pictures
            </button>
          )}
        </div>
        )}
        {/* ENG-1544 round 3 (Fish, 24 Oct): a set opens in a modal straight away, laid out like
            Save style set. Below the gallery it opened rows down, out of sight on a brand with 21
            sets, so a click seemed to do nothing; a side panel read as oddly placed. */}
        <Dialog open={openSet !== null} onOpenChange={(open) => { if (!open) setOpenSetId(null) }}>
          <DialogContent
            className="theme-creator theme-a47 max-h-[90vh] overflow-y-auto sm:max-w-[760px]"
            data-testid="open-style"
            // Escape in the rename box cancels the rename, not the whole set.
            onEscapeKeyDown={(event) => { if (event.target instanceof HTMLInputElement) event.preventDefault() }}
          >
            {openSet && (
              <ReferenceSetCard
                key={openSet.id}
                set={openSet}
                tilesById={setTilesById}
                otherSets={referenceSets.filter((other) => other.id !== openSet.id).map((other) => ({ id: other.id, name: other.name }))}
                selected={isSelectedSet(openSet)}
                selecting={selectingStyleKey !== null}
                selectingThis={selectingStyleKey === `set:${openSet.id}`}
                busy={busySetIds.has(openSet.id)}
                note={isSelectedSet(openSet) ? textFreeNote : null}
                onUseStyle={() => void selectSetStyle(openSet)}
                onRename={(name) => void editSet(openSet.id, { action: 'rename', name }, () => toast.success(`Renamed to "${name}"`))}
                onReorder={(assetIds) => void editSet(openSet.id, { action: 'reorder', asset_ids: assetIds })}
                onSetRole={(assetId, role: ReferenceSetItemRole | null) => void editSet(openSet.id, { action: 'set_role', asset_id: assetId, role })}
                onSetEnabled={(assetId, enabled) => void editSet(openSet.id, { action: 'set_enabled', asset_id: assetId, enabled }, (data) => {
                  const dropped = data.dropped_role as string | null | undefined
                  if (!enabled) toast.success(dropped ? `Slide off. Its ${dropped === 'cover' ? 'Cover' : 'Ending'} role was removed` : 'Slide off. It is left out of the style.')
                })}
                onRemoveItem={(assetId) => void editSet(openSet.id, { action: 'remove_item', asset_id: assetId }, () => toast.success('Slide taken out of the set. The picture stays.'))}
                onMoveItem={(assetId, toSetId) => void editSet(openSet.id, { action: 'move_item', asset_id: assetId, to_set_id: toSetId })}
                onDelete={() => { setOpenSetId(null); void deleteSet(openSet) }}
                canEdit={canEdit}
                defaultWording={layout === 'board'}
                tagsSlot={tags && tags.status !== 'off' ? (
                  <>
                    <TagPicker
                      tags={tagsOf(openSet)}
                      suggestions={tags.tagsFor(openSet.id)?.suggestedTags ?? []}
                      fixedTags={tags.fixedTags}
                      loading={tags.status === 'loading'}
                      disabled={tags.status !== 'ready'}
                      error={tags.errorFor(openSet.id)}
                      onChange={(next) => void tags.save(openSet.id, next)}
                      testId="open-style-tags"
                    />
                    {tags.videoCoverFor(openSet.id) !== null && (
                      <VideoCoverRow
                        workspaceId={workspaceId}
                        setId={openSet.id}
                        on={tags.videoCoverFor(openSet.id) === true}
                        disabled={tags.videoCoverSaving(openSet.id)}
                        onChange={(on) => void tags.saveVideoCover(openSet.id, on).then((saved) => {
                          if (!saved) toast.error("Couldn't save the video cover. Try again.")
                        })}
                      />
                    )}
                  </>
                ) : undefined}
                layout="dialog"
                renderTitle={(name) => <DialogTitle className="min-w-0 leading-tight">{name}</DialogTitle>}
                status={(
                  <>
                    <DialogDescription className="font-sans text-sm text-foreground">
                      {layout === 'board'
                        ? isSelectedSet(openSet)
                          ? 'Default for image carousels. Used when no tag matches a story.'
                          : 'Tag it so matching stories get it, or use it as the default for image carousels.'
                        : isSelectedSet(openSet)
                          ? 'In use: new carousels and graphics are made in this style.'
                          : 'Use this style to make new carousels and graphics in it.'}
                    </DialogDescription>
                    {/* After "Use this style" the reading of the style shows here, where the click was. */}
                    {styleAnalysisState && analysedSetId === openSet.id && (
                      <div
                        role="status"
                        className={`flex items-center gap-2 rounded-md border px-3 py-2 font-sans text-xs ${
                          styleAnalysisState.status === 'failed' ? 'border-destructive/30 text-destructive' : 'border-border text-muted-foreground'
                        }`}
                      >
                        {styleAnalysisState.status === 'analysing' && <Loader2 className="h-3 w-3 animate-spin" />}
                        {styleAnalysisState.message}
                      </div>
                    )}
                  </>
                )}
                onClose={() => setOpenSetId(null)}
              />
            )}
          </DialogContent>
        </Dialog>
        {/* The chosen style's note stays in view while another style is open. */}
        {(!openSet || !isSelectedSet(openSet)) && textFreeNote && (
          <p role="note" className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2 font-sans text-xs text-foreground">
            {textFreeNote}
          </p>
        )}
      </BrandTile>

      {/* ENG-1332 — the reference library: everything about sources and raw pictures, on demand. */}
      <Sheet open={libraryOpen} onOpenChange={(open) => { setLibraryOpen(open); if (!open) { setSelectMode(false); setSelectedIds(new Set()) } }}>
        <SheetContent side="right" className="theme-creator theme-a47 w-full overflow-y-auto sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>References</SheetTitle>
            <SheetDescription>
              The pictures styles are learned from. Adding a source also updates the brand&apos;s colours and look.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-5 space-y-4" data-testid="reference-library">
      {canEdit && (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
        <Label className="w-28 shrink-0 font-sans text-sm font-semibold text-foreground">Add a source</Label>
        <div className="flex rounded-md border border-border overflow-hidden">
          {SOURCES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSourceType(id)}
              className={`flex items-center gap-1.5 px-3 py-2 type-label-sm transition-colors ${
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
        <Button onClick={addSource} disabled={triggering || !sourceRef.trim()} className="type-label-sm">
          {triggering && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
          Add source
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.pdf"
          multiple
          hidden
          onChange={(e) => uploadFiles(e.target.files)}
        />
        <Button
          variant="link"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="h-auto px-1 type-label-sm"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
          ) : (
            <Upload className="h-3.5 w-3.5 mr-1.5" />
          )}
          Upload references
        </Button>
      </div>
      )}

      {/* Recent scrape status */}
      {runs.length > 0 && (
        <div className="space-y-1.5">
          {runs.slice(0, 4).map((r) => {
            const { text, tone } = runLabel(r)
            return (
              <div key={r.id} className="flex items-center gap-2 font-sans type-label-sm">
                {tone === 'busy' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />
                ) : (
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      tone === 'ok' ? 'bg-success' : 'bg-destructive'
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

      {/* ENG-481 round 2 — references grouped by SOURCE, one collapsed row each.
          Andre: "if you have ten different references, then it goes on ten different rows … the
          more you add, the more it becomes." Each source (a handle, a site, "Uploaded by you")
          is a row with a summary and a Remove; expand it to see what it brought in. Carousel
          membership is still visible inside a group without duplicating tiles. */}
      {shownAssets.length > 0 ? (
        <div className="space-y-3">
          <p className="font-sans text-xs text-muted-foreground">
            {/* Counted from the GROUPS, not from `assets`: the logo is an asset and is not a
                reference, so `assets.length` reads one higher than the rows below it add up to.
                The number shown has to come from the thing it describes. */}
            {groupedAssetCount} image{groupedAssetCount === 1 ? '' : 's'} from {referenceGroups.length} source{referenceGroups.length === 1 ? '' : 's'}
            {referenceSets.length > 0 ? ` · ${referenceSets.length} set${referenceSets.length === 1 ? '' : 's'}` : ''}
            {offReferences.length > 0 ? ` · ${offReferences.length} AI refs off` : ''}
            {ungroupedAssets.some((a) => a.kind === 'image') && canEdit && (
              <>
                {' · '}
                <button
                  type="button"
                  onClick={() => { setSelectMode((on) => !on); setSelectedIds(new Set()) }}
                  className="font-sans text-xs text-primary hover:underline"
                >
                  {selectMode ? 'Cancel selecting' : 'Select pictures to make a set'}
                </button>
              </>
            )}
          </p>
          {selectMode && (
            <div role="toolbar" aria-label="Make a set from selected" className="sticky bottom-2 z-10 flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 shadow-sm">
              <span className="font-sans text-xs text-foreground">{selectedIds.size} selected</span>
              <Button type="button" size="sm" disabled={selectedIds.size === 0 || makingSet} onClick={() => void makeSetFromSelected()} className="h-7 px-2 text-xs">
                {makingSet ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <LayoutGrid className="mr-1 h-3 w-3" />}
                Make a set from selected
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setSelectMode(false); setSelectedIds(new Set()) }} className="h-7 px-2 text-xs">Cancel</Button>
              <span className="font-sans type-micro text-muted-foreground">Tick loose pictures below; the order you tick is the slide order.</span>
            </div>
          )}
          {truncated && (
            <p role="note" className="rounded-md border border-border bg-muted/30 px-3 py-2 font-sans text-xs text-muted-foreground">
              This workspace holds more pictures than this page lists. The newest are shown; the
              rest are kept, not lost.
            </p>
          )}
          {referenceGroups.length > 0 && canEdit && renderClearLoose()}
          {referenceGroups.map((group) => renderReferenceGroup(group))}
        </div>
      ) : (
        // U6 empty state — the management surface reads as intended even with nothing to manage.
        <div className="rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center">
          <p className="font-sans text-xs text-muted-foreground">
            No pictures yet. Add their Instagram or a post link above, or upload your own. Styles
            are learned from these, and so are the brand&apos;s colours and look.
          </p>
        </div>
      )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
