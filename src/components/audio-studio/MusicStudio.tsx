'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, Music2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { CreationResultsToolbar, type CreationResultSort } from '@/components/creation/CreationResultsToolbar'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { formatUsageDollars, MUSIC_CENTS } from '@/lib/usage/prices'
import { musicCredits, musicModel, type MusicLength, type MusicLyricMode,
  type MusicTrackType, type PublicMusicGeneration } from '@/lib/ai/music-model'
import { AudioModeSwitcher } from './AudioModeSwitcher'
import { MusicHistoryList } from './MusicHistoryList'
import { MediaDetailDialog } from '@/components/media-library/MediaDetailDialog'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import type { MusicStudioSlotProps } from './AudioStudio'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { Tabs } from '@/components/ui/tabs'
import { StudioShell } from '@/components/shell/studio-shell'
import { StageHeader, StagePanel, SAVED_GRID_CLASS } from '@/components/creation/stage-header'
import { StarterRow, StudioEmptyState } from '@/components/creation/studio-empty-state'
import { MusicStarterCard } from '@/components/creation/audio-cards'
import { MUSIC_STARTERS, type MusicStarter } from '@/lib/dashboard/music-starters'
import { GenerateButton } from '@/components/creation/generate-button'
import { Segmented } from '@/components/creation/segmented'
import { SavedAudioCard } from '@/components/creation/saved-audio-card'
import { useBlobDownload } from '@/components/creation/use-blob-download'
import { AudioModeSegmented } from './AudioModeSegmented'
import { GallerySkeleton, StreamedGallery, mergeGalleryRows } from '@/components/creation/streamed-gallery'

const pending = (generation: PublicMusicGeneration) => ['queued', 'generating', 'indeterminate'].includes(generation.status)
const shouldPoll = (generation: PublicMusicGeneration) => pending(generation)
  || (generation.status === 'failed' && !generation.creditsRefunded)

