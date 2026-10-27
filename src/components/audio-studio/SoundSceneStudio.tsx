'use client'

import { ImagePlus, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { formatUsageDollars, SOUND_SCENE_CENTS_PER_SECOND } from '@/lib/usage/prices'
import { AUDIO_SCENE_MAX_PROMPT_CHARS, AUDIO_SCENE_MAX_REFERENCE_BYTES, AUDIO_SCENE_MODEL, calculateAudioSceneCredits, type PublicAudioScene, type AudioSceneSourceMode, type AudioSceneOutputConfig } from '@/lib/ai/audio-scene-model'
import type { SoundSceneStudioSlotProps } from './AudioStudio'
import { SoundScenePromptEditor, type SoundScenePromptDraft, type SoundScenePromptInitialDraft } from './SoundScenePromptEditor'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { MediaDetailDialog } from '@/components/media-library/MediaDetailDialog'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import type { InspirationVariation } from '@/components/dashboard/inspiration-variation'
import { AudioTemplatePreview, soundSceneVariation } from '@/components/audio-studio/AudioTemplatePreview'
import { inspirationCatalog, type AudioInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { Tabs } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { StudioShell } from '@/components/shell/studio-shell'
import { StageGrid, StageHeader, StagePanel, type StageTab } from '@/components/patterns/StudioHeader'
import { StarterRow, StudioEmptyState } from '@/components/creation/studio-empty-state'
import { GenerateButton } from '@/components/creation/generate-button'
import { SliderRow } from '@/components/creation/slider-row'
import { Segmented } from '@/components/creation/segmented'
import { AudioCreations, audioDetail, sortAudioCreations, type AudioCreation } from '@/components/creation/audio-creations'
import type { CreationResultSort, CreationResultView } from '@/components/creation/CreationResultsToolbar'
import { SoundCard } from '@/components/creation/audio-cards'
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

export function SoundSceneStudio({ active, mode, onModeChange, feature, initialGenerations, galleryPromise, availableModes, initialRecreation, onRecreate }: SoundSceneStudioSlotProps) {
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
  // Opens on Creations even when empty: its empty state is the intro + starter sounds (AU07).
  const [libraryTab, setLibraryTab] = useState<'creations' | 'inspirations'>('creations')
  const hydrateScenes = useCallback((rows: PublicAudioScene[]) => {
    const merged = mergeGalleryRows(generationsRef.current, rows)
    generationsRef.current = merged
    setGenerations(merged)
    setGalleryReady(true)
  }, [])
  const [selectedInspiration, setSelectedInspiration] = useState<AudioInspirationItem | null>(null)
  const [inspirationNotice, setInspirationNotice] = useState('')
  const [openSceneId, setOpenSceneId] = useState<string | null>(null)
  const [resultSort, setResultSort] = useState<CreationResultSort>('newest')
  const [resultView, setResultView] = useState<CreationResultView>('grid')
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
    } catch {
      // Rethrow so the preview keeps itself open and shows the error, as Music does.
      setError('Could not delete this sound scene. Please try again.')
      throw new Error('Could not delete this sound scene. Please try again.')
    } finally { setDeletingId(null) }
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
      {initialDraft !== null && <SoundScenePromptEditor key={editorKey} initialDraft={initialDraft} active={active && sourceMode === 'text'} timingEnabled={feature.timing} onChange={setDraft} />}
      <p className="type-caption text-muted-foreground">Describe the voices, ambience, music and sound effects. Type @ to add up to three audio references{feature.timing ? ', or / to add timing' : ''}.</p>
    </div>
    {sourceMode === 'image' && <div className="flex flex-col gap-3">
      {imageAsset && <div className="flex items-center gap-3 rounded-control bg-muted p-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageAsset.previewUrl} alt={`Uploaded image: ${imageAsset.displayName}`} className="size-14 rounded-control object-cover" />
        <p className="type-body-sm min-w-0 flex-1 truncate text-foreground">{imageAsset.displayName}</p>
        <Button type="button" kind="icon-light" onClick={removeImage} aria-label="Remove image" className="[&_svg]:size-4">
          <X className="size-4" aria-hidden="true" />
        </Button>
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
      {balance !== null && cost !== null && balance < cost && <p className="type-body-sm text-muted-foreground">This needs {formatUsageDollars(cost)} of usage, and you don&apos;t have enough left.</p>}
      {balance === null && <p className="type-body-sm text-muted-foreground">Checking your usage…</p>}
    </div>
  </>
  // Preview arrows follow the gallery: same date order, and list view leaves failed scenes out.
  const previewItems = sortAudioCreations(mediaItems, resultSort)
    .filter(item => resultView === 'grid' || item.status !== 'failed' || item.id === openSceneId)
  const starterSounds = audioInspirations.slice(0, 3)
  const soundCards = (items: AudioInspirationItem[]) => items.map(item => <SoundCard key={item.id} templateId={item.id} title={item.title} coverSrc={item.posterSrc} onOpen={() => setSelectedInspiration(item)} />)
  const stage = sceneGallery(<Tabs value={stageTab} onValueChange={value => setLibraryTab(value === 'templates' ? 'inspirations' : 'creations')} className="flex min-h-0 flex-1 flex-col">
    <StageHeader tab={stageTab} count={generations.filter(scene => scene.status !== 'failed').length} noun="sound scene" templatesLabel="Inspirations"
      sort={resultSort} onSortChange={setResultSort} view={resultView} onViewChange={setResultView} />
    <StagePanel value="creations">
      {generations.length === 0 ? <StudioEmptyState
        studio="audio"
        title="Audio Studio"
        subtitle="Start with a sound. Pick a scene, or describe your own."
        action={<Button type="button" kind="outline-pill" onClick={() => setLibraryTab('inspirations')}>Browse all sounds</Button>}
      >
        <StarterRow label="Starter sounds">{soundCards(starterSounds)}</StarterRow>
      </StudioEmptyState> : <AudioCreations label="Sound scene library" view={resultView} sort={resultSort} selectedKey={openSceneId ? `voice:sound-scene:${openSceneId}` : null}
        onOpen={item => setOpenSceneId(item.id)} onRetry={onRecreate ? item => onRecreate(item.id) : undefined}
        items={generations.map((scene): AudioCreation => ({
          id: scene.id,
          key: `voice:sound-scene:${scene.id}`,
          title: sceneMetadata[scene.id]?.title ?? scene.prompt,
          detail: audioDetail('Seed Audio 1.0', scene.outputDurationSeconds ?? scene.requestedDurationSeconds, 'MP3'),
          createdAt: scene.createdAt,
          state: scene.status === 'completed' ? 'ready' : scene.status === 'failed' ? 'failed' : 'generating',
          lead: scene.status === 'indeterminate' ? 'Checking whether it finished' : scene.status === 'queued' ? 'Queued' : undefined,
          failedMeta: scene.creditsRefunded ? `${formatUsageDollars(scene.creditsCharged)} returned` : 'Refund being checked',
          url: scene.outputUrl,
          filename: `sound-scene-${scene.id.slice(0, 8)}.mp3`,
          format: 'MP3',
        }))} />}
    </StagePanel>
    <StagePanel value="templates">
      <p className="type-body-sm mb-4 text-stage-muted">Listen to a scene and see the prompt behind it.</p>
      <StageGrid label="Inspirations">{soundCards(audioInspirations)}</StageGrid>
    </StagePanel>
  </Tabs>)
  return <>
    <StudioShell responsive panelLabel="Sound scene creation controls" stageLabel="Sound scene media panel" panel={panel} stage={stage} />
    <MediaDetailDialog appearance="new-direction" open={Boolean(openItem)} item={openItem} items={previewItems} onRecreate={onRecreate ? item => onRecreate(item.id) : undefined} onOpenChange={open => { if (!open) setOpenSceneId(null) }} onOpenItem={item => setOpenSceneId(item.id)} onUpdate={updateMetadata} onDelete={async item => { await deleteGeneration(item.id) }} onCreate={createFromItem} />
    <AudioTemplatePreview template={selectedInspiration} onClose={() => setSelectedInspiration(null)} onUse={item => useInspiration(soundSceneVariation(item))} />
  </>
}
