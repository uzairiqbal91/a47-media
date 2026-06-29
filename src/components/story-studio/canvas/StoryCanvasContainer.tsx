'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Download, FileText, Loader2, Mic, PlayCircle, X } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import { StorySequencePlayer, type SequenceClip } from '../StorySequencePlayer'
import { NarrationPanel } from '../NarrationPanel'
import {
  downloadAllClips, buildManifestCsv, downloadManifest, clipFilename, isDownloadable, type ExportShot,
} from '@/lib/story-studio/episode-export'
import { StoryCanvasMounted } from './StoryCanvas'
import { StoryInspector } from './StoryInspector'
import type { StoryCanvasContextValue } from './StoryCanvasContext'
import { useEpisodeStatus } from '@/lib/story-studio/useEpisodeStatus'
import { useStoryActions } from '@/lib/story-studio/useStoryActions'
import { fetchEpisodeState } from '@/lib/story-studio/episode-state'
import { buildGraph, graphStructureSignature, type ShotRefLink } from '@/lib/story-studio/build-graph'
import { estimateRenderSeconds, formatRenderEta, perShotRenderSeconds } from '@/lib/story-studio/render-eta'
import type { CanvasPositions, StoryStatusMap, ShotReferenceMap } from '@/lib/story-studio/canvas-types'
import type {
  Beat, BeatSheet, NarrationVoice, StoryGenre, StoryReferenceAsset, StorySceneWithMeta, ShotWithMeta, WizardStep,
} from '@/types/story-studio'

const FIELD_DEBOUNCE_MS = 800

// Read-only canvas (Phase 1). Owns its own useEpisodeStatus instance — only ONE
// surface is mounted at a time (the workspace toggle unmounts the wizard), so
// there's still exactly one poll/submitter per episode. Forces an immediate poll
// on mount so live status appears without waiting for the sleep tick.
// (Phase 2 hoists the hook above the toggle for shared mutation state.)

interface Props {
  project: { id: string; name: string; genre: StoryGenre; aspect_ratio: string | null; narration_voice: NarrationVoice | null; idea_text: string }
  episode: { id: string; current_step: WizardStep; beat_sheet: BeatSheet | null; positions?: CanvasPositions | null }
  initialScenes: StorySceneWithMeta[]
  initialReferences: StoryReferenceAsset[]
  initialShots: ShotWithMeta[]
  shotRefs: ShotRefLink[]
}

