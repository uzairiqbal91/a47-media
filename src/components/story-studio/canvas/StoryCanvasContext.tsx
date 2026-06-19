'use client'

import { createContext, useContext } from 'react'
import type { StoryStatusMap, ShotReferenceMap } from '@/lib/story-studio/canvas-types'
import type { StoryRenderModel } from '@/lib/story-studio/model-routing'

// Context-without-remount pattern (from ai-flow): node components read live
// status + action callbacks from here, so the stable nodeTypes map never has to
// change and React Flow never remounts nodes on a status poll.
// Phase 1 wires `statusMap` (read-only); Phase 2 fills the action callbacks.

export interface StoryCanvasContextValue {
  statusMap: StoryStatusMap
  // reference assets attached to each shot (the r2v "input photos"), keyed by shotId
  shotReferences?: ShotReferenceMap
  // Phase 2 actions (undefined in read-only mode → nodes hide their controls):
  onGenerateReference?: (referenceId: string) => void
  onEditReferenceDescription?: (referenceId: string, description: string) => void
  onGenerateKeyframe?: (shotId: string) => void
  onApproveKeyframe?: (shotId: string) => void
  onEditShotPrompt?: (shotId: string, field: 'imagePrompt' | 'videoPrompt', value: string) => void
  onEditShotDuration?: (shotId: string, durationSec: number) => void
  onRenderShot?: (shotId: string, model?: StoryRenderModel) => void
  busyIds?: Set<string>
  // Click-to-link (an alternative to dragging the reference→shot edge):
  // "arm" a reference, then click shots to attach/detach it.
  linkingReference?: { id: string; name: string } | null
  startLinking?: (referenceId: string, name: string) => void
  stopLinking?: () => void
  toggleShotLink?: (referenceId: string, shotId: string) => void
  isShotLinked?: (referenceId: string, shotId: string) => boolean
}

const StoryCanvasContext = createContext<StoryCanvasContextValue>({ statusMap: new Map() })

export const StoryCanvasProvider = StoryCanvasContext.Provider
export function useStoryCanvas() { return useContext(StoryCanvasContext) }
