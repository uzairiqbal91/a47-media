'use client'

import { createContext, useContext } from 'react'
import type { StoryStatusMap } from '@/lib/story-studio/canvas-types'

// Context-without-remount pattern (from ai-flow): node components read live
// status + action callbacks from here, so the stable nodeTypes map never has to
// change and React Flow never remounts nodes on a status poll.
// Phase 1 wires `statusMap` (read-only); Phase 2 fills the action callbacks.

export interface StoryCanvasContextValue {
  statusMap: StoryStatusMap
  // Phase 2 actions (undefined in read-only mode → nodes hide their controls):
  onGenerateReference?: (referenceId: string) => void
  onEditReferenceDescription?: (referenceId: string, description: string) => void
  onGenerateKeyframe?: (shotId: string) => void
  onApproveKeyframe?: (shotId: string) => void
  onEditShotPrompt?: (shotId: string, field: 'imagePrompt' | 'videoPrompt', value: string) => void
  onRenderShot?: (shotId: string) => void
  busyIds?: Set<string>
}

const StoryCanvasContext = createContext<StoryCanvasContextValue>({ statusMap: new Map() })

export const StoryCanvasProvider = StoryCanvasContext.Provider
export function useStoryCanvas() { return useContext(StoryCanvasContext) }