export function StoryCanvasContainer({ project, episode, initialScenes, initialReferences, initialShots, shotRefs }: Props) {
  const { shots, setShots, queueShot, forcePoll } = useEpisodeStatus(episode.id, initialShots)
  const [references, setReferences] = useState<StoryReferenceAsset[]>(initialReferences)
  // reference→shot links owned locally (the status poll never touches these, so
  // optimistic edits + a structural rebuild are race-free — no edge state machine
  // needed for v1; revisit if links ever become server-polled / realtime).
  const [links, setLinks] = useState<ShotRefLink[]>(shotRefs)
  const actions = useStoryActions({ episodeId: episode.id, setShots, setReferences, queueShot })

  // Editable upstream entities now live in local state so canvas edits persist +
  // re-render. None of their text fields are in the structural signature, so
  // edits bump `contentVersion` to refresh node faces without a per-keystroke
  // rebuild (the inspector reads live state directly, so it's always current).
  const [scenes, setScenes] = useState<StorySceneWithMeta[]>(initialScenes)
  const [beatSheet, setBeatSheet] = useState<BeatSheet | null>(episode.beat_sheet)
  const [projectMeta, setProjectMeta] = useState(project)
  const [contentVersion, setContentVersion] = useState(0)
  const bumpContent = useCallback(() => setContentVersion(v => v + 1), [])
  // refs for stale-free reads inside debounced/async savers
  const scenesRef = useRef(scenes); scenesRef.current = scenes
  const beatSheetRef = useRef(beatSheet); beatSheetRef.current = beatSheet
  // live handle on actions so async callbacks read the CURRENT busyIds, not the
  // set captured when an effect was created.
  const actionsRef = useRef(actions); actionsRef.current = actions

  // Force one poll on mount so rendering shots show live status immediately.
  useEffect(() => { forcePoll() }, [forcePoll])

  // Re-hydrate from DB truth on mount — props are a page-load snapshot, so a
  // remount (Wizard⇄Canvas toggle) or cached RSC payload would otherwise show
  // stale state and lose in-session generations.
  useEffect(() => {
    let cancelled = false
    void fetchEpisodeState(episode.id).then(state => {
      if (cancelled || !state) return
      // Don't clobber an optimistic edit the user kicked off inside the
      // mount→fetch window: if an action is mid-flight, local state is newer
      // than this snapshot. The next poll/fetch reconciles either way.
      if (actionsRef.current.busyIds.size > 0) return
      setReferences(state.references)
      setScenes(state.scenes)
      setBeatSheet(state.beatSheet)
      setLinks(state.shotRefs)
      setShots(state.shots)
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.id])

  // Add a reference→shot link (drag). Optimistic; revert + toast on failure.
  const addLink = useCallback(async (referenceId: string, shotId: string) => {
    if (links.some(l => l.shot_id === shotId && l.reference_asset_id === referenceId)) {
      toast.info('That reference is already linked to this shot')
      return
    }
    setLinks(prev => [...prev, { shot_id: shotId, reference_asset_id: referenceId, position: 0 }])
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/references`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referenceAssetId: referenceId }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setLinks(prev => prev.filter(l => !(l.shot_id === shotId && l.reference_asset_id === referenceId)))
        toast.error(json.error ?? 'Could not attach reference')
        return
      }
      // mark the shot stale locally (keyframe was conditioned on the old set)
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, stale: true } : s)))
    } catch {
      setLinks(prev => prev.filter(l => !(l.shot_id === shotId && l.reference_asset_id === referenceId)))
      toast.error('Network error — could not attach reference')
    }
  }, [links, setShots])

  // Remove a reference→shot link (delete edge). Optimistic; re-add on failure.
  const removeLink = useCallback(async (referenceId: string, shotId: string) => {
    const removed = links.find(l => l.shot_id === shotId && l.reference_asset_id === referenceId)
    if (!removed) return
    setLinks(prev => prev.filter(l => l !== removed))
    try {
      const res = await fetch(`/api/story-studio/shots/${shotId}/references`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referenceAssetId: referenceId }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setLinks(prev => [...prev, removed])
        toast.error(json.error ?? 'Could not detach reference')
        return
      }
      setShots(prev => prev.map(s => (s.id === shotId ? { ...s, stale: true } : s)))
    } catch {
      setLinks(prev => [...prev, removed])
      toast.error('Network error — could not detach reference')
    }
  }, [links, setShots])

  // ── Scene editing (description/script) — single-flight saver mirroring the
  // wizard's autosave: optimistic, debounced, expectedUpdatedAt concurrency, and
  // coarse staleness (editing a scene restales the episode's shots). ──
  const sceneSavers = useRef<Map<string, { dirty: { description?: string; scriptText?: string }; inFlight: Promise<void> | null; timer: ReturnType<typeof setTimeout> | null }>>(new Map())
  const saveScene = useCallback(async (sceneId: string): Promise<void> => {
    const st = sceneSavers.current.get(sceneId)
    if (!st || Object.keys(st.dirty).length === 0) return
    if (st.inFlight) return st.inFlight.then(() => saveScene(sceneId))
    const payload = { ...st.dirty }; st.dirty = {}
    const scene = scenesRef.current.find(s => s.id === sceneId)
    if (!scene) return
    st.inFlight = (async () => {
      try {
        const res = await fetch(`/api/story-studio/scenes/${sceneId}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, expectedUpdatedAt: scene.updated_at }),
        })
        const json = await res.json().catch(() => ({}))
        if (res.status === 409) {
          if (json.scene) setScenes(prev => prev.map(s => (s.id === sceneId ? { ...json.scene } : s)))
          toast.error('Scene was edited elsewhere — reloaded the latest')
        } else if (res.ok && json.scene) {
          setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, updated_at: json.scene.updated_at } : s)))
          setShots(prev => prev.map(s => ({ ...s, stale: true }))) // coarse cascade
          bumpContent()
        } else {
          st.dirty = { ...payload, ...st.dirty } // failed → retry on next edit/flush
          toast.error(json.error ?? 'Could not save scene')
        }
      } catch {
        st.dirty = { ...payload, ...st.dirty }
      } finally {
        st.inFlight = null
      }
    })()
    await st.inFlight
    if (Object.keys(st.dirty).length > 0) await saveScene(sceneId) // trailing edge
  }, [setShots, bumpContent])

  const editScene = useCallback((sceneId: string, field: 'description' | 'scriptText', value: string) => {
    const col = field === 'description' ? 'description' : 'script_text'
    setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, [col]: value } : s)))
    let st = sceneSavers.current.get(sceneId)
    if (!st) { st = { dirty: {}, inFlight: null, timer: null }; sceneSavers.current.set(sceneId, st) }
    st.dirty[field] = value
    if (st.timer) clearTimeout(st.timer)
    st.timer = setTimeout(() => void saveScene(sceneId), FIELD_DEBOUNCE_MS)
  }, [saveScene])

  // ── Beat editing — optimistic patch into the sheet, debounced full-sheet PATCH
  // (episode route validates the whole sheet + the 240s cap). Beats restale
  // scenes + shots (same coarse rule the wizard applies on beat re-approval). ──
  const beatTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const editBeat = useCallback((beatId: string, patch: Partial<Beat>) => {
    setBeatSheet(prev => (prev ? { ...prev, beats: prev.beats.map(b => (b.id === beatId ? { ...b, ...patch } : b)) } : prev))
    const t = beatTimers.current.get(beatId)
    if (t) clearTimeout(t)
    beatTimers.current.set(beatId, setTimeout(async () => {
      const sheet = beatSheetRef.current
      if (!sheet) return
      try {
        const res = await fetch(`/api/story-studio/episodes/${episode.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ beatSheet: sheet }),
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) { toast.error(json.error ?? 'Could not save beat'); return }
        if (json.episode?.beat_sheet) setBeatSheet(json.episode.beat_sheet)
        setScenes(prev => prev.map(s => ({ ...s, stale: true })))
        setShots(prev => prev.map(s => ({ ...s, stale: true })))
        bumpContent()
      } catch { toast.error('Network error — beat not saved') }
    }, FIELD_DEBOUNCE_MS))
  }, [episode.id, setShots, bumpContent])

  // ── Project name editing (the only field the projects route accepts). ──
  const projectTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const editProjectName = useCallback((name: string) => {
    setProjectMeta(prev => ({ ...prev, name }))
    if (projectTimer.current) clearTimeout(projectTimer.current)
    projectTimer.current = setTimeout(() => {
      if (!name.trim()) return
      void fetch(`/api/story-studio/projects/${project.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      bumpContent()
    }, FIELD_DEBOUNCE_MS)
  }, [project.id, bumpContent])

  // Saved positions seed the layout once (build-graph overlays them); after that
  // xyflow owns live positions and drag-stop persists them. Re-seeding from the
  // poll is avoided (positions aren't in the structural signature).
  const graphInput = useMemo(() => ({
    project: projectMeta,
    beatSheet,
    scenes,
    references,
    shots,
    shotRefs: links,
    positions: episode.positions ?? null,
  }), [projectMeta, beatSheet, scenes, references, shots, links, episode.positions])

  // Persist drag positions — single-flight, serializes the COMPLETE current map
  // from a ref (not a stale closure) so rapid drags don't clobber the jsonb.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const persistPositions = useCallback((map: CanvasPositions) => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      void fetch(`/api/story-studio/episodes/${episode.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions: map }),
      })
    }, 600)
  }, [episode.id])

  // Clear every pending debounce timer on unmount (the Wizard⇄Canvas toggle
  // unmounts this surface). Without this a trailing setTimeout fires after the
  // component is gone — a fetch + setState on a dead tree, racing the remount.
  useEffect(() => {
    const sceneSaverMap = sceneSavers.current
    const beatTimerMap = beatTimers.current
    return () => {
      for (const st of sceneSaverMap.values()) if (st.timer) clearTimeout(st.timer)
      for (const t of beatTimerMap.values()) clearTimeout(t)
      if (projectTimer.current) clearTimeout(projectTimer.current)
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
  }, [])

  // STRUCTURE derivation — recompute when the node SET changes (signature) or a
  // committed content edit bumps contentVersion (faces refresh). Not per poll.
  const signature = graphStructureSignature(graphInput)
  const { nodes, edges } = useMemo(
    () => buildGraph(graphInput),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature, contentVersion],
  )

  // STATUS map — cheap, recomputed every render from the live shots array;
  // delivered via context so node bodies update without rebuilding the graph.
  // Carries the editable prompt/duration fields too (live on edit, no rebuild).
  const statusMap: StoryStatusMap = useMemo(() => new Map(
    shots.map(s => [s.id, {
      keyframeStatus: s.keyframe_status,
      videoStatus: s.video_status,
      stale: s.stale,
      keyframeUrl: s.keyframe_url,
      videoUrl: s.video_url,
      imagePrompt: s.image_prompt,
      videoPrompt: s.video_prompt,
      durationSec: s.duration_sec,
      motionBoardUrl: s.motion_board_url,
      uiError: s.uiError,
    }]),
  ), [shots])

  // Reference assets attached to each shot (the r2v "input photos"), ordered by
  // join-row position — feeds the node-face thumbnail strip + the inspector list.
  const shotReferences: ShotReferenceMap = useMemo(() => {
    const refById = new Map(references.map(r => [r.id, r]))
    const map: ShotReferenceMap = new Map()
    const ordered = [...links].sort((a, b) => a.position - b.position)
    for (const link of ordered) {
      const ref = refById.get(link.reference_asset_id)
      if (!ref) continue
      const list = map.get(link.shot_id) ?? []
      list.push({ id: ref.id, name: ref.name, kind: ref.kind, imageUrl: ref.image_url })
      map.set(link.shot_id, list)
    }
    return map
  }, [links, references])

  // ── Offline export (download clips + manifest for post-editing) ──
  const exportItems: ExportShot[] = useMemo(() => {
    const sceneById = new Map(scenes.map(s => [s.id, s]))
    return shots
      .map(sh => {
        const sc = sceneById.get(sh.scene_id)
        return {
          shot: sh,
          sceneNumber: sc?.scene_number ?? 0,
          scriptText: sc?.script_text ?? null,
          model: (shotReferences.get(sh.id)?.length ?? 0) > 0 ? 'R2V' : 'I2V',
        } as ExportShot
      })
      .sort((a, b) => a.sceneNumber - b.sceneNumber || a.shot.shot_number - b.shot.shot_number)
  }, [shots, scenes, shotReferences])
  const completedCount = exportItems.filter(it => isDownloadable(it.shot)).length

  // Live render wait estimate (canvas auto-routes per shot → blended per-shot speed).
  const renderingCount = shots.filter(s => s.video_status === 'rendering').length
  const queuedCount = shots.filter(s => s.video_status === 'queued').length
  const renderEta = formatRenderEta(estimateRenderSeconds(queuedCount, renderingCount, perShotRenderSeconds()))

  // completed clips in narrative order → in-sequence preview player
  const sequenceClips: SequenceClip[] = useMemo(
    () => exportItems
      .filter(it => isDownloadable(it.shot) && it.shot.video_url)
      .map(it => ({ id: it.shot.id, url: it.shot.video_url!, sceneNumber: it.sceneNumber, shotNumber: it.shot.shot_number })),
    [exportItems],
  )
  const [sequenceOpen, setSequenceOpen] = useState(false)
  const [narrationOpen, setNarrationOpen] = useState(false)
  const hasScripts = scenes.some(s => s.script_text?.trim())
  // scenes with ≥1 shot have a locked video length → narration can be fit to it.
  // NarrationPanel gates voicing on this (same contract as the Wizard mount).
  const sceneIdsWithShots = useMemo(() => new Set(shots.map(s => s.scene_id)), [shots])

  const [downloadingAll, setDownloadingAll] = useState(false)
  const handleDownloadAll = useCallback(async () => {
    setDownloadingAll(true)
    try {
      const n = await downloadAllClips(exportItems)
      toast.success(n > 0 ? `Downloading ${n} clip${n === 1 ? '' : 's'}…` : 'No completed clips to download yet')
    } finally { setDownloadingAll(false) }
  }, [exportItems])
  const handleDownloadManifest = useCallback(() => {
    downloadManifest(projectMeta.name, buildManifestCsv(exportItems))
  }, [exportItems, projectMeta.name])
  const handleDownloadShot = useCallback((shotId: string) => {
    const it = exportItems.find(x => x.shot.id === shotId)
    if (it && isDownloadable(it.shot)) void downloadFile(it.shot.video_url!, clipFilename(it.sceneNumber, it.shot.shot_number))
  }, [exportItems])

  // Node selection drives the inspector panel (Figma-Weave-style property panel).
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)

  // Click-to-link: arm a reference, then click shots to attach/detach it.
  const [linkingReference, setLinkingReference] = useState<{ id: string; name: string } | null>(null)
  const isShotLinked = useCallback(
    (referenceId: string, shotId: string) => links.some(l => l.shot_id === shotId && l.reference_asset_id === referenceId),
    [links],
  )
  const toggleShotLink = useCallback((referenceId: string, shotId: string) => {
    if (isShotLinked(referenceId, shotId)) void removeLink(referenceId, shotId)
    else void addLink(referenceId, shotId)
  }, [isShotLinked, addLink, removeLink])

  const ctx: StoryCanvasContextValue = useMemo(() => ({
    statusMap,
    shotReferences,
    busyIds: actions.busyIds,
    onGenerateReference: actions.generateReference,
    onEditReferenceDescription: actions.editReferenceDescription,
    onGenerateKeyframe: actions.generateKeyframe,
    onApproveKeyframe: actions.approveKeyframe,
    onEditShotPrompt: actions.editShotPrompt,
    onEditShotDuration: actions.editShotDuration,
    onRenderShot: actions.renderShot,
    linkingReference,
    startLinking: (id, name) => setLinkingReference({ id, name }),
    stopLinking: () => setLinkingReference(null),
    toggleShotLink,
    isShotLinked,
  }), [statusMap, shotReferences, actions, linkingReference, toggleShotLink, isShotLinked])

  if (nodes.length <= 1) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
        Nothing to visualize yet — generate beats in the Wizard and the graph fills in.
      </div>
    )
  }

  // resolve the selected node (closes itself if a rebuild removed it)
  const selectedNode = selectedNodeId ? nodes.find(n => n.id === selectedNodeId) ?? null : null

  return (
    <div className="relative flex h-full w-full">
      <div className="relative min-w-0 flex-1">
        {/* Live render status — shown whenever shots are queued/in-flight, so the
            user has a wait estimate even before the first clip lands. */}
        {queuedCount + renderingCount > 0 && (
          <div className="absolute left-3 top-3 z-10 flex items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
            {renderingCount} rendering · {queuedCount} queued{renderEta ? ` · ${renderEta} left` : ''}
          </div>
        )}
        {/* Offline export toolbar — clips for post-editing + a manifest (edit
            sheet + script). Only shown once at least one clip has rendered. */}
        {completedCount > 0 && (
          <div className="absolute right-3 top-3 z-10 flex gap-2">
            {sequenceClips.length >= 2 && (
              <button
                onClick={() => setSequenceOpen(true)}
                title="Watch the finished shots play back-to-back in story order"
                className="flex items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur hover:bg-muted"
              >
                <PlayCircle className="h-3.5 w-3.5" /> Play in sequence ({sequenceClips.length})
              </button>
            )}
            <button
              onClick={handleDownloadAll} disabled={downloadingAll}
              title="Download every completed clip in story order (sceneNN-shotNN.mp4)"
              className="flex items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur hover:bg-muted disabled:opacity-50"
            >
              {downloadingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Download all ({completedCount})
            </button>
            <button
              onClick={handleDownloadManifest}
              title="Download a CSV edit sheet: clip order, durations, model, and the script for voiceover"
              className="flex items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur hover:bg-muted"
            >
              <FileText className="h-3.5 w-3.5" /> Manifest
            </button>
          </div>
        )}
        <StoryCanvasMounted
          nodes={nodes} edges={edges} ctx={ctx}
          onAddLink={addLink} onRemoveLink={removeLink}
          onPositionsChange={persistPositions}
          onSelectNode={n => setSelectedNodeId(n?.id ?? null)}
        />
        {/* Finalize from the canvas too — voice the scenes (review the script
            first) + open the agent-handover assembly prompt. Parity with the
            Wizard's Step 6 NarrationPanel. */}
        {hasScripts && (
          <div className="absolute bottom-3 left-3 z-20">
            {narrationOpen && (
              <div className="relative mb-2 max-h-[65vh] w-[380px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg bg-card shadow-lg">
                <button
                  type="button"
                  onClick={() => setNarrationOpen(false)}
                  aria-label="Close voiceover panel"
                  className="absolute right-2 top-2 z-10 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
                <NarrationPanel
                  episodeId={episode.id}
                  projectId={projectMeta.id}
                  scenes={scenes}
                  setScenes={setScenes}
                  initialVoice={project.narration_voice}
                  sceneIdsWithShots={sceneIdsWithShots}
                />
              </div>
            )}
            <button
              onClick={() => setNarrationOpen(v => !v)}
              className="flex items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm backdrop-blur hover:bg-muted"
            >
              <Mic className="h-3.5 w-3.5" /> Voiceover &amp; assembly
            </button>
          </div>
        )}
      </div>
      {selectedNode && (
        <StoryInspector
          node={selectedNode}
          shots={shots}
          references={references}
          scenes={scenes}
          beats={beatSheet?.beats ?? []}
          projectName={projectMeta.name}
          aspectRatio={projectMeta.aspect_ratio}
          links={links}
          shotReferences={shotReferences}
          actions={actions}
          linkingReference={linkingReference}
          onStartLinking={(id, name) => setLinkingReference({ id, name })}
          onStopLinking={() => setLinkingReference(null)}
          onAddLink={addLink}
          onRemoveLink={removeLink}
          onDownloadShot={handleDownloadShot}
          onEditScene={editScene}
          onEditBeat={editBeat}
          onEditProjectName={editProjectName}
          onVariantChosen={shot => setShots(prev => prev.map(s => (s.id === shot.id ? { ...s, ...shot } : s)))}
          onClose={() => setSelectedNodeId(null)}
        />
      )}
      {sequenceOpen && (
        <StorySequencePlayer clips={sequenceClips} aspectRatio={projectMeta.aspect_ratio} onClose={() => setSequenceOpen(false)} />
      )}
    </div>
  )
}
