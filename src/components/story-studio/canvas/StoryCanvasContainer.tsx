'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { StoryCanvasMounted } from './StoryCanvas'
import { StoryInspector } from './StoryInspector'
import type { StoryCanvasContextValue } from './StoryCanvasContext'
import { useEpisodeStatus } from '@/lib/story-studio/useEpisodeStatus'
import { useStoryActions } from '@/lib/story-studio/useStoryActions'
import { buildGraph, graphStructureSignature, type ShotRefLink } from '@/lib/story-studio/build-graph'
import type { CanvasPositions, StoryStatusMap, ShotReferenceMap } from '@/lib/story-studio/canvas-types'
import type {
  BeatSheet, StoryGenre, StoryReferenceAsset, StorySceneWithMeta, ShotWithMeta, WizardStep,
} from '@/types/story-studio'

// Read-only canvas (Phase 1). Owns its own useEpisodeStatus instance — only ONE
// surface is mounted at a time (the workspace toggle unmounts the wizard), so
// there's still exactly one poll/submitter per episode. Forces an immediate poll
// on mount so live status appears without waiting for the sleep tick.
// (Phase 2 hoists the hook above the toggle for shared mutation state.)

interface Props {
  project: { id: string; name: string; genre: StoryGenre; idea_text: string }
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

  // Force one poll on mount so rendering shots show live status immediately.
  useEffect(() => { forcePoll() }, [forcePoll])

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

  // Saved positions seed the layout once (build-graph overlays them); after that
  // xyflow owns live positions and drag-stop persists them. Re-seeding from the
  // poll is avoided (positions aren't in the structural signature).
  const graphInput = useMemo(() => ({
    project,
    beatSheet: episode.beat_sheet,
    scenes: initialScenes,
    references,
    shots,
    shotRefs: links,
    positions: episode.positions ?? null,
  }), [project, episode.beat_sheet, initialScenes, references, shots, links, episode.positions])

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

  // STRUCTURE derivation — recompute only when the node set changes, NOT per poll.
  const signature = graphStructureSignature(graphInput)
  const { nodes, edges } = useMemo(
    () => buildGraph(graphInput),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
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
      <div className="min-w-0 flex-1">
        <StoryCanvasMounted
          nodes={nodes} edges={edges} ctx={ctx}
          onAddLink={addLink} onRemoveLink={removeLink}
          onPositionsChange={persistPositions}
          onSelectNode={n => setSelectedNodeId(n?.id ?? null)}
        />
      </div>
      {selectedNode && (
        <StoryInspector
          node={selectedNode}
          shots={shots}
          references={references}
          scenes={initialScenes}
          links={links}
          shotReferences={shotReferences}
          actions={actions}
          linkingReference={linkingReference}
          onStartLinking={(id, name) => setLinkingReference({ id, name })}
          onStopLinking={() => setLinkingReference(null)}
          onRemoveLink={removeLink}
          onClose={() => setSelectedNodeId(null)}
        />
      )}
    </div>
  )
}