export function MusicStudio({ active, mode, onModeChange, availableModes, initialGenerations, galleryPromise, initialRecreation, onRecreate, newDirection = false }: MusicStudioSlotProps) {
  const { balance, refresh } = useCreditBalance()
  const [trackType, setTrackType] = useState<MusicTrackType>('song')
  const [length, setLength] = useState<MusicLength>('clip')
  const [brief, setBrief] = useState('')
  const [lyricMode, setLyricMode] = useState<Exclude<MusicLyricMode, null>>('generated')
  const [providedLyrics, setProvidedLyrics] = useState('')
  const [generations, setGenerations] = useState(initialGenerations)
  const generationsRef = useRef(initialGenerations)
  generationsRef.current = generations
  const [galleryReady, setGalleryReady] = useState(!galleryPromise)
  const [holdCreations, setHoldCreations] = useState(Boolean(galleryPromise))
  useEffect(() => {
    setHoldCreations(false)
  }, [])
  const hydrateMusic = useCallback((rows: PublicMusicGeneration[]) => {
    const merged = mergeGalleryRows(generationsRef.current, rows)
    generationsRef.current = merged
    setGenerations(merged)
    setGalleryReady(true)
  }, [])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [resultSort, setResultSort] = useState<CreationResultSort>('newest')
  const [openMusicId, setOpenMusicId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [musicMetadata, setMusicMetadata] = useState<Record<string, { title?: string; isFavorite?: boolean }>>({})
  const submitLock = useRef(false)
  const briefRef = useRef<HTMLTextAreaElement>(null)
  const { download: downloadTrack, busyKeys: downloadingKeys } = useBlobDownload()
  const cost = musicCredits(length)
  const canGenerate = active && !submitting && !!brief.trim() && brief.trim().length <= 2000
    && (trackType === 'background' || lyricMode === 'generated' || (!!providedLyrics.trim() && providedLyrics.trim().length <= 5000))
    && balance !== null && balance >= cost
  const pendingIds = generations.filter(shouldPoll).map(item => item.id).join(',')
  const visibleGenerations = [...generations].sort((a, b) =>
    (resultSort === 'newest' ? -1 : 1) * (Date.parse(a.createdAt) - Date.parse(b.createdAt)))

  useEffect(() => {
    const prefill = initialRecreation ?? consumeCreationPrefill('music')
    if (!prefill) return
    setBrief(prefill.brief)
    setTrackType(prefill.trackType)
    setLength(prefill.length)
    setLyricMode(prefill.lyricMode ?? 'generated')
    setProvidedLyrics(prefill.providedLyrics ?? '')
  }, [initialRecreation])

  /** A starter fills the panel (type, length, brief) and puts the cursor in the brief. It never generates. */
  const applyStarter = (starter: MusicStarter) => {
    setTrackType(starter.trackType)
    setLength(starter.length)
    setBrief(starter.brief)
    setLyricMode('generated')
    setProvidedLyrics('')
    requestAnimationFrame(() => briefRef.current?.focus())
  }

  useEffect(() => {
    if (!active || !pendingIds) return
    const ids = pendingIds.split(',')
    let cancelled = false
    const poll = async () => {
      for (const id of ids) {
        try {
          const response = await fetch(`/api/music/${id}`, { cache: 'no-store' })
          if (!response.ok) continue
          const value = await response.json() as { generation?: PublicMusicGeneration }
          if (cancelled) return
          if (!value.generation || value.generation.id !== id) continue
          setGenerations(current => current.map(item => item.id === id ? value.generation! : item))
          if (!pending(value.generation)) void refresh()
        } catch { /* Refresh or the next poll can recover a missed read. */ }
      }
    }
    const timer = window.setInterval(() => void poll(), 5000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [active, pendingIds, refresh])

  async function generate() {
    if (!canGenerate || submitLock.current) return
    submitLock.current = true
    setSubmitting(true); setError('')
    const generationId = crypto.randomUUID()
    const submittedBrief = brief.trim()
    const chosenLyricMode = trackType === 'song' ? lyricMode : null
    const lyrics = trackType === 'song' && lyricMode === 'provided' ? providedLyrics.trim() : null
    const optimistic: PublicMusicGeneration = {
      id: generationId, status: 'queued', trackType, length, brief: submittedBrief,
      lyricMode: chosenLyricMode, providedLyrics: lyrics, generatedLyrics: null,
      model: musicModel(length), creditsCharged: cost, creditsRefunded: false,
      outputDurationSeconds: null, outputUrl: null, createdAt: new Date().toISOString(),
      completedAt: null, errorMessage: null,
    }
    setGenerations(current => [optimistic, ...current])
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 30_000)
    try {
      const response = await fetch('/api/music', { method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          generationId, trackType, length, brief: submittedBrief, lyricMode: chosenLyricMode,
          providedLyrics: lyrics,
        }) })
      if (!response.ok && response.status < 500) {
        setGenerations(current => current.filter(item => item.id !== generationId))
        setError(response.status === 402 ? 'Not enough usage left. Your usage has been refreshed.'
          : 'Could not submit this track. Check your choices and try again.')
        return
      }
      if (!response.ok) throw new Error('uncertain submission')
      const value = await response.json() as { generation?: PublicMusicGeneration }
      if (!value.generation?.id) throw new Error('uncertain submission')
      setGenerations(current => current.map(item => item.id === generationId ? value.generation! : item))
    } catch {
      setGenerations(current => current.map(item => item.id === generationId
        ? { ...item, status: 'indeterminate', submissionUnconfirmed: true,
          errorMessage: 'Submission is being checked.' } : item))
    } finally {
      window.clearTimeout(timeout)
      void refresh()
      setSubmitting(false); submitLock.current = false
    }
  }

  async function deleteGeneration(id: string) {
    if (deletingId) return
    setDeletingId(id)
    try {
      const response = await fetch(`/api/v1/music/${id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error('delete failed')
      setGenerations(current => current.filter(item => item.id !== id))
      setOpenMusicId(current => current === id ? null : current)
    } catch {
      setError('Could not delete this track. Please try again.')
      throw new Error('Could not delete this track. Please try again.')
    } finally { setDeletingId(null) }
  }

  function makeAnother(generation: PublicMusicGeneration) {
    setTrackType(generation.trackType)
    setLength(generation.length)
    setBrief(generation.brief)
    setLyricMode(generation.lyricMode ?? 'generated')
    setProvidedLyrics(generation.providedLyrics ?? '')
    setError('')
    setOpenMusicId(null)
  }

  const mediaItems: MediaLibraryItem[] = visibleGenerations.map(generation => {
    const generated = generation.generatedLyrics?.trim() ? generation.generatedLyrics : null
    const provided = generation.providedLyrics?.trim() ? generation.providedLyrics : null
    return {
      key: `voice:music:${generation.id}`, id: generation.id, type: 'voice',
      title: musicMetadata[generation.id]?.title ?? generation.brief,
      createdAt: generation.createdAt, status: generation.status, refunded: generation.creditsRefunded,
      submissionUnconfirmed: generation.submissionUnconfirmed,
      isFavorite: musicMetadata[generation.id]?.isFavorite ?? false, mediaUrl: generation.outputUrl,
      durationSeconds: generation.outputDurationSeconds, creditsCharged: generation.creditsCharged,
      prompt: generation.brief, model: generation.model, provider: 'google',
      modelLabel: generation.model === 'lyria-3.5' ? 'Lyria 3.5' : 'Lyria 3 Clip',
      audioSourceKind: 'music', errorMessage: generation.errorMessage,
      musicTrackType: generation.trackType, musicLength: generation.length,
      musicLyricMode: generation.lyricMode, musicLyrics: generated ?? provided,
      musicLyricsLabel: generated ? 'Lyrics' : provided ? 'Provided lyrics' : null,
    }
  })
  const openItem = mediaItems.find(item => item.id === openMusicId) ?? null
  const updateMetadata = async (item: MediaLibraryItem, update: { title?: string; isFavorite?: boolean }) => {
    const response = await fetch(`/api/media-library/voice/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite, audioSourceKind: 'music' }) })
    const body = await response.json().catch(() => ({})) as { error?: string; metadata?: { displayName?: string; isFavorite?: boolean } }
    if (!response.ok) throw new Error(body.error ?? 'Could not save creation details.')
    setMusicMetadata(current => ({ ...current, [item.id]: { title: body.metadata?.displayName ?? update.title ?? current[item.id]?.title, isFavorite: body.metadata?.isFavorite ?? update.isFavorite ?? current[item.id]?.isFavorite } }))
  }

  const musicGallery = (gallery: ReactNode) => (
    galleryPromise ? (
      <StreamedGallery
        promise={galleryPromise}
        onReady={hydrateMusic}
        fallback={<GallerySkeleton label="Loading music" />}
      >
        {galleryReady && !holdCreations ? gallery : <GallerySkeleton label="Loading music" />}
      </StreamedGallery>
    ) : gallery
  )

  if (newDirection) {
    const creditsLabel = formatUsageDollars(cost)
    const fieldClass = 'type-body-md rounded-control border-0 bg-muted placeholder:text-placeholder'
    const panel = <>
      <AudioModeSegmented mode={mode} onChange={onModeChange} availableModes={availableModes} />
      <div className="flex flex-col gap-2">
        <span className="type-label-md text-foreground">Track type</span>
        <Segmented label="Track type" options={[{ value: 'song', label: 'Song' }, { value: 'background', label: 'Background music' }] as const} value={trackType} onChange={setTrackType} />
        {trackType === 'background' && <p className="type-caption text-muted-foreground">Instrumental only, with no vocals or lyrics.</p>}
      </div>
      <div className="flex flex-col gap-2">
        <span className="type-label-md text-foreground">Track length</span>
        <Segmented label="Track length" options={[{ value: 'clip', label: `30-second clip · ${formatUsageDollars(MUSIC_CENTS.clip)}` }, { value: 'full', label: `Longer track · ${formatUsageDollars(MUSIC_CENTS.full)}` }] as const} value={length} onChange={setLength} />
        {length === 'full' && <p className="type-caption text-muted-foreground">The duration is approximate and may vary.</p>}
      </div>
      <label className="flex flex-col gap-2">
        <span className="type-label-md text-foreground">Describe your music</span>
        <Textarea ref={briefRef} value={brief} onChange={event => setBrief(event.target.value)} maxLength={2000} rows={5} placeholder="Mood, genre, instruments, and musical direction" className={fieldClass} />
        <span className="type-caption flex justify-between gap-3 text-muted-foreground">
          <a href="https://ai.google.dev/gemini-api/docs/lyria-prompt-guide" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">Google’s Lyria prompt guide ↗</a>
          <span>{brief.length.toLocaleString()} / 2,000 characters</span>
        </span>
      </label>
      {trackType === 'song' && <div className="flex flex-col gap-2">
        <span className="type-label-md text-foreground">Lyrics</span>
        <Segmented label="Lyrics" options={[{ value: 'generated', label: 'Lyria writes them' }, { value: 'provided', label: 'I’ll provide them' }] as const} value={lyricMode} onChange={setLyricMode} />
        {lyricMode === 'provided' && <label className="flex flex-col gap-2">
          <span className="sr-only">Lyrics</span>
          <Textarea value={providedLyrics} onChange={event => setProvidedLyrics(event.target.value)} maxLength={5000} rows={5} className={fieldClass} />
          <span className="type-caption text-muted-foreground">A 30-second clip may not fit every line.</span>
        </label>}
      </div>}
      {error && <p role="alert" className="type-body-sm text-destructive">{error}</p>}
      <div className="flex flex-col gap-2">
        <GenerateButton state={submitting ? 'loading' : canGenerate ? 'default' : 'disabled'} credits={creditsLabel} label="Generate music" onClick={() => void generate()} />
        <UsageCostHint cents={cost} className="type-caption" />
        {balance !== null && balance < cost && <p className="type-body-sm text-muted-foreground">This needs {formatUsageDollars(cost)} of usage. You have {formatUsageDollars(balance)} left.</p>}
        {balance === null && <p className="type-body-sm text-muted-foreground">Checking your usage…</p>}
      </div>
    </>
    const stage = musicGallery(<Tabs value="creations" className="flex min-h-0 flex-1 flex-col">
      <StageHeader tab="creations" count={generations.length} noun="track" templatesLabel={null} />
      <StagePanel value="creations">
        {generations.length === 0 ? <StudioEmptyState studio="audio" title="Audio Studio" subtitle="Make a song or a background track, then download its MP3.">
          <StarterRow label="Starter tracks">
            {MUSIC_STARTERS.map(starter => <MusicStarterCard key={starter.id} title={starter.title} coverSrc={starter.coverSrc}
              tags={[starter.trackType === 'song' ? 'Song' : 'Background', starter.length === 'clip' ? '30 s' : 'Longer']} onUse={() => applyStarter(starter)} />)}
          </StarterRow>
        </StudioEmptyState> : <ul role="list" aria-label="Music creations" className={SAVED_GRID_CLASS}>
          {generations.map(generation => {
            const working = pending(generation)
            const deletable = generation.status === 'completed' || (generation.status === 'failed' && generation.creditsRefunded)
            const title = musicMetadata[generation.id]?.title
            const key = `voice:music:${generation.id}`
            return <li key={generation.id}><SavedAudioCard
              onRecreate={onRecreate && generation.status === 'failed' ? () => onRecreate(generation.id) : undefined}
              mediaKey={key}
              title={title ?? generation.brief}
              description={title ? generation.brief : null}
              meta={`${generation.trackType === 'song' ? 'Song' : 'Background music'} · ${generation.outputDurationSeconds ? `${Math.round(generation.outputDurationSeconds)} s` : generation.length === 'clip' ? '30-second clip' : 'Longer track'} · MP3 · ${formatUsageDollars(generation.creditsCharged)} · ${new Date(generation.createdAt).toLocaleString()}`}
              openLabel={`Open music: ${generation.brief}`}
              onOpen={() => setOpenMusicId(generation.id)}
              state={generation.status === 'completed' ? 'ready' : generation.status === 'failed' ? 'failed' : 'working'}
              statusLabel={generation.status === 'queued' ? 'Queued' : generation.status === 'indeterminate' ? 'Checking generation' : 'Generating…'}
              note={generation.status === 'indeterminate'
                ? 'We’re checking whether this track finished. The request is saved; check back later.'
                : generation.status === 'failed'
                  ? `${generation.errorMessage ?? 'Music generation failed.'} ${generation.creditsRefunded ? `${formatUsageDollars(generation.creditsCharged)} returned.` : 'Your refund is being checked.'}`
                  : generation.status === 'completed' && !generation.outputUrl ? 'Playback link unavailable. Refresh for a new link.' : null}
              audioUrl={generation.status === 'completed' && active ? generation.outputUrl : null}
              active={active}
              durationHint={generation.outputDurationSeconds}
              download={generation.status === 'completed' && generation.outputUrl ? {
                label: 'Download MP3', format: 'MP3',
                busy: downloadingKeys.has(key),
                onDownload: () => void downloadTrack(key, generation.outputUrl!, `music-${generation.id.slice(0, 8)}.mp3`),
              } : undefined}
              onDelete={deletable && !working ? () => void deleteGeneration(generation.id).catch(() => {}) : undefined}
              deleteLabel="Delete music"
              deleting={deletingId === generation.id}
              deleteDisabled={!!deletingId}
            /></li>
          })}
        </ul>}
      </StagePanel>
    </Tabs>)
    return <>
      <StudioShell responsive panelLabel="Music creation controls" stageLabel="Music creations library" panel={panel} stage={stage} />
      <MediaDetailDialog appearance="new-direction" open={Boolean(openItem)} item={openItem} items={mediaItems}
        onRecreate={onRecreate ? item => onRecreate(item.id) : undefined}
        onOpenChange={open => { if (!open) setOpenMusicId(null) }} onOpenItem={item => setOpenMusicId(item.id)}
        onUpdate={updateMetadata} onDelete={async item => { await deleteGeneration(item.id) }}
        onCreate={item => { const generation = generations.find(candidate => candidate.id === item.id); if (generation) makeAnother(generation) }} />
    </>
  }

  return <div className="flex min-h-0 flex-1 flex-col lg:overflow-hidden lg:bg-background lg:px-3 lg:pb-3 lg:pt-1 xl:px-5 xl:pb-5">
    <div className="mx-auto flex min-h-0 w-full max-w-[96rem] flex-1 flex-col gap-4 lg:flex-row lg:gap-5">
    <section aria-label="Music creation controls" className="flex w-full flex-col rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)] lg:w-[320px] lg:shrink-0 lg:overflow-hidden xl:w-[360px]">
      <div className="border-b border-border px-5 py-5 sm:px-6">
        <AudioModeSwitcher mode={mode} onChange={onModeChange} availableModes={availableModes} />
      </div>
      <div className="space-y-6 p-5 sm:p-6 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        <div><h1 className="font-display text-xl font-semibold">Create music</h1><p className="mt-1 text-sm text-muted-foreground">Make a song or instrumental background track, then download its MP3.</p></div>
        <div role="group" aria-label="Track type" className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Track type</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" aria-pressed={trackType === 'song'} onClick={() => setTrackType('song')}
              className="h-auto min-h-20 flex-col items-start rounded-xl border-border p-3 text-left aria-pressed:border-primary aria-pressed:bg-primary/5">
              <Music2 className="h-5 w-5 text-primary" aria-hidden="true" /><span>Song</span>
            </Button>
            <Button type="button" variant="outline" aria-pressed={trackType === 'background'} onClick={() => setTrackType('background')}
              className="h-auto min-h-20 flex-col items-start rounded-xl border-border p-3 text-left aria-pressed:border-primary aria-pressed:bg-primary/5">
              <AudioLines className="h-5 w-5 text-primary" aria-hidden="true" /><span>Background music</span>
            </Button>
          </div>
          {trackType === 'background' && <p className="text-xs text-muted-foreground">Instrumental only, with no vocals or lyrics.</p>}
        </div>
        <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Track length</legend>
          <label className="block cursor-pointer"><input className="peer sr-only" type="radio" name="music-length" checked={length === 'clip'} onChange={() => setLength('clip')} />
            <span className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring"><span className="font-medium">30-second clip</span><span className="text-muted-foreground">{formatUsageDollars(MUSIC_CENTS.clip)}</span></span>
          </label>
          <label className="block cursor-pointer"><input className="peer sr-only" type="radio" name="music-length" checked={length === 'full'} onChange={() => setLength('full')} />
            <span className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring"><span className="font-medium">Longer track</span><span className="text-muted-foreground">{formatUsageDollars(MUSIC_CENTS.full)}</span></span>
          </label>
          {length === 'full' && <p className="text-xs text-muted-foreground">The duration is approximate and may vary.</p>}
        </fieldset>
        <div>
          <label className="block space-y-2"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Describe your music</span>
            <Textarea value={brief} onChange={event => setBrief(event.target.value)} maxLength={2000} rows={5}
              placeholder="Mood, genre, instruments, and musical direction" className="rounded-xl bg-background" />
          </label>
          <p className="mt-2 text-right text-xs text-muted-foreground">{brief.length.toLocaleString()} / 2,000 characters</p>
          <a href="https://ai.google.dev/gemini-api/docs/lyria-prompt-guide" target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-medium text-primary underline underline-offset-2">Google’s Lyria prompt guide ↗</a>
        </div>
        {trackType === 'song' && <fieldset className="space-y-2"><legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Lyrics</legend>
          <label className="block cursor-pointer"><input className="peer sr-only" type="radio" name="lyric-mode" checked={lyricMode === 'generated'} onChange={() => setLyricMode('generated')} />
            <span className="block rounded-xl border border-border bg-background px-4 py-3 text-sm font-medium peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring">Lyria writes the lyrics</span>
          </label>
          <label className="block cursor-pointer"><input className="peer sr-only" type="radio" name="lyric-mode" checked={lyricMode === 'provided'} onChange={() => setLyricMode('provided')} />
            <span className="block rounded-xl border border-border bg-background px-4 py-3 text-sm font-medium peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-ring">I will provide lyrics</span>
          </label>
          {lyricMode === 'provided' && <label className="block pt-2 text-sm font-medium">Lyrics
            <Textarea value={providedLyrics} onChange={event => setProvidedLyrics(event.target.value)} maxLength={5000} rows={5} className="mt-2 rounded-xl bg-background" />
            <span className="mt-2 block text-xs font-normal text-muted-foreground">A 30-second clip may not fit every line.</span>
          </label>}
        </fieldset>}
      </div>
      <div className="border-t border-border p-5 sm:p-6">
        <Button type="button" disabled={!canGenerate} onClick={() => void generate()} className="h-11 w-full rounded-xl">
          Generate music · {formatUsageDollars(cost)}
        </Button>
        <UsageCostHint cents={cost} className="mt-2" />
        {balance !== null && balance < cost && <p className="mt-3 text-sm text-muted-foreground">This needs {formatUsageDollars(cost)} of usage. You have {formatUsageDollars(balance)} left.</p>}
        {balance === null && <p className="mt-3 text-sm text-muted-foreground">Checking your usage…</p>}
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </div>
    </section>
    <section aria-label="Music creations library" className="flex min-h-0 min-w-0 flex-1 flex-col rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)] lg:overflow-hidden">
      <CreationResultsToolbar resultCount={visibleGenerations.length} itemLabel="track" sort={resultSort}
        onSortChange={setResultSort} showViewToggle={false} />
      <div className="min-h-0 flex-1 overflow-y-auto bg-background/40 p-4 sm:p-5 sm:px-6">
        {musicGallery(<MusicHistoryList generations={visibleGenerations} active={active} onOpen={generation => setOpenMusicId(generation.id)}
          onDelete={id => void deleteGeneration(id).catch(() => {})} deletingId={deletingId} />)}
      </div>
    </section>
    </div>
    <MediaDetailDialog open={Boolean(openItem)} item={openItem} items={mediaItems}
      onOpenChange={open => { if (!open) setOpenMusicId(null) }} onOpenItem={item => setOpenMusicId(item.id)}
      onUpdate={updateMetadata} onDelete={async item => { await deleteGeneration(item.id) }}
      onCreate={item => { const generation = generations.find(candidate => candidate.id === item.id); if (generation) makeAnother(generation) }} />
  </div>
}
