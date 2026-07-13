'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import {
  Loader2, Sparkles, Wand2, Upload, User, UserRound, ScanFace, Sun, Contrast, Flame, Zap, Mic, Headphones, Library,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ReelReviewPanel } from './ReelReviewPanel'
import { ReelPlanReview } from './ReelPlanReview'
import { PaperExplainerForm } from './PaperExplainerForm'
import { PaperContactSheet } from './PaperContactSheet'
import { PaperReviewPanel } from './PaperReviewPanel'
import { compressToJpeg, isHeicFile } from '@/lib/ai/image-compress'
import {
  MAX_PORTRAIT_PROMPT_CHARS,
  AVATAR_FRAMING_OPTIONS, AVATAR_LIGHTING_OPTIONS, AVATAR_PROP_OPTIONS,
  type SceneOption, type PresetAvatar,
} from '@/lib/ai/ai-avatar-models'
import {
  REEL_FORMAT_META, MUSIC_TRACKS, maxScriptChars, isStructuredBrief,
  type ReelFormat, type ReelSpec,
} from '@/lib/ai/reel/reel-models'

// The final spoken-script cap is format-aware (maxScriptChars): ugc_ad 900 (HeyGen avatar hard
// limit), faceless 3000 (ElevenLabs). The INPUT field may hold a long brief or draft — Plan
// turns it into a fitted script/plan. Only the FINAL script is bound by the per-format cap.
const MAX_INPUT_CHARS = 12000
const POLL_INTERVAL_MS = 8_000
const POLL_MAX_ATTEMPTS = 120 // ~16 min

/** Reel status values persisted on `ugc_reels.status`. `awaiting_review` = paper-explainer
 *  contact-sheet gate (stills done, waiting on the user before Seedance). */
export type ReelStatus = 'deriving' | 'generating_assets' | 'awaiting_review' | 'ready' | 'failed'

/** The `ugc_reels` row fields this UI reads (no shared type exists — the row is a raw DB record). */
export interface ReelRow {
  id: string
  reel_format: ReelFormat
  script: string
  status: ReelStatus
  music_track_id: string | null
  error_message: string | null
  created_at: string
  // May contain null slots (a b-roll clip that failed to submit) — kept aligned to segments.
  broll_generation_ids: (string | null)[] | null
  warnings: unknown
}

/** Response shape of GET /api/reels/[id]. */
interface ReelStatusResponse {
  reel: ReelRow
  assets: { presenterUrl: string | null; brollUrls: string[]; voiceUrl: string | null }
  warnings: string[]
}

/** Per-reel derived progress for the status panel / history. */
interface ReelProgress {
  presenterReady: boolean
  brollReady: number
  brollTotal: number
}

const SCENE_ICONS: Record<string, LucideIcon> = {
  User, UserRound, ScanFace, Sun, Contrast, Flame, Zap, Mic, Headphones, Library,
}

function SceneChip({ opt, active, onClick }: { opt: SceneOption; active: boolean; onClick: () => void }) {
  const Icon = SCENE_ICONS[opt.icon] ?? User
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition ${
        active
          ? 'border-primary bg-primary/10 text-primary font-medium'
          : 'border-editorial-rule text-muted-foreground hover:border-foreground/40'
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {opt.label}
    </button>
  )
}

interface VoiceOption { slug: string; name: string }
interface ReelStudioProps {
  presets: PresetAvatar[]
  voices: VoiceOption[]
  initialReels: ReelRow[]
}

type SourceMode = 'preset' | 'generate' | 'upload'
const MODE_LABELS: Record<SourceMode, string> = { preset: 'Preset', generate: 'Generate', upload: 'Upload' }
const IN_PROGRESS: ReelStatus[] = ['deriving', 'generating_assets']

