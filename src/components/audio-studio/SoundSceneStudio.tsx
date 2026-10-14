'use client'

import { CircleHelp, ImagePlus, Plus, X } from 'lucide-react'
import Image from 'next/image'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { formatUsageDollars, SOUND_SCENE_CENTS_PER_SECOND } from '@/lib/usage/prices'
import { AUDIO_SCENE_DURATION, AUDIO_SCENE_MAX_PROMPT_CHARS, AUDIO_SCENE_MAX_REFERENCE_BYTES, AUDIO_SCENE_MODEL, calculateAudioSceneCredits, type PublicAudioScene, type AudioSceneSourceMode, type AudioSceneOutputConfig } from '@/lib/ai/audio-scene-model'
import type { SoundSceneStudioSlotProps } from './AudioStudio'
import { AudioModeSwitcher } from './AudioModeSwitcher'
import { SoundScenePromptEditor, type SoundScenePromptDraft, type SoundScenePromptInitialDraft } from './SoundScenePromptEditor'
import { SoundSceneHistoryList } from './SoundSceneHistoryList'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { MediaDetailDialog } from '@/components/media-library/MediaDetailDialog'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { InspirationVariationSheet, type InspirationVariation } from '@/components/dashboard/InspirationVariationSheet'
import { inspirationCatalog, type AudioInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { StudioShell } from '@/components/shell/studio-shell'
import { StageGrid, StageHeader, StagePanel, SAVED_GRID_CLASS, type StageTab } from '@/components/creation/stage-header'
import { StarterRow, StudioEmptyState } from '@/components/creation/studio-empty-state'
import { GenerateButton } from '@/components/creation/generate-button'
import { SliderRow } from '@/components/creation/slider-row'
import { Segmented } from '@/components/creation/segmented'
import { SavedAudioCard } from '@/components/creation/saved-audio-card'
import { SoundCard } from '@/components/creation/audio-cards'
import { a47Button } from '@/components/creation/button-types'
import { useBlobDownload } from '@/components/creation/use-blob-download'
import { AudioModeSegmented } from './AudioModeSegmented'
import { GallerySkeleton, StreamedGallery, mergeGalleryRows } from '@/components/creation/streamed-gallery'

const audioInspirations = inspirationCatalog.filter((item): item is AudioInspirationItem => item.type === 'audio')

const isPending = (scene: PublicAudioScene) => ['queued', 'generating', 'indeterminate'].includes(scene.status) || (scene.status === 'failed' && !scene.creditsRefunded)
const tuningFields = [
  { key: 'speechRate', label: 'Speech rate (%)', min: -50, max: 100, unit: '%', description: 'Adjust how fast speech sounds. 0 keeps its natural pace.' },
  { key: 'loudness', label: 'Loudness (%)', min: -50, max: 100, unit: '%', description: 'Adjust volume. 0 keeps the natural level.' },
  { key: 'pitch', label: 'Pitch (semitones)', min: -12, max: 12, unit: ' semitones', description: 'Raise or lower the voice. 0 keeps its natural pitch.' },
] as const

function draftFromPrompt(prompt: string): SoundScenePromptInitialDraft {
  const parts = prompt ? [{ type: 'text' as const, text: prompt }] : []
  return { parts, references: [], text: prompt, referenceLabels: {} }
}

export function SoundSceneStudio({ active, mode, onModeChange, feature, initialGenerations, galleryPromise, availableModes, initialRecreation, onRecreate, newDirection = false }: SoundSceneStudioSlotProps) {
  const { balance, refresh } = useCreditBalance()
  const [sourceMode, setSourceMode] = useState<AudioSceneSourceMode>('text')
  const [draft, setDraft] = useState<SoundScenePromptDraft>({ parts: [], references: [], text: '', hasInvalidTiming: false })
  const [initialDraft, setInitialDraft] = useState<SoundScenePromptInitialDraft | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const prefillConsumed = useRef(false)
  const [imagePrompt, setImagePrompt] = useState('')
  const [imageAsset, setImageAsset] = useState<{ id: string; displayName: string; previewUrl: string } | null>(null)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [isDraggingImage, setIsDraggingImage] = useState(false)
  const imageController = useRef<AbortController | null>(null)
  const imagePreviewUrl = useRef<string | null>(null)
  const [duration, setDuration] = useState(30)
  const [config, setConfig] = useState<AudioSceneOutputConfig>({ speechRate: 0, loudness: 0, pitch: 0, format: 'mp3', sampleRate: 44100 })
  const [generations, setGenerations] = useState(initialGenerations)
  const generationsRef = useRef(initialGenerations)
  generationsRef.current = generations
  const [galleryReady, setGalleryReady] = useState(!galleryPromise)
  const [holdCreations, setHoldCreations] = useState(Boolean(galleryPromise))
  useEffect(() => {
    setHoldCreations(false)
  }, [])
  // The new look opens on Creations even when empty: its empty state is the intro + starter sounds (AU07).
  // While the gallery is still loading, stay on Creations so the skeleton is the visible panel.
  const [libraryTab, setLibraryTab] = useState<'creations' | 'inspirations'>(
    galleryPromise ? 'creations' : (initialGenerations.length || newDirection ? 'creations' : 'inspirations'),
  )
  const hydrateScenes = useCallback((rows: PublicAudioScene[]) => {
    const merged = mergeGalleryRows(generationsRef.current, rows)
    generationsRef.current = merged
    setGenerations(merged)
    if (rows.length === 0 && !newDirection) setLibraryTab('inspirations')
    setGalleryReady(true)
  }, [newDirection])
  const [selectedInspiration, setSelectedInspiration] = useState<AudioInspirationItem | null>(null)
  const [inspirationNotice, setInspirationNotice] = useState('')
  const libraryRef = useRef<HTMLElement>(null)
  const creationControlsRef = useRef<HTMLElement>(null)
  const [openSceneId, setOpenSceneId] = useState<string | null>(null)
  const [sceneMetadata, setSceneMetadata] = useState<Record<string, { title?: string; isFavorite?: boolean }>>({})
  const generationRef = useRef(generations)
  generationRef.current = generations
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  const [submitting, setSubmitting] = useState(false)
  const submissionLock = useRef(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(true)
  const [expiredScenes, setExpiredScenes] = useState<Record<string, boolean>>({})
  const { download: downloadScene, busyKeys: downloadingKeys } = useBlobDownload()
  const pollStarted = useRef(new Map<string, number>())
  const pollAttempts = useRef(new Map<string, number>())
  const pendingIds = generations.filter(isPending).map(scene => scene.id).join(',')
  const validDuration = Number.isInteger(duration) && duration >= 5 && duration <= 120
  const validConfig = tuningFields.every(field => Number.isInteger(config[field.key]) && config[field.key] >= field.min && config[field.key] <= field.max)
  const cost = validDuration ? calculateAudioSceneCredits(duration) : null
  const promptText = sourceMode === 'text' ? draft.text : imagePrompt
  const promptParts = sourceMode === 'text' ? draft.parts : [{ type: 'text' as const, text: imagePrompt }]
  const references = sourceMode === 'text' ? draft.references : []
  // The API includes its duration instruction inside the provider's character budget.
  const providerLength = promptParts.map(part => part.type === 'text' ? part.text : part.type === 'reference' ? '@Audio1' : `[${(part.startMilliseconds / 1000).toFixed(1)}s:${(part.endMilliseconds / 1000).toFixed(1)}s]`).join('').length + `\nTarget duration: ${duration} seconds.`.length
  const overLimit = promptText.length > AUDIO_SCENE_MAX_PROMPT_CHARS || providerLength > AUDIO_SCENE_MAX_PROMPT_CHARS
  const checking = generations.some(scene => scene.status === 'indeterminate')
  const validTiming = !draft.hasInvalidTiming && promptParts.filter(part => part.type === 'timing').every(part => feature.timing && part.startMilliseconds >= 0 && part.endMilliseconds > part.startMilliseconds && part.endMilliseconds <= duration * 1000 && part.startMilliseconds % 100 === 0 && part.endMilliseconds % 100 === 0)
  const validPrompt = !!promptText.trim() && !overLimit && validTiming && !/@Audio\d/i.test(promptParts.filter(part => part.type === 'text').map(part => part.text).join(''))
  const canGenerate = active && validPrompt && validConfig && cost !== null && balance !== null && balance >= cost && !submitting && !checking && !uploadingImage && (sourceMode === 'text' || (feature.imageMode && !!imageAsset))

  useEffect(() => {
    if (!active || prefillConsumed.current) return
    prefillConsumed.current = true
    if (initialRecreation) return
    const prefill = consumeCreationPrefill('sound-scene')
    const prompt = prefill?.prompt ?? ''
    const parts = prefill?.promptParts ?? (prompt ? [{ type: 'text' as const, text: prompt }] : [])
    const references = prefill?.references ?? []
    setInitialDraft({ parts, references, text: prompt, referenceLabels: prefill?.referenceLabels ?? {} })
    setDraft({ parts, references, text: prompt })
    if (prefill?.durationSeconds) setDuration(prefill.durationSeconds)
  }, [active, initialRecreation])

  const restoredScene = useRef<typeof initialRecreation>(undefined)
  useEffect(() => {
    if (!active || !initialRecreation || restoredScene.current === initialRecreation) return
    restoredScene.current = initialRecreation
    const item = initialRecreation
    if ((item.sourceMode === 'image' && !feature.imageMode) || (item.promptParts.some(part => part.type === 'timing') && !feature.timing)) {
      setError('The original image or timing settings are unavailable in this studio.')
      return
    }
    const next = { parts: item.promptParts, references: item.references, text: item.prompt, referenceLabels: item.referenceLabels }
    setSourceMode(item.sourceMode)
    setInitialDraft(next)
    setDraft(next)
    setEditorKey(key => key + 1)
    setImagePrompt(item.sourceMode === 'image' ? item.prompt : '')
    setImageAsset(item.imageAsset)
    setDuration(item.durationSeconds)
    setConfig(item.config)
    setOpenSceneId(null)
    setError('')
  }, [active, initialRecreation, feature.imageMode, feature.timing])

  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden')
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      imageController.current?.abort()
      if (imagePreviewUrl.current) URL.revokeObjectURL(imagePreviewUrl.current)
    }
  }, [])

  useEffect(() => {
    if (!active || !visible || submitting || !pendingIds) return
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), 5 * 60_000)
    let timer: ReturnType<typeof setTimeout>
    const ids = pendingIds.split(',')
    const tick = async () => {
      const pending = generationRef.current.filter(scene => ids.includes(scene.id) && isPending(scene)).filter(scene => {
        if (!pollStarted.current.has(scene.id)) pollStarted.current.set(scene.id, Date.now())
        return Date.now() - pollStarted.current.get(scene.id)! < 5 * 60_000
      })
      if (!pending.length || controller.signal.aborted) return
      await Promise.all(pending.map(async scene => {
        pollAttempts.current.set(scene.id, (pollAttempts.current.get(scene.id) ?? 0) + 1)
        try {
          const response = await fetch(`/api/audio-scenes/${scene.id}`, { cache: 'no-store', signal: controller.signal })
          if (!response.ok) return
          const data = await response.json() as { generation: PublicAudioScene }
          if (controller.signal.aborted || data.generation.id !== scene.id) return
          setGenerations(current => current.map(row => row.id === scene.id ? data.generation : row))
          if (!isPending(data.generation)) void refreshRef.current()
        } catch { /* Keep the persisted status until an observation succeeds. */ }
      }))
      if (!controller.signal.aborted) {
        const attempts = Math.max(...pending.map(scene => pollAttempts.current.get(scene.id) ?? 1))
        timer = setTimeout(() => void tick(), Math.min(30_000, 2000 * 2 ** Math.min(attempts, 4)))
      }
    }
    timer = setTimeout(() => void tick(), 2000)
    return () => { controller.abort(); clearTimeout(timer); clearTimeout(deadline) }
  }, [active, visible, submitting, pendingIds])

  const generate = async () => {
    if (!canGenerate || submissionLock.current || cost === null) return
    submissionLock.current = true
    setSubmitting(true); setError('')
    const generationId = crypto.randomUUID()
    const optimistic: PublicAudioScene = { id: generationId, status: 'queued', prompt: promptText, requestedDurationSeconds: duration, outputDurationSeconds: null,
      creditsCharged: cost, creditsRefunded: false, sourceMode, model: AUDIO_SCENE_MODEL, createdAt: new Date().toISOString(), completedAt: null, outputUrl: null, errorMessage: null }
    setGenerations(current => [optimistic, ...current])
    setLibraryTab('creations')
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 30_000)
    try {
      const response = await fetch('/api/audio-scenes', { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        generationId, sourceMode, promptParts, references, imageAssetId: sourceMode === 'image' ? imageAsset!.id : null, requestedDurationSeconds: duration,
        config,
      }) })
      if (!response.ok && response.status < 500) {
        setGenerations(current => current.filter(scene => scene.id !== generationId))
        setError(response.status === 402 ? 'Not enough usage left. Your usage has been refreshed.' : 'Could not submit this scene. Check your prompt and references.')
        return
      }
      if (!response.ok) throw new Error()
      const data = await response.json() as { generation: PublicAudioScene }
      if (!data.generation?.id) throw new Error()
      setGenerations(current => current.map(scene => scene.id === generationId ? data.generation : scene))
    } catch {
      setGenerations(current => current.map(scene => scene.id === generationId ? { ...scene, status: 'indeterminate' } : scene))
    } finally {
      clearTimeout(timeout)
      void refreshRef.current()
      setSubmitting(false); submissionLock.current = false
    }
  }

  const uploadImage = async (file: File | undefined) => {
    if (!file || !feature.imageMode) return
    if (file.size > AUDIO_SCENE_MAX_REFERENCE_BYTES) { setError('Images must be no larger than 10 MB.'); return }
    imageController.current?.abort()
    if (imagePreviewUrl.current) {
      URL.revokeObjectURL(imagePreviewUrl.current)
      imagePreviewUrl.current = null
    }
    const controller = new AbortController()
    imageController.current = controller
    setUploadingImage(true); setImageAsset(null); setError('')
    const form = new FormData(); form.set('file', file)
    try {
      const response = await fetch('/api/audio-scenes/assets', { method: 'POST', body: form, signal: controller.signal })
      if (!response.ok) throw new Error()
      const data = await response.json() as { asset: { id: string; displayName: string } }
      if (!controller.signal.aborted) {
        const previewUrl = URL.createObjectURL(file)
        imagePreviewUrl.current = previewUrl
        setImageAsset({ ...data.asset, previewUrl })
      }
    } catch { if (!controller.signal.aborted) setError('Could not upload the image. Choose a PNG, JPEG, or WebP file.') }
    finally { if (!controller.signal.aborted) setUploadingImage(false) }
  }
  const removeImage = () => {
    imageController.current?.abort()
    if (imagePreviewUrl.current) URL.revokeObjectURL(imagePreviewUrl.current)
    imagePreviewUrl.current = null
    setImageAsset(null)
    setUploadingImage(false)
    setError('')
  }
  const deleteGeneration = async (id: string) => {
    if (deletingId) return
    setDeletingId(id); setError('')
    try {
      const response = await fetch(`/api/audio-scenes/${id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error()
      setGenerations(current => current.filter(scene => scene.id !== id)); setOpenSceneId(current => current === id ? null : current)
    } catch { setError('Could not delete this sound scene. Please try again.') }
    finally { setDeletingId(null) }
  }

  const mediaItems: MediaLibraryItem[] = generations.map(scene => ({
    key: `voice:sound-scene:${scene.id}`, id: scene.id, type: 'voice', title: sceneMetadata[scene.id]?.title ?? scene.prompt,
    createdAt: scene.createdAt, status: scene.status, refunded: scene.creditsRefunded,
    isFavorite: sceneMetadata[scene.id]?.isFavorite ?? false, mediaUrl: scene.outputUrl,
    durationSeconds: scene.outputDurationSeconds, requestedDurationSeconds: scene.requestedDurationSeconds,
    creditsCharged: scene.creditsCharged, prompt: scene.prompt, model: scene.model, provider: 'byteplus',
    modelLabel: 'Seed Audio 1.0', audioSourceKind: 'sound-scene', errorMessage: scene.errorMessage,
  }))
  const openItem = mediaItems.find(item => item.id === openSceneId) ?? null
  const updateMetadata = async (item: MediaLibraryItem, update: { title?: string; isFavorite?: boolean }) => {
    const response = await fetch(`/api/media-library/voice/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite, audioSourceKind: 'sound-scene' }) })
    const body = await response.json().catch(() => ({})) as { error?: string; metadata?: { displayName?: string; isFavorite?: boolean } }
    if (!response.ok) throw new Error(body.error ?? 'Could not save creation details.')
    setSceneMetadata(current => ({ ...current, [item.id]: { title: body.metadata?.displayName ?? update.title ?? current[item.id]?.title, isFavorite: body.metadata?.isFavorite ?? update.isFavorite ?? current[item.id]?.isFavorite } }))
  }

  const hasCurrentDraft = () => Boolean(draft.text.trim() || imagePrompt.trim() || imageAsset)
  const confirmDraftReplacement = () => !hasCurrentDraft() || window.confirm('Replace your current sound scene draft?')
  const showEditor = () => creationControlsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  const startFromScratch = () => {
    if (!confirmDraftReplacement()) return
    const empty = draftFromPrompt('')
    setSourceMode('text')
    setInitialDraft(empty)
    setDraft(empty)
    setEditorKey(key => key + 1)
    setImagePrompt('')
    removeImage()
    setInspirationNotice('')
    setSelectedInspiration(null)
    showEditor()
  }
  const useInspiration = (variation: InspirationVariation) => {
    if (variation.mode !== 'sound-scene' || !confirmDraftReplacement()) return
    const parts = feature.timing ? variation.promptParts : variation.promptParts.filter(part => part.type !== 'timing')
    const prompt = feature.timing ? variation.prompt : parts.map(part => part.type === 'text' ? part.text : part.type === 'reference' ? `@${variation.referenceLabels[part.referenceKey] ?? 'Audio'}` : '').join('')
    const next: SoundScenePromptInitialDraft = { parts, references: variation.references, text: prompt, referenceLabels: variation.referenceLabels }
    setSourceMode('text')
    setInitialDraft(next)
    setDraft(next)
    setEditorKey(key => key + 1)
    setDuration(variation.durationSeconds)
    setInspirationNotice(feature.timing ? '' : 'Timing cues were removed because timing is not available here.')
    setSelectedInspiration(null)
    showEditor()
  }

  const createFromItem = (item: MediaLibraryItem) => {
    const next = draftFromPrompt(item.prompt ?? '')
    setSourceMode('text')
    setInitialDraft(next)
    setDraft(next)
    setEditorKey(key => key + 1)
    setInspirationNotice('')
    setOpenSceneId(null)
  }

  const sceneGallery = (gallery: ReactNode) => (
    galleryPromise ? (
      <StreamedGallery
        promise={galleryPromise}
        onReady={hydrateScenes}
        fallback={<GallerySkeleton label="Loading sound scenes" />}
      >
        {galleryReady && !holdCreations ? gallery : <GallerySkeleton label="Loading sound scenes" />}
      </StreamedGallery>
    ) : gallery
  )

  if (newDirection) {
    const creditsLabel = cost === null ? '—' : formatUsageDollars(cost)
    const generateState = submitting ? 'loading' : canGenerate ? 'default' : 'disabled'
    const stageTab: StageTab = libraryTab === 'inspirations' ? 'templates' : 'creations'
    const panel = <>
      {availableModes && availableModes.length > 1 && <AudioModeSegmented mode={mode} onChange={onModeChange} availableModes={availableModes} />}
      <div className="flex flex-col gap-1 rounded-control bg-muted px-4 py-3">
        <span className="type-caption text-muted-foreground">Model</span>
        <span className="type-label-md text-foreground">Seed Audio 1.0</span>
      </div>
      {feature.imageMode && <Segmented label="Scene source" options={[{ value: 'text', label: 'Text' }, { value: 'image', label: 'Image' }] as const} value={sourceMode} onChange={setSourceMode} />}
      {inspirationNotice && <p role="status" className="type-body-sm text-muted-foreground">{inspirationNotice}</p>}
      <div hidden={sourceMode !== 'text'} className="flex flex-col gap-2">
        {initialDraft !== null && <SoundScenePromptEditor key={editorKey} initialDraft={initialDraft} active={active && sourceMode === 'text'} timingEnabled={feature.timing} onChange={setDraft} appearance="new-direction" />}
        <p className="type-caption text-muted-foreground">Describe the voices, ambience, music and sound effects. Type @ to add up to three audio references{feature.timing ? ', or / to add timing' : ''}.</p>
      </div>
      {sourceMode === 'image' && <div className="flex flex-col gap-3">
        {imageAsset && <div className="flex items-center gap-3 rounded-control bg-muted p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageAsset.previewUrl} alt={`Uploaded image: ${imageAsset.displayName}`} className="size-14 rounded-control object-cover" />
          <p className="type-body-sm min-w-0 flex-1 truncate text-foreground">{imageAsset.displayName}</p>
          <button type="button" onClick={removeImage} aria-label="Remove image" className="a47-press-icon flex size-9 shrink-0 items-center justify-center rounded-pill bg-card text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>}
        <label
          className={`flex cursor-pointer flex-col items-center gap-1 rounded-control border border-dashed px-4 py-5 text-center ${isDraggingImage ? 'border-primary bg-accent' : 'border-input hover-fine:bg-muted'} ${uploadingImage ? 'pointer-events-none opacity-60' : ''}`}
          onDragOver={event => { event.preventDefault(); setIsDraggingImage(true) }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingImage(false) }}
          onDrop={event => { event.preventDefault(); setIsDraggingImage(false); void uploadImage(event.dataTransfer.files[0]) }}
        >
          <input aria-label="Upload image" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void uploadImage(event.target.files?.[0]); event.target.value = '' }} className="sr-only" />
          {uploadingImage ? <span role="status" className="type-body-sm text-muted-foreground">Uploading image…</span> : <>
            <ImagePlus className="size-5 text-muted-foreground" aria-hidden="true" />
            <span className="type-body-sm text-foreground">{isDraggingImage ? 'Drop image here' : 'Click or drag an image here'}</span>
            <span className="type-caption text-muted-foreground">PNG, JPEG or WebP · up to 10 MB</span>
          </>}
        </label>
        <label className="type-label-md flex flex-col gap-2 text-foreground">Describe the image sound
          <textarea value={imagePrompt} onChange={event => setImagePrompt(event.target.value)} rows={5} className="type-body-md block w-full resize-y rounded-control bg-muted p-3 text-foreground placeholder:text-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
      </div>}
      <p data-testid="scene-character-count" className={`type-caption -mt-3 text-right ${overLimit ? 'text-destructive' : 'text-muted-foreground'}`}>{promptText.length.toLocaleString()} / 3,000 characters</p>
      {overLimit && <p role="alert" className="type-body-sm text-destructive">Shorten your scene to fit 3,000 characters, including references and the duration instruction.</p>}
      <SliderRow label="Length" min={5} max={120} step={5} value={duration} onChange={setDuration}
        valueLabel={validDuration ? `${duration} s` : '—'} valueText={validDuration ? `${duration} seconds` : 'Not set'} />
      {!validDuration && <p role="alert" className="type-body-sm text-destructive">Choose a whole number from 5 to 120 seconds.</p>}
      <details className="group">
        <summary className="type-label-md flex h-11 cursor-pointer list-none items-center justify-between rounded-control text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          More settings<Plus aria-hidden="true" className="size-[18px] transition-transform group-open:rotate-45 motion-reduce:transition-none" strokeWidth={1.75} />
        </summary>
        <div className="flex flex-col gap-4 pt-2">
          <label className="type-body-sm flex items-center justify-between gap-3 text-foreground">Exact length (seconds)
            <input type="number" min={5} max={120} step={1} value={Number.isNaN(duration) ? '' : duration} onChange={event => setDuration(event.target.value === '' ? NaN : Number(event.target.value))} className="type-body-sm h-10 w-24 rounded-control border border-input bg-card px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
          <p className="type-caption text-muted-foreground">For dialogue, allow about 2.5 spoken words a second, plus pauses. Each second costs {formatUsageDollars(SOUND_SCENE_CENTS_PER_SECOND)} of usage.</p>
          <p className="type-caption text-muted-foreground">Output: MP3 audio.</p>
          {tuningFields.map(field => <label key={field.key} className="type-body-sm flex items-center justify-between gap-3 text-foreground">
            <span>{field.label}<span className="type-caption block text-muted-foreground">{field.description}</span></span>
            <input id={`scene-${field.key}`} type="number" min={field.min} max={field.max} step={1} value={Number.isNaN(config[field.key]) ? '' : config[field.key]}
              onChange={event => setConfig(current => ({ ...current, [field.key]: event.target.value === '' ? NaN : Number(event.target.value) }))}
              className="type-body-sm h-10 w-24 shrink-0 rounded-control border border-input bg-card px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>)}
        </div>
      </details>
      {!validConfig && <p role="alert" className="type-body-sm text-destructive">Use whole numbers: speech rate and loudness from −50 to 100, and pitch from −12 to 12.</p>}
      {error && <p role="alert" className="type-body-sm text-destructive">{error}</p>}
      <div className="flex flex-col gap-2">
        <GenerateButton state={generateState} credits={creditsLabel} label="Generate sound scene" onClick={() => void generate()} />
        <UsageCostHint cents={cost} className="type-caption" />
        {balance !== null && cost !== null && balance < cost && <p className="type-body-sm text-muted-foreground">This needs {formatUsageDollars(cost)} of usage. You have {formatUsageDollars(balance)} left.</p>}
        {balance === null && <p className="type-body-sm text-muted-foreground">Checking your usage…</p>}
      </div>
    </>
    const starterSounds = audioInspirations.slice(0, 3)
    const soundCards = (items: AudioInspirationItem[]) => items.map(item => <SoundCard key={item.id} title={item.title} coverSrc={item.posterSrc} onOpen={() => setSelectedInspiration(item)} />)
    const stage = sceneGallery(<Tabs value={stageTab} onValueChange={value => setLibraryTab(value === 'templates' ? 'inspirations' : 'creations')} className="flex min-h-0 flex-1 flex-col">
      <StageHeader tab={stageTab} count={generations.length} noun="sound scene" templatesLabel="Inspirations" />
      <StagePanel value="creations">
        {generations.length === 0 ? <StudioEmptyState
          studio="audio"
          title="Audio Studio"
          subtitle="Start with a sound. Pick a scene, or describe your own."
          action={<Button type="button" className={a47Button({ type: 'outlinePill' })} onClick={() => setLibraryTab('inspirations')}>Browse all sounds</Button>}
        >
          <StarterRow label="Starter sounds">{soundCards(starterSounds)}</StarterRow>
        </StudioEmptyState> : <ul role="list" aria-label="Sound scene library" className={SAVED_GRID_CLASS}>
          {generations.map(scene => {
            const working = ['queued', 'generating', 'indeterminate'].includes(scene.status)
            const deletable = scene.status === 'completed' || (scene.status === 'failed' && scene.creditsRefunded)
            const title = sceneMetadata[scene.id]?.title
            const expired = scene.status === 'completed' && (!scene.outputUrl || expiredScenes[scene.id])
            const key = `voice:sound-scene:${scene.id}`
            return <li key={scene.id}><SavedAudioCard
              onRecreate={onRecreate && scene.status === 'failed' ? () => onRecreate(scene.id) : undefined}
              mediaKey={key}
              title={title ?? scene.prompt}
              description={title ? scene.prompt : null}
              meta={`${scene.outputDurationSeconds ? `${Math.round(scene.outputDurationSeconds)} s` : `${scene.requestedDurationSeconds} s requested`} · MP3 · ${formatUsageDollars(scene.creditsCharged)} · ${new Date(scene.createdAt).toLocaleString()}`}
              openLabel={`Open sound scene: ${scene.prompt}`}
              onOpen={() => setOpenSceneId(scene.id)}
              state={scene.status === 'completed' ? 'ready' : scene.status === 'failed' ? 'failed' : 'working'}
              statusLabel={scene.status === 'queued' ? 'Queued' : scene.status === 'indeterminate' ? 'Checking generation' : 'Generating…'}
              note={scene.status === 'indeterminate'
                ? 'We’re checking whether your audio finished. Your request is saved. Check back later; do not submit it again.'
                : scene.status === 'failed'
                  ? `${scene.errorMessage ?? 'Audio generation failed.'} ${scene.creditsRefunded ? `${formatUsageDollars(scene.creditsCharged)} returned.` : 'Your refund is being checked.'}`
                  : expired ? 'This playback link has expired. Refresh the page to get a fresh one.' : null}
              audioUrl={scene.status === 'completed' && active && !expiredScenes[scene.id] ? scene.outputUrl : null}
              active={active}
              durationHint={scene.outputDurationSeconds}
              onAudioError={() => setExpiredScenes(value => ({ ...value, [scene.id]: true }))}
              download={scene.status === 'completed' && scene.outputUrl ? {
                label: 'Download MP3', format: 'MP3',
                busy: downloadingKeys.has(key),
                onDownload: () => void downloadScene(key, scene.outputUrl!, `sound-scene-${scene.id.slice(0, 8)}.mp3`),
              } : undefined}
              onDelete={deletable ? () => void deleteGeneration(scene.id) : undefined}
              deleteLabel="Delete sound scene"
              deleting={deletingId === scene.id}
              deleteDisabled={!!deletingId}
            /></li>
          })}
        </ul>}
      </StagePanel>
      <StagePanel value="templates">
        <p className="type-body-sm mb-4 text-stage-muted">Listen to a scene and see the prompt behind it.</p>
        <StageGrid label="Inspirations">{soundCards(audioInspirations)}</StageGrid>
      </StagePanel>
    </Tabs>)
    return <>
      <StudioShell responsive panelLabel="Sound scene creation controls" stageLabel="Sound scene media panel" panel={panel} stage={stage} />
      <MediaDetailDialog appearance="new-direction" open={Boolean(openItem)} item={openItem} items={mediaItems} onRecreate={onRecreate ? item => onRecreate(item.id) : undefined} onOpenChange={open => { if (!open) setOpenSceneId(null) }} onOpenItem={item => setOpenSceneId(item.id)} onUpdate={updateMetadata} onDelete={async item => { await deleteGeneration(item.id) }} onCreate={createFromItem} />
      <InspirationVariationSheet item={selectedInspiration} open={selectedInspiration !== null} onOpenChange={open => { if (!open) setSelectedInspiration(null) }} onCreate={useInspiration} onStartFromScratch={startFromScratch} />
    </>
  }

  return <div className="flex min-h-0 flex-1 flex-col lg:overflow-hidden lg:bg-background lg:px-3 lg:pb-3 lg:pt-1 xl:px-5 xl:pb-5">
    <div className="mx-auto flex min-h-0 w-full max-w-[96rem] flex-1 flex-col gap-4 lg:flex-row lg:gap-5">
    <section ref={creationControlsRef} aria-label="Sound scene creation controls" className="flex w-full flex-col rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)] lg:w-[320px] lg:shrink-0 lg:overflow-hidden xl:w-[360px]">
      <div className="border-b border-border px-5 py-5 sm:px-6"><AudioModeSwitcher mode={mode} onChange={onModeChange} availableModes={availableModes} /></div>
      <div className="space-y-5 p-5 sm:p-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        <div><h1 className="font-display text-xl font-semibold">Create a sound scene</h1><p className="mt-1 text-sm text-muted-foreground">Describe what you want to hear.</p></div>
        <details open className="rounded-xl bg-muted/40 p-3 text-sm text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">Tips</summary>
          <div className="mt-2 space-y-2">
            <p>Describe the voices, ambience, music, and sound effects. Use @ to add up to three audio references{feature.timing ? ', or / to add timing.' : '.'}</p>
            <button type="button" onClick={() => { setLibraryTab('inspirations'); libraryRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }) }} className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Browse examples</button>
          </div>
        </details>
        {inspirationNotice && <p role="status" className="text-sm text-muted-foreground">{inspirationNotice}</p>}
        <div role="group" aria-label="Scene source" className="flex gap-2">
          <button type="button" aria-pressed={sourceMode === 'text'} onClick={() => setSourceMode('text')} className="rounded-lg border border-border px-4 py-2 text-sm aria-pressed:bg-muted">Text</button>
          <button type="button" aria-pressed={sourceMode === 'image'} disabled={!feature.imageMode} onClick={() => setSourceMode('image')} className="rounded-lg border border-border px-4 py-2 text-sm aria-pressed:bg-muted disabled:opacity-40">Image</button>
        </div>
        <div hidden={sourceMode !== 'text'}>{initialDraft !== null && <SoundScenePromptEditor key={editorKey} initialDraft={initialDraft} active={active && sourceMode === 'text'} timingEnabled={feature.timing} onChange={setDraft} />}</div>
        {sourceMode === 'image' && <div className="space-y-3">
          {imageAsset && <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-3">
            {/* A local object URL previews the exact file selected by the user; the submitted asset remains server-owned. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageAsset.previewUrl} alt={`Uploaded image: ${imageAsset.displayName}`} className="h-14 w-14 rounded-lg border border-border object-cover" />
            <p className="min-w-0 flex-1 truncate text-sm text-foreground">{imageAsset.displayName}</p>
            <button type="button" onClick={removeImage} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-background hover:text-destructive" aria-label="Remove image">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>}
          <label
            className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors ${isDraggingImage ? 'border-primary bg-primary/5' : 'border-border/50 hover:border-primary/50'} ${uploadingImage ? 'pointer-events-none opacity-60' : ''}`}
            onDragOver={event => { event.preventDefault(); setIsDraggingImage(true) }}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingImage(false) }}
            onDrop={event => { event.preventDefault(); setIsDraggingImage(false); void uploadImage(event.dataTransfer.files[0]) }}
          >
            <input aria-label="Upload image" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void uploadImage(event.target.files?.[0]); event.target.value = '' }} className="sr-only" />
            {uploadingImage ? <span role="status" className="text-sm text-muted-foreground">Uploading image…</span> : <>
              <ImagePlus className="h-5 w-5 text-muted-foreground/50" aria-hidden="true" />
              <span className="text-sm text-muted-foreground">{isDraggingImage ? 'Drop image here' : 'Click or drag image here'}</span>
            </>}
          </label>
          <p className="text-xs text-muted-foreground/60">PNG, JPEG, or WebP · up to 10 MB</p>
          <label className="block text-sm">Describe the image sound<textarea value={imagePrompt} onChange={event => setImagePrompt(event.target.value)} rows={6} className="mt-2 block w-full resize-y rounded-xl border border-border bg-background p-4" /></label>
        </div>}
        <p data-testid="scene-character-count" className={`text-right text-xs ${overLimit ? 'text-destructive' : 'text-muted-foreground'}`}>{promptText.length.toLocaleString()} / 3,000 characters</p>
        {overLimit && <p role="alert" className="text-sm text-destructive">Shorten your scene to fit 3,000 characters, including references and the duration instruction.</p>}
        <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Duration</legend>
          <div className="flex flex-wrap gap-2">{AUDIO_SCENE_DURATION.presets.map(seconds => <button type="button" key={seconds} aria-pressed={duration === seconds} onClick={() => setDuration(seconds)} className="rounded-lg border border-border px-3 py-2 text-sm aria-pressed:bg-muted">{seconds}s</button>)}</div>
          <label className="flex items-center gap-3 text-sm">Duration (seconds)<input type="number" min={5} max={120} step={1} value={Number.isNaN(duration) ? '' : duration} onChange={event => setDuration(event.target.value === '' ? NaN : Number(event.target.value))} className="w-24 rounded-lg border border-border bg-background p-2" /></label>
          {!validDuration && <p role="alert" className="text-sm text-destructive">Choose a whole number from 5 to 120 seconds.</p>}
        </fieldset>
        <p className="-mt-3 text-xs leading-relaxed text-muted-foreground">For dialogue, estimate about 2.5 spoken words per second, then add pauses. For sound-only scenes, add up the moments and transitions. Choose any whole number from 5–120 seconds; the usage estimate updates below.</p>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer">Advanced settings</summary>
          <p className="mt-2">Output: MP3 audio.</p>
          <TooltipProvider delayDuration={150}>
            <div className="mt-3 space-y-3">{tuningFields.map(field => <div key={field.key} className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <label htmlFor={`scene-${field.key}`}>{field.label}</label>
                <Tooltip>
                  <TooltipTrigger asChild><button type="button" aria-label={`About ${field.label}`} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><CircleHelp className="h-3.5 w-3.5" aria-hidden="true" /></button></TooltipTrigger>
                  <TooltipContent side="right" align="center" className="max-w-56 text-xs"><p>{field.description}</p><p className="mt-1">Allowed: {String(field.min).replace('-', '−')} to {field.max}{field.unit}; whole numbers.</p></TooltipContent>
                </Tooltip>
              </div>
              <input id={`scene-${field.key}`} type="number" min={field.min} max={field.max} step={1} value={Number.isNaN(config[field.key]) ? '' : config[field.key]}
                onChange={event => setConfig(current => ({ ...current, [field.key]: event.target.value === '' ? NaN : Number(event.target.value) }))}
                className="w-24 rounded-lg border border-border bg-background p-2 text-foreground" />
            </div>)}</div>
          </TooltipProvider>
        </details>
        {!validConfig && <p role="alert" className="text-sm text-destructive">Use whole numbers: speech rate and loudness from −50 to 100, and pitch from −12 to 12.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <div className="border-t border-border p-5 sm:p-6">
        <button type="button" disabled={!canGenerate} onClick={() => void generate()} className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground disabled:opacity-50">Generate sound scene · {cost === null ? '—' : formatUsageDollars(cost)}</button>
        <UsageCostHint cents={cost} className="mt-2" />
        {balance !== null && cost !== null && balance < cost && <p className="mt-3 text-sm text-muted-foreground">This needs {formatUsageDollars(cost)} of usage. You have {formatUsageDollars(balance)} left.</p>}
        {balance === null && <p className="mt-3 text-sm text-muted-foreground">Checking your usage…</p>}
      </div>
    </section>
    <section ref={libraryRef} aria-label="Sound scene media panel" className="flex min-h-0 min-w-0 flex-1 flex-col rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)] lg:overflow-hidden">
      <Tabs value={libraryTab} onValueChange={value => setLibraryTab(value as 'creations' | 'inspirations')} className="flex min-h-0 flex-1 flex-col">
        <div className="border-b border-border bg-background px-5 py-4 sm:px-6">
          <TabsList aria-label="Sound scene library views" className="h-auto rounded-full bg-muted p-1">
            <TabsTrigger value="creations" className="rounded-full px-4 py-2 data-[state=active]:border-0 data-[state=active]:shadow-sm">Creations</TabsTrigger>
            <TabsTrigger value="inspirations" className="rounded-full px-4 py-2 data-[state=active]:border-0 data-[state=active]:shadow-sm">Inspirations</TabsTrigger>
          </TabsList>
          <p className="mt-2 text-xs text-muted-foreground">{libraryTab === 'creations' ? `${generations.length} sound scene${generations.length === 1 ? '' : 's'}` : 'Listen to a scene and see the prompt behind it.'}</p>
        </div>
        <TabsContent value="creations" className="mt-0 min-h-0 flex-1 overflow-y-auto bg-background/40 p-4 sm:p-5 sm:px-6">
          {sceneGallery(<SoundSceneHistoryList generations={generations} active={active} onOpen={scene => setOpenSceneId(scene.id)} onDelete={id => void deleteGeneration(id)} deletingId={deletingId} showHeading={false} />)}
        </TabsContent>
        <TabsContent value="inspirations" className="mt-0 min-h-0 flex-1 overflow-y-auto bg-background/40 p-4 sm:p-5 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{audioInspirations.map(item => <button key={item.id} type="button" aria-label={`Explore ${item.title}`} onClick={() => setSelectedInspiration(item)} className="overflow-hidden rounded-xl border border-border bg-card text-left shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Image src={item.posterSrc} alt="" width={item.width} height={item.height} className="aspect-[4/3] w-full object-cover" />
              <span className="block p-4 text-sm font-medium text-foreground">{item.title}</span>
            </button>)}</div>
        </TabsContent>
      </Tabs>
    </section>
    </div>
    <MediaDetailDialog open={Boolean(openItem)} item={openItem} items={mediaItems} onOpenChange={open => { if (!open) setOpenSceneId(null) }} onOpenItem={item => setOpenSceneId(item.id)} onUpdate={updateMetadata} onDelete={async item => { await deleteGeneration(item.id) }} onCreate={item => {
      const next = draftFromPrompt(item.prompt ?? '')
      setSourceMode('text')
      setInitialDraft(next)
      setDraft(next)
      setEditorKey(key => key + 1)
      setInspirationNotice('')
      setOpenSceneId(null)
    }} />
    <InspirationVariationSheet item={selectedInspiration} open={selectedInspiration !== null} onOpenChange={open => { if (!open) setSelectedInspiration(null) }} onCreate={useInspiration} onStartFromScratch={startFromScratch} />
  </div>
}
