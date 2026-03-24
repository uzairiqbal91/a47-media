'use client'

import { cn } from '@/lib/utils'
import { Play, RefreshCw } from 'lucide-react'

export interface SceneData {
  index: number
  title: string
  duration: number
  startTime: number
  caption: string
  clipUrl: string | null
  thumbnailUrl: string | null
  confidence: number | null
}

interface SceneCardProps {
  scene: SceneData
  isSelected: boolean
  onSelect: (index: number) => void
  disabled?: boolean
}

const GRADIENTS = [
  'bg-gradient-to-br from-primary to-pink-400',
  'bg-gradient-to-br from-teal-600 to-emerald-400',
  'bg-gradient-to-br from-primary to-purple-500',
  'bg-gradient-to-br from-amber-500 to-yellow-400',
  'bg-gradient-to-br from-purple-500 to-violet-400',
  'bg-gradient-to-br from-secondary to-slate-500',
]

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function SceneCard({ scene, isSelected, onSelect, disabled }: SceneCardProps) {
  const gradient = GRADIENTS[scene.index % GRADIENTS.length]
  const hasLowConfidence = scene.confidence != null && scene.confidence < 70

  return (
    <button
      onClick={() => onSelect(scene.index)}
      disabled={disabled}
      className={cn(
        'flex-shrink-0 w-[200px] bg-white rounded-xl border overflow-hidden text-left transition-all',
        isSelected
          ? 'border-primary ring-2 ring-primary/20 shadow-md'
          : hasLowConfidence
            ? 'border-amber-400'
            : 'border-black/10 hover:border-black/20',
        disabled && 'opacity-60 cursor-not-allowed'
      )}
    >
      {/* Thumbnail */}
      <div className={cn('relative h-[100px]', gradient)}>
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-8 h-8 rounded-full bg-black/30 flex items-center justify-center">
            <Play className="h-4 w-4 text-white ml-0.5" />
          </div>
        </div>
        {scene.confidence != null && scene.confidence < 70 && (
          <div className="absolute top-1.5 right-1.5 bg-amber-500 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">
            {Math.round(scene.confidence)}%
          </div>
        )}
        {scene.confidence != null && scene.confidence >= 85 && (
          <div className="absolute top-1.5 right-1.5 w-5 h-5 bg-teal-600 text-white rounded-full flex items-center justify-center text-[10px]">
            ✓
          </div>
        )}
      </div>

      {/* Info */}
      <div className="p-3">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground mb-1">
          <span>Scene {scene.index + 1}</span>
          <span>{formatDuration(scene.duration)}</span>
        </div>
        <div className="font-semibold text-[12px] mb-1 truncate">{scene.title}</div>
        <div className="text-[11px] text-muted-foreground truncate">
          🎙 {scene.caption.slice(0, 50)}{scene.caption.length > 50 ? '...' : ''}
        </div>
      </div>
    </button>
  )
}