export function ReelStudio({ presets, voices, initialReels }: ReelStudioProps) {
  const [reels, setReels] = useState<ReelRow[]>(initialReels)
  const [progress, setProgress] = useState<Record<string, ReelProgress>>({})

  // Format gates the rest of the form.
  const [format, setFormat] = useState<ReelFormat>('ugc_ad')

  // --- avatar source (ugc_ad only) — mirrors AvatarStudio ---
  const [mode, setMode] = useState<SourceMode>('preset')
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '')
  const [portraitPrompt, setPortraitPrompt] = useState('')
  const [generatedPortraitUrl, setGeneratedPortraitUrl] = useState<string | null>(null)
  const [isGenPortrait, setIsGenPortrait] = useState(false)
  const [isEnhancing, setIsEnhancing] = useState(false)
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null)
  const [uploadedPhotoPath, setUploadedPhotoPath] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [consent, setConsent] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [framing, setFraming] = useState('front')
  const [lighting, setLighting] = useState('soft')
  const [sceneProps, setSceneProps] = useState<string[]>([])

  // --- shared controls ---
  const [voiceSlug, setVoiceSlug] = useState(voices[0]?.slug ?? '')
  const [productLink, setProductLink] = useState('')
  // Optional real product image → b-roll animates it instead of an AI approximation.
  const [productImageUrl, setProductImageUrl] = useState<string | null>(null)
  const [productImageFromLink, setProductImageFromLink] = useState(false)
  const [isUploadingProduct, setIsUploadingProduct] = useState(false)
  const productFileRef = useRef<HTMLInputElement>(null)
  const [script, setScript] = useState('')
  const [wasExpanded, setWasExpanded] = useState(false)
  const [linkUnreadable, setLinkUnreadable] = useState(false)
  const [mismatchWarning, setMismatchWarning] = useState<string | null>(null)
  const [planning, setPlanning] = useState(false)
  // R7 structured-brief ingestion: a pasted brief is parsed into a ReelSpec the user
  // reviews (briefReview) then approves (approvedSpec) — submitted directly, honoring the brief.
  const [briefReview, setBriefReview] = useState<ReelSpec | null>(null)
  const [approvedSpec, setApprovedSpec] = useState<ReelSpec | null>(null)
  const [musicTrackId, setMusicTrackId] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const pollers = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  const inFlightRef = useRef(false)

  useEffect(() => () => { mountedRef.current = false }, [])

  const pollJob = useCallback(async (id: string) => {
    if (pollers.current.has(id)) return
    pollers.current.add(id)
    try {
      for (let i = 0; i < POLL_MAX_ATTEMPTS; i++) {
        await new Promise(r => setTimeout(r, POLL_INTERVAL_MS))
        if (!mountedRef.current) return
        const res = await fetch(`/api/reels/${id}`)
        if (!mountedRef.current) return
        if (!res.ok) continue
        const data: ReelStatusResponse = await res.json()
        setReels(prev => prev.map(r => (r.id === id ? data.reel : r)))
        // Paper-explainer returns { paper } not { assets }; guard so its poll never crashes here.
        setProgress(prev => ({
          ...prev,
          [id]: {
            presenterReady: data.reel.reel_format === 'ugc_ad' ? !!data.assets?.presenterUrl : !!data.assets?.voiceUrl,
            brollReady: data.assets?.brollUrls?.length ?? 0,
            brollTotal: data.reel.broll_generation_ids?.length ?? prev[id]?.brollTotal ?? 0,
          },
        }))
        if (data.reel.status === 'ready' || data.reel.status === 'failed') {
          if (data.reel.status === 'failed') toast.error(data.reel.error_message || 'Reel generation failed')
          else toast.success('Reel assets ready — copy the assembly prompt')
          break
        }
      }
    } finally {
      pollers.current.delete(id)
    }
  }, [])

  // Resume polling any in-progress reels after a page load/refresh.
  useEffect(() => {
    initialReels.filter(r => IN_PROGRESS.includes(r.status)).forEach(r => pollJob(r.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Consent is photo-specific — clear it whenever the source mode changes.
  useEffect(() => { setConsent(false) }, [mode])

  const handleEnhancePrompt = useCallback(async () => {
    if (!portraitPrompt.trim()) return toast.error('Describe your avatar first')
    setIsEnhancing(true)
    try {
      const res = await fetch('/api/ai-avatars/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: portraitPrompt.trim() }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not enhance description'); return }
      setPortraitPrompt(data.prompt)
      toast.success('Description enhanced')
    } catch {
      toast.error('Network error — please try again')
    } finally {
      setIsEnhancing(false)
    }
  }, [portraitPrompt])

  const handleGeneratePortrait = useCallback(async () => {
    if (!portraitPrompt.trim()) return toast.error('Describe your avatar')
    setIsGenPortrait(true)
    try {
      const res = await fetch('/api/ai-avatars/generate-portrait', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: portraitPrompt.trim(), framing, lighting, props: sceneProps }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not generate avatar'); return }
      setGeneratedPortraitUrl(data.portraitUrl)
    } catch {
      toast.error('Network error — please try again')
    } finally {
      setIsGenPortrait(false)
    }
  }, [portraitPrompt, framing, lighting, sceneProps])

  const handlePickPhoto = useCallback(async (file: File) => {
    if (await isHeicFile(file)) {
      return toast.error('HEIC photos aren’t supported. Please use a JPEG or PNG.')
    }
    setIsUploading(true)
    setConsent(false)
    try {
      const jpeg = await compressToJpeg(file)
      const form = new FormData()
      form.append('photo', jpeg, 'photo.jpg')
      const res = await fetch('/api/ai-avatars/upload-photo', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not upload photo'); return }
      setUploadedPhotoUrl(data.previewUrl)
      setUploadedPhotoPath(data.uploadPath)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read this image')
    } finally {
      setIsUploading(false)
    }
  }, [])

  const handlePickProductImage = useCallback(async (file: File) => {
    if (await isHeicFile(file)) {
      return toast.error('HEIC images aren’t supported. Please use a JPEG or PNG.')
    }
    setIsUploadingProduct(true)
    try {
      const jpeg = await compressToJpeg(file)
      const form = new FormData()
      form.append('image', jpeg, 'product.jpg')
      const res = await fetch('/api/reels/upload-product', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not upload product image'); return }
      setProductImageUrl(data.url)
      setProductImageFromLink(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not read this image')
    } finally {
      setIsUploadingProduct(false)
    }
  }, [])

  const toggleProp = useCallback((id: string) => {
    setSceneProps(prev => (prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]))
  }, [])

  const handlePlan = useCallback(async () => {
    if (!script.trim()) return toast.error('Describe your ad or paste a script')
    setPlanning(true)
    setLinkUnreadable(false)
    setMismatchWarning(null)
    try {
      const res = await fetch('/api/reels/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ideaOrScript: script.trim(),
          productLink: productLink.trim() || undefined,
          reelFormat: format,
        }),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not plan the script'); return }

      // A pasted production brief comes back as a parsed ReelSpec to review + approve —
      // NOT a bare script. Open the plan review; approval carries the spec into generation.
      if (data.mode === 'brief' && data.spec) {
        setBriefReview(data.spec as ReelSpec)
        setLinkUnreadable(false)
        setMismatchWarning(null)
        toast.success('We read your brief — review the plan before generating')
        return
      }

      setApprovedSpec(null) // a re-plan as a script discards any prior brief spec
      setScript((data.script as string).slice(0, maxScriptChars(format)))
      setWasExpanded(!!data.isExpanded)
      // Prefill the product image from the captured og:image — but never clobber one the
      // user uploaded (or a previous prefill). They can still replace or remove it.
      if (typeof data.productImageUrl === 'string' && data.productImageUrl && !productImageUrl) {
        setProductImageUrl(data.productImageUrl)
        setProductImageFromLink(true)
      }
      // Warning 1: a product link was given but the page couldn't be read (anti-bot/403).
      setLinkUnreadable(!!productLink.trim() && data.productContextFound === false)
      // Warning 2: pasted script looks unrelated to the linked product (soft heads-up).
      setMismatchWarning(typeof data.mismatchWarning === 'string' ? data.mismatchWarning : null)
      toast.success(data.isExpanded
        ? 'Script drafted — review and edit before generating'
        : 'Looks like a full script already — review and generate')
    } catch {
      toast.error('Network error — please try again')
    } finally {
      setPlanning(false)
    }
  }, [script, productLink, format, productImageUrl])

  const handleSubmit = useCallback(async () => {
    if (!voiceSlug) return toast.error('Pick a voice')
    if (!script.trim()) return toast.error('Write a script')
    // A production brief still sitting in the box (not yet planned) shouldn't hit the script
    // cap — it's not the final script. Auto-run Plan so it's parsed into a reviewable plan.
    if (!approvedSpec && isStructuredBrief(script)) {
      toast.info('That looks like a brief — let’s review it into a reel first')
      handlePlan()
      return
    }
    const scriptCap = maxScriptChars(format)
    if (script.length > scriptCap) {
      return toast.error(`That’s too long for a ${format === 'ugc_ad' ? 'presenter' : 'faceless'} reel (max ${scriptCap} characters). Click Plan to auto-fit it, or shorten it.`)
    }

    const body: Record<string, unknown> = {
      reelFormat: format,
      script: script.trim(),
      voiceSlug,
      musicTrackId: musicTrackId || undefined,
      productImageUrl: productImageUrl || undefined,
      // Reviewed brief plan (R7) — server re-validates it and skips re-deriving from the script.
      reelSpec: approvedSpec ?? undefined,
    }

    if (format === 'ugc_ad') {
      const avatarSource = mode === 'preset' ? 'preset' : mode === 'generate' ? 'generated' : 'upload'
      if (mode === 'generate' && !generatedPortraitUrl) return toast.error('Generate an avatar first')
      if (mode === 'upload' && !uploadedPhotoPath) return toast.error('Upload a photo first')
      if (mode === 'upload' && !consent) return toast.error('Please confirm you have the right to use this photo')
      if (mode === 'preset' && !presetId) return toast.error('Pick an avatar')
      body.avatarSource = avatarSource
      body.presetId = mode === 'preset' ? presetId : undefined
      body.portraitUrl = mode === 'generate' ? (generatedPortraitUrl ?? undefined) : undefined
      body.uploadPath = mode === 'upload' ? (uploadedPhotoPath ?? undefined) : undefined
      body.consent = mode === 'upload' ? consent : undefined
    }

    // Synchronous in-flight guard — setSubmitting is async, so a rapid second click could
    // otherwise enqueue a duplicate (paid) submit before the re-render disables the button.
    if (inFlightRef.current) return
    inFlightRef.current = true
    setSubmitting(true)
    try {
      const res = await fetch('/api/reels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || 'Could not start reel generation'); return }
      const optimistic: ReelRow = {
        id: data.id,
        reel_format: format,
        script: script.trim(),
        status: 'deriving',
        music_track_id: musicTrackId || null,
        error_message: null,
        created_at: new Date().toISOString(),
        broll_generation_ids: null,
        warnings: [],
      }
      setReels(prev => [optimistic, ...prev])
      setScript('')
      setWasExpanded(false)
      setLinkUnreadable(false)
      setMismatchWarning(null)
      setProductImageUrl(null)
      setProductImageFromLink(false)
      setApprovedSpec(null)
      pollJob(data.id)
    } catch {
      toast.error('Network error — please try again')
    } finally {
      setSubmitting(false)
      inFlightRef.current = false
    }
  }, [format, mode, generatedPortraitUrl, uploadedPhotoPath, consent, presetId, voiceSlug, script, musicTrackId, productImageUrl, approvedSpec, handlePlan, pollJob])

  // Paper-explainer submitted from its own form → add an optimistic row + start polling.
  const handlePaperSubmitted = useCallback(({ id, script: peScript }: { id: string; script: string }) => {
    const optimistic: ReelRow = {
      id, reel_format: 'paper_explainer', script: peScript, status: 'deriving',
      music_track_id: null, error_message: null, created_at: new Date().toISOString(),
      broll_generation_ids: null, warnings: [],
    }
    setReels(prev => [optimistic, ...prev])
    pollJob(id)
  }, [pollJob])

  const avatarReady =
    format === 'faceless' ? true
    : mode === 'preset' ? !!presetId
    : mode === 'generate' ? !!generatedPortraitUrl
    : (!!uploadedPhotoPath && consent)

  const canSubmit = !submitting && !!voiceSlug && !!script.trim() && avatarReady

  return (
    <div className="flex h-[calc(100vh-4rem)] gap-6 p-6">
      {/* Left: form */}
      <div className="w-[380px] shrink-0 space-y-5 overflow-y-auto">
        <div>
          <h1 className="font-serif text-2xl">UGC Reels</h1>
          <p className="text-muted-foreground text-sm">Turn an idea into a short-form reel with b-roll cutaways.</p>
        </div>

        {format !== 'paper_explainer' && (<>
        {/* Product link — optional grounding for the plan step */}
        <div className="space-y-2">
          <label htmlFor="productLink" className="text-sm font-medium">
            Product link <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <input
            id="productLink"
            type="url"
            value={productLink}
            onChange={e => setProductLink(e.target.value)}
            placeholder="https://yourproduct.com"
            className="border-editorial-rule w-full rounded-md border bg-background px-3 py-2 text-sm"
          />
          <p className="text-muted-foreground text-xs">We’ll read the page to ground your script.</p>
          {linkUnreadable && (
            <p className="text-xs text-amber-700">
              Couldn’t read that product link (some sites block automated access) — add key product
              details to your idea, or you can upload a product image later.
            </p>
          )}
        </div>

        {/* Product image — optional real photo the b-roll animates instead of an AI approximation */}
        <div className="space-y-2">
          <label className="text-sm font-medium">
            Product image <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <input
            ref={productFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) handlePickProductImage(f)
            }}
          />
          <Button variant="outline" onClick={() => productFileRef.current?.click()} disabled={isUploadingProduct} className="w-full">
            {isUploadingProduct
              ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading…</>
              : <><Upload className="mr-2 h-4 w-4" /> {productImageUrl ? 'Choose a different image' : 'Choose image'}</>}
          </Button>
          {productImageUrl && (
            <div className="space-y-1.5">
              <div className="border-editorial-rule overflow-hidden rounded-md border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={productImageUrl} alt="Product" className="bg-muted aspect-[9/16] w-full object-contain" />
              </div>
              {productImageFromLink && (
                <p className="text-muted-foreground text-xs">
                  <Sparkles className="mr-1 inline h-3 w-3" />
                  Pulled from your product link — replace or remove it.
                </p>
              )}
              <button
                type="button"
                onClick={() => { setProductImageUrl(null); setProductImageFromLink(false) }}
                className="text-muted-foreground hover:text-foreground text-xs"
              >
                Remove
              </button>
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            Upload your product photo — b-roll will show the real product instead of an AI approximation.
          </p>
        </div>

        </>)}

        {/* Format selector — gates the rest of the form */}
        <div className="space-y-2">
          <label className="text-sm font-medium">Format</label>
          <div className="space-y-2">
            {REEL_FORMAT_META.filter(f => !f.hidden).map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormat(f.id)}
                className={`block w-full rounded-md border p-3 text-left transition ${
                  format === f.id ? 'border-primary ring-2 ring-primary/30' : 'border-editorial-rule hover:border-foreground/40'
                }`}
              >
                <p className="text-sm font-medium">{f.name}</p>
                <p className="text-muted-foreground text-xs">{f.description}</p>
              </button>
            ))}
          </div>
        </div>

        {format === 'paper_explainer' ? (
          <PaperExplainerForm onSubmitted={handlePaperSubmitted} />
        ) : (<>

        {/* Avatar source — ugc_ad only */}
        {format === 'ugc_ad' && (
          <div className="space-y-3">
            <label className="text-sm font-medium">Presenter</label>
            <div className="border-editorial-rule inline-flex rounded-md border p-0.5 text-sm">
              {(['preset', 'generate', 'upload'] as SourceMode[]).map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded px-3 py-1.5 transition ${
                    mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {MODE_LABELS[m]}
                </button>
              ))}
            </div>

            {mode === 'preset' ? (
              <div className="space-y-3">
                {(['front', 'side'] as const).map(angle => {
                  const group = presets.filter(p => p.angle === angle)
                  if (group.length === 0) return null
                  return (
                    <div key={angle} className="space-y-2">
                      <label className="text-sm font-medium">{angle === 'front' ? 'Front-facing' : 'Side angle'}</label>
                      <div className="grid grid-cols-4 gap-2">
                        {group.map(p => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setPresetId(p.id)}
                            className={`overflow-hidden rounded-md border transition ${
                              presetId === p.id ? 'border-primary ring-2 ring-primary/30' : 'border-editorial-rule hover:border-foreground/40'
                            }`}
                            title={p.name}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.previewUrl} alt={p.name} className="aspect-[3/4] w-full object-cover" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : mode === 'generate' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="portrait" className="text-sm font-medium">Describe your presenter</label>
                  <button
                    type="button"
                    onClick={handleEnhancePrompt}
                    disabled={isEnhancing || !portraitPrompt.trim()}
                    className="text-primary inline-flex items-center gap-1 text-xs font-medium disabled:opacity-40"
                  >
                    {isEnhancing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                    Enhance
                  </button>
                </div>
                <Textarea
                  id="portrait"
                  value={portraitPrompt}
                  onChange={e => setPortraitPrompt(e.target.value.slice(0, MAX_PORTRAIT_PROMPT_CHARS))}
                  placeholder="e.g. A friendly woman in her 30s, professional, warm smile"
                  rows={3}
                />
                <div className="space-y-2.5 pt-1">
                  <div>
                    <p className="text-muted-foreground mb-1.5 text-xs font-medium">Framing</p>
                    <div className="flex flex-wrap gap-1.5">
                      {AVATAR_FRAMING_OPTIONS.map(o => (
                        <SceneChip key={o.id} opt={o} active={framing === o.id} onClick={() => setFraming(o.id)} />
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="text-muted-foreground mb-1.5 text-xs font-medium">Lighting</p>
                    <div className="flex flex-wrap gap-1.5">
                      {AVATAR_LIGHTING_OPTIONS.map(o => (
                        <SceneChip key={o.id} opt={o} active={lighting === o.id} onClick={() => setLighting(o.id)} />
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="text-muted-foreground mb-1.5 text-xs font-medium">Scene (optional)</p>
                    <div className="flex flex-wrap gap-1.5">
                      {AVATAR_PROP_OPTIONS.map(o => (
                        <SceneChip key={o.id} opt={o} active={sceneProps.includes(o.id)} onClick={() => toggleProp(o.id)} />
                      ))}
                    </div>
                  </div>
                </div>
                <Button variant="outline" onClick={handleGeneratePortrait} disabled={isGenPortrait || !portraitPrompt.trim()} className="w-full">
                  {isGenPortrait ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating presenter…</> : 'Generate presenter'}
                </Button>
                {generatedPortraitUrl && (
                  <div className="border-editorial-rule overflow-hidden rounded-md border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={generatedPortraitUrl} alt="Generated presenter" className="aspect-[9/16] w-full object-cover" />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <label className="text-sm font-medium">Your photo</label>
                <p className="text-muted-foreground text-xs">
                  A clear, front-facing portrait works best. We’ll resize it for you.
                </p>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) handlePickPhoto(f)
                  }}
                />
                <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={isUploading} className="w-full">
                  {isUploading
                    ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Uploading…</>
                    : <><Upload className="mr-2 h-4 w-4" /> {uploadedPhotoUrl ? 'Choose a different photo' : 'Choose photo'}</>}
                </Button>
                {uploadedPhotoUrl && (
                  <>
                    <div className="border-editorial-rule overflow-hidden rounded-md border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={uploadedPhotoUrl} alt="Uploaded photo" className="aspect-[9/16] w-full object-cover" />
                    </div>
                    <label className="text-muted-foreground flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={e => setConsent(e.target.checked)}
                        className="mt-0.5 shrink-0"
                      />
                      <span>I confirm I have the right to use this photo and consent to creating a presenter from it.</span>
                    </label>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="voice" className="text-sm font-medium">Voice</label>
          <select
            id="voice"
            value={voiceSlug}
            onChange={e => setVoiceSlug(e.target.value)}
            className="border-editorial-rule w-full rounded-md border bg-background px-3 py-2 text-sm"
          >
            {voices.length === 0 && <option value="">No voices available</option>}
            {voices.map(v => <option key={v.slug} value={v.slug}>{v.name}</option>)}
          </select>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="script" className="text-sm font-medium">Idea or script</label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handlePlan}
                disabled={planning || !script.trim()}
                className="text-primary inline-flex items-center gap-1 text-xs font-medium disabled:opacity-40"
              >
                {planning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                Plan
              </button>
              <span className="text-muted-foreground text-xs">{script.length}/{MAX_INPUT_CHARS}</span>
            </div>
          </div>
          <Textarea
            id="script"
            value={script}
            onChange={e => {
              setScript(e.target.value.slice(0, MAX_INPUT_CHARS))
              // Hand-editing the script drops any approved brief plan — the spec no longer matches.
              if (approvedSpec) setApprovedSpec(null)
            }}
            placeholder="Describe your ad in a sentence — or paste a full script or brief."
            rows={6}
          />
          {approvedSpec && (
            <p className="text-primary text-xs">
              <Sparkles className="mr-1 inline h-3 w-3" />
              Using your reviewed plan ({approvedSpec.segments.length} segments) — generate to render it.
            </p>
          )}
          {wasExpanded && (
            <p className="text-muted-foreground text-xs">
              <Sparkles className="mr-1 inline h-3 w-3" />
              Drafted from your idea — review and edit before generating.
            </p>
          )}
          {mismatchWarning && (
            <p className="text-xs text-amber-700">
              {mismatchWarning} This is just a heads-up — your script is used as-is.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <label htmlFor="music" className="text-sm font-medium">Music</label>
          <select
            id="music"
            value={musicTrackId}
            onChange={e => setMusicTrackId(e.target.value)}
            className="border-editorial-rule w-full rounded-md border bg-background px-3 py-2 text-sm"
          >
            <option value="">No music</option>
            {MUSIC_TRACKS.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>

        <Button onClick={handleSubmit} disabled={!canSubmit} className="w-full">
          {submitting ? 'Starting…' : 'Generate reel'}
        </Button>
        </>)}
      </div>

      {/* Right: history */}
      <div className="flex-1 overflow-y-auto">
        <ReelHistoryList reels={reels} progress={progress} pollJob={pollJob} />
      </div>

      {/* Brief plan review (R7) — opens when a pasted brief is parsed into a ReelSpec. */}
      <ReelPlanReview
        spec={briefReview}
        reelFormat={format}
        onCancel={() => setBriefReview(null)}
        onApprove={(spec, planScript) => {
          setApprovedSpec(spec)
          setScript(planScript.slice(0, MAX_INPUT_CHARS))
          setWasExpanded(false)
          setBriefReview(null)
          toast.success('Plan approved — generate when you’re ready')
        }}
      />
    </div>
  )
}

function StatusBadge({ status }: { status: ReelStatus }) {
  const map: Record<ReelStatus, string> = {
    deriving: 'bg-amber-100 text-amber-800',
    generating_assets: 'bg-amber-100 text-amber-800',
    awaiting_review: 'bg-blue-100 text-blue-800',
    ready: 'bg-emerald-100 text-emerald-800',
    failed: 'bg-red-100 text-red-800',
  }
  const label = status === 'generating_assets' ? 'generating' : status === 'awaiting_review' ? 'review' : status
  return <span className={`rounded px-2 py-0.5 text-xs capitalize ${map[status] ?? ''}`}>{label}</span>
}

function ReelHistoryList({ reels, progress, pollJob }: { reels: ReelRow[]; progress: Record<string, ReelProgress>; pollJob: (id: string) => void }) {
  if (reels.length === 0) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center text-sm">
        Your reels will appear here.
      </div>
    )
  }
  return (
    <div className="space-y-3">
      {reels.map(r => {
        const p = progress[r.id]
        const inProgress = IN_PROGRESS.includes(r.status)
        return (
          <div key={r.id} className="border-editorial-rule space-y-2 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StatusBadge status={r.status} />
                <span className="text-muted-foreground text-xs">
                  {r.reel_format === 'ugc_ad' ? 'UGC Ad' : r.reel_format === 'faceless' ? 'Faceless' : 'Paper Explainer'}
                </span>
              </div>
              {r.reel_format === 'paper_explainer' ? (
                r.status === 'awaiting_review' ? <PaperContactSheet reelId={r.id} onApproved={() => pollJob(r.id)} />
                : r.status === 'ready' ? <PaperReviewPanel reelId={r.id} />
                : null
              ) : (
                (r.status === 'ready' || r.status === 'generating_assets') && (
                  <ReelReviewPanel reelId={r.id} reelFormat={r.reel_format} status={r.status} />
                )
              )}
            </div>
            <p className="text-muted-foreground line-clamp-2 text-xs">{r.script}</p>
            {inProgress && p && (
              <p className="text-muted-foreground text-xs">
                {p.presenterReady ? '✓' : '…'} {r.reel_format === 'ugc_ad' ? 'Presenter' : 'Voiceover'}
                {p.brollTotal > 0 && <> · b-roll {p.brollReady}/{p.brollTotal}</>}
              </p>
            )}
            {inProgress && !p && (
              <p className="text-muted-foreground animate-pulse text-xs">Generating…</p>
            )}
            {r.status === 'failed' && r.error_message && (
              <p className="text-xs text-red-700">{r.error_message}</p>
            )}
          </div>
        )
      })}
    </div>
  )
}
