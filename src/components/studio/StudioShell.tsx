'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { defaultOptions, findFeaturedModel } from '@/lib/studio/models'
import type { StudioAssetView, StudioJobView } from '@/lib/studio/types'
import { studioApi, type UnconfirmedPress } from './api'
import { Composer, compatibleInputs, emptyDraft, enhancementBasis, hasInputTabs, inputTab, type ComposerDraft, type StudioActivity } from './Composer'
import { Gallery } from './Gallery'
import { canEditVideo } from './JobActions'
import { SettingsDialog } from './SettingsDialog'
import { Stage } from './Stage'
import { StudioTopBar } from './StudioTopBar'
import { useStudio } from './useStudio'
import { ui } from './theme'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * The whole Studio in one client tree (ENG-721). Create and Gallery are one page with a
 * `?view=` switch, so the composer draft and the polling survive moving between them.
 */
export function StudioShell({ viewerId, isAdmin }: { viewerId: string; isAdmin: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const view: 'create' | 'gallery' = params.get('view') === 'gallery' ? 'gallery' : 'create'

  const { featured, catalogue, jobs, overview, error, poke, upsertJob, refresh } = useStudio(viewerId)
  const [draft, setDraft] = useState<ComposerDraft | null>(null)
  /** The committed draft, for an Enhance answer that lands after the composer closed and reopened. */
  const draftRef = useRef<ComposerDraft | null>(null)
  useEffect(() => {
    draftRef.current = draft
  }, [draft])
  const currentDraft = useCallback(() => draftRef.current, [])
  /** Here, not in the composer, so leaving for the Gallery mid-read cannot start the same work twice. */
  const [activity, setActivity] = useState<StudioActivity | null>(null)
  const unconfirmedPress = useRef<UnconfirmedPress | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    if (!draft && featured.length > 0) setDraft(emptyDraft(featured))
  }, [draft, featured])

  useEffect(() => {
    if (error) toast.error(error)
  }, [error])

  const setView = useCallback(
    (v: 'create' | 'gallery') => {
      router.replace(v === 'gallery' ? `${pathname}?view=gallery` : pathname)
    },
    [pathname, router],
  )

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id)
      const job = id ? (jobs ?? []).find((j) => j.id === id) : null
      if (job && job.createdBy === viewerId && job.status === 'ready' && !job.viewedAt) {
        upsertJob({ ...job, viewedAt: new Date().toISOString() })
        void studioApi.markViewed(job.id).catch(() => undefined)
      }
    },
    [jobs, upsertJob, viewerId],
  )

  const useAsInput = useCallback(
    (asset: StudioAssetView, role: 'start' | 'edit' | 'extend' = 'start') => {
      if (role !== 'start') {
        // A finished video opens on Seedance's Edit or Extend tab with it loaded (ENG-832). What the
        // person had in the composer can come back with Undo.
        const editor = featured.find((m) => m.supports.videoEdit)
        if (!editor) return
        const before = draftRef.current
        setDraft((d) => {
          const base = d ?? emptyDraft(featured)
          return {
            ...base,
            mode: 'video',
            tab: role,
            modelId: editor.id,
            catalogue: null,
            prompt: '',
            promptOriginal: null,
            enhanced: null,
            options: { ...defaultOptions(editor), ...(base.modelId === editor.id ? base.options : {}) },
            inputs: [{ asset, role }],
          }
        })
        setView('create')
        toast(role === 'edit' ? 'Video loaded. Say what to change, then Generate.' : 'Video loaded. Say what happens next, then Generate.', {
          action: before && (before.prompt || before.inputs.length > 0) ? { label: 'Undo', onClick: () => setDraft(before) } : undefined,
        })
        return
      }
      // The model the picture lands on: the draft's own video model, or the first that takes a start picture.
      const startModel = (base: ComposerDraft) => {
        const videoModel = featured.find((m) => m.kind === 'video' && m.supports.startFrame) ?? featured.find((m) => m.kind === 'video')
        return base.mode === 'video' && !base.catalogue ? findFeaturedModel(base.modelId) ?? videoModel : videoModel
      }
      const onMotion = !!startModel(draftRef.current ?? emptyDraft(featured))?.supports.motionControl
      setDraft((d) => {
        const base = d ?? emptyDraft(featured)
        const model = startModel(base)
        if (!model) return base
        // On Motion Control the picture is the person, and the motion video stays (ENG-834).
        const motion = !!model.supports.motionControl
        return {
          ...base,
          mode: 'video',
          // A start frame lives on the Start & end tab (ENG-831).
          tab: 'frames',
          modelId: model.id,
          catalogue: null,
          options: { ...defaultOptions(model), ...base.options },
          // A start frame keeps an end frame, and nothing else (not a video loaded to edit).
          inputs: [
            ...base.inputs.filter((i) => i.role === 'end' || (motion && i.role === 'reference' && i.asset.kind === 'video')),
            { asset, role: 'start' },
          ],
        }
      })
      setView('create')
      toast(onMotion ? 'Person set. Add the video of the movement if it isn’t there, then Generate.' : 'Start picture set. Describe the motion, then Generate.')
    },
    [featured, setView],
  )

  const remix = useCallback(
    (job: StudioJobView) => {
      const model = findFeaturedModel(job.modelId)
      // A job's inputs as the model takes them today: one it no longer takes (Grok video's sound clips,
      // ENG-834) is left out and named, never kept hidden in the draft.
      const all = job.inputAssets.map((asset) => ({ asset, role: job.inputs.find((i) => i.assetId === asset.id)?.role ?? 'reference' }))
      const kept = model ? compatibleInputs(all, model, hasInputTabs(model) ? inputTab({ ...emptyDraft(featured), inputs: all }) : null) : all
      setDraft((d) => {
        const base = d ?? emptyDraft(featured)
        const next: ComposerDraft = {
          ...base,
          mode: job.kind,
          // The tab follows the job's own inputs.
          tab: undefined,
          modelId: model ? model.id : base.modelId,
          catalogue: model ? null : base.catalogue,
          prompt: job.prompt,
          // Enhancing a remix starts from the person's own words, not from the stored rewrite.
          promptOriginal: job.promptOriginal,
          enhanced: null,
          options: model ? { ...defaultOptions(model), ...job.options } : base.options,
          inputs: kept,
        }
        // A remixed rewrite refers to these pictures by position, so removing one must pause Generate.
        return job.promptOriginal ? { ...next, enhanced: { note: '', ...enhancementBasis(next, model) } } : next
      })
      setView('create')
      const dropped = all.length - kept.length
      if (dropped > 0) toast(`${dropped === 1 ? 'One attachment was' : `${dropped} attachments were`} left out: ${model?.title ?? 'this model'} can’t use ${dropped === 1 ? 'it' : 'them'} now.`)
    },
    [featured, setView],
  )

  const cancel = useCallback(
    async (job: StudioJobView) => {
      try {
        const { job: next } = await studioApi.cancel(job.id)
        upsertJob(next)
        poke()
        toast('Canceled. Nothing was charged.')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not cancel.')
      }
    },
    [poke, upsertJob],
  )

  /** Videos Seedance can edit or extend (measured, up to 30 s), job by job, newest first (ENG-832). */
  const recentVideos = useMemo(() => {
    const seen = new Set<string>()
    return (jobs ?? [])
      .flatMap((j) => [...(j.status === 'ready' && j.kind === 'video' ? j.assets : []), ...j.inputAssets])
      .filter((a) => {
        if (a.kind !== 'video' || !canEditVideo(a) || seen.has(a.id)) return false
        seen.add(a.id)
        return true
      })
  }, [jobs])

  const recentImages = useMemo(
    () =>
      (jobs ?? [])
        .filter((j) => j.status === 'ready' && j.kind === 'image')
        .flatMap((j) => j.assets)
        .concat((jobs ?? []).flatMap((j) => j.inputAssets))
        .filter((a, i, all) => a.kind === 'image' && all.findIndex((b) => b.id === a.id) === i),
    [jobs],
  )

  return (
    <div className="flex h-full flex-col">
      <StudioTopBar view={view} onView={setView} overview={overview} onOpenSettings={() => setSettingsOpen(true)} />
      <div className="sm:hidden">
        <div className={cn(ui.segment, 'm-3')}>
          <Button type="button" kind="ghost" onClick={() => setView('create')} className={cn(view === 'create' ? ui.segmentOn : ui.segmentOff, 'flex-1 py-2')}>
            Create
          </Button>
          <Button type="button" kind="ghost" onClick={() => setView('gallery')} className={cn(view === 'gallery' ? ui.segmentOn : ui.segmentOff, 'flex-1 py-2')}>
            Gallery
          </Button>
        </div>
      </div>
      {view === 'create' ? (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {draft ? (
            <Composer
              featured={featured}
              catalogue={catalogue}
              overview={overview}
              draft={draft}
              onDraft={setDraft}
              currentDraft={currentDraft}
              activity={activity}
              onActivity={setActivity}
              recentImages={recentImages}
              recentVideos={recentVideos}
              unconfirmedPress={unconfirmedPress}
              onSendUncertain={poke}
              onSubmitted={(job) => {
                upsertJob(job)
                setSelectedId(job.id)
                poke()
              }}
            />
          ) : (
            <div className={cn('p-5 text-sm', ui.muted)}>Loading models…</div>
          )}
          <Stage
            jobs={jobs}
            viewerId={viewerId}
            overview={overview}
            selectedId={selectedId}
            onSelect={select}
            onOpenGallery={() => setView('gallery')}
            onUseAsInput={useAsInput}
            onRemix={remix}
            onCancel={cancel}
          />
        </div>
      ) : (
        <Gallery jobs={jobs} viewerId={viewerId} selectedId={selectedId} onSelect={select} onUseAsInput={useAsInput} onRemix={remix} onCancel={cancel} />
      )}
      {isAdmin ? <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} onSaved={() => void refresh()} /> : null}
    </div>
  )
}
