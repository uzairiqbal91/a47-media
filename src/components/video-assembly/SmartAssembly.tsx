'use client'

import { useState, useCallback } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { SceneCard, type SceneData } from './SceneCard'
import { Button } from '@/components/ui/button'
import {
  Play,
  RefreshCw,
  Download,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react'

type AssemblyState = 'IDLE' | 'RENDERING'

interface SmartAssemblyProps {
  contentOutputId: string
  workspaceId: string
  title: string
  scenes: SceneData[]
  videoUrl: string | null
  totalDuration: number
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function SmartAssembly({
  contentOutputId,
  workspaceId,
  title,
  scenes: initialScenes,
  videoUrl,
  totalDuration,
}: SmartAssemblyProps) {
  const [scenes, setScenes] = useState(initialScenes)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [state, setState] = useState<AssemblyState>('IDLE')

  const selectedScene = scenes[selectedIndex] ?? scenes[0]

  const handleReorder = useCallback(
    (fromIndex: number, direction: 'left' | 'right') => {
      if (state !== 'IDLE') return
      const toIndex = direction === 'left' ? fromIndex - 1 : fromIndex + 1
      if (toIndex < 0 || toIndex >= scenes.length) return

      const newScenes = [...scenes]
      const temp = newScenes[fromIndex]
      newScenes[fromIndex] = newScenes[toIndex]
      newScenes[toIndex] = temp

      // Re-index
      const reindexed = newScenes.map((s, i) => ({ ...s, index: i }))
      setScenes(reindexed)
      setSelectedIndex(toIndex)

      // Persist order
      fetch(`/api/w/${workspaceId}/video/${contentOutputId}/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: reindexed.map((_, i) => i) }),
      }).catch(() => toast.error('Failed to save scene order'))
    },
    [scenes, state, workspaceId, contentOutputId]
  )

  const handleRender = useCallback(async () => {
    if (state !== 'IDLE') return
    setState('RENDERING')

    try {
      const res = await fetch(`/api/w/${workspaceId}/video/${contentOutputId}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || 'Failed to start render')
        setState('IDLE')
        return
      }

      toast.success('Re-render started. This may take a few minutes.')
      // Reset state after a timeout — polling for actual completion would be better
      // but for V1 this prevents permanent UI lock
      setTimeout(() => setState('IDLE'), 60_000)
    } catch {
      toast.error('Failed to start render')
      setState('IDLE')
    }
  }, [state, workspaceId, contentOutputId])

  return (
    <div className="flex flex-col h-full">
      {/* Top bar */}
      <div className="px-6 py-3 bg-white border-b border-black/10 flex items-center gap-4 flex-shrink-0">
        <div className="flex-1">
          <span className="text-[13px] font-semibold">
            🎬 {scenes.length} scenes · {formatDuration(totalDuration)} duration
          </span>
          <span className="ml-3 bg-amber-500/10 text-amber-600 text-[11px] font-semibold px-2.5 py-0.5 rounded">
            Ready for Review
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="text-[12px]"
          onClick={handleRender}
          disabled={state !== 'IDLE'}
        >
          {state === 'RENDERING' ? (
            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          )}
          Re-render All
        </Button>
        <Button variant="outline" size="sm" className="text-[12px]">
          <Download className="h-3.5 w-3.5 mr-1.5" />
          Export ZIP
        </Button>
        <Button size="sm" className="text-[12px]">
          <Check className="h-3.5 w-3.5 mr-1.5" />
          Approve & Publish
        </Button>
      </div>

      {/* Scene strip (horizontal scroll) */}
      <div className="px-6 py-4 bg-[#F5F6FC] border-b border-black/10 overflow-x-auto flex-shrink-0">
        <div className="flex gap-3">
          {scenes.map((scene) => (
            <SceneCard
              key={scene.index}
              scene={scene}
              isSelected={selectedIndex === scene.index}
              onSelect={setSelectedIndex}
              disabled={state !== 'IDLE'}
            />
          ))}
        </div>
      </div>

      {/* Preview + Detail split */}
      <div className="flex-1 flex overflow-hidden">
        {/* Video preview area */}
        <div className="flex-1 bg-black/95 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-[500px] aspect-[9/16] bg-black rounded-lg flex items-center justify-center mb-4">
            {videoUrl ? (
              <video
                src={videoUrl}
                className="w-full h-full rounded-lg object-contain"
                controls
              />
            ) : (
              <div className="text-white/50 text-center">
                <Play className="h-12 w-12 mx-auto mb-2 opacity-50" />
                <p className="text-sm">Preview not available</p>
              </div>
            )}
          </div>
          <div className="flex items-center gap-3 text-white/70 text-xs">
            <span>{formatDuration(selectedScene?.startTime ?? 0)}</span>
            <div className="w-48 h-1 bg-white/20 rounded-full">
              <div
                className="h-full bg-primary rounded-full"
                style={{
                  width: `${totalDuration > 0 ? ((selectedScene?.startTime ?? 0) / totalDuration) * 100 : 0}%`,
                }}
              />
            </div>
            <span>{formatDuration(totalDuration)}</span>
          </div>
        </div>

        {/* Detail panel */}
        <div className="w-[320px] bg-white border-l border-black/10 overflow-y-auto p-5 flex-shrink-0">
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-semibold text-base mb-4">
            Scene {(selectedScene?.index ?? 0) + 1}: {selectedScene?.title}
          </h3>

          <div className="space-y-4">
            <div>
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                Duration
              </div>
              <div className="text-[13px]">
                {formatDuration(selectedScene?.startTime ?? 0)} —{' '}
                {formatDuration((selectedScene?.startTime ?? 0) + (selectedScene?.duration ?? 0))}{' '}
                ({selectedScene?.duration}s)
              </div>
            </div>

            {selectedScene?.confidence != null && (
              <div>
                <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                  Confidence
                </div>
                <span
                  className={cn(
                    'text-[11px] font-semibold px-2.5 py-0.5 rounded',
                    selectedScene.confidence >= 85
                      ? 'bg-teal-600/10 text-teal-600'
                      : selectedScene.confidence >= 60
                        ? 'bg-amber-500/10 text-amber-600'
                        : 'bg-destructive/10 text-destructive'
                  )}
                >
                  {Math.round(selectedScene.confidence)}%
                </span>
              </div>
            )}

            <div>
              <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1">
                Caption
              </div>
              <textarea
                value={selectedScene?.caption ?? ''}
                readOnly
                className="w-full border border-black/10 rounded-lg p-3 text-[12px] font-['Montserrat',sans-serif] resize-none h-20 bg-muted/30"
              />
            </div>

            <div className="space-y-2 pt-2">
              <Button
                className="w-full text-[12px]"
                disabled={state !== 'IDLE'}
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                Regenerate Scene
              </Button>
              <Button variant="outline" className="w-full text-[12px]" disabled={state !== 'IDLE'}>
                <Download className="h-3.5 w-3.5 mr-1.5" />
                Swap with Upload
              </Button>

              {/* Reorder controls */}
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 text-[12px]"
                  disabled={state !== 'IDLE' || selectedIndex === 0}
                  onClick={() => handleReorder(selectedIndex, 'left')}
                >
                  <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                  Move Left
                </Button>
                <Button
                  variant="outline"
                  className="flex-1 text-[12px]"
                  disabled={state !== 'IDLE' || selectedIndex === scenes.length - 1}
                  onClick={() => handleReorder(selectedIndex, 'right')}
                >
                  Move Right
                  <ChevronRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
