'use client'

import { useEffect, useMemo, useState } from 'react'
import { StoryCanvasMounted } from './StoryCanvas'
import type { StoryCanvasContextValue } from './StoryCanvasContext'
import { useEpisodeStatus } from '@/lib/story-studio/useEpisodeStatus'
import { useStoryActions } from '@/lib/story-studio/useStoryActions'
import { buildGraph, graphStructureSignature, type ShotRefLink } from '@/lib/story-studio/build-graph'
import type { StoryStatusMap } from '@/lib/story-studio/canvas-types'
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
  episode: { id: string; current_step: WizardStep; beat_sheet: BeatSheet | null }
  initialScenes: StorySceneWithMeta[]
  initialReferences: StoryReferenceAsset[]
  initialShots: ShotWithMeta[]
  shotRefs: ShotRefLink[]
}

export function StoryCanvasContainer({ project, episode, initialScenes, initialReferences, initialShots, shotRefs }: Props) {
  const { shots, setShots, queueShot, forcePoll } = useEpisodeStatus(episode.id, initialShots)
  const [references, setReferences] = useState<StoryReferenceAsset[]>(initialReferences)
  const actions = useStoryActions({ episodeId: episode.id, setShots, setReferences, queueShot })

  // Force one poll on mount so rendering shots show live status immediately.
  useEffect(() => { forcePoll() }, [forcePoll])

  const graphInput = useMemo(() => ({
    project,
    beatSheet: episode.beat_sheet,
    scenes: initialScenes,
    references,
    shots,
    shotRefs,
    positions: null,
  }), [project, episode.beat_sheet, initialScenes, references, shots, shotRefs])

  // STRUCTURE derivation — recompute only when the node set changes, NOT per poll.
  const signature = graphStructureSignature(graphInput)
  const { nodes, edges } = useMemo(
    () => buildGraph(graphInput),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  )

  // STATUS map — cheap, recomputed every render from the live shots array;
  // delivered via context so node bodies update without rebuilding the graph.
  const statusMap: StoryStatusMap = useMemo(() => new Map(
    shots.map(s => [s.id, {
      keyframeStatus: s.keyframe_status,
      videoStatus: s.video_status,
      stale: s.stale,
      keyframeUrl: s.keyframe_url,
      videoUrl: s.video_url,
      uiError: s.uiError,
    }]),
  ), [shots])

  const ctx: StoryCanvasContextValue = useMemo(() => ({
    statusMap,
    busyIds: actions.busyIds,
    onGenerateReference: actions.generateReference,
    onEditReferenceDescription: actions.editReferenceDescription,
    onGenerateKeyframe: actions.generateKeyframe,
    onApproveKeyframe: actions.approveKeyframe,
    onRenderShot: actions.renderShot,
  }), [statusMap, actions])

  if (nodes.length <= 1) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
        Nothing to visualize yet — generate beats in the Wizard and the graph fills in.
      </div>
    )
  }

  return <StoryCanvasMounted nodes={nodes} edges={edges} ctx={ctx} />
}
